const express = require('express');

const { authMiddleware } = require('../middleware/auth');
const { loadAccess, requireScope } = require('../middleware/access');
const { hasPermission } = require('../permissions');
const tenant = require('../tenant');
const {
  appointmentIdsFromNotes,
  sessionIdsFromNotes,
  sessionBillingValue,
} = require('../services/billingService');

const router = express.Router();
const prisma = require('../db');

router.use(authMiddleware);
router.use(loadAccess);

/** Sessões que entram no faturamento: toda a clínica (dono, secretária, financeiro) ou só as do psicólogo. */
function sessionOwnership(context) {
  if (!hasPermission(context, 'finance:read')) return null;
  return tenant.isOrgWide(context, 'finance')
    ? tenant.orgFilter(context)
    : { ...tenant.orgFilter(context), professionalId: context.userId };
}

// GET /api/invoices/patient-sessions/:patientId - get attended sessions for a patient in a period
router.get('/patient-sessions/:patientId', requireScope('private', 'clinic'), async (req, res) => {
  try {
    const { startDate, endDate, unbilledOnly } = req.query;
    const ownership = sessionOwnership(req.access);
    if (!ownership) return res.status(403).json({ error: 'Sem permissão para ver o financeiro' });
    const where = {
      ...ownership,
      patientId: req.params.patientId,
      attended: true,
      status: 'completed',
    };

    if (startDate || endDate) {
      where.date = {};
      if (startDate) where.date.gte = new Date(startDate);
      if (endDate) where.date.lte = new Date(endDate);
    }

    // If unbilledOnly, exclude sessions that already have a linked account with invoiceRef
    const sessions = await prisma.appointment.findMany({
      where,
      include: { patient: { select: { id: true, name: true, sessionValue: true, billingMode: true } } },
      orderBy: { date: 'asc' }
    });

    // If unbilledOnly, filter out sessions that have an account referencing them
    let result = sessions;
    if (unbilledOnly === 'true') {
      const accountNotes = await prisma.account.findMany({
        where: { ...tenant.accountWhere(req.access), patientId: req.params.patientId },
        select: { notes: true }
      });
      const billedSessionIds = new Set();
      accountNotes.forEach(a => {
        appointmentIdsFromNotes(a.notes).forEach(id => billedSessionIds.add(id));
        sessionIdsFromNotes(a.notes).forEach(id => billedSessionIds.add(id));
      });
      result = sessions.filter(s => !billedSessionIds.has(s.id));
    }

    res.json(result);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao buscar sessões', details: err.message });
  }
});

// POST /api/invoices/generate - group sessions into an invoice (account receivable)
router.post('/generate', requireScope('private', 'clinic'), async (req, res) => {
  try {
    const { patientId, sessionIds, description, dueDate, paymentMethod } = req.body;
    if (!patientId || !sessionIds || !sessionIds.length) {
      return res.status(400).json({ error: 'patientId e sessionIds são obrigatórios' });
    }
    const ownership = sessionOwnership(req.access);
    if (!ownership || !hasPermission(req.access, 'finance:manage')) {
      return res.status(403).json({ error: 'Sem permissão para esta ação' });
    }

    const sessions = await prisma.appointment.findMany({
      where: { ...ownership, id: { in: sessionIds }, patientId },
      include: { patient: { select: { name: true, sessionValue: true, billingMode: true } } },
      orderBy: { date: 'asc' }
    });

    if (!sessions.length) return res.status(404).json({ error: 'Nenhuma sessão encontrada' });

    const existingAccounts = await prisma.account.findMany({
      where: { ...tenant.accountWhere(req.access), patientId, type: 'receivable' },
      select: { notes: true },
    });
    const alreadyBilled = new Set();
    existingAccounts.forEach(account => {
      appointmentIdsFromNotes(account.notes).forEach(id => alreadyBilled.add(id));
      sessionIdsFromNotes(account.notes).forEach(id => alreadyBilled.add(id));
    });
    const newSessionIds = sessionIds.filter(id => !alreadyBilled.has(id));
    if (!newSessionIds.length) {
      return res.status(409).json({ error: 'Todas as sessões selecionadas já possuem cobrança' });
    }
    const billableSessions = sessions.filter(s => newSessionIds.includes(s.id));

    const totalValue = billableSessions.reduce((sum, s) => {
      return sum + sessionBillingValue(s, s.patient);
    }, 0);
    if (!totalValue || totalValue <= 0) {
      return res.status(400).json({ error: 'As sessões selecionadas não possuem valor de cobrança' });
    }

    const account = await prisma.account.create({
      data: {
        professionalId: billableSessions[0].professionalId,
        organizationId: req.access.organizationId,
        scope: req.access.organizationId ? 'clinic' : 'private',
        type: 'receivable',
        description: description || `Fatura - ${billableSessions[0].patient?.name} (${billableSessions.length} sessões)`,
        value: totalValue,
        dueDate: dueDate ? new Date(dueDate) : new Date(),
        category: 'Consulta',
        patientId,
        paymentMethod: paymentMethod || null,
        status: 'pending',
        notes: `session_ids:${billableSessions.map(s => s.id).join(',')}`
      },
      include: { patient: { select: { id: true, name: true } } }
    });

    res.status(201).json({
      account,
      sessions: billableSessions.map(s => ({
        id: s.id,
        date: s.date,
        type: s.type,
        value: sessionBillingValue(s, s.patient),
        duration: s.duration
      })),
      totalValue
    });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao gerar fatura', details: err.message });
  }
});

// GET /api/invoices/monthly-report - monthly revenue, future revenue, expenses
router.get('/monthly-report', requireScope('private', 'clinic'), async (req, res) => {
  try {
    const { month } = req.query; // YYYY-MM
    const privateOwner = sessionOwnership(req.access);
    if (!privateOwner) return res.status(403).json({ error: 'Sem permissão para ver o financeiro' });
    const now = new Date();
    const year = month ? parseInt(month.split('-')[0]) : now.getFullYear();
    const mon = month ? parseInt(month.split('-')[1]) - 1 : now.getMonth();
    const start = new Date(year, mon, 1);
    const end = new Date(year, mon + 1, 0, 23, 59, 59);

    // Current month accounts
    const accounts = await prisma.account.findMany({
      where: { ...privateOwner, dueDate: { gte: start, lte: end } },
      include: { patient: { select: { id: true, name: true } } }
    });

    // Future months (next 3 months)
    const futureStart = new Date(year, mon + 1, 1);
    const futureEnd = new Date(year, mon + 4, 0);
    const futureAccounts = await prisma.account.findMany({
      where: { ...privateOwner, dueDate: { gte: futureStart, lte: futureEnd } }
    });

    // Sessions this month (attended)
    const sessions = await prisma.appointment.findMany({
      where: {
        ...privateOwner,
        date: { gte: start, lte: end },
        attended: true,
        status: 'completed'
      },
      include: { patient: { select: { id: true, name: true, sessionValue: true, monthlyValue: true, billingMode: true } } }
    });

    // Pacientes mensais contam o valor mensal uma vez; por sessão, soma as sessões.
    const monthlyPatients = {};
    sessions.forEach(s => {
      if (!s.patientId) return;
      if (!monthlyPatients[s.patientId]) {
        monthlyPatients[s.patientId] = {
          patientId: s.patientId,
          patientName: s.patient?.name || 'Sem nome',
          billingMode: s.patient?.billingMode || 'per_session',
          sessions: [],
          totalValue: 0
        };
      }
      const val = sessionBillingValue(s, s.patient);
      monthlyPatients[s.patientId].sessions.push({
        id: s.id, date: s.date, value: val, duration: s.duration, type: s.type
      });
      if (s.patient?.billingMode !== 'monthly') monthlyPatients[s.patientId].totalValue += val;
    });
    Object.values(monthlyPatients).forEach((group) => {
      if (group.billingMode === 'monthly') {
        const patient = sessions.find((s) => s.patientId === group.patientId)?.patient;
        group.totalValue = patient?.monthlyValue ? Number(patient.monthlyValue) : 0;
      }
    });

    const receivables = accounts.filter(a => a.type === 'receivable');
    const payables = accounts.filter(a => a.type === 'payable');

    const revenueReceived = receivables.filter(a => a.status === 'paid').reduce((s, a) => s + Number(a.value), 0);
    const revenuePending = receivables.filter(a => a.status === 'pending').reduce((s, a) => s + Number(a.value), 0);
    const revenueOverdue = receivables.filter(a => a.status === 'overdue').reduce((s, a) => s + Number(a.value), 0);
    const totalExpenses = payables.reduce((s, a) => s + Number(a.value), 0);
    const expensesPaid = payables.filter(a => a.status === 'paid').reduce((s, a) => s + Number(a.value), 0);
    const futureRevenue = futureAccounts.filter(a => a.type === 'receivable').reduce((s, a) => s + Number(a.value), 0);

    res.json({
      month: `${year}-${String(mon + 1).padStart(2, '0')}`,
      revenue: {
        received: revenueReceived,
        pending: revenuePending,
        overdue: revenueOverdue,
        total: revenueReceived + revenuePending + revenueOverdue
      },
      expenses: {
        total: totalExpenses,
        paid: expensesPaid,
        pending: totalExpenses - expensesPaid
      },
      cashFlow: revenueReceived - expensesPaid,
      futureRevenue,
      sessionCount: sessions.length,
      patientBreakdown: Object.values(monthlyPatients),
      accounts: accounts.map(a => ({
        id: a.id, type: a.type, description: a.description, value: Number(a.value),
        dueDate: a.dueDate, status: a.status, category: a.category,
        patientName: a.patient?.name, paymentMethod: a.paymentMethod
      }))
    });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao gerar relatório mensal', details: err.message });
  }
});

module.exports = router;
