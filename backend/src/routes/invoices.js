const express = require('express');

const { authMiddleware } = require('../middleware/auth');
const { loadAccess, requireScope } = require('../middleware/access');
const { hasPermission } = require('../permissions');
const tenant = require('../tenant');
const { sessionBillingValue } = require('../services/billingService');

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

module.exports = router;
