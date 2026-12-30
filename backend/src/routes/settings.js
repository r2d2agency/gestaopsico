const express = require('express');

const { authMiddleware } = require('../middleware/auth');
const { superadminGuard } = require('../middleware/adminGuard');

const router = express.Router();
const prisma = require('../db');

// Professionals list endpoint - accessible to secretary/admin without superadmin guard
router.get('/professionals', authMiddleware, async (req, res) => {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.userId }, select: { organizationId: true, role: true } });
    if (!user?.organizationId) return res.json([]);

    const clinicMembers = await prisma.clinicMember.findMany({
      where: { organizationId: user.organizationId, status: 'active' },
      select: { userId: true },
    });
    const memberIds = clinicMembers.map((m) => m.userId);

    const professionals = await prisma.user.findMany({
      where: {
        organizationId: user.organizationId,
        status: 'active',
        OR: [
          { role: { in: ['professional', 'psychologist', 'admin'] } },
          { id: { in: memberIds } },
        ],
      },
      select: { id: true, name: true, email: true, role: true },
      orderBy: { name: 'asc' }
    });
    res.json(professionals);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao listar profissionais' });
  }
});

router.use(authMiddleware);
router.use(superadminGuard);

// GET /api/settings
router.get('/', async (req, res) => {
  try {
    const settings = await prisma.systemSetting.findMany();
    const map = {};
    settings.forEach(s => { map[s.key] = s.value; });
    res.json(map);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao buscar configurações' });
  }
});

// PUT /api/settings/:key
router.put('/:key', async (req, res) => {
  try {
    const { value } = req.body;
    if (value === undefined) return res.status(400).json({ error: 'Valor é obrigatório' });

    const setting = await prisma.systemSetting.upsert({
      where: { key: req.params.key },
      create: { key: req.params.key, value: String(value) },
      update: { value: String(value) }
    });
    res.json(setting);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao salvar configuração', details: err.message });
  }
});

module.exports = router;
