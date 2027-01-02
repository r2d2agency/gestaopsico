const express = require('express');

const { authMiddleware } = require('../middleware/auth');
const { superadminGuard } = require('../middleware/adminGuard');
const { loadAccess, requireCapability } = require('../middleware/access');

const { availableKeys, callAi, encryptKey, maskKey, requireAiKey, sendAiError } = require('../services/aiService');

const router = express.Router();
const prisma = require('../db');

router.use(authMiddleware);
router.use(loadAccess, requireCapability('record:read')); // só psicólogos e o dono

// Middleware para carregar dados do usuário após autenticação
router.use(async (req, res, next) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.userId },
      select: { id: true, role: true, status: true, organizationId: true }
    });
    if (!user) return res.status(404).json({ error: 'Usuário não encontrado' });
    if (user.status !== 'active') return res.status(403).json({ error: 'Conta desativada' });
    req.user = user;
    next();
  } catch (err) {
    res.status(500).json({ error: 'Erro ao carregar usuário', details: err.message });
  }
});

// ========== SUPERADMIN: CRUD Agentes ==========

// GET /api/ai/agents - listar agentes (todos podem ver os ativos)
router.get('/agents', async (req, res) => {
  try {
    const where = req.user.role === 'superadmin' ? {} : { isActive: true };
    const agents = await prisma.aiAgent.findMany({
      where,
      include: { _count: { select: { chats: true, customizations: true } } },
      orderBy: { createdAt: 'desc' },
    });
    res.json(agents);
  } catch (err) {
    console.error('AI agents disabled or table missing:', err.message);
    res.json([]);
  }
});

// POST /api/ai/agents (superadmin)
router.post('/agents', superadminGuard, async (req, res) => {
  try {
    const { name, description, systemPrompt, capabilities, category, defaultModel } = req.body;
    const agent = await prisma.aiAgent.create({
      data: {
        name,
        description,
        systemPrompt,
        capabilities: capabilities || [],
        category: category || 'general',
        defaultModel: defaultModel || 'gemini',
        createdBy: req.user.id,
      },
    });
    res.status(201).json(agent);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao criar agente', details: err.message });
  }
});

// PATCH /api/ai/agents/:id (superadmin)
router.patch('/agents/:id', superadminGuard, async (req, res) => {
  try {
    const { id } = req.params;
    const data = req.body;
    delete data.id;
    delete data.createdAt;
    const agent = await prisma.aiAgent.update({ where: { id }, data });
    res.json(agent);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao atualizar agente', details: err.message });
  }
});

// DELETE /api/ai/agents/:id (superadmin)
router.delete('/agents/:id', superadminGuard, async (req, res) => {
  try {
    await prisma.aiAgent.delete({ where: { id: req.params.id } });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao excluir agente', details: err.message });
  }
});

// ========== CUSTOMIZAÇÕES DO PROFISSIONAL ==========

// GET /api/ai/agents/:id/customization
router.get('/agents/:id/customization', async (req, res) => {
  try {
    const customization = await prisma.aiAgentCustomization.findUnique({
      where: { agentId_userId: { agentId: req.params.id, userId: req.user.id } },
    });
    res.json(customization || {});
  } catch (err) {
    res.status(500).json({ error: 'Erro ao buscar customização', details: err.message });
  }
});

// PUT /api/ai/agents/:id/customization
router.put('/agents/:id/customization', async (req, res) => {
  try {
    const { additionalPrompt, preferredModel } = req.body;
    const customization = await prisma.aiAgentCustomization.upsert({
      where: { agentId_userId: { agentId: req.params.id, userId: req.user.id } },
      update: { additionalPrompt, preferredModel },
      create: {
        agentId: req.params.id,
        userId: req.user.id,
        additionalPrompt,
        preferredModel,
      },
    });
    res.json(customization);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao salvar customização', details: err.message });
  }
});

// ========== PROVIDER KEYS ==========

// GET /api/ai/status - de onde vem a IA desta pessoa e quais modelos ela pode escolher
router.get('/status', async (req, res) => {
  try {
    const keys = await availableKeys(req.userId);
    const source = keys[0]?.source || null;
    res.json({ source, providers: [...new Set((source === 'clinic' ? keys.slice(0, 1) : keys).map((k) => k.provider))] });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao consultar a IA' });
  }
});

// As chaves da plataforma são do superadmin; a da clínica fica em /api/org-settings/ai-key.
// GET /api/ai/providers
router.get('/providers', superadminGuard, async (req, res) => {
  try {
    const keys = await prisma.aiProviderKey.findMany({ where: { OR: [{ isGlobal: true }, { userId: { not: null } }] }, orderBy: { createdAt: 'desc' } });
    res.json(keys.map((k) => ({ ...k, apiKey: maskKey(k.apiKey) || 'Cadastre de novo' })));
  } catch (err) {
    res.status(500).json({ error: 'Erro ao listar provedores' });
  }
});

// POST /api/ai/providers
router.post('/providers', superadminGuard, async (req, res) => {
  try {
    const { provider } = req.body;
    const apiKey = String(req.body.apiKey || '').trim();
    if (!['openai', 'claude', 'gemini'].includes(provider) || !apiKey) return res.status(400).json({ error: 'Informe o provedor e a chave' });
    const key = await prisma.aiProviderKey.create({ data: { provider, apiKey: encryptKey(apiKey), isGlobal: true } });
    res.status(201).json({ ...key, apiKey: maskKey(key.apiKey) });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao salvar provedor' });
  }
});

// DELETE /api/ai/providers/:id
router.delete('/providers/:id', superadminGuard, async (req, res) => {
  try {
    const key = await prisma.aiProviderKey.findUnique({ where: { id: req.params.id } });
    if (!key) return res.status(404).json({ error: 'Key não encontrada' });
    await prisma.aiProviderKey.delete({ where: { id: req.params.id } });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao remover provider', details: err.message });
  }
});

// ========== CHAT COM IA ==========

// GET /api/ai/chats
router.get('/chats', async (req, res) => {
  try {
    const chats = await prisma.aiChat.findMany({
      where: { userId: req.user.id },
      include: {
        agent: { select: { name: true, category: true } },
        _count: { select: { messages: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    res.json(chats);
  } catch (err) {
    console.error('AI chats disabled or table missing:', err.message);
    res.json([]);
  }
});

// POST /api/ai/chats
router.post('/chats', async (req, res) => {
  try {
    const { agentId, title } = req.body;
    const chat = await prisma.aiChat.create({
      data: { agentId, userId: req.user.id, title },
      include: { agent: { select: { name: true } } },
    });
    res.status(201).json(chat);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao criar chat', details: err.message });
  }
});

// GET /api/ai/chats/:id/messages
router.get('/chats/:id/messages', async (req, res) => {
  try {
    const chat = await prisma.aiChat.findFirst({ where: { id: req.params.id, userId: req.user.id }, select: { id: true } });
    if (!chat) return res.status(404).json({ error: 'Conversa não encontrada' });
    const messages = await prisma.aiChatMessage.findMany({
      where: { chatId: chat.id },
      orderBy: { createdAt: 'asc' },
    });
    res.json(messages);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao buscar mensagens', details: err.message });
  }
});

// POST /api/ai/chats/:id/messages - enviar mensagem e obter resposta da IA
router.post('/chats/:id/messages', async (req, res) => {
  try {
    const { content, model } = req.body;
    const chatId = req.params.id;

    // Buscar chat + agente + customização
    const chat = await prisma.aiChat.findUnique({
      where: { id: chatId },
      include: { agent: true },
    });
    if (!chat || chat.userId !== req.user.id) {
      return res.status(404).json({ error: 'Chat não encontrado' });
    }

    const customization = await prisma.aiAgentCustomization.findUnique({
      where: { agentId_userId: { agentId: chat.agentId, userId: req.user.id } },
    });

    // Salvar mensagem do usuário
    await prisma.aiChatMessage.create({ data: { chatId, role: 'user', content } });

    // Buscar histórico
    const history = await prisma.aiChatMessage.findMany({
      where: { chatId },
      orderBy: { createdAt: 'asc' },
      take: 50,
    });

    // Montar system prompt
    let systemPrompt = chat.agent.systemPrompt;
    if (customization?.additionalPrompt) {
      systemPrompt += `\n\nInstruções adicionais do profissional:\n${customization.additionalPrompt}`;
    }

    // Determinar modelo e key
    const selectedModel = model || customization?.preferredModel || chat.agent.defaultModel || 'gemini';
    const providerKey = await requireAiKey(req.userId, selectedModel);

    // Chamar a IA
    const messages = [
      { role: 'system', content: systemPrompt },
      ...history.map(m => ({ role: m.role, content: m.content })),
    ];

    const aiResponse = await callAi(providerKey, messages);

    // Salvar resposta
    const assistantMsg = await prisma.aiChatMessage.create({
      data: { chatId, role: 'assistant', content: aiResponse, model: providerKey.provider },
    });

    res.json(assistantMsg);
  } catch (err) {
    sendAiError(res, err, 'Erro ao processar mensagem');
  }
});

// POST /api/ai/analyze - analisar texto/anotação
router.post('/analyze', async (req, res) => {
  try {
    const { text, type, model, agentId } = req.body;

    let systemPrompt = 'Você é um assistente especializado em psicologia clínica. Analise o texto a seguir e forneça insights clínicos relevantes, padrões observados e sugestões de abordagem.';

    if (agentId) {
      const agent = await prisma.aiAgent.findUnique({ where: { id: agentId } });
      if (agent) systemPrompt = agent.systemPrompt;
    }

    if (type === 'prontuario') {
      systemPrompt += '\n\nFoco: Análise de prontuário clínico. Identifique padrões, progressos e áreas de atenção.';
    } else if (type === 'sessao') {
      systemPrompt += '\n\nFoco: Análise de notas de sessão. Identifique temas recorrentes, pontos de progresso e sugestões para próximas sessões.';
    }

    const providerKey = await requireAiKey(req.userId, model);

    const messages = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: text },
    ];

    const analysis = await callAi(providerKey, messages);
    res.json({ analysis, model: providerKey.provider });
  } catch (err) {
    sendAiError(res, err, 'Erro ao analisar');
  }
});

module.exports = router;
