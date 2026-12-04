const express = require('express');

const { authMiddleware } = require('../middleware/auth');
const { loadAccess, requireScope } = require('../middleware/access');
const { hasPermission } = require('../permissions');
const tenant = require('../tenant');
const { logAudit } = require('../services/auditService');

const router = express.Router();
const prisma = require('../db');

router.use(authMiddleware);
router.use(loadAccess);

function paymentScopeWhere(context) {
  return tenant.paymentWhere(context);
}

// GET /api/financeiro
router.get('/', requireScope('private', 'clinic'), async (req, res) => {
  try {
    const { status } = req.query;
    const ownership = paymentScopeWhere(req.access);
    if (!ownership) return res.status(403).json({ error: 'Sem permissão para este escopo' });
    const where = { ...ownership };
    if (status) where.status = status;

    const payments = await prisma.payment.findMany({
      where,
      include: {
        patient: { select: { id: true, name: true } },
        appointment: { select: { id: true, date: true, type: true } }
      },
      orderBy: { createdAt: 'desc' }
    });
    res.json(payments);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao listar pagamentos', details: err.message });
  }
});

// GET /api/financeiro/summary
router.get('/summary', requireScope('private', 'clinic'), async (req, res) => {
  try {
    const ownership = paymentScopeWhere(req.access);
    if (!ownership) return res.status(403).json({ error: 'Sem permissão para este escopo' });
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0);

    const payments = await prisma.payment.findMany({
      where: {
        ...ownership,
        createdAt: { gte: startOfMonth, lte: endOfMonth }
      }
    });

    const total = payments.reduce((sum, p) => sum + Number(p.value), 0);
    const received = payments.filter(p => p.status === 'paid').reduce((sum, p) => sum + Number(p.value), 0);
    const pending = payments.filter(p => p.status === 'pending').reduce((sum, p) => sum + Number(p.value), 0);

    res.json({
      month: now.toISOString().slice(0, 7),
      total,
      received,
      pending,
      count: payments.length
    });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao gerar resumo financeiro' });
  }
});

// PUT /api/financeiro/:id
router.put('/:id', async (req, res) => {
  try {
    const ownership = paymentScopeWhere(req.access);
    if (!ownership || !hasPermission(req.access, 'finance:manage')) {
      return res.status(403).json({ error: 'Sem permissão para esta ação' });
    }
    const existing = await prisma.payment.findFirst({ where: { id: req.params.id, ...ownership } });
    if (!existing) return res.status(404).json({ error: 'Pagamento não encontrado' });
    const data = {};
    if (req.body.value !== undefined) data.value = Number(req.body.value);
    if (req.body.method !== undefined) data.method = req.body.method;
    if (req.body.status !== undefined) {
      data.status = req.body.status;
      data.paidAt = req.body.status === 'paid' ? new Date() : null;
    }
    const payment = await prisma.payment.update({
      where: { id: existing.id },
      data,
    });
    await logAudit(req, 'payment.updated', 'Payment', payment.id, { scope: payment.scope, status: payment.status });
    res.json(payment);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao atualizar pagamento' });
  }
});

module.exports = router;
