const express = require('express');

const { authMiddleware } = require('../middleware/auth');
const { loadAccess, requireScope } = require('../middleware/access');
const tenant = require('../tenant');
const { accountStatus, accountStatusWhere } = require('../services/billingService');

const router = express.Router();
const prisma = require('../db');

router.use(authMiddleware);
router.use(loadAccess);

// GET /api/financeiro - recebimentos do período, para os relatórios
router.get('/', requireScope('private', 'clinic'), async (req, res) => {
  try {
    const { status, startDate, endDate } = req.query;
    const ownership = tenant.accountWhere(req.access);
    if (!ownership) return res.status(403).json({ error: 'Sem permissão para este escopo' });
    const dueDate = {
      ...(startDate ? { gte: new Date(startDate) } : {}),
      ...(endDate ? { lte: new Date(endDate) } : {}),
    };

    const accounts = await prisma.account.findMany({
      where: { ...ownership, type: 'receivable', ...(startDate || endDate ? { dueDate } : {}), AND: [accountStatusWhere(status)] },
      include: { patient: { select: { name: true } } },
      orderBy: { dueDate: 'desc' },
    });
    res.json(accounts.map((account) => ({
      id: account.id,
      patient_name: account.patient?.name || '',
      // Meio-dia: o dia é o mesmo em qualquer fuso do Brasil.
      date: `${account.dueDate.toISOString().slice(0, 10)}T12:00:00.000Z`,
      value: Number(account.value),
      method: account.paymentMethod,
      status: accountStatus(account),
    })));
  } catch (err) {
    res.status(500).json({ error: 'Erro ao listar recebimentos', details: err.message });
  }
});

module.exports = router;
