const prisma = require('../db');
const { monthRange, paidInMonth } = require('./billingService');

const cents = (value) => Math.round(value * 100) / 100;

/** Parte do psicólogo. O fixo é por sessão; nunca passa do que o paciente pagou. */
function payoutShare(value, rule, sessions = 1) {
  if (!rule) return 0;
  const fixed = rule.ruleType === 'percent' ? 0 : Number(rule.fixedAmount || 0) * sessions;
  const percent = rule.ruleType === 'fixed' ? 0 : (Number(value) * Number(rule.percentage || 0)) / 100;
  return cents(Math.min(fixed + percent, Number(value)));
}

/** Regra que vale no dia: a do paciente vem antes da regra geral; entre duas, a mais nova. */
function ruleFor(agreements, { professionalId, patientId, date }) {
  const day = new Date(date).getTime();
  const valid = agreements
    .filter((a) => a.professionalId === professionalId
      && new Date(a.effectiveFrom).getTime() <= day
      && (!a.effectiveUntil || new Date(a.effectiveUntil).getTime() + 864e5 > day))
    .sort((a, b) => new Date(b.effectiveFrom) - new Date(a.effectiveFrom) || new Date(b.createdAt) - new Date(a.createdAt));
  return valid.find((a) => a.patientId && a.patientId === patientId) || valid.find((a) => !a.patientId) || null;
}

/** Sessões feitas por paciente mensal em cada mês de referência ("paciente|AAAA-MM"). */
async function monthlySessions(organizationId, accounts, db) {
  const monthly = accounts.filter((a) => a.referenceMonth);
  const counts = new Map();
  if (!monthly.length) return counts;
  const months = monthly.map((a) => new Date(a.referenceMonth).toISOString().slice(0, 7)).sort();
  const sessions = await db.appointment.findMany({
    where: {
      organizationId, attended: true, patientId: { in: [...new Set(monthly.map((a) => a.patientId))] },
      date: { gte: monthRange(months[0]).gte, lte: monthRange(months[months.length - 1]).lte },
    },
    select: { patientId: true, date: true },
  });
  for (const s of sessions) {
    const key = `${s.patientId}|${new Date(s.date).toISOString().slice(0, 7)}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return counts;
}

/**
 * Repasse do mês por psicólogo, calculado sobre o que os pacientes pagaram nele:
 * sessões, faltas cobradas e mensalidades. O que já foi repassado mantém o valor da época.
 */
async function payoutSummary({ organizationId, month, professionalId, db = prisma }) {
  const only = professionalId ? { professionalId } : {};
  const [accounts, agreements, members] = await Promise.all([
    db.account.findMany({
      where: { organizationId, ...only, type: 'receivable', ...paidInMonth(month) },
      include: { patient: { select: { name: true } }, appointments: { select: { id: true } }, payoutItem: true },
      orderBy: { paidAt: 'asc' },
    }),
    db.compensationAgreement.findMany({ where: { organizationId, ...only, isActive: true } }),
    db.clinicMember.findMany({
      where: { organizationId, status: 'active', ...(professionalId ? { userId: professionalId } : {}) },
      select: { userId: true, role: true, user: { select: { name: true } } },
    }),
  ]);

  // Fechamentos do modelo antigo, que eram por sessão.
  const sessionIds = accounts.flatMap((a) => a.appointments.map((s) => s.id));
  const [oldItems, sessionCounts] = await Promise.all([
    sessionIds.length
      ? db.payoutItem.findMany({ where: { organizationId, status: 'paid', appointmentId: { in: sessionIds } }, select: { appointmentId: true, netAmount: true } })
      : [],
    monthlySessions(organizationId, accounts, db),
  ]);
  const oldBySession = new Map(oldItems.map((i) => [i.appointmentId, Number(i.netAmount)]));

  const lastDay = monthRange(month).lte;
  const rows = new Map();
  const rowOf = (id, name) => {
    if (!rows.has(id)) {
      const rule = ruleFor(agreements, { professionalId: id, patientId: null, date: lastDay });
      rows.set(id, {
        professionalId: id, name, received: 0, share: 0, clinic: 0, toPay: 0, paid: 0, withoutRule: 0,
        rule: rule && { ruleType: rule.ruleType, fixedAmount: Number(rule.fixedAmount || 0), percentage: Number(rule.percentage || 0) },
        items: [],
      });
    }
    return rows.get(id);
  };
  // Quem atende aparece mesmo sem recebimento, para a regra poder ser definida.
  const names = new Map(members.map((m) => [m.userId, m.user?.name]));
  members.filter((m) => ['professional', 'psychologist', 'supervisor'].includes(m.role)).forEach((m) => rowOf(m.userId, m.user?.name));

  const missing = [...new Set(accounts.map((a) => a.professionalId))].filter((id) => !names.has(id));
  if (missing.length) {
    const users = await db.user.findMany({ where: { id: { in: missing } }, select: { id: true, name: true } });
    users.forEach((u) => names.set(u.id, u.name));
  }

  for (const account of accounts) {
    const value = Number(account.value);
    const paidDate = account.paidAt || account.dueDate;
    const rule = ruleFor(agreements, { professionalId: account.professionalId, patientId: account.patientId, date: paidDate });
    const sessions = account.referenceMonth
      ? sessionCounts.get(`${account.patientId}|${new Date(account.referenceMonth).toISOString().slice(0, 7)}`) || 0
      : account.appointments.length || 1;
    const old = account.appointments.filter((s) => oldBySession.has(s.id));
    const paidOut = Boolean(account.payoutItem) || old.length > 0;
    const share = account.payoutItem
      ? Number(account.payoutItem.netAmount)
      : (old.length ? cents(old.reduce((sum, s) => sum + oldBySession.get(s.id), 0)) : payoutShare(value, rule, sessions));

    const row = rowOf(account.professionalId, names.get(account.professionalId) || 'Profissional');
    row.received += value;
    row.share += share;
    if (paidOut) row.paid += share;
    else row.toPay += share;
    if (!paidOut && !rule) row.withoutRule += value;
    row.items.push({
      accountId: account.id, patientId: account.patientId, patientName: account.patient?.name || null,
      description: account.description, paidAt: paidDate, value, share, paidOut, rule: rule && {
        id: rule.id, ruleType: rule.ruleType, fixedAmount: rule.fixedAmount, percentage: rule.percentage,
      },
    });
  }

  return [...rows.values()]
    .map((row) => ({
      ...row, received: cents(row.received), share: cents(row.share), clinic: cents(row.received - row.share),
      toPay: cents(row.toPay), paid: cents(row.paid), withoutRule: cents(row.withoutRule),
    }))
    .sort((a, b) => String(a.name).localeCompare(String(b.name), 'pt-BR'));
}

module.exports = { payoutShare, payoutSummary, ruleFor };
