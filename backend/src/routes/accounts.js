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
  monthAccountsWhere,
  monthRange,
  presentAccount,
  sessionBillingValue,
  syncAppointmentPaymentStatus,
  today,
} = require('../services/billingService');

const { GleegoError, dayKey, phoneKey } = require('../services/gleegoService');
const { chargeVars, loadMessageClinic, nextSendAt, validateText } = require('../services/messageService');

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

// GET /api/accounts/month?month=AAAA-MM - tudo o que a tela Financeiro mostra no mês
router.get('/month', requireScope('private', 'clinic'), async (req, res) => {
  try {
    const month = req.query.month || today().slice(0, 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return res.status(400).json({ error: 'Mês inválido' });
    const ownership = accountScopeWhere(req.access);
    if (!ownership) return res.status(403).json({ error: 'Sem permissão para ver o financeiro' });

    const [rows, attended] = await Promise.all([
      prisma.account.findMany({
        where: { ...ownership, AND: [monthAccountsWhere(month)] },
        include: {
          patient: { select: { id: true, name: true } },
          appointments: { select: { id: true, date: true, time: true, attended: true }, orderBy: { date: 'asc' } },
        },
        orderBy: { dueDate: 'asc' },
      }),
      // Sessões feitas que ainda não viraram cobrança.
      prisma.appointment.findMany({
        where: { ...ownership, attended: true, status: 'completed', accountId: null, patientReview: null, date: monthRange(month), patientId: { not: null } },
        select: { id: true, patientId: true, date: true, time: true, value: true, patient: { select: { id: true, name: true, billingMode: true, sessionValue: true } } },
        orderBy: { date: 'asc' },
      }),
    ]);

    const accounts = rows.map((row) => ({ ...presentAccount(row), value: Number(row.value) }));
    const receivable = accounts.filter((a) => a.type === 'receivable');
    const expenses = accounts.filter((a) => a.type === 'payable');
    const patients = new Map();
    const groupOf = (patient) => {
      const key = patient?.id || 'none';
      if (!patients.has(key)) {
        patients.set(key, { patientId: patient?.id || null, name: patient?.name || 'Sem paciente', sessions: 0, unbilled: [], accounts: [] });
      }
      return patients.get(key);
    };
    for (const { patient, appointments, ...account } of receivable) {
      const group = groupOf(patient);
      group.accounts.push({ ...account, sessions: appointments });
      group.sessions += appointments.length;
    }
    for (const { patient, patientId, ...session } of attended) {
      if (patient.billingMode === 'monthly') continue;
      const group = groupOf(patient);
      group.unbilled.push({ ...session, value: sessionBillingValue(session, patient) });
      group.sessions += 1;
    }

    const income = accountTotals(receivable);
    const outcome = accountTotals(expenses);
    res.json({
      month,
      totals: {
        received: income.paid, pending: income.pending, overdue: income.overdue,
        expenses: outcome.total, expensesPaid: outcome.paid,
      },
      patients: [...patients.values()]
        .map((group) => {
          const { total, paid, pending, overdue } = accountTotals(group.accounts);
          return { ...group, total, paid, pending, overdue };
        })
        .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
      expenses: expenses.map(({ patient, appointments, ...account }) => account),
    });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao abrir o financeiro do mês', details: err.message });
  }
});

/**
 * O que cobrar do paciente agora: tudo o que venceu ou, se nada venceu, o próximo
 * vencimento. Sai do mesmo recorte de contas que a pessoa pode gerenciar.
 */
async function chargeFor(req) {
  const where = manageWhere(req.access);
  if (!where) throw new GleegoError(403, 'PERMISSAO', 'Sem permissão para cobrar');
  if (!req.access.organizationId) throw new GleegoError(400, 'CLINICA', 'Usuário sem clínica vinculada');
  const { patientId } = req.params;
  const open = /^[0-9a-f-]{36}$/i.test(patientId) ? await prisma.account.findMany({
    where: { ...where, organizationId: req.access.organizationId, type: 'receivable', patientId, ...accountStatusWhere('open') },
    orderBy: { dueDate: 'asc' },
    include: { patient: { select: { id: true, name: true, phone: true, messagesOptOut: true } } },
  }) : [];
  if (!open.length) throw new GleegoError(404, 'COBRANCA', 'Este paciente não tem cobrança em aberto');
  const [{ patient }] = open;
  const day = today();
  const overdue = open.filter((a) => dayKey(a.dueDate) < day);
  const accounts = overdue.length ? overdue : open.filter((a) => dayKey(a.dueDate) === dayKey(open[0].dueDate));
  const value = accounts.reduce((sum, a) => sum + Number(a.value), 0);
  const clinic = await loadMessageClinic(prisma, req.access.organizationId);
  const problem = !clinic.sender ? 'O dono da clínica precisa escolher o agente que envia, em Mensagens de WhatsApp.'
    : patient.messagesOptOut ? 'Este paciente pediu para não receber mensagens.'
      : !phoneKey(patient.phone) ? 'Paciente sem telefone com DDD no cadastro.' : null;
  const variables = chargeVars(patient, { value, dueDay: dayKey(accounts[0].dueDate) }, clinic);
  return { patient, accounts, value, clinic, problem, variables, late: overdue.length > 0 };
}

function chargeText({ accounts, variables: v, late }) {
  const several = new Set(accounts.map((a) => dayKey(a.dueDate))).size > 1;
  const due = several ? `, referente a ${accounts.length} cobranças vencidas desde ${v.vencimento}`
    : late ? `, que venceu em ${v.vencimento}` : `, com vencimento em ${v.vencimento}`;
  return `Olá, ${v.primeiro_nome}! Aqui é da ${v.clinica}. Está em aberto o valor de ${v.valor}${due}.${v.pix ? ` Você pode pagar pelo Pix: ${v.pix}.` : ''} Se já pagou, desconsidere e nos envie o comprovante.`;
}

const chargeRoute = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err instanceof GleegoError) return res.status(err.status).json({ error: err.message });
    console.error('Cobrança pelo WhatsApp:', err);
    return res.status(500).json({ error: 'Erro na cobrança pelo WhatsApp' });
  }
};

// GET /api/accounts/patient/:patientId/cobranca - prévia da cobrança pelo WhatsApp
router.get('/patient/:patientId/cobranca', chargeRoute(async (req, res) => {
  const charge = await chargeFor(req);
  const last = await prisma.outboundMessage.findFirst({
    where: { organizationId: req.access.organizationId, patientId: charge.patient.id, kind: 'charge', status: 'sent' }, orderBy: { sentAt: 'desc' },
  });
  res.json({
    value: charge.value, count: charge.accounts.length, phone: charge.patient.phone, problem: charge.problem,
    text: chargeText(charge), lastSentAt: last?.sentAt || null,
  });
}));

// POST /api/accounts/patient/:patientId/cobranca - envia a cobrança pelo WhatsApp
router.post('/patient/:patientId/cobranca', chargeRoute(async (req, res) => {
  const { patient, clinic, problem, variables, value } = await chargeFor(req);
  if (problem) throw new GleegoError(400, 'ENVIO', problem);
  const body = validateText(req.body?.text, []);
  const { organizationId, userId } = req.access;
  const message = await prisma.$transaction(async (tx) => {
    // Dois cliques ao mesmo tempo não cobram duas vezes.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`cobranca:${patient.id}`}))`;
    const waiting = await tx.outboundMessage.findFirst({
      where: { organizationId, patientId: patient.id, kind: 'charge', status: { in: ['scheduled', 'sending'] } }, select: { id: true },
    });
    if (waiting) throw new GleegoError(409, 'REPETIDA', 'Já há uma cobrança para este paciente saindo pelo WhatsApp');
    return tx.outboundMessage.create({
      data: { organizationId, patientId: patient.id, kind: 'charge', body, variables, sendAt: nextSendAt(clinic.timezone), createdBy: userId },
    });
  });
  await logAudit(req, 'mensagens.cobranca_enviada', 'OutboundMessage', message.id, { patientId: patient.id, valor: value });
  res.status(201).json({ id: message.id, sendAt: message.sendAt });
}));

/** Quem acabou de pagar não recebe a cobrança que ainda não saiu. Falhar aqui não desfaz o pagamento. */
async function cancelWaitingCharges(accounts) {
  const patientIds = [...new Set(accounts.map((a) => a.patientId).filter(Boolean))];
  if (!patientIds.length) return;
  await prisma.outboundMessage.updateMany({
    where: { patientId: { in: patientIds }, organizationId: { in: [...new Set(accounts.map((a) => a.organizationId).filter(Boolean))] }, kind: 'charge', status: 'scheduled' },
    data: { status: 'cancelled' },
  }).catch((err) => console.error('Cancelar cobrança pelo WhatsApp:', err));
}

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
      select: { id: true, patientId: true, organizationId: true },
    });
    if (!accessible.length) return res.status(404).json({ error: 'Nenhuma conta em aberto foi encontrada' });
    const date = paidAt ? new Date(paidAt) : new Date();
    const accessibleIds = accessible.map((a) => a.id);
    const result = await prisma.account.updateMany({
      where: { id: { in: accessibleIds } },
      data: { status: 'paid', paidAt: date, ...(paymentMethod ? { paymentMethod } : {}) }
    });
    await syncAppointmentPaymentStatus(accessibleIds, true);
    await cancelWaitingCharges(accessible);
    await logAudit(req, 'account.bulk_paid', 'Account', null, { count: result.count });
    res.json({ message: 'Pagamentos registrados', count: result.count });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao dar baixa nos pagamentos', details: err.message });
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
    if (account.status === 'paid') await cancelWaitingCharges([account]);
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
    await logAudit(req, 'account.deleted', 'Account', existing.id, { description: existing.description, value: Number(existing.value) });
    res.json({ message: 'Conta removida' });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao remover conta' });
  }
});

module.exports = router;
