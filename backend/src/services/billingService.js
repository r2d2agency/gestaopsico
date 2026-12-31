const prisma = require('../db');
const { clinicNow } = require('./gleegoService');

const OPEN = ['pending', 'overdue'];

/** Dia de hoje (AAAA-MM-DD) no horário de Brasília. */
function today(now = new Date()) {
  return clinicNow('America/Sao_Paulo', now).day;
}

/** Primeiro e último dia do mês AAAA-MM, como as colunas de data do banco. */
function monthRange(month, offset = 0) {
  const [year, mon] = String(month || today()).split('-').map(Number);
  return { gte: new Date(Date.UTC(year, mon - 1 + offset, 1)), lte: new Date(Date.UTC(year, mon + offset, 0)) };
}

/** Contas pagas no mês AAAA-MM, no horário de Brasília. Sem data de pagamento, vale o vencimento. */
function paidInMonth(month) {
  const { gte } = monthRange(month);
  const { gte: next } = monthRange(month, 1);
  const midnight = (date) => new Date(date.getTime() + 3 * 60 * 60 * 1000);
  return {
    status: 'paid',
    OR: [{ paidAt: { gte: midnight(gte), lt: midnight(next) } }, { paidAt: null, dueDate: monthRange(month) }],
  };
}

/**
 * Contas de um mês: o que foi pago nele e o que vence nele e está em aberto.
 * No mês atual entram também as vencidas de meses anteriores. Assim, cada
 * pagamento aparece em um mês só e nenhuma dívida some da tela.
 */
function monthAccountsWhere(month, now = new Date()) {
  const current = today(now).slice(0, 7);
  const { gte, lte } = monthRange(month);
  return { OR: [paidInMonth(month), { status: { in: OPEN }, dueDate: month === current ? { lte } : { gte, lte } }] };
}

/** "Vencida" não fica gravado: é toda conta em aberto cujo vencimento já passou. */
function accountStatus(account, now = new Date()) {
  if (!OPEN.includes(account.status)) return account.status;
  return new Date(account.dueDate).toISOString().slice(0, 10) < today(now) ? 'overdue' : 'pending';
}

/** Filtro de contas por situação. Sem situação, traz tudo menos as canceladas. */
function accountStatusWhere(status, now = new Date()) {
  const start = new Date(`${today(now)}T00:00:00.000Z`);
  if (status === 'open') return { status: { in: OPEN } };
  if (status === 'overdue') return { status: { in: OPEN }, dueDate: { lt: start } };
  if (status === 'pending') return { status: { in: OPEN }, dueDate: { gte: start } };
  if (status) return { status };
  return { status: { not: 'cancelled' } };
}

/** Soma as contas por situação. */
function accountTotals(accounts, now = new Date()) {
  const totals = { total: 0, paid: 0, pending: 0, overdue: 0 };
  for (const account of accounts) {
    const status = accountStatus(account, now);
    if (!(status in totals)) continue;
    totals[status] += Number(account.value);
    totals.total += Number(account.value);
  }
  return totals;
}

/** As observações antigas guardavam o vínculo com a sessão: não interessa a quem lê. */
function cleanNotes(notes) {
  return notes ? notes.replace(/(appointment_id|session_ids):[a-zA-Z0-9_,-]+/gi, '').trim() || null : notes;
}

/** Conta como a tela recebe: situação do dia e observações sem código interno. */
function presentAccount(account) {
  return { ...account, status: accountStatus(account), notes: cleanNotes(account.notes) };
}

/** Valor padrão de uma sessão, conforme o modo de cobrança do paciente. */
function sessionBillingValue(appointment, patient) {
  if (patient?.billingMode === 'monthly') return 0;
  return patient?.sessionValue
    ? Number(patient.sessionValue)
    : (appointment?.value ? Number(appointment.value) : 0);
}

/**
 * Quem paga a sessão e quanto. Sessão de casal gera uma cobrança só, no nome do
 * primeiro paciente do casal, pelo valor marcado na agenda.
 */
function sessionCharge(appointment) {
  if (appointment?.patientId && appointment.patient) {
    return { patientId: appointment.patientId, name: appointment.patient.name, value: sessionBillingValue(appointment, appointment.patient) };
  }
  const { couple } = appointment || {};
  if (!couple?.patient1Id) return null;
  const names = [couple.patient1?.name, couple.patient2?.name].filter(Boolean).join(' e ');
  return {
    patientId: couple.patient1Id,
    name: couple.name || names || 'Casal',
    value: Number(appointment.value || couple.patient1?.sessionValue || 0),
  };
}

/** O que é preciso saber da consulta para cobrar. */
const BILLING_INCLUDE = {
  patient: true,
  couple: { include: { patient1: true, patient2: true } },
  professional: { select: { organizationId: true } },
  account: true,
};

/**
 * Conta a receber gerada automaticamente para uma sessão realizada ou falta cobrada.
 * Pacientes mensais não geram cobrança por sessão.
 */
async function ensureReceivableForAppointment(appointmentId, db = prisma) {
  const appointment = await db.appointment.findUnique({ where: { id: appointmentId }, include: BILLING_INCLUDE });
  // Paciente ainda não conferido: a cobrança sai quando a clínica confirmar quem é.
  if (!appointment || appointment.accountId || appointment.patientReview) return null;
  const charge = sessionCharge(appointment);
  if (!charge || !(charge.value > 0)) return null;

  const account = await db.account.create({
    data: {
      professionalId: appointment.professionalId,
      organizationId: appointment.professional?.organizationId || appointment.organizationId || undefined,
      scope: appointment.scope || 'private',
      type: 'receivable',
      description: `Sessão - ${charge.name} - ${new Date(appointment.date).toLocaleDateString('pt-BR', { timeZone: 'UTC' })}`,
      value: charge.value,
      dueDate: appointment.date,
      category: 'Consulta',
      patientId: charge.patientId,
      status: 'pending',
    },
  });
  // Dois cliques ao mesmo tempo: só o primeiro fica com a sessão.
  const { count } = await db.appointment.updateMany({
    where: { id: appointment.id, accountId: null }, data: { accountId: account.id, paymentStatus: 'pending' },
  });
  if (count) return account;
  await db.account.delete({ where: { id: account.id } });
  return null;
}

/**
 * Tira a sessão da cobrança dela, se ainda não foi paga. Cobrança só desta
 * sessão é apagada; em cobrança com mais sessões, o valor é ajustado.
 */
async function removeReceivableForAppointment(appointmentId, db = prisma) {
  const appointment = await db.appointment.findUnique({ where: { id: appointmentId }, include: BILLING_INCLUDE });
  const account = appointment?.account;
  if (!account || account.status === 'paid') return;

  const others = await db.appointment.count({ where: { accountId: account.id, id: { not: appointmentId } } });
  if (!others) {
    await db.account.delete({ where: { id: account.id } });
    return;
  }
  const rest = Number(account.value) - (sessionCharge(appointment)?.value || 0);
  await db.appointment.update({ where: { id: appointmentId }, data: { accountId: null } });
  if (rest > 0) await db.account.update({ where: { id: account.id }, data: { value: rest } });
}

/** Sincroniza o pagamento das sessões com a situação da cobrança delas. */
async function syncAppointmentPaymentStatus(accountIds, paid, db = prisma) {
  await db.appointment.updateMany({
    where: { accountId: { in: [].concat(accountIds) } },
    data: { paymentStatus: paid ? 'paid' : 'pending' },
  });
}

/**
 * Cria a mensalidade do mês dos pacientes mensais ativos. Pode rodar quantas vezes
 * for preciso: há no máximo uma por paciente e mês.
 * Na primeira mensalidade, se o vencimento do mês já passou, começa no mês seguinte.
 */
async function generateMonthlyCharges({ patientId, now = new Date(), db = prisma } = {}) {
  const day = today(now);
  const range = monthRange(day);
  const patients = await db.patient.findMany({
    where: {
      ...(patientId ? { id: patientId } : {}),
      billingMode: 'monthly', status: 'active', monthlyValue: { gt: 0 },
      accounts: { none: { referenceMonth: range.gte } },
    },
    select: {
      id: true, name: true, scope: true, organizationId: true, professionalId: true, monthlyValue: true, chargeDay: true,
      accounts: {
        where: { type: 'receivable', OR: [{ referenceMonth: { not: null } }, { dueDate: range, appointments: { none: {} }, status: { not: 'cancelled' } }] },
        select: { referenceMonth: true, value: true, dueDate: true },
      },
    },
  });

  const data = [];
  for (const patient of patients) {
    const dueDay = Math.min(Math.max(patient.chargeDay || 5, 1), 28);
    const started = patient.accounts.some((a) => a.referenceMonth);
    if (!started && Number(day.slice(8)) > dueDay) continue;
    // A clínica já lançou esta mensalidade à mão.
    if (patient.accounts.some((a) => !a.referenceMonth && Number(a.value) === Number(patient.monthlyValue))) continue;
    data.push({
      professionalId: patient.professionalId,
      organizationId: patient.organizationId,
      scope: patient.scope,
      type: 'receivable',
      description: `Mensalidade - ${patient.name} - ${day.slice(5, 7)}/${day.slice(0, 4)}`,
      value: patient.monthlyValue,
      dueDate: new Date(`${day.slice(0, 8)}${String(dueDay).padStart(2, '0')}T00:00:00.000Z`),
      category: 'Mensalidade',
      patientId: patient.id,
      status: 'pending',
      referenceMonth: range.gte,
    });
  }
  if (!data.length) return 0;
  const { count } = await db.account.createMany({ data, skipDuplicates: true });
  return count;
}

module.exports = {
  accountStatus,
  accountStatusWhere,
  accountTotals,
  cleanNotes,
  ensureReceivableForAppointment,
  generateMonthlyCharges,
  monthAccountsWhere,
  monthRange,
  paidInMonth,
  presentAccount,
  removeReceivableForAppointment,
  sessionBillingValue,
  sessionCharge,
  syncAppointmentPaymentStatus,
  today,
};
