const express = require('express');
const { authMiddleware } = require('../middleware/auth');
const { loadAccess, requireCapability } = require('../middleware/access');
const tenant = require('../tenant');
const { accountStatus, today } = require('../services/billingService');

const router = express.Router();
const prisma = require('../db');

router.use(authMiddleware);
router.use(loadAccess, requireCapability('report:read'));

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MISSED = ['missed', 'missed_charged', 'missed_free'];
const WAITING = ['scheduled', 'confirmed', 'pending'];
const MAX_DAYS = 731;
const utc = (day) => new Date(`${day}T00:00:00.000Z`);
/** Meia-noite de Brasília, para as datas que têm hora. */
const midnight = (day, plus = 0) => new Date(utc(day).getTime() + plus * 86400000 + 3 * 3600000);
const dateKey = (date) => new Date(date).toISOString().slice(0, 10);
const brasiliaKey = (date) => dateKey(new Date(date).getTime() - 3 * 3600000);
const sum = (list) => Math.round(list.reduce((total, a) => total + Number(a.value), 0) * 100) / 100;

/** Conta paga no período. Sem data de pagamento, vale o vencimento, como no Financeiro. */
const paidBetween = (from, to) => ({
  status: 'paid',
  OR: [{ paidAt: { gte: midnight(from), lt: midnight(to, 1) } }, { paidAt: null, dueDate: { gte: utc(from), lte: utc(to) } }],
});

/** Presença: das sessões com resultado registrado, quantas aconteceram. Sem nenhuma, não há taxa. */
function sessionTotals(list, now) {
  const count = (fn) => list.filter(fn).length;
  const done = count((a) => a.status === 'completed');
  const missed = count((a) => MISSED.includes(a.status));
  return {
    done,
    missed,
    cancelled: count((a) => a.status === 'cancelled'),
    unmarked: count((a) => WAITING.includes(a.status) && dateKey(a.date) < now),
    upcoming: count((a) => WAITING.includes(a.status) && dateKey(a.date) >= now),
    attendance: done + missed ? Math.round((done / (done + missed)) * 100) : null,
  };
}

// GET /api/relatorios?from=AAAA-MM-DD&to=AAAA-MM-DD
// Dono e financeiro: a clínica. Psicólogo: só o dele.
router.get('/', async (req, res) => {
  try {
    const { access } = req;
    const { from, to } = req.query;
    if (!DAY.test(from || '') || !DAY.test(to || '') || Number.isNaN(utc(from).getTime()) || Number.isNaN(utc(to).getTime()) || from > to) {
      return res.status(400).json({ error: 'Informe um período válido' });
    }
    if ((utc(to) - utc(from)) / 86400000 > MAX_DAYS) return res.status(400).json({ error: 'Escolha um período de até dois anos' });

    const now = today();
    const clinic = tenant.isOrgWide(access, 'finance');
    const money = tenant.accountWhere(access);
    const agenda = tenant.appointmentWhere(access, clinic ? 'all' : access.userId);
    const own = clinic ? { organizationId: access.organizationId } : { ...tenant.orgFilter(access), professionalId: access.userId };
    const sessionsIn = (start, end) => ({ AND: [agenda, { type: { not: 'blocked' }, date: { gte: utc(start), lte: utc(end) } }] });

    // Os gráficos mostram sempre os 12 meses até o mês atual.
    const months = Array.from({ length: 12 }, (_, i) => dateKey(Date.UTC(Number(now.slice(0, 4)), Number(now.slice(5, 7)) - 12 + i, 1)).slice(0, 7));
    const first = `${months[0]}-01`;
    const last = dateKey(Date.UTC(Number(now.slice(0, 4)), Number(now.slice(5, 7)), 0));

    const [sessions, paid, open, yearSessions, yearPaid, active, created, team] = await Promise.all([
      prisma.appointment.findMany({ where: sessionsIn(from, to), select: { status: true, date: true, professionalId: true } }),
      prisma.account.findMany({ where: { AND: [money, paidBetween(from, to)] }, select: { type: true, value: true, paymentMethod: true, professionalId: true } }),
      prisma.account.findMany({
        where: { AND: [money, { status: { in: ['pending', 'overdue'] }, dueDate: { gte: utc(from), lte: utc(to) } }] },
        select: { type: true, value: true, status: true, dueDate: true },
      }),
      prisma.appointment.findMany({ where: { AND: [sessionsIn(first, last), { status: 'completed' }] }, select: { date: true } }),
      prisma.account.findMany({ where: { AND: [money, { type: 'receivable' }, paidBetween(first, last)] }, select: { value: true, paidAt: true, dueDate: true } }),
      prisma.patient.count({ where: { ...own, status: 'active' } }),
      prisma.patient.count({ where: { ...own, createdAt: { gte: midnight(from), lt: midnight(to, 1) } } }),
      clinic ? prisma.user.findMany({ where: { organizationId: access.organizationId, role: { not: 'patient' } }, select: { id: true, name: true }, orderBy: { name: 'asc' } }) : [],
    ]);

    const income = paid.filter((a) => a.type === 'receivable');
    const receivable = open.filter((a) => a.type === 'receivable');
    const methods = [...new Set(income.map((a) => a.paymentMethod || null))];
    const people = team.map((person) => ({
      id: person.id,
      name: person.name,
      ...sessionTotals(sessions.filter((a) => a.professionalId === person.id), now),
      received: sum(income.filter((a) => a.professionalId === person.id)),
    }));

    res.json({
      clinic,
      money: {
        received: sum(income),
        expenses: sum(paid.filter((a) => a.type === 'payable')),
        pending: sum(receivable.filter((a) => accountStatus(a) === 'pending')),
        overdue: sum(receivable.filter((a) => accountStatus(a) === 'overdue')),
      },
      sessions: sessionTotals(sessions, now),
      patients: { active, created },
      methods: methods.map((method) => ({ method, value: sum(income.filter((a) => (a.paymentMethod || null) === method)) })).sort((a, b) => b.value - a.value),
      months: months.map((month) => ({
        month,
        received: sum(yearPaid.filter((a) => (a.paidAt ? brasiliaKey(a.paidAt) : dateKey(a.dueDate)).startsWith(month))),
        sessions: yearSessions.filter((a) => dateKey(a.date).startsWith(month)).length,
      })),
      people: people.filter((p) => p.done || p.missed || p.cancelled || p.unmarked || p.upcoming || p.received),
    });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao montar o relatório', details: err.message });
  }
});

module.exports = router;
