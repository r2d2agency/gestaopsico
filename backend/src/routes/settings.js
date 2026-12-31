const express = require('express');

const { authMiddleware } = require('../middleware/auth');
const { superadminGuard } = require('../middleware/adminGuard');
const { loadAccess, requireCapability } = require('../middleware/access');
const { CLINICIAN_ROLES } = require('../permissions');

const router = express.Router();
const prisma = require('../db');

// GET /api/settings/professionals - quem atende na clínica (agenda e cadastro de pacientes)
router.get('/professionals', authMiddleware, loadAccess, requireCapability('agenda:read'), async (req, res) => {
  try {
    const { organizationId } = req.access;
    if (!organizationId) return res.json([]);
    const membership = { organizationId, status: 'active' };
    const professionals = await prisma.user.findMany({
      where: {
        organizationId,
        status: 'active',
        OR: [
          { clinicMemberships: { some: { ...membership, role: { in: CLINICIAN_ROLES } } } },
          // Contas antigas que ainda não têm vínculo.
          { role: { in: ['professional', 'psychologist', 'supervisor', 'admin'] }, clinicMemberships: { none: { organizationId } } },
        ],
      },
      select: { id: true, name: true, role: true },
      orderBy: { name: 'asc' },
    });
    res.json(professionals);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao listar profissionais', details: err.message });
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
