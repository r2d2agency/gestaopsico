const express = require('express');

const { authMiddleware } = require('../middleware/auth');
const { loadAccess, requireCapability } = require('../middleware/access');
const { canAccessPatient } = require('../services/accessService');
const tenant = require('../tenant');

const router = express.Router();
const prisma = require('../db');

router.use(authMiddleware);
router.use(loadAccess);

const NAMES = {
  patient1: { select: { id: true, name: true } },
  patient2: { select: { id: true, name: true } },
};

/** Notas privadas do prontuário são só de quem escreveu. */
const hidePrivateNotes = (req, records) =>
  records.map((r) => (r.professionalId === req.access.userId ? r : { ...r, privateNotes: null }));

// GET /api/casais - só nomes; secretária usa para agendar
router.get('/', requireCapability('patient:read'), async (req, res) => {
  try {
    const couples = await prisma.couple.findMany({
      where: tenant.coupleWhere(req.access),
      include: NAMES,
      orderBy: { createdAt: 'desc' }
    });
    res.json(couples);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao listar casais' });
  }
});

// Daqui para baixo há dados clínicos ou alteração: só psicólogos e o dono.
router.use(requireCapability('record:read'));

// GET /api/casais/:id
router.get('/:id', async (req, res) => {
  try {
    const couple = await prisma.couple.findFirst({
      where: { id: req.params.id, ...tenant.coupleWhere(req.access) },
      include: {
        patient1: true,
        patient2: true,
        appointments: { orderBy: { date: 'desc' }, take: 10 },
        records: { where: tenant.recordWhere(req.access), orderBy: { date: 'desc' } }
      }
    });
    if (!couple) return res.status(404).json({ error: 'Casal não encontrado' });
    // Cadastro completo só de paciente desta clínica.
    for (const key of ['patient1', 'patient2']) {
      if (!tenant.sameTenant(req.access, couple[key])) couple[key] = { id: couple[key].id, name: couple[key].name };
    }
    couple.records = hidePrivateNotes(req, couple.records);
    res.json(couple);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao buscar casal' });
  }
});

// GET /api/casais/:id/prontuarios
router.get('/:id/prontuarios', async (req, res) => {
  try {
    const records = await prisma.record.findMany({
      where: { ...tenant.recordWhere(req.access), coupleId: req.params.id },
      orderBy: { date: 'desc' }
    });
    res.json(hidePrivateNotes(req, records));
  } catch (err) {
    res.status(500).json({ error: 'Erro ao listar prontuários do casal' });
  }
});

// POST /api/casais
router.post('/', async (req, res) => {
  try {
    const { patient1_id, patient2_id, patient1Id, patient2Id, name } = req.body;
    const p1 = patient1Id || patient1_id;
    const p2 = patient2Id || patient2_id;
    if (!p1 || !p2) return res.status(400).json({ error: 'Escolha os dois pacientes do casal' });
    if (p1 === p2) return res.status(400).json({ error: 'Escolha dois pacientes diferentes' });
    const patients = await Promise.all([p1, p2].map((id) => canAccessPatient(req.access, id, 'patient:manage')));
    if (patients.some((p) => !p)) return res.status(404).json({ error: 'Paciente não encontrado nesta clínica' });

    // O dono cadastra para a equipe: o casal fica com quem atende o paciente.
    const orgWide = tenant.isOrgWide(req.access, 'patient');
    const attendsOne = patients.some((p) => p.professionalId === req.access.userId);
    const professionalId = orgWide && !attendsOne ? patients[0].professionalId : req.access.userId;

    const couple = await prisma.couple.create({
      data: { patient1Id: p1, patient2Id: p2, name: name || null, professionalId },
      include: NAMES
    });
    res.status(201).json(couple);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao criar casal', details: err.message });
  }
});

/** Casal que a pessoa pode alterar, ou null. */
function findManageable(req) {
  return prisma.couple.findFirst({
    where: { id: req.params.id, ...tenant.coupleManageWhere(req.access) },
    select: { id: true, patient1Id: true, patient2Id: true },
  });
}

// PUT /api/casais/:id
router.put('/:id', async (req, res) => {
  try {
    const existing = await findManageable(req);
    if (!existing) return res.status(404).json({ error: 'Casal não encontrado' });

    const { name, patient1_id, patient1Id, patient2_id, patient2Id } = req.body;
    const p1 = patient1Id || patient1_id || existing.patient1Id;
    const p2 = patient2Id || patient2_id || existing.patient2Id;
    if (p1 === p2) return res.status(400).json({ error: 'Escolha dois pacientes diferentes' });
    for (const id of [p1, p2]) {
      if ([existing.patient1Id, existing.patient2Id].includes(id)) continue;
      if (!(await canAccessPatient(req.access, id, 'patient:manage'))) {
        return res.status(404).json({ error: 'Paciente não encontrado nesta clínica' });
      }
    }

    const couple = await prisma.couple.update({
      where: { id: existing.id },
      data: { patient1Id: p1, patient2Id: p2, ...(name !== undefined ? { name } : {}) },
      include: NAMES
    });
    res.json(couple);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao atualizar casal', details: err.message });
  }
});

// DELETE /api/casais/:id
router.delete('/:id', async (req, res) => {
  try {
    const existing = await findManageable(req);
    if (!existing) return res.status(404).json({ error: 'Casal não encontrado' });
    await prisma.couple.delete({ where: { id: existing.id } });
    res.json({ message: 'Casal removido com sucesso' });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao remover casal', details: err.message });
  }
});

module.exports = router;
