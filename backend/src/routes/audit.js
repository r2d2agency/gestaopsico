const express = require('express');
const { authMiddleware } = require('../middleware/auth');
const { loadAccess, requireCapability } = require('../middleware/access');
const { AREAS, LABELS, actorName, loadSubjects } = require('../services/auditLabels');

const router = express.Router();
const prisma = require('../db');

const PAGE = 50;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** Meia-noite de Brasília do dia AAAA-MM-DD. */
const midnight = (day) => new Date(`${day}T03:00:00.000Z`);

router.use(authMiddleware);
router.use(loadAccess);
router.use(requireCapability('audit:read'));

// GET /api/audit?area=&actorId=&from=&to=&page= - quem fez o quê na clínica
router.get('/', async (req, res) => {
  try {
    const { organizationId } = req.access;
    if (!organizationId) return res.json({ events: [], people: [], more: false });
    const { area, actorId, from, to } = req.query;
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const where = { organizationId };
    if (area) where.action = { in: Object.keys(AREAS[area] || {}) };
    if (actorId) where.actorId = actorId;
    if (DAY.test(from || '') || DAY.test(to || '')) {
      where.createdAt = {
        ...(DAY.test(from || '') ? { gte: midnight(from) } : {}),
        ...(DAY.test(to || '') ? { lt: new Date(midnight(to).getTime() + 86400000) } : {}),
      };
    }
    const [rows, people] = await Promise.all([
      prisma.auditEvent.findMany({
        where,
        include: { actor: { select: { name: true } } },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * PAGE,
        take: PAGE + 1,
      }),
      prisma.user.findMany({
        where: { organizationId, role: { not: 'patient' } }, select: { id: true, name: true }, orderBy: { name: 'asc' },
      }),
    ]);
    const shown = rows.slice(0, PAGE);
    const subjectOf = await loadSubjects(prisma, organizationId, shown);
    res.json({
      events: shown.map((event) => ({
        id: event.id,
        createdAt: event.createdAt,
        actor: actorName(event),
        text: LABELS[event.action] || 'Outra alteração',
        subject: subjectOf(event),
      })),
      people,
      more: rows.length > PAGE,
    });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao listar auditoria', details: err.message });
  }
});

module.exports = router;
