const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const { authMiddleware, JWT_SECRET } = require('../middleware/auth');
const { superadminGuard } = require('../middleware/adminGuard');
const { logAudit } = require('../services/auditService');
const { MEMBER_ROLES, setMembership } = require('../services/membershipService');
const { CLINICIAN_ROLES } = require('../permissions');
const { paidInMonth } = require('../services/billingService');

const router = express.Router();
const prisma = require('../db');

// Todas as rotas precisam de auth + superadmin
router.use(authMiddleware);
router.use(superadminGuard);

/** Equipe e pacientes são listas separadas: login de paciente nunca conta como equipe. */
const STAFF = { notIn: ['patient', 'superadmin'] };

/**
 * Antes, suspender a clínica desativava cada pessoa dela. Aqui voltam só essas:
 * ficam de fora quem está desativado no vínculo da equipe e os pacientes que
 * alguém bloqueou de propósito (o bloqueio fica na auditoria).
 */
async function restoreUsersFromOldSuspension(organizationId) {
  const [staff, patients] = await Promise.all([
    prisma.user.findMany({
      where: {
        organizationId, status: 'inactive', role: STAFF,
        clinicMemberships: { some: { organizationId, status: 'active' } },
      },
      select: { id: true },
    }),
    prisma.user.findMany({ where: { organizationId, status: 'inactive', role: 'patient' }, select: { id: true, patientId: true } }),
  ]);
  const blocks = patients.length ? await prisma.auditEvent.findMany({
    where: {
      action: { in: ['patient.portal_access_updated', 'team.status_changed', 'admin.user_status_changed'] },
      entityId: { in: patients.flatMap((u) => [u.id, u.patientId]).filter(Boolean) },
    },
    select: { entityId: true, details: true },
    orderBy: { createdAt: 'asc' },
  }) : [];
  // Vale a última situação registrada de cada um.
  const last = new Map(blocks.map((event) => [event.entityId, event.details?.status]));
  const isBlocked = (id) => last.get(id) === 'inactive';
  const ids = [...staff, ...patients.filter((u) => !isBlocked(u.id) && !isBlocked(u.patientId))].map((u) => u.id);
  if (ids.length) await prisma.user.updateMany({ where: { id: { in: ids } }, data: { status: 'active' } });
  return ids.length;
}

// ========== ORGANIZAÇÕES ==========

// GET /api/admin/organizations
router.get('/organizations', async (req, res) => {
  try {
    const { status, type, search, page = 1, limit = 20 } = req.query;
    const where = {};
    if (status) where.status = status;
    if (type) where.type = type;
    if (search) {
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { email: { contains: search, mode: 'insensitive' } },
        { slug: { contains: search, mode: 'insensitive' } },
      ];
    }

    const [data, total] = await Promise.all([
      prisma.organization.findMany({
        where,
        include: {
          _count: { select: { users: { where: { role: STAFF } } } },
          planRef: { select: { name: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip: (Number(page) - 1) * Number(limit),
        take: Number(limit),
      }),
      prisma.organization.count({ where })
    ]);

    res.json({ data, total, page: Number(page), limit: Number(limit) });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao listar organizações', details: err.message });
  }
});

// POST /api/admin/organizations
router.post('/organizations', async (req, res) => {
  try {
    const { name, slug, type, plan, planId, email, phone, cnpj, address, maxUsers } = req.body;

    const existing = await prisma.organization.findUnique({ where: { slug } });
    if (existing) return res.status(400).json({ error: 'Slug já em uso' });

    const org = await prisma.organization.create({
      data: {
        name,
        slug,
        type: type || 'clinic',
        plan: plan || 'basic',
        planId: planId || null,
        mode: 'clinic',
        email,
        phone,
        cnpj,
        address,
        maxUsers: maxUsers || (type === 'individual' ? 1 : 5),
      }
    });

    res.status(201).json(org);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao criar organização', details: err.message });
  }
});

// PATCH /api/admin/organizations/:id
router.patch('/organizations/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const {
      name, slug, type, plan, planId, email, phone, cnpj, address,
      maxUsers, portalSlug,
    } = req.body || {};
    const data = {};
    if (name !== undefined) data.name = name;
    if (slug !== undefined) data.slug = slug;
    if (type !== undefined) data.type = type;
    if (plan !== undefined) data.plan = plan;
    if (planId !== undefined) data.planId = planId || null;
    if (email !== undefined) data.email = email || null;
    if (phone !== undefined) data.phone = phone || null;
    if (cnpj !== undefined) data.cnpj = cnpj || null;
    if (address !== undefined) data.address = address || null;
    if (maxUsers !== undefined) data.maxUsers = Number(maxUsers);
    if (portalSlug !== undefined) data.portalSlug = portalSlug || null;

    const org = await prisma.organization.update({ where: { id }, data });
    await logAudit(req, 'admin.organization_updated', 'Organization', org.id, Object.keys(data));
    res.json(org);
  } catch (err) {
    if (err.code === 'P2002') return res.status(400).json({ error: 'Slug já está em uso' });
    res.status(500).json({ error: 'Erro ao atualizar organização', details: err.message });
  }
});

// PATCH /api/admin/organizations/:id/status
router.patch('/organizations/:id/status', async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    if (!['active', 'inactive', 'suspended'].includes(status)) {
      return res.status(400).json({ error: 'Status inválido' });
    }

    const data = { status };
    if (status === 'suspended') data.suspendedAt = new Date();
    if (status === 'active') data.suspendedAt = null;

    const before = await prisma.organization.findUnique({ where: { id }, select: { status: true } });
    if (!before) return res.status(404).json({ error: 'Clínica não encontrada' });
    // A suspensão da clínica já bloqueia todos (accountBlock); as contas não mudam.
    const org = await prisma.organization.update({ where: { id }, data });
    const restored = status === 'active' && before.status !== 'active' ? await restoreUsersFromOldSuspension(id) : 0;
    await logAudit(req, 'admin.organization_status_changed', 'Organization', id, { status, restored });

    res.json({ ...org, restored });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao alterar status', details: err.message });
  }
});

// ========== USUÁRIOS ==========

// GET /api/admin/users - kind=staff (equipe e superadmins) ou kind=patient (portal)
router.get('/users', async (req, res) => {
  try {
    const { organizationId, role, kind, status, search, page = 1, limit = 20 } = req.query;
    const where = {};
    if (organizationId) where.organizationId = organizationId;
    where.role = kind === 'patient' ? 'patient' : { not: 'patient' };
    if (kind !== 'patient' && role && role !== 'patient') where.role = role;
    if (status) where.status = status;
    if (search) {
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { email: { contains: search, mode: 'insensitive' } },
      ];
    }

    const [data, total] = await Promise.all([
      prisma.user.findMany({
        where,
        select: {
          id: true, name: true, email: true, role: true, status: true, createdAt: true,
          organizationId: true, crp: true, phone: true, specialty: true,
          organization: { select: { name: true, slug: true } },
          _count: { select: { patients: true, appointments: true } }
        },
        orderBy: { createdAt: 'desc' },
        skip: (Number(page) - 1) * Number(limit),
        take: Number(limit),
      }),
      prisma.user.count({ where })
    ]);

    res.json({ data, total, page: Number(page), limit: Number(limit) });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao listar usuários', details: err.message });
  }
});

// POST /api/admin/users
router.post('/users', async (req, res) => {
  try {
    const name = req.body?.name?.trim();
    const email = req.body?.email?.trim()?.toLowerCase();
    const password = req.body?.password;
    const role = req.body?.role;
    const organizationId = req.body?.organizationId;

    if (!name || !email || !password) {
      return res.status(400).json({ error: 'Nome, email e senha são obrigatórios' });
    }
    if (String(password).length < 6) {
      return res.status(400).json({ error: 'A senha deve ter ao menos 6 caracteres' });
    }

    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) return res.status(400).json({ error: 'Email já cadastrado' });

    if (organizationId) {
      const org = await prisma.organization.findUnique({ where: { id: organizationId } });
      if (!org) return res.status(404).json({ error: 'Organização não encontrada' });

      const userCount = await prisma.user.count({ where: { organizationId, role: { notIn: ['patient', 'superadmin'] } } });
      if (userCount >= org.maxUsers) {
        return res.status(400).json({ error: `Limite de ${org.maxUsers} usuários atingido nesta organização` });
      }
    }

    const crp = req.body?.crp?.trim() || null;
    const phone = req.body?.phone?.trim() || null;
    const specialty = req.body?.specialty?.trim() || null;

    const passwordHash = await bcrypt.hash(password, 10);
    const user = await prisma.$transaction(async (tx) => {
    const created = await tx.user.create({
      data: {
        name,
        email,
        passwordHash,
        role: role || 'professional',
        status: 'active',
        createdAt: new Date(),
        organizationId,
        crp,
        phone,
        specialty
      },
      select: { id: true, name: true, email: true, role: true, status: true, organizationId: true, crp: true, phone: true, specialty: true }
    });
    // Quem entra pelo painel já nasce com o vínculo da clínica, fonte do papel.
    if (organizationId && MEMBER_ROLES.includes(created.role)) {
      await setMembership({ organizationId, userId: created.id, role: created.role, actorId: req.userId }, tx);
    }
    return created;
    });

    res.status(201).json(user);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao criar usuário', details: err.message });
  }
});

// PATCH /api/admin/users/:id/status
router.patch('/users/:id/status', async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    if (!['active', 'inactive'].includes(status)) {
      return res.status(400).json({ error: 'Status inválido' });
    }

    if (id === req.userId) return res.status(400).json({ error: 'Você não pode desativar a própria conta' });

    const user = await prisma.user.update({
      where: { id },
      data: { status },
      select: { id: true, name: true, email: true, role: true, status: true, organizationId: true }
    });
    if (user.organizationId) {
      await prisma.clinicMember.updateMany({
        where: { organizationId: user.organizationId, userId: id },
        data: status === 'active' ? { status: 'active', endedAt: null } : { status: 'suspended' },
      });
    }

    await logAudit(req, 'admin.user_status_changed', 'User', id, { status });

    res.json(user);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao alterar status do usuário', details: err.message });
  }
});

// PATCH /api/admin/users/:id/role
router.patch('/users/:id/role', async (req, res) => {
  try {
    const { id } = req.params;
    const { role } = req.body;

    if (!['professional', 'admin', 'superadmin', 'secretary', 'financial', 'secretary_financial'].includes(role)) {
      return res.status(400).json({ error: 'Perfil inválido' });
    }

    if (id === req.userId) return res.status(400).json({ error: 'Você não pode mudar o próprio papel' });

    const target = await prisma.user.findUnique({ where: { id } });
    if (!target) return res.status(404).json({ error: 'Usuário não encontrado' });
    if (target.role === 'patient') {
      return res.status(400).json({ error: 'Este é o login de um paciente. Crie outra conta para a equipe.' });
    }

    const user = await prisma.user.update({
      where: { id },
      data: { role },
      select: { id: true, name: true, email: true, role: true, status: true }
    });
    // O papel que vale é o do vínculo: sem isto, a troca não tinha efeito.
    if (target.organizationId && MEMBER_ROLES.includes(role)) {
      await prisma.clinicMember.updateMany({
        where: { organizationId: target.organizationId, userId: id },
        data: {
          role,
          ...(role === 'professional' ? {} : { supervisorId: null, visibleAgendaIds: [] }),
          ...(CLINICIAN_ROLES.includes(role) ? {} : { isSupervisor: false }),
        },
      });
    }

    await logAudit(req, 'admin.user_role_changed', 'User', id, { from: target.role, to: role });

    res.json(user);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao alterar perfil', details: err.message });
  }
});

// PATCH /api/admin/users/:id/password - redefine a senha de qualquer usuário
router.patch('/users/:id/password', async (req, res) => {
  try {
    const { password } = req.body || {};
    if (!password || String(password).length < 6) {
      return res.status(400).json({ error: 'A senha deve ter ao menos 6 caracteres' });
    }
    const target = await prisma.user.findUnique({
      where: { id: req.params.id },
      select: { id: true, name: true, email: true, role: true },
    });
    if (!target) return res.status(404).json({ error: 'Usuário não encontrado' });

    await prisma.user.update({
      where: { id: target.id },
      data: { passwordHash: await bcrypt.hash(String(password), 10) },
    });
    await logAudit(req, 'admin.user_password_reset', 'User', target.id, { email: target.email });
    res.json({ message: 'Senha redefinida com sucesso', user: target });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao redefinir senha', details: err.message });
  }
});

// POST /api/admin/users/:id/assist - acesso temporário à conta do cliente
router.post('/users/:id/assist', async (req, res) => {
  try {
    const target = await prisma.user.findUnique({
      where: { id: req.params.id },
      select: { id: true, name: true, email: true, role: true, status: true },
    });
    if (!target) return res.status(404).json({ error: 'Usuário não encontrado' });
    if (target.role === 'superadmin') {
      return res.status(403).json({ error: 'Não é possível acessar outra conta superadmin' });
    }

    const token = jwt.sign({ userId: target.id }, JWT_SECRET, { expiresIn: '15m' });
    await logAudit(req, 'admin.assisted_access', 'User', target.id, {
      email: target.email,
      reason: req.body?.reason || 'Ajuste administrativo',
    });
    res.json({ token, user: target, expiresIn: '15m' });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao gerar acesso assistido', details: err.message });
  }
});

// ========== MÉTRICAS GLOBAIS ==========

// GET /api/admin/metrics
router.get('/metrics', async (req, res) => {
  try {
    const [
      totalOrgs,
      activeOrgs,
      suspendedOrgs,
      totalUsers,
      activeUsers,
      portalUsers,
      totalPatients,
      totalAppointments,
      monthlyAppointments,
      monthRevenue,
      planBreakdown
    ] = await Promise.all([
      prisma.organization.count(),
      prisma.organization.count({ where: { status: 'active' } }),
      prisma.organization.count({ where: { status: 'suspended' } }),
      prisma.user.count({ where: { role: STAFF } }),
      prisma.user.count({ where: { status: 'active', role: STAFF } }),
      prisma.user.count({ where: { status: 'active', role: 'patient' } }),
      prisma.patient.count(),
      prisma.appointment.count(),
      prisma.appointment.count({
        where: {
          date: {
            gte: new Date(new Date().getFullYear(), new Date().getMonth(), 1)
          }
        }
      }),
      prisma.account.aggregate({ _sum: { value: true }, where: { type: 'receivable', ...paidInMonth() } }),
      prisma.organization.groupBy({ by: ['plan'], _count: { id: true } })
    ]);

    res.json({
      organizations: { total: totalOrgs, active: activeOrgs, suspended: suspendedOrgs },
      users: { total: totalUsers, active: activeUsers },
      patients: { total: totalPatients, withPortal: portalUsers },
      appointments: { total: totalAppointments, monthly: monthlyAppointments },
      revenue: { monthly: Number(monthRevenue._sum.value || 0) },
      planBreakdown: planBreakdown.map(p => ({ plan: p.plan, count: p._count.id }))
    });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao buscar métricas', details: err.message });
  }
});

// ========== PLANOS ==========

// POST /api/admin/organizations/:id/subscription
router.post('/organizations/:id/subscription', async (req, res) => {
  try {
    const { id } = req.params;
    const { plan, value, startDate, endDate } = req.body;

    // Atualiza plano da organização
    await prisma.organization.update({ where: { id }, data: { plan } });

    // Cria registro de assinatura
    const subscription = await prisma.subscription.create({
      data: {
        organizationId: id,
        plan,
        value: value || 0,
        startDate: new Date(startDate || Date.now()),
        endDate: endDate ? new Date(endDate) : null,
        status: 'active'
      }
    });

    res.status(201).json(subscription);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao criar assinatura', details: err.message });
  }
});

module.exports = router;
