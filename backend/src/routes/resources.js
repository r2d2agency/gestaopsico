const express = require('express');
const { authMiddleware } = require('../middleware/auth');
const { loadAccess, requireCapability } = require('../middleware/access');
const { AiError, callAi, parseAiJson, requireAiKey, sendAiError } = require('../services/aiService');
const router = express.Router();
const prisma = require('../db');

router.use(authMiddleware);
router.use(loadAccess, requireCapability('record:read')); // só psicólogos e o dono

const text = (value, max) => String(value ?? '').trim().slice(0, max);

/** Material para gravar: título, categoria e o conteúdo, em texto ou em link da internet. */
function readResource(body = {}) {
  const data = {
    title: text(body.title, 255),
    category: text(body.category, 100) || 'Geral',
    description: text(body.description, 50000) || null,
    externalUrl: text(body.externalUrl, 2000) || null,
  };
  if (!data.title) return { error: 'Informe o título' };
  if (!data.description && !data.externalUrl) return { error: 'Escreva o conteúdo ou cole um link' };
  if (data.externalUrl) {
    let url = null;
    try { url = new URL(data.externalUrl); } catch { /* link inválido */ }
    if (!url || !['http:', 'https:'].includes(url.protocol)) return { error: 'O link precisa começar com https://' };
  }
  return { data: { ...data, type: data.externalUrl ? 'Link' : 'Template' } };
}

// GET /api/recursos - os da pessoa e os que valem para todos
router.get('/', async (req, res) => {
  try {
    res.json(await prisma.therapeuticResource.findMany({
      where: { OR: [{ professionalId: req.userId }, { isGlobal: true }] },
      orderBy: { createdAt: 'desc' },
    }));
  } catch (err) {
    console.error('Error listing resources:', err);
    res.status(500).json({ error: 'Erro ao listar recursos' });
  }
});

// POST /api/recursos
router.post('/', async (req, res) => {
  try {
    const { data, error } = readResource(req.body);
    if (error) return res.status(400).json({ error });
    res.status(201).json(await prisma.therapeuticResource.create({ data: { ...data, professionalId: req.userId, isGlobal: false } }));
  } catch (err) {
    console.error('Error creating resource:', err);
    res.status(500).json({ error: 'Erro ao criar recurso' });
  }
});

// PUT /api/recursos/:id - só quem criou
router.put('/:id', async (req, res) => {
  try {
    const { data, error } = readResource(req.body);
    if (error) return res.status(400).json({ error });
    const resource = await prisma.therapeuticResource.findFirst({ where: { id: req.params.id, professionalId: req.userId } });
    if (!resource) return res.status(404).json({ error: 'Recurso não encontrado' });
    res.json(await prisma.therapeuticResource.update({ where: { id: resource.id }, data }));
  } catch (err) {
    console.error('Error updating resource:', err);
    res.status(500).json({ error: 'Erro ao salvar recurso' });
  }
});

// POST /api/recursos/generate - gerar recurso com IA
router.post('/generate', async (req, res) => {
  try {
    const { prompt, category } = req.body;
    if (!prompt) return res.status(400).json({ error: 'Prompt é obrigatório' });

    const providerKey = await requireAiKey(req.userId);

    const systemPrompt = `Você é um psicólogo clínico experiente especializado em criar recursos terapêuticos. 
Sua tarefa é gerar um material de apoio (recurso terapêutico) baseado na solicitação do usuário.
O conteúdo deve ser profissional, empático e baseado em evidências.

Retorne APENAS um objeto JSON válido no seguinte formato:
{
  "title": "Título do Recurso",
  "description": "Breve descrição do objetivo deste material",
  "content": "Conteúdo detalhado do recurso formatado em Markdown"
}

Solicitação: ${prompt}
Categoria sugerida: ${category || 'Geral'}`;

    const aiResult = parseAiJson(await callAi(providerKey, [{ role: 'user', content: systemPrompt }], { json: true }));
    if (!aiResult?.title || !aiResult.content) throw new AiError('A IA não devolveu o recurso completo. Tente de novo.');

    const resource = await prisma.therapeuticResource.create({
      data: {
        title: text(aiResult.title, 255),
        description: [aiResult.description, aiResult.content].map((part) => text(part, 50000)).filter(Boolean).join('\n\n'),
        category: text(category, 100) || 'Geral',
        type: 'Template',
        professionalId: req.userId,
        isGlobal: false,
      },
    });
    res.status(201).json(resource);
  } catch (err) {
    sendAiError(res, err, 'Erro ao gerar recurso com IA');
  }
});

// DELETE /api/recursos/:id - deletar recurso
router.delete('/:id', async (req, res) => {
  try {
    const resource = await prisma.therapeuticResource.findUnique({
      where: { id: req.params.id }
    });

    if (!resource) return res.status(404).json({ error: 'Recurso não encontrado' });
    if (resource.professionalId !== req.userId) return res.status(403).json({ error: 'Sem permissão' });

    await prisma.therapeuticResource.delete({
      where: { id: req.params.id }
    });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao deletar recurso' });
  }
});

module.exports = router;
