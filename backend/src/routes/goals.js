const express = require('express');

const { authMiddleware } = require('../middleware/auth');
const { loadAccess } = require('../middleware/access');
const { loadAccessOrPatient, resolveAllowedPatientId, resolveManagedPatientId } = require('../services/patientGuard');

const router = express.Router();
const prisma = require('../db');

router.use(authMiddleware);
router.use(loadAccessOrPatient(loadAccess));

/** Carrega o item só se o paciente dele for acessível para quem pede. */
async function loadOwned(req, resolve = resolveManagedPatientId) {
  const item = await prisma.goal.findUnique({ where: { id: req.params.id }, select: { id: true, patientId: true } });
  if (!item) return null;
  return (await resolve(req, item.patientId)) ? item : null;
}

// GET /api/goals?patientId=...
router.get('/', async (req, res) => {
  try {
    let { patientId } = req.query;
    if (!patientId) return res.status(400).json({ error: 'patientId is required' });

    patientId = await resolveAllowedPatientId(req, patientId);
    if (!patientId) return res.status(404).json({ error: 'Paciente não encontrado' });

    const goals = await prisma.goal.findMany({
      where: { patientId },
      orderBy: { createdAt: 'desc' }
    });
    res.json(goals);
  } catch (err) {
    console.error('Error fetching goals:', err);
    res.status(500).json({ error: 'Erro ao listar objetivos', details: err.message });
  }
});

// POST /api/goals
router.post('/', async (req, res) => {
  try {
    let { patientId, title, description, status, progress, targetDate } = req.body;

    if (!title?.trim()) return res.status(400).json({ error: 'Informe o título' });
    patientId = await resolveManagedPatientId(req, patientId);
    if (!patientId) return res.status(404).json({ error: 'Paciente não encontrado' });

    const goal = await prisma.goal.create({
      data: {
        patientId,
        title,
        description,
        status: status || 'pending',
        progress: progress || 0,
        targetDate: targetDate ? new Date(targetDate) : null,
      }
    });
    res.status(201).json(goal);
  } catch (err) {
    console.error('Error creating goal:', err);
    res.status(500).json({ error: 'Erro ao criar objetivo', details: err.message });
  }
});

// PUT /api/goals/:id
router.put('/:id', async (req, res) => {
  try {
    if (!(await loadOwned(req))) return res.status(404).json({ error: 'Não encontrado' });
    const { title, description, status, progress, targetDate, completedAt } = req.body;
    const updateData = {
      title,
      description,
      status,
      progress,
      targetDate: targetDate === undefined ? undefined : targetDate ? new Date(targetDate) : null,
      completedAt: completedAt ? new Date(completedAt) : (status === undefined ? undefined : status === 'completed' ? new Date() : null),
    };

    const goal = await prisma.goal.update({
      where: { id: req.params.id },
      data: updateData
    });
    res.json(goal);
  } catch (err) {
    console.error('Error updating goal:', err);
    res.status(500).json({ error: 'Erro ao atualizar objetivo', details: err.message });
  }
});

// DELETE /api/goals/:id
router.delete('/:id', async (req, res) => {
  try {
    if (!(await loadOwned(req))) return res.status(404).json({ error: 'Não encontrado' });
    await prisma.goal.delete({
      where: { id: req.params.id }
    });
    res.json({ message: 'Objetivo excluído' });
  } catch (err) {
    console.error('Error deleting goal:', err);
    res.status(500).json({ error: 'Erro ao excluir objetivo', details: err.message });
  }
});

module.exports = router;
