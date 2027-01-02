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
  const item = await prisma.task.findUnique({ where: { id: req.params.id }, select: { id: true, patientId: true } });
  if (!item) return null;
  return (await resolve(req, item.patientId)) ? item : null;
}

// GET /api/tasks?patientId=...
router.get('/', async (req, res) => {
  try {
    let { patientId } = req.query;
    if (!patientId) return res.status(400).json({ error: 'patientId is required' });

    patientId = await resolveAllowedPatientId(req, patientId);
    if (!patientId) return res.status(404).json({ error: 'Paciente não encontrado' });

    const tasks = await prisma.task.findMany({
      where: { patientId: patientId },
      orderBy: { createdAt: 'desc' }
    });
    res.json(tasks);
  } catch (err) {
    console.error('Error fetching tasks:', err);
    res.status(500).json({ 
      error: 'Erro ao listar tarefas', 
      details: err.message,
      stack: process.env.NODE_ENV === 'development' ? err.stack : undefined 
    });
  }
});


// POST /api/tasks
router.post('/', async (req, res) => {
  try {
    let { patientId, title, description, dueDate } = req.body;

    if (!title?.trim()) return res.status(400).json({ error: 'Informe o título' });
    patientId = await resolveManagedPatientId(req, patientId);
    if (!patientId) return res.status(404).json({ error: 'Paciente não encontrado' });

    const task = await prisma.task.create({
      data: {
        patientId,
        title,
        description,
        status: 'pending',
        dueDate: dueDate ? new Date(dueDate) : null,
      }
    });
    res.status(201).json(task);
  } catch (err) {
    console.error('Error creating task:', err);
    res.status(500).json({ error: 'Erro ao criar tarefa', details: err.message });
  }
});

// PUT /api/tasks/:id
router.put('/:id', async (req, res) => {
  try {
    if (!(await loadOwned(req))) return res.status(404).json({ error: 'Não encontrado' });
    const { title, description, status, dueDate, completedAt } = req.body;
    const updateData = {
      title,
      description,
      status,
      dueDate: dueDate ? new Date(dueDate) : undefined,
      completedAt: completedAt ? new Date(completedAt) : (status === 'completed' ? new Date() : undefined),
    };

    const task = await prisma.task.update({
      where: { id: req.params.id },
      data: updateData
    });
    res.json(task);
  } catch (err) {
    console.error('Error updating task:', err);
    res.status(500).json({ error: 'Erro ao atualizar tarefa', details: err.message });
  }
});

// POST /api/tasks/:id/check-in
router.post('/:id/check-in', async (req, res) => {
  try {
    if (!(await loadOwned(req, (r, id) => (r.patientUser ? resolveAllowedPatientId(r, id) : resolveManagedPatientId(r, id))))) return res.status(404).json({ error: 'Não encontrado' });
    const task = await prisma.task.update({
      where: { id: req.params.id },
      data: {
        status: 'completed',
        completedAt: new Date()
      }
    });
    res.json(task);
  } catch (err) {
    console.error('Error check-in task:', err);
    res.status(500).json({ error: 'Erro ao registrar execução', details: err.message });
  }
});

// DELETE /api/tasks/:id
router.delete('/:id', async (req, res) => {
  try {
    if (!(await loadOwned(req))) return res.status(404).json({ error: 'Não encontrado' });
    await prisma.task.delete({
      where: { id: req.params.id }
    });
    res.json({ message: 'Tarefa excluída' });
  } catch (err) {
    console.error('Error deleting task:', err);
    res.status(500).json({ error: 'Erro ao excluir tarefa', details: err.message });
  }
});

module.exports = router;
