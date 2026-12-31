const express = require('express');

const { authMiddleware } = require('../middleware/auth');
const { loadAccess, requireScope } = require('../middleware/access');
const { hasPermission } = require('../permissions');
const { canAccessPatient, resolveProfessionalId } = require('../services/accessService');
const tenant = require('../tenant');
const { logAudit } = require('../services/auditService');
const {
  accountStatusWhere,
  accountTotals,
  monthRange,
  presentAccount,
  sessionBillingValue,
  syncAppointmentPaymentStatus,
  today,
} = require('../services/billingService');

const router = express.Router();
const prisma = require('../db');

router.use(authMiddleware);
router.use(loadAccess);

/**
 * Dono, secretária e financeiro veem as cobranças de toda a clínica;
 * psicólogo vê só as dele.
 */
function accountScopeWhere(context) {
  return tenant.accountWhere(context);
}

/** Filtro para ações que alteram cobranças (dar baixa, cobrar, editar). */
function manageWhere(context) {
  if (!hasPermission(context, 'finance:manage')) return null;
  return tenant.accountWhere(context);
}

// GET /api/accounts - list accounts (contas a pagar/receber) with rich filters
router.get('/', requireScope('private', 'clinic'), async (req, res) => {
  try {
    const { type, status, category, startDate, endDate, period, patientId, page = 1, limit = 200 } = req.query;
    const ownership = accountScopeWhere(req.access);
    if (!ownership) return res.status(403).json({ error: 'Sem permissão para este escopo' });
    const where = { ...ownership };

    if (type) where.type = type;
    const filters = [accountStatusWhere(status || (period === 'open' || period === 'overdue' ? period : ''))];
    if (category) where.category = category;
    if (patientId) where.patientId = patientId;

    // Period shortcuts: this_month, next_month, last_month, open, overdue, ou YYYY-MM
    if (period) {
      const offset = { last_month: -1, this_month: 0, next_month: 1 }[period];
      if (/^\d{4}-\d{1,2}$/.test(period)) where.dueDate = monthRange(period);
      else if (offset !== undefined) where.dueDate = monthRange(today(), offset);
    } else if (startDate || endDate) {
      where.dueDate = {};
      if (startDate) where.dueDate.gte = new Date(startDate);
      if (endDate) where.dueDate.lte = new Date(endDate);
    }
    where.AND = filters;

    const [data, total] = await Promise.all([
      prisma.account.findMany({
        where,
        orderBy: { dueDate: 'asc' },
        skip: (Number(page) - 1) * Number(limit),
        take: Number(limit),
        include: { patient: { select: { id: true, name: true, sessionValue: true, billingMode: true } } }
      }),
      prisma.account.count({ where })
    ]);

    res.json({ data: data.map(presentAccount), total });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao listar contas', details: err.message });
  }
});

// GET /api/accounts/summary - financial summary
router.get('/summary', requireScope('private', 'clinic'), async (req, res) => {
  try {
    const { month } = req.query;
    const ownership = accountScopeWhere(req.access);
    if (!ownership) return res.status(403).json({ error: 'Sem permissão para este escopo' });
    const accounts = await prisma.account.findMany({
      where: { ...ownership, dueDate: monthRange(month) },
      select: { type: true, value: true, status: true, dueDate: true },
    });
    const receivable = accountTotals(accounts.filter((a) => a.type === 'receivable'));
    const payable = accountTotals(accounts.filter((a) => a.type === 'payable'));

    res.json({
      totalReceivable: receivable.total,
      totalPayable: payable.total,
      receivedAmount: receivable.paid,
      paidAmount: payable.paid,
      pendingReceivable: receivable.pending,
      pendingPayable: payable.pending + payable.overdue,
      overdueReceivable: receivable.overdue,
      cashFlow: receivable.paid - payable.paid,
      balance: receivable.total - payable.total,
    });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao obter resumo financeiro', details: err.message });
  }
});

// GET /api/accounts/tab-summary - counts and totals for dashboard tabs
router.get('/tab-summary', requireScope('private', 'clinic'), async (req, res) => {
  try {
    const ownership = accountScopeWhere(req.access);
    if (!ownership) return res.status(403).json({ error: 'Sem permissão para este escopo' });
    const scopedReceivable = { ...ownership, type: 'receivable' };
    const filters = {
      this_month: { ...accountStatusWhere(), dueDate: monthRange(today()) },
      next_month: { ...accountStatusWhere(), dueDate: monthRange(today(), 1) },
      last_month: { ...accountStatusWhere(), dueDate: monthRange(today(), -1) },
      open: accountStatusWhere('open'),
      overdue: accountStatusWhere('overdue'),
      all: accountStatusWhere(),
    };
    const results = {};
    await Promise.all(Object.entries(filters).map(async ([key, filter]) => {
      const summary = await prisma.account.aggregate({
        where: { ...scopedReceivable, ...filter }, _count: { id: true }, _sum: { value: true },
      });
      results[key] = { count: summary._count.id, total: Number(summary._sum.value || 0) };
    }));

    res.json(results);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao calcular resumo das abas', details: err.message });
  }
});

// GET /api/accounts/patient/:patientId/financial - patient financial view
// Returns sessions attended + payments + balance (acumulado)
router.get('/patient/:patientId/financial', requireScope('private', 'clinic'), async (req, res) => {
  try {
    const { patientId } = req.params;
    const ownership = accountScopeWhere(req.access);
    if (!ownership) return res.status(403).json({ error: 'Sem permissão para ver o financeiro' });
    const allowedPatient = await canAccessPatient(req.access, patientId, 'patient:read');
    if (!allowedPatient) return res.status(404).json({ error: 'Paciente não encontrado' });

    const patient = await prisma.patient.findFirst({
      where: { id: patientId },
      select: {
        id: true, name: true, scope: true, professionalId: true,
        sessionValue: true, monthlyValue: true, billingMode: true,
      }
    });
    if (!patient) return res.status(404).json({ error: 'Paciente não encontrado' });

    // All attended sessions
    const sessionWhere = tenant.isOrgWide(req.access, 'finance')
      ? { ...tenant.orgFilter(req.access), patientId, attended: true }
      : { ...tenant.orgFilter(req.access), professionalId: req.access.userId, patientId, attended: true };
    const sessions = await prisma.appointment.findMany({
      where: sessionWhere,
      orderBy: { date: 'desc' },
      select: { id: true, date: true, time: true, duration: true, value: true, type: true, status: true, accountId: true }
    });

    // All accounts (receivable) for this patient
    const accounts = (await prisma.account.findMany({
      where: { ...ownership, patientId, type: 'receivable', ...accountStatusWhere() },
      orderBy: { dueDate: 'desc' },
    })).map(presentAccount);

    const sessionValueDefault = patient.sessionValue ? Number(patient.sessionValue) : 0;

    // Compute totals
    const totalSessions = sessions.length;
    const totalChargedSessions = patient.billingMode === 'monthly'
      ? (patient.monthlyValue ? Number(patient.monthlyValue) : 0)
      : sessions.reduce((sum, s) => sum + sessionBillingValue(s, patient), 0);

    const { total: totalCharged, paid: totalPaid, pending: totalPending, overdue: totalOverdue } = accountTotals(accounts);

    const sessionsWithBilling = sessions.map(({ accountId, ...s }) => ({
      ...s,
      value: sessionBillingValue(s, patient),
      billed: Boolean(accountId),
    }));

    const unbilledTotal = sessionsWithBilling.filter(s => !s.billed)
      .reduce((sum, s) => sum + Number(s.value || 0), 0);

    res.json({
      patient: {
        id: patient.id, name: patient.name,
        sessionValue: sessionValueDefault,
        monthlyValue: patient.monthlyValue ? Number(patient.monthlyValue) : null,
        billingMode: patient.billingMode,
      },
      stats: {
        totalSessions,
        totalChargedSessions,
        totalCharged,
        totalPaid,
        totalPending,
        totalOverdue,
        unbilledTotal,
        unbilledCount: sessionsWithBilling.filter(s => !s.billed).length,
        balance: totalPending + totalOverdue, // saldo a pagar
      },
      sessions: sessionsWithBilling,
      accounts: accounts.map(a => ({
        id: a.id,
        description: a.description,
        value: Number(a.value),
        dueDate: a.dueDate,
        paidAt: a.paidAt,
        status: a.status,
        paymentMethod: a.paymentMethod,
        notes: a.notes,
      })),
    });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao buscar financeiro do paciente', details: err.message });
  }
});

// POST /api/accounts/bulk-pay - mark multiple accounts as paid
router.post('/bulk-pay', async (req, res) => {
  try {
    const { ids, paymentMethod, paidAt } = req.body;
    if (!Array.isArray(ids) || !ids.length) {
      return res.status(400).json({ error: 'IDs são obrigatórios' });
    }
    const scopeWhere = manageWhere(req.access);
    if (!scopeWhere) return res.status(403).json({ error: 'Sem permissão para esta ação' });
    const accessible = await prisma.account.findMany({
      where: { id: { in: ids }, ...scopeWhere, ...accountStatusWhere('open') },
      select: { id: true },
    });
    if (!accessible.length) return res.status(404).json({ error: 'Nenhuma conta em aberto foi encontrada' });
    const date = paidAt ? new Date(paidAt) : new Date();
    const accessibleIds = accessible.map((a) => a.id);
    const result = await prisma.account.updateMany({
      where: { id: { in: accessibleIds } },
      data: { status: 'paid', paidAt: date, ...(paymentMethod ? { paymentMethod } : {}) }
    });
    await syncAppointmentPaymentStatus(accessibleIds, true);
    await logAudit(req, 'account.bulk_paid', 'Account', null, { count: result.count });
    res.json({ message: 'Pagamentos registrados', count: result.count });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao dar baixa nos pagamentos', details: err.message });
  }
});

// POST /api/accounts/bulk-charge - generate consolidated charge from multiple accounts
router.post('/bulk-charge', async (req, res) => {
  try {
    const { ids, dueDate, description } = req.body;
    if (!Array.isArray(ids) || !ids.length) {
      return res.status(400).json({ error: 'IDs são obrigatórios' });
    }

    const scopeWhere = manageWhere(req.access);
    if (!scopeWhere) return res.status(403).json({ error: 'Sem permissão para esta ação' });
    const accounts = await prisma.account.findMany({
      where: { id: { in: ids }, ...scopeWhere, type: 'receivable' },
      include: { patient: { select: { id: true, name: true, phone: true, email: true } } }
    });
    if (!accounts.length) return res.status(404).json({ error: 'Contas não encontradas' });

    // Group by patient
    const byPatient = {};
    accounts.forEach(a => {
      const pid = a.patientId || 'no-patient';
      if (!byPatient[pid]) byPatient[pid] = { patient: a.patient, items: [], total: 0 };
      byPatient[pid].items.push({
        id: a.id,
        description: a.description,
        value: Number(a.value),
        dueDate: a.dueDate,
      });
      byPatient[pid].total += Number(a.value);
    });

    const charges = Object.values(byPatient).map(group => ({
      patient: group.patient,
      items: group.items,
      total: group.total,
      dueDate: dueDate || new Date(),
      description: description || `Cobrança consolidada - ${group.items.length} item(s)`,
    }));

    res.json({ charges, totalAmount: charges.reduce((s, c) => s + c.total, 0) });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao gerar cobrança consolidada', details: err.message });
  }
});

// POST /api/accounts
router.post('/', requireScope('private', 'clinic'), async (req, res) => {
  try {
    const { type, description, value, dueDate, category, patientId, paymentMethod, notes, recurrence } = req.body;
    if (!type || !description || !value || !dueDate) {
      return res.status(400).json({ error: 'Tipo, descrição, valor e vencimento são obrigatórios' });
    }
    if (!manageWhere(req.access)) {
      return res.status(403).json({ error: 'Sem permissão para lançar contas' });
    }
    // A cobrança fica no nome do psicólogo do paciente (ou de quem lança, se for psicólogo).
    let professionalId = null;
    if (patientId) {
      const patient = await canAccessPatient(req.access, patientId, 'patient:read');
      if (!patient) return res.status(404).json({ error: 'Paciente não encontrado nesta clínica' });
      professionalId = patient.professionalId;
    }
    const requestedPro = req.body?.professionalId || req.body?.professional_id;
    if (requestedPro) {
      professionalId = await resolveProfessionalId(req.access, requestedPro, 'finance:manage');
      if (!professionalId) return res.status(403).json({ error: 'Profissional fora da organização ou sem permissão' });
    }
    if (!professionalId) professionalId = req.access.userId;
    if (!tenant.isOrgWide(req.access, 'finance') && professionalId !== req.access.userId) {
      return res.status(403).json({ error: 'Você só pode lançar contas próprias' });
    }

    const account = await prisma.account.create({
      data: {
        professionalId,
        organizationId: req.access.organizationId,
        scope: req.access.organizationId ? 'clinic' : 'private',
        type,
        description,
        value: parseFloat(value),
        dueDate: new Date(dueDate),
        category,
        patientId,
        paymentMethod,
        notes,
        recurrence
      },
      include: { patient: { select: { id: true, name: true } } }
    });

    res.status(201).json(account);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao criar conta', details: err.message });
  }
});

// PUT /api/accounts/:id
router.put('/:id', async (req, res) => {
  try {
    const existing = await prisma.account.findFirst({ where: { id: req.params.id } });
    if (!existing || !tenant.canManageAccount(req.access, existing)) {
      return res.status(404).json({ error: 'Conta não encontrada' });
    }

    const data = {};
    const { description, value, dueDate, status, category, paymentMethod, notes, paidAt } = req.body;
    if (description !== undefined) data.description = description;
    if (value !== undefined) data.value = parseFloat(value);
    if (dueDate !== undefined) data.dueDate = new Date(dueDate);
    // "Vencida" é calculada pelo vencimento, não gravada.
    if (status !== undefined) data.status = status === 'overdue' ? 'pending' : status;
    if (category !== undefined) data.category = category;
    if (paymentMethod !== undefined) data.paymentMethod = paymentMethod;
    if (notes !== undefined) data.notes = notes;
    if (paidAt !== undefined) data.paidAt = paidAt ? new Date(paidAt) : null;
    if (data.status === 'paid' && !data.paidAt) data.paidAt = existing.paidAt || new Date();
    if (data.status && data.status !== 'paid') data.paidAt = null;

    const account = await prisma.account.update({
      where: { id: req.params.id },
      data,
      include: { patient: { select: { id: true, name: true } } }
    });
    if (status !== undefined) await syncAppointmentPaymentStatus(account.id, account.status === 'paid');
    await logAudit(req, 'account.updated', 'Account', account.id, { scope: account.scope, status: account.status });

    res.json(presentAccount(account));
  } catch (err) {
    res.status(500).json({ error: 'Erro ao atualizar conta', details: err.message });
  }
});

// DELETE /api/accounts/:id
router.delete('/:id', async (req, res) => {
  try {
    const existing = await prisma.account.findFirst({ where: { id: req.params.id } });
    if (!existing || !tenant.canManageAccount(req.access, existing)) {
      return res.status(404).json({ error: 'Conta não encontrada' });
    }
    await syncAppointmentPaymentStatus(existing.id, false);
    // Mensalidade fica como cancelada: se fosse apagada, o sistema a criaria de novo.
    if (existing.referenceMonth) await prisma.account.update({ where: { id: existing.id }, data: { status: 'cancelled', paidAt: null } });
    else await prisma.account.delete({ where: { id: existing.id } });
    await logAudit(req, 'account.deleted', 'Account', existing.id, { scope: existing.scope });
    res.json({ message: 'Conta removida' });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao remover conta' });
  }
});

module.exports = router;
