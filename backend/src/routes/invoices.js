const express = require('express');

const { authMiddleware } = require('../middleware/auth');
const { loadAccess, requireScope } = require('../middleware/access');
const { hasPermission } = require('../permissions');
const tenant = require('../tenant');
const {
  accountStatusWhere,
  accountTotals,
  monthRange,
  presentAccount,
  sessionBillingValue,
  sessionCharge,
  today,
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

    if (unbilledOnly === 'true') where.accountId = null;

    const sessions = await prisma.appointment.findMany({
      where,
      include: { patient: { select: { id: true, name: true, sessionValue: true, billingMode: true } } },
      orderBy: { date: 'asc' }
    });

    res.json(sessions);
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

    const billableSessions = sessions.filter((s) => !s.accountId);
    if (!billableSessions.length) {
      return res.status(409).json({ error: 'Todas as sessões selecionadas já possuem cobrança' });
    }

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
      },
      include: { patient: { select: { id: true, name: true } } }
    });
    const linked = await prisma.appointment.updateMany({
      where: { id: { in: billableSessions.map((s) => s.id) }, accountId: null }, data: { accountId: account.id, paymentStatus: 'pending' },
    });
    if (linked.count !== billableSessions.length) {
      await prisma.account.delete({ where: { id: account.id } });
      return res.status(409).json({ error: 'Uma das sessões acabou de ser cobrada. Atualize a página e tente de novo.' });
    }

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
    const period = monthRange(month);
    const reportMonth = month || today().slice(0, 7);

    // Current month accounts
    const accounts = await prisma.account.findMany({
      where: { ...privateOwner, ...accountStatusWhere(), dueDate: period },
      include: { patient: { select: { id: true, name: true } } }
    });

    // Future months (next 3 months)
    const futureAccounts = await prisma.account.findMany({
      where: { ...privateOwner, ...accountStatusWhere(), dueDate: { gte: monthRange(month, 1).gte, lte: monthRange(month, 3).lte } }
    });

    // Sessions this month (attended)
    const sessions = await prisma.appointment.findMany({
      where: {
        ...privateOwner,
        date: period,
        attended: true,
        status: 'completed'
      },
      include: {
        patient: { select: { id: true, name: true, sessionValue: true, monthlyValue: true, billingMode: true } },
        couple: { include: { patient1: { select: { name: true, sessionValue: true } }, patient2: { select: { name: true } } } },
      }
    });

    // Pacientes mensais contam o valor mensal uma vez; por sessão, soma as sessões.
    const monthlyPatients = {};
    sessions.forEach(s => {
      const key = s.patientId || s.coupleId;
      const charge = sessionCharge(s);
      if (!key || !charge) return;
      if (!monthlyPatients[key]) {
        monthlyPatients[key] = {
          patientId: charge.patientId,
          patientName: charge.name,
          billingMode: s.patient?.billingMode || 'per_session',
          sessions: [],
          totalValue: 0
        };
      }
      const val = charge.value;
      monthlyPatients[key].sessions.push({
        id: s.id, date: s.date, value: val, duration: s.duration, type: s.type
      });
      if (s.patient?.billingMode !== 'monthly') monthlyPatients[key].totalValue += val;
    });
    Object.values(monthlyPatients).forEach((group) => {
      if (group.billingMode === 'monthly') {
        const patient = sessions.find((s) => s.patientId === group.patientId)?.patient;
        group.totalValue = patient?.monthlyValue ? Number(patient.monthlyValue) : 0;
      }
    });

    const revenue = accountTotals(accounts.filter(a => a.type === 'receivable'));
    const expenses = accountTotals(accounts.filter(a => a.type === 'payable'));
    const futureRevenue = futureAccounts.filter(a => a.type === 'receivable').reduce((s, a) => s + Number(a.value), 0);

    res.json({
      month: reportMonth,
      revenue: { received: revenue.paid, pending: revenue.pending, overdue: revenue.overdue, total: revenue.total },
      expenses: { total: expenses.total, paid: expenses.paid, pending: expenses.total - expenses.paid },
      cashFlow: revenue.paid - expenses.paid,
      futureRevenue,
      sessionCount: sessions.length,
      patientBreakdown: Object.values(monthlyPatients),
      accounts: accounts.map(presentAccount).map(a => ({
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
