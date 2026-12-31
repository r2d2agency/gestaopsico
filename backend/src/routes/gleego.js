/** Configuração da integração: quem do Whats Gleego acessa quais agendas. */
const express = require('express');
const prisma = require('../db');
const { authMiddleware } = require('../middleware/auth');
const { loadAccess, requireCapability } = require('../middleware/access');
const { CLINICIAN_ROLES } = require('../permissions');
const { logAudit } = require('../services/auditService');
const { GleegoError, KINDS, generateKey } = require('../services/gleegoService');

const router = express.Router();
router.use(authMiddleware, loadAccess, requireCapability('clinic:manage'));
router.use((req, res, next) => (req.access.organizationId
  ? next()
  : res.status(400).json({ error: 'Usuário sem clínica vinculada' })));

const PUBLIC_FIELDS = {
  id: true, name: true, kind: true, professionalIds: true, showPatientNames: true, canBook: true, canRegister: true,
  keyPrefix: true, lastUsedAt: true, createdAt: true,
};

function handle(fn) {
  return async (req, res) => {
    try {
      await fn(req, res);
    } catch (err) {
      if (err instanceof GleegoError) return res.status(err.status).json({ error: err.message });
      console.error('Integração Whats Gleego:', err);
      return res.status(500).json({ error: 'Erro na integração com o Whats Gleego' });
    }
  };
}

async function validateInput(req) {
  const name = String(req.body?.name || '').trim().slice(0, 100);
  if (!name) throw new GleegoError(400, 'NOME', 'Informe um nome para o acesso');
  const ids = [...new Set(Array.isArray(req.body?.professionalIds) ? req.body.professionalIds.map(String) : [])];
  if (!ids.length) throw new GleegoError(400, 'AGENDAS', 'Escolha pelo menos uma agenda');
  const found = await prisma.clinicMember.findMany({
    where: { organizationId: req.access.organizationId, status: 'active', role: { in: CLINICIAN_ROLES } },
    select: { userId: true },
  });
  const allowed = new Set(found.map((m) => m.userId));
  if (!ids.every((id) => allowed.has(id))) {
    throw new GleegoError(400, 'AGENDAS', 'Escolha apenas agendas ativas desta clínica');
  }
  return { name, professionalIds: ids };
}

/** O que o acesso pode. Ver nomes e agendar são opções só de usuário; o agente sempre agenda. */
const accessOptions = (kind, body) => ({
  showPatientNames: kind === 'user' && body?.showPatientNames === true,
  canBook: kind === 'user' && body?.canBook === true,
  canRegister: body?.canRegister === true && (kind === 'agent' || body?.canBook === true),
});

async function findOwn(req) {
  const access = await prisma.gleegoAccess.findFirst({
    where: { id: req.params.id, organizationId: req.access.organizationId, revokedAt: null },
    select: PUBLIC_FIELDS,
  });
  if (!access) throw new GleegoError(404, 'ACESSO', 'Acesso não encontrado');
  return access;
}

// GET /api/gleego - acessos e agendas que podem ser liberadas
router.get('/', handle(async (req, res) => {
  const { organizationId } = req.access;
  const [accesses, members] = await Promise.all([
    prisma.gleegoAccess.findMany({
      where: { organizationId, revokedAt: null }, select: PUBLIC_FIELDS, orderBy: { createdAt: 'asc' },
    }),
    prisma.clinicMember.findMany({
      where: { organizationId, status: 'active', role: { in: CLINICIAN_ROLES } },
      select: { user: { select: { id: true, name: true } } },
    }),
  ]);
  const agendas = members.map((m) => m.user).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name));
  res.json({ accesses, agendas });
}));

// POST /api/gleego - cria o acesso; a chave só aparece nesta resposta
router.post('/', handle(async (req, res) => {
  const { kind } = req.body || {};
  if (!KINDS.includes(kind)) throw new GleegoError(400, 'TIPO', 'Tipo de acesso inválido');
  const input = await validateInput(req);
  const { key, keyHash, keyPrefix } = generateKey();
  const access = await prisma.gleegoAccess.create({
    data: {
      ...input,
      kind,
      ...accessOptions(kind, req.body),
      organizationId: req.access.organizationId,
      createdBy: req.access.userId,
      keyHash,
      keyPrefix,
    },
    select: PUBLIC_FIELDS,
  });
  await logAudit(req, 'gleego.access_created', 'GleegoAccess', access.id, { kind, professionalIds: access.professionalIds, canBook: access.canBook, canRegister: access.canRegister });
  res.status(201).json({ access, key });
}));

// PUT /api/gleego/:id - muda nome e agendas; vale na próxima chamada
router.put('/:id', handle(async (req, res) => {
  const existing = await findOwn(req);
  const input = await validateInput(req);
  const access = await prisma.gleegoAccess.update({
    where: { id: existing.id },
    data: { ...input, ...accessOptions(existing.kind, req.body) },
    select: PUBLIC_FIELDS,
  });
  await logAudit(req, 'gleego.access_updated', 'GleegoAccess', access.id, {
    professionalIds: access.professionalIds, showPatientNames: access.showPatientNames, canBook: access.canBook, canRegister: access.canRegister,
  });
  res.json({ access });
}));

// POST /api/gleego/:id/chave - gera nova chave e invalida a anterior
router.post('/:id/chave', handle(async (req, res) => {
  const existing = await findOwn(req);
  const { key, keyHash, keyPrefix } = generateKey();
  const access = await prisma.gleegoAccess.update({
    where: { id: existing.id }, data: { keyHash, keyPrefix, lastUsedAt: null }, select: PUBLIC_FIELDS,
  });
  await logAudit(req, 'gleego.key_rotated', 'GleegoAccess', access.id);
  res.json({ access, key });
}));

// DELETE /api/gleego/:id - encerra o acesso
router.delete('/:id', handle(async (req, res) => {
  const existing = await findOwn(req);
  await prisma.gleegoAccess.update({ where: { id: existing.id }, data: { revokedAt: new Date() } });
  await logAudit(req, 'gleego.access_revoked', 'GleegoAccess', existing.id);
  res.json({ ok: true });
}));

module.exports = router;
