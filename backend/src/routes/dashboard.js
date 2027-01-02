const express = require('express');

const { authMiddleware } = require('../middleware/auth');
const { loadAccess } = require('../middleware/access');
const tenant = require('../tenant');
const { hasCapability } = require('../permissions');
const { accountTotals, monthAccountsWhere, presentAccount, today } = require('../services/billingService');
const { dayKey } = require('../services/gleegoService');
const { payoutSummary } = require('../services/payoutService');

const router = express.Router();
const prisma = require('../db');

router.use(authMiddleware);
router.use(loadAccess);

const can = (access, capability) => hasCapability(access.role, capability, access.permissions);

/** Consultas marcadas que ainda não aconteceram ou não tiveram a presença registrada. */
const WAITING = ['scheduled', 'confirmed', 'pending'];
/** Quantas consultas cada pendência mostra; o total vai junto. */
const SHOWN = 5;
const atMidnight = (day) => new Date(`${day}T00:00:00.000Z`);
/** Dia AAAA-MM-DD, tantos dias depois. */
const addDays = (day, days) => dayKey(atMidnight(day).getTime() + days * 86400000);

/** Consultas de hoje e as pendências da agenda. Psicólogo: só as dele. Dono e secretária: a clínica. */
async function agendaHome(access, now) {
  const where = can(access, 'agenda:manage') && tenant.appointmentWhere(access, tenant.isOrgWide(access, 'agenda') ? 'all' : access.userId);
  if (!where) return { schedule: null, tasks: [] };
  const from = atMidnight(addDays(now, -30));
  const rows = await prisma.appointment.findMany({
    where: {
      AND: [where, { type: { not: 'blocked' } }, { status: { not: 'cancelled' } }, {
        OR: [
          { date: atMidnight(now) },
          { status: { in: WAITING }, date: { gte: from, lte: atMidnight(addDays(now, 4)) } },
          { status: 'pending_approval', date: { gte: atMidnight(now) } },
          { patientReview: { not: null }, date: { gte: from } },
        ],
      }],
    },
    select: {
      id: true, date: true, time: true, duration: true, type: true, mode: true, status: true, patientReview: true,
      patientId: true, coupleId: true, professionalId: true,
      patient: { select: { name: true } }, couple: { select: { name: true } }, professional: { select: { name: true } },
    },
  });
  const clinician = can(access, 'record:read');
  const list = rows.map((a) => ({
    id: a.id,
    date: dayKey(a.date),
    time: a.time,
    duration: a.duration,
    mode: a.mode,
    status: a.status,
    couple: a.type === 'couple',
    patientId: a.patientId,
    coupleId: a.coupleId,
    name: a.patient?.name || a.couple?.name || (a.type === 'couple' ? 'Casal' : 'Sem paciente'),
    professional: a.professionalId === access.userId ? null : a.professional?.name || null,
    needsReview: Boolean(a.patientReview),
    canStart: clinician && a.professionalId === access.userId,
  })).sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));

  const waiting = list.filter((a) => WAITING.includes(a.status));
  // Confirmar: o próximo dia com consultas, para a sexta-feira já mostrar a segunda.
  const nextDay = waiting.find((a) => a.date > now)?.date;
  const tasks = [
    ['approval', list.filter((a) => a.status === 'pending_approval' && a.date >= now)],
    ['review', list.filter((a) => a.needsReview)],
    ['attendance', waiting.filter((a) => a.date < now && !a.needsReview)],
    ['confirm', waiting.filter((a) => a.date === nextDay && a.status !== 'confirmed')],
  ];
  return {
    schedule: list.filter((a) => a.date === now),
    tasks: tasks.filter(([, items]) => items.length).map(([kind, items]) => ({ kind, count: items.length, items: items.slice(0, SHOWN) })),
  };
}

/** Dinheiro do mês, com as mesmas contas da tela Financeiro. */
async function financeHome(access, now) {
  const where = tenant.accountWhere(access);
  if (!where) return { finance: null, tasks: [] };
  const rows = (await prisma.account.findMany({ where: { ...where, AND: [monthAccountsWhere(now.slice(0, 7))] } })).map(presentAccount);
  const receivable = rows.filter((a) => a.type === 'receivable');
  const income = accountTotals(receivable);
  const expenses = accountTotals(rows.filter((a) => a.type === 'payable'));
  const late = receivable.filter((a) => a.status === 'overdue').length;
  return {
    finance: { received: income.paid, pending: income.pending, overdue: income.overdue, expenses: expenses.total, expensesPaid: expenses.paid },
    tasks: late ? [{ kind: 'overdue', count: late, amount: income.overdue }] : [],
  };
}

/** Repasses a pagar deste mês e do anterior, que costuma ser fechado no começo do seguinte. */
async function payoutTasks(access, now) {
  if (!can(access, 'payout:manage') || !access.organizationId) return [];
  const month = now.slice(0, 7);
  const previous = addDays(`${month}-01`, -1).slice(0, 7);
  const summaries = await Promise.all([previous, month].map((m) => payoutSummary({ organizationId: access.organizationId, month: m })));
  return summaries
    .map((people, i) => {
      const due = people.filter((p) => p.toPay > 0);
      return { kind: 'payout', month: [previous, month][i], count: due.length, amount: due.reduce((sum, p) => sum + p.toPay, 0) };
    })
    .filter((task) => task.count);
}

/** Contas em aberto que vencem em até 7 dias, para quem cuida só do financeiro. */
async function dueAccounts(access, now) {
  const where = tenant.accountWhere(access);
  if (!where) return [];
  const rows = await prisma.account.findMany({
    where: { ...where, status: { in: ['pending', 'overdue'] }, dueDate: { lte: atMidnight(addDays(now, 7)) } },
    include: { patient: { select: { name: true } } },
    orderBy: { dueDate: 'asc' },
    take: 12,
  });
  return rows.map(presentAccount).map((a) => ({
    id: a.id, type: a.type, description: a.description, patient: a.patient?.name || null,
    dueDate: dayKey(a.dueDate), status: a.status, value: Number(a.value),
  }));
}

// GET /api/dashboard - o Início de cada papel
router.get('/', async (req, res) => {
  try {
    const { access } = req;
    const now = today();
    const patientWhere = tenant.patientWhere(access);
    const [agenda, money, payouts, patients, diary] = await Promise.all([
      agendaHome(access, now),
      financeHome(access, now),
      payoutTasks(access, now),
      patientWhere ? prisma.patient.count({ where: { ...patientWhere, status: 'active' } }) : 0,
      can(access, 'record:read')
        ? prisma.patientPortalMessage.count({ where: { professionalId: access.userId, sender: 'patient', readAt: null } })
        : 0,
    ]);
    res.json({
      date: now,
      patients,
      schedule: agenda.schedule,
      finance: money.finance,
      due: agenda.schedule ? null : await dueAccounts(access, now),
      tasks: [...agenda.tasks, ...(diary ? [{ kind: 'diary', count: diary }] : []), ...money.tasks, ...payouts],
    });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao montar o Início', details: err.message });
  }
});

module.exports = router;
