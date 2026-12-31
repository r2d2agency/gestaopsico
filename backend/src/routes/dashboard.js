const express = require('express');

const { authMiddleware } = require('../middleware/auth');

const { loadAccess } = require('../middleware/access');
const tenant = require('../tenant');
const { accountStatusWhere, monthRange } = require('../services/billingService');

const router = express.Router();
const prisma = require('../db');

router.use(authMiddleware);
router.use(loadAccess);

// GET /api/dashboard/summary
router.get('/summary', async (req, res) => {
  try {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);
    // Dono, secretária e financeiro veem a clínica; psicólogo, só o que é dele.
    const ownership = tenant.accountWhere(req.access);
    const sumReceivable = (filter) => ownership
      ? prisma.account.aggregate({ where: { ...ownership, type: 'receivable', ...filter }, _sum: { value: true } })
      : { _sum: { value: 0 } };

    const [totalPatients, todayAppointments, todaySchedule, paidSum, pendingSum] = await Promise.all([
      prisma.patient.count({ where: { professionalId: req.userId, status: 'active' } }),
      prisma.appointment.count({
        where: { professionalId: req.userId, date: { gte: today, lt: tomorrow }, status: 'scheduled' }
      }),
      prisma.appointment.findMany({
        where: { professionalId: req.userId, date: { gte: today, lt: tomorrow }, status: 'scheduled' },
        orderBy: { date: 'asc' },
        include: { patient: { select: { name: true } } }
      }),
      sumReceivable({ status: 'paid', paidAt: { gte: monthRange().gte } }),
      sumReceivable(accountStatusWhere('open')),
    ]);

    res.json({
      total_patients: totalPatients,
      today_appointments: todayAppointments,
      monthly_revenue: Number(paidSum._sum.value || 0),
      pending_payments: Number(pendingSum._sum.value || 0),
      today_schedule: todaySchedule.map(a => ({
        time: a.time || '',
        patient: a.patient,
        type: a.type || 'individual',
        status: a.status
      }))
    });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao gerar resumo', details: err.message });
  }
});

module.exports = router;
