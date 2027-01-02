const express = require('express');
const bcrypt = require('bcryptjs');
const { authMiddleware } = require('../middleware/auth');
const { loadAccess, requireAnyCapability } = require('../middleware/access');
const { logAudit } = require('../services/auditService');
const { CAPABILITIES, hasCapability, normalizeRole } = require('../permissions');
const { MembershipError, normalizeMemberInput, setMembership } = require('../services/membershipService');

const router = express.Router();
const prisma = require('../db');

router.use(authMiddleware);
router.use(loadAccess);
// A gestão da equipe é uma operação da organização e não depende do modo clínico.
router.use(requireAnyCapability('team:manage', 'clinic:manage'));

/** Login de paciente (portal) e superadmin não fazem parte da equipe. */
const staffWhere = (organizationId) => ({ organizationId, role: { notIn: ['patient', 'superadmin'] } });

/** Funções avulsas antigas que dão algo além do papel. Não são mais oferecidas, só retiradas. */
const extraPermissions = (member, role) => (member?.permissions || [])
  .filter((item) => CAPABILITIES[item] && !hasCapability(role, item));

/** Contas antigas podem não ter vínculo com a clínica; sem ele não dá para definir supervisor e agendas. */
async function createMissingMemberships(organizationId, actorId) {
  const missing = await prisma.user.findMany({
    where: { ...staffWhere(organizationId), clinicMemberships: { none: { organizationId } } },
    select: { id: true, role: true, status: true },
  });
  if (!missing.length) return;
  await prisma.clinicMember.createMany({
    data: missing.map((user) => ({
      organizationId,
      userId: user.id,
      role: normalizeRole(user.role),
      isSupervisor: user.role === 'supervisor',
      status: user.status === 'active' ? 'active' : 'suspended',
      createdBy: actorId,
    })),
    skipDuplicates: true,
  });
}

// GET /api/team - list users in the same organization
router.get('/', async (req, res) => {
  try {
    if (!req.userOrgId) return res.json({ data: [], total: 0, maxUsers: null });
    const where = staffWhere(req.userOrgId);

    await createMissingMemberships(req.userOrgId, req.access.userId);

    const [data, total, org] = await Promise.all([
      prisma.user.findMany({
        where,
        select: {
          id: true, name: true, email: true, role: true, status: true,
          crp: true, phone: true, specialty: true, createdAt: true,
          _count: { select: { patients: true, appointments: true } },
          clinicMemberships: {
            where: { organizationId: req.userOrgId },
            select: { id: true, role: true, status: true, isSupervisor: true, supervisorId: true, visibleAgendaIds: true, permissions: true },
          },
        },
        orderBy: { name: 'asc' }
      }),
      prisma.user.count({ where }),
      prisma.organization.findUnique({ where: { id: req.userOrgId }, select: { maxUsers: true } }),
    ]);
    res.json({
      data: data.map(({ clinicMemberships, ...user }) => {
        const member = clinicMemberships[0] || null;
        const role = normalizeRole(member?.role || user.role);
        return {
          ...user,
          role,
          // Vínculo suspenso também impede a entrada: mostra um estado só.
          status: member && member.status !== 'active' ? 'inactive' : user.status,
          isSupervisor: Boolean(member?.isSupervisor),
          supervisorId: member?.supervisorId || null,
          visibleAgendaIds: member?.visibleAgendaIds || [],
          extraPermissions: extraPermissions(member, role),
        };
      }),
      total,
      maxUsers: org?.maxUsers ?? null,
    });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao listar equipe', details: err.message });
  }
});

// POST /api/team - create a user in the same organization
router.post('/', async (req, res) => {
  try {
    const name = req.body?.name?.trim();
    const email = req.body?.email?.trim()?.toLowerCase();
    const password = req.body?.password;
    const role = req.body?.role || 'professional';
    const crp = req.body?.crp?.trim() || null;
    const phone = req.body?.phone?.trim() || null;
    const specialty = req.body?.specialty?.trim() || null;

    if (!name || !email || !password) {
      return res.status(400).json({ error: 'Nome, email e senha são obrigatórios' });
    }
    if (String(password).length < 6) {
      return res.status(400).json({ error: 'A senha deve ter ao menos 6 caracteres' });
    }

    let normalized;
    try {
      normalized = normalizeMemberInput({ role, isSupervisor: req.body?.isSupervisor ?? req.body?.is_supervisor });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }

    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) return res.status(400).json({ error: 'Email já cadastrado' });

    if (!req.userOrgId) return res.status(400).json({ error: 'Organização não encontrada' });

    const org = await prisma.organization.findUnique({ where: { id: req.userOrgId } });
    if (!org) return res.status(404).json({ error: 'Organização não encontrada' });

    const userCount = await prisma.user.count({ where: staffWhere(req.userOrgId) });
    if (userCount >= org.maxUsers) {
      return res.status(400).json({ error: `Limite de ${org.maxUsers} pessoas na equipe atingido. Faça upgrade do plano.` });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          name, email, passwordHash, role: normalized.role, status: 'active',
          organizationId: req.userOrgId, crp, phone, specialty,
        },
        select: { id: true, name: true, email: true, role: true, status: true, crp: true, phone: true, specialty: true }
      });
      await setMembership({
        organizationId: req.userOrgId,
        userId: created.id,
        role: normalized.role,
        isSupervisor: normalized.isSupervisor,
        supervisorId: req.body?.supervisorId || req.body?.supervisor_id || null,
        visibleAgendaIds: req.body?.visibleAgendaIds,
        actorId: req.access.userId,
      }, tx);
      return created;
    });
    await logAudit(req, 'team.member_created', 'User', user.id, { role: user.role });

    res.status(201).json({ ...user, isSupervisor: normalized.isSupervisor });
  } catch (err) {
    if (err instanceof MembershipError) return res.status(err.status).json({ error: err.message });
    res.status(500).json({ error: 'Erro ao criar membro da equipe', details: err.message });
  }
});

// PATCH /api/team/:id/password - redefine a senha de um membro da equipe
router.patch('/:id/password', async (req, res) => {
  try {
    const { password } = req.body || {};
    if (!password || String(password).length < 6) {
      return res.status(400).json({ error: 'A senha deve ter ao menos 6 caracteres' });
    }
    const target = await prisma.user.findFirst({
      where: { id: req.params.id, ...staffWhere(req.access.organizationId) },
      select: { id: true, name: true, email: true },
    });
    if (!target) return res.status(404).json({ error: 'Usuário não encontrado' });

    await prisma.user.update({
      where: { id: target.id },
      data: { passwordHash: await bcrypt.hash(String(password), 10) },
    });
    await logAudit(req, 'team.password_reset', 'User', target.id, { email: target.email });
    res.json({ message: 'Senha redefinida com sucesso' });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao redefinir senha', details: err.message });
  }
});

// PATCH /api/team/:id/role - muda papel, marcação de supervisor e supervisor
router.patch('/:id/role', async (req, res) => {
  try {
    if (req.params.id === req.access.userId) {
      return res.status(400).json({ error: 'Você não pode alterar o próprio perfil' });
    }
    const target = await prisma.user.findFirst({
      where: { id: req.params.id, ...staffWhere(req.access.organizationId) },
      select: { id: true, role: true },
    });
    if (!target) return res.status(404).json({ error: 'Usuário não encontrado' });
    const member = await setMembership({
      organizationId: req.access.organizationId,
      userId: target.id,
      role: req.body?.role || target.role,
      isSupervisor: req.body?.isSupervisor ?? req.body?.is_supervisor,
      supervisorId: req.body?.supervisorId ?? req.body?.supervisor_id ?? null,
      visibleAgendaIds: req.body?.visibleAgendaIds,
      actorId: req.access.userId,
    });
    await logAudit(req, 'team.role_changed', 'User', target.id, {
      role: member.role, isSupervisor: member.isSupervisor, supervisorId: member.supervisorId,
      visibleAgendaIds: member.visibleAgendaIds,
    });
    res.json(member);
  } catch (err) {
    if (err instanceof MembershipError) return res.status(err.status).json({ error: err.message });
    res.status(500).json({ error: 'Erro ao alterar perfil', details: err.message });
  }
});

// DELETE /api/team/:id/permissions - retira as funções avulsas; fica só o papel
router.delete('/:id/permissions', async (req, res) => {
  try {
    const { count } = await prisma.clinicMember.updateMany({
      where: { organizationId: req.access.organizationId, userId: req.params.id },
      data: { permissions: [] },
    });
    if (!count) return res.status(404).json({ error: 'Usuário não encontrado' });
    await logAudit(req, 'team.extra_permissions_removed', 'User', req.params.id, {});
    res.json({ message: 'Acesso extra retirado' });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao retirar acesso extra', details: err.message });
  }
});

// PATCH /api/team/:id/status
router.patch('/:id/status', async (req, res) => {
  try {
    const { status } = req.body;
    if (!['active', 'inactive'].includes(status)) {
      return res.status(400).json({ error: 'Status inválido' });
    }
    const existing = await prisma.user.findFirst({
      where: { id: req.params.id, ...staffWhere(req.access.organizationId) },
      select: { id: true },
    });
    if (!existing) return res.status(404).json({ error: 'Usuário não encontrado' });
    if (existing.id === req.access.userId) {
      return res.status(400).json({ error: 'Você não pode desativar a si mesmo' });
    }
    const user = await prisma.user.update({
      where: { id: existing.id },
      data: { status },
      select: { id: true, name: true, email: true, role: true, status: true }
    });
    await prisma.clinicMember.updateMany({
      where: { organizationId: req.access.organizationId, userId: existing.id },
      data: status === 'active' ? { status: 'active', endedAt: null } : { status: 'suspended' },
    });
    await logAudit(req, 'team.status_changed', 'User', user.id, { status });
    res.json(user);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao alterar status', details: err.message });
  }
});

module.exports = router;
