const express = require('express');
const { authMiddleware } = require('../middleware/auth');
const { loadAccess, requireCapability } = require('../middleware/access');
const { AiError, callAi, parseAiJson, requireAiKey, sendAiError } = require('../services/aiService');
const router = express.Router();
const prisma = require('../db');

router.use(authMiddleware);
router.use(loadAccess, requireCapability('record:read')); // só psicólogos e o dono

// GET /api/recursos - listar recursos
router.get('/', async (req, res) => {
  try {
    // Verificar se a tabela existe (fallback caso migração falhe)
    let resources = [];
    try {
      resources = await prisma.therapeuticResource.findMany({
        where: {
          OR: [
            { professionalId: req.userId },
            { isGlobal: true }
          ]
        },
        orderBy: { createdAt: 'desc' }
      });
    } catch (dbErr) {
      console.error('Database table therapeuticResource may be missing:', dbErr.message);
      // Retornar lista vazia em vez de 500 para não quebrar o frontend
      return res.json([]);
    }
    res.json(resources);
  } catch (err) {
    console.error('Error listing resources:', err);
    res.status(500).json({ error: 'Erro ao listar recursos' });
  }
});

// POST /api/recursos - criar recurso
router.post('/', async (req, res) => {
  try {
    const { title, description, category, type, fileUrl, externalUrl } = req.body;
    if (!title || !category || !type) {
      return res.status(400).json({ error: 'Título, categoria e tipo são obrigatórios' });
    }

    let resource;
    try {
      resource = await prisma.therapeuticResource.create({
        data: {
          title,
          description,
          category,
          type,
          fileUrl,
          externalUrl,
          professionalId: req.userId,
          isGlobal: false
        }
      });
    } catch (dbErr) {
      console.error('Error creating resource in DB:', dbErr.message);
      return res.status(500).json({ error: 'Erro ao salvar no banco de dados. Verifique se as tabelas foram criadas.' });
    }
    res.status(201).json(resource);
  } catch (err) {
    console.error('Error creating resource:', err);
    res.status(500).json({ error: 'Erro ao criar recurso' });
  }
});

// POST /api/recursos/generate - gerar recurso com IA
router.post('/generate', async (req, res) => {
  try {
    const { prompt, category, type } = req.body;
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
Categoria sugerida: ${category || 'Geral'}
Tipo: ${type || 'Template'}`;

    const aiResult = parseAiJson(await callAi(providerKey, [{ role: 'user', content: systemPrompt }], { json: true }));
    if (!aiResult?.title) throw new AiError('A IA não devolveu o recurso completo. Tente de novo.');

    // Criar o recurso no banco de dados automaticamente
    let resource;
    try {
      resource = await prisma.therapeuticResource.create({
        data: {
          title: aiResult.title,
          description: aiResult.description + "\n\n" + aiResult.content,
          category: category || 'Gerado por IA',
          type: type || 'Template',
          professionalId: req.userId,
          isGlobal: false
        }
      });
    } catch (dbErr) {
      console.error('Error saving AI generated resource to DB:', dbErr.message);
      // Se falhar no banco, retorna o conteúdo gerado mesmo assim para o usuário ver
      return res.status(201).json({
        id: 'temp-' + Date.now(),
        title: aiResult.title,
        description: aiResult.description + "\n\n" + aiResult.content,
        category: category || 'Gerado por IA',
        type: type || 'Template',
        _dbError: true
      });
    }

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
