const express = require('express');
const { authMiddleware } = require('../middleware/auth');
const { loadAccess, requireCapability, requireClinicMember, requireScope } = require('../middleware/access');
const { canAccessScope } = require('../permissions');
const { logAudit } = require('../services/auditService');
const { notifyUsers } = require('../services/notificationService');
const { monthRange } = require('../services/billingService');
const { payoutSummary } = require('../services/payoutService');

const router = express.Router();
const prisma = require('../db');

router.use(authMiddleware);
router.use(loadAccess);
router.use(requireClinicMember);

const validMonth = (month) => /^\d{4}-(0[1-9]|1[0-2])$/.test(month || '');

// POST /api/payouts/agreements - define acordo de remuneração com vigência
router.post('/agreements', requireCapability('payout:manage'), async (req, res) => {
  try {
    const { professionalId, patientId, ruleType, fixedAmount, percentage, effectiveFrom, effectiveUntil, notes } = req.body || {};
    if (!professionalId || !ruleType || !effectiveFrom) {
      return res.status(400).json({ error: 'professionalId, ruleType e effectiveFrom são obrigatórios' });
    }
    if (!['fixed', 'percent', 'both'].includes(ruleType)) {
      return res.status(400).json({ error: 'ruleType inválido' });
    }
    const fixed = Number(fixedAmount || 0);
    const percent = Number(percentage || 0);
    if (!(fixed >= 0) || !(percent >= 0 && percent <= 100)) {
      return res.status(400).json({ error: 'Informe um valor positivo e uma porcentagem de 0 a 100' });
    }
    const member = await prisma.clinicMember.findFirst({
      where: { organizationId: req.access.organizationId, userId: professionalId, status: 'active' },
      select: { id: true },
    });
    if (!member) return res.status(404).json({ error: 'Profissional sem vínculo ativo na clínica' });

    if (patientId) {
      const patient = await prisma.patient.findFirst({
        where: { id: patientId, scope: 'clinic', organizationId: req.access.organizationId },
        select: { id: true },
      });
      if (!patient) return res.status(404).json({ error: 'Paciente clínico não encontrado' });
    }

    const agreement = await prisma.compensationAgreement.create({
      data: {
        organizationId: req.access.organizationId,
        professionalId,
        patientId: patientId || null,
        ruleType,
        fixedAmount: fixedAmount != null ? Number(fixedAmount) : null,
        percentage: percentage != null ? Number(percentage) : null,
        effectiveFrom: new Date(effectiveFrom),
        effectiveUntil: effectiveUntil ? new Date(effectiveUntil) : null,
        notes: notes || null,
        createdBy: req.access.userId,
      },
    });
    await logAudit(req, 'payout.agreement_created', 'CompensationAgreement', agreement.id, { professionalId, patientId: patientId || null, ruleType });
    res.status(201).json(agreement);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao criar acordo de repasse', details: err.message });
  }
});

// GET /api/payouts/agreements - lista acordos vigentes ou históricos
router.get('/agreements', requireScope('private', 'clinic'), async (req, res) => {
  try {
    if (!canAccessScope(req.access, 'payout:manage', 'clinic') && req.access.role !== 'professional') {
      return res.status(403).json({ error: 'Sem permissão' });
    }
    const where = { organizationId: req.access.organizationId };
    if (req.access.role === 'professional') where.professionalId = req.access.userId;
    if (req.query.professionalId && canAccessScope(req.access, 'payout:manage', 'clinic')) {
      where.professionalId = req.query.professionalId;
    }
    const agreements = await prisma.compensationAgreement.findMany({
      where,
      include: {
        professional: { select: { id: true, name: true, email: true } },
        patient: { select: { id: true, name: true } },
      },
      orderBy: [{ patientId: 'desc' }, { effectiveFrom: 'desc' }],
    });
    res.json(agreements);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao listar acordos', details: err.message });
  }
});

// GET /api/payouts/summary?month=AAAA-MM - repasse do mês. O psicólogo vê só o dele.
router.get('/summary', async (req, res) => {
  try {
    const { month } = req.query;
    if (!validMonth(month)) return res.status(400).json({ error: 'Mês inválido' });
    const manage = canAccessScope(req.access, 'payout:manage', 'clinic');
    if (!manage && req.access.role !== 'professional') return res.status(403).json({ error: 'Sem permissão' });
    const professionals = await payoutSummary({
      organizationId: req.access.organizationId, month, professionalId: manage ? undefined : req.access.userId,
    });
    res.json({ canManage: manage, professionals });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao calcular repasses', details: err.message });
  }
});

// POST /api/payouts/pay - registra o repasse do mês a um psicólogo
router.post('/pay', requireCapability('payout:manage'), async (req, res) => {
  try {
    const { month, professionalId, amount } = req.body || {};
    if (!validMonth(month) || !professionalId) return res.status(400).json({ error: 'Informe o mês e o profissional' });
    const { organizationId } = req.access;
    const row = (await payoutSummary({ organizationId, month, professionalId })).find((r) => r.professionalId === professionalId);
    if (!row || !(row.toPay > 0)) return res.status(409).json({ error: 'Não há repasse a pagar neste mês' });
    if (Number(amount) !== row.toPay) {
      return res.status(409).json({ error: 'O valor do repasse mudou. Confira o novo valor e tente de novo.' });
    }

    const monthDate = monthRange(month).gte;
    const now = new Date();
    const run = await prisma.payoutRun.upsert({
      where: { organizationId_month: { organizationId, month: monthDate } },
      create: { organizationId, month: monthDate, status: 'paid', paidAt: now, paidById: req.access.userId },
      update: {},
    });
    // Dois cliques ao mesmo tempo: a cobrança entra em um repasse só.
    const { count } = await prisma.payoutItem.createMany({
      data: row.items.filter((item) => !item.paidOut && item.share > 0).map((item) => ({
        runId: run.id,
        organizationId,
        professionalId,
        accountId: item.accountId,
        patientId: item.patientId,
        sessionDate: item.paidAt,
        chargedAmount: item.value,
        agreementId: item.rule.id,
        ruleType: item.rule.ruleType,
        fixedAmount: item.rule.fixedAmount,
        percentage: item.rule.percentage,
        grossAmount: item.share,
        deductionAmount: item.value - item.share,
        netAmount: item.share,
        status: 'paid',
        paidAt: now,
      })),
      skipDuplicates: true,
    });
    if (count) {
      await logAudit(req, 'payout.paid', 'PayoutRun', run.id, { month, professionalId, amount: row.toPay });
      await notifyUsers(organizationId, [professionalId], 'payout.paid', 'Repasse registrado', `Seu repasse de ${month.slice(5)}/${month.slice(0, 4)} foi marcado como pago.`, { month });
    }
    res.json({ count, amount: row.toPay });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao registrar repasse', details: err.message });
  }
});

// POST /api/payouts/undo - desfaz o repasse marcado por engano
router.post('/undo', requireCapability('payout:manage'), async (req, res) => {
  try {
    const { month, professionalId } = req.body || {};
    if (!validMonth(month) || !professionalId) return res.status(400).json({ error: 'Informe o mês e o profissional' });
    const { count } = await prisma.payoutItem.deleteMany({
      where: {
        organizationId: req.access.organizationId, professionalId, accountId: { not: null },
        run: { month: monthRange(month).gte },
      },
    });
    if (!count) return res.status(409).json({ error: 'Este repasse é de um fechamento antigo e não pode ser desfeito' });
    await logAudit(req, 'payout.undone', 'PayoutRun', null, { month, professionalId, count });
    res.json({ count });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao desfazer repasse', details: err.message });
  }
});

module.exports = router;
