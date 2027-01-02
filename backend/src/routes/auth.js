const express = require('express');
const bcrypt = require('bcryptjs');
const { PrismaClient, Prisma } = require('@prisma/client');
const { accountBlock, authMiddleware, generateToken } = require('../middleware/auth');
const { effectivePermissions, normalizeRole } = require('../permissions');

const router = express.Router();
const prisma = require('../db');

function isDuplicateConstraintError(error) {
  return Boolean(
    (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') ||
    error?.code === 'P2002' ||
    error?.code === '23505' ||
    error?.meta?.cause?.includes?.('Unique constraint failed') ||
    error?.message?.includes?.('Unique constraint failed') ||
    error?.message?.toLowerCase?.().includes('duplicate key')
  );
}

// POST /api/auth/register
router.post('/register', async (req, res) => {
  try {
    const name = req.body?.name?.trim();
    const email = req.body?.email?.trim()?.toLowerCase();
    const password = req.body?.password;
    const planId = req.body?.planId;

    if (!name || !email || !password) {
      return res.status(400).json({ error: 'Nome, email e senha são obrigatórios' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'A senha deve ter pelo menos 6 caracteres' });
    }

    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) return res.status(409).json({ error: 'Email já cadastrado' });

    const passwordHash = await bcrypt.hash(password, 10);

    // Auto-promote first user to superadmin
    const userCount = await prisma.user.count();
    const isFirstUser = userCount === 0;

    // Todo cadastro cria a própria clínica (o psicólogo autônomo é uma clínica de 1)
    // e quem se cadastra é o dono dela.
    const plan = planId ? await prisma.plan.findUnique({ where: { id: planId } }) : null;
    const user = await prisma.$transaction(async (tx) => {
      let organizationId = null;
      if (!isFirstUser) {
        const slug = email.split('@')[0].replace(/[^a-z0-9]/g, '') + '-' + Date.now().toString(36);
        const trialEndsAt = plan ? new Date() : null;
        if (trialEndsAt) trialEndsAt.setDate(trialEndsAt.getDate() + (plan.trialDays || 7));
        const org = await tx.organization.create({
          data: {
            name: `Consultório ${name.split(' ')[0]}`,
            slug,
            type: 'individual',
            mode: 'clinic',
            plan: plan?.slug || 'basic',
            planId: plan?.id || null,
            maxUsers: plan?.maxUsers || 1,
            status: 'active',
            trialEndsAt,
            email
          }
        });
        organizationId = org.id;
      }

      const created = await tx.user.create({
        data: {
          name,
          email,
          passwordHash,
          role: isFirstUser ? 'superadmin' : 'admin',
          status: 'active',
          organizationId,
          createdAt: new Date()
        },
        select: { id: true, name: true, email: true, role: true }
      });
      if (organizationId) {
        await tx.clinicMember.create({
          data: { organizationId, userId: created.id, role: 'admin', status: 'active', createdBy: created.id },
        });
      }
      return created;
    });

    const token = generateToken(user.id);
    res.status(201).json({ user, token });
  } catch (err) {
    if (isDuplicateConstraintError(err)) {
      return res.status(409).json({ error: 'Email já cadastrado' });
    }
    if (err instanceof Prisma.PrismaClientValidationError) {
      return res.status(400).json({ error: 'Dados inválidos para criar a conta' });
    }
    console.error('register error:', err);
    res.status(500).json({ error: 'Erro interno ao criar conta' });
  }
});

// POST /api/auth/login
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    const user = await prisma.user.findUnique({ where: { email }, include: { organization: { select: { status: true } } } });
    if (!user) return res.status(401).json({ error: 'Credenciais inválidas' });

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) return res.status(401).json({ error: 'Credenciais inválidas' });
    const blocked = await accountBlock(user);
    if (blocked) return res.status(403).json({ error: blocked });

    const token = generateToken(user.id);
    res.json({
      user: { id: user.id, name: user.name, email: user.email, role: user.role },
      token
    });
  } catch (err) {
    res.status(500).json({ error: 'Erro no login', details: err.message });
  }
});

// GET /api/auth/me
router.get('/me', authMiddleware, async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.userId },
      select: {
        id: true, name: true, email: true, role: true, crp: true, phone: true, specialty: true, organizationId: true,
        clinicMemberships: { select: { organizationId: true, role: true, status: true, isSupervisor: true } },
      }
    });
    if (!user) return res.status(404).json({ error: 'Usuário não encontrado' });
    const { clinicMemberships, ...profile } = user;
    const member = clinicMemberships.find((m) => m.organizationId === user.organizationId && m.status === 'active');
    const role = normalizeRole(member?.role || user.role);
    const context = { userId: user.id, organizationId: user.organizationId, role, permissions: [] };
    res.json({
      ...profile,
      role: user.role === 'superadmin' ? 'superadmin' : role,
      is_supervisor: Boolean(member?.isSupervisor),
      permissions: effectivePermissions(context),
    });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao buscar usuário' });
  }
});

// PATCH /api/auth/profile - update own profile
router.patch('/profile', authMiddleware, async (req, res) => {
  try {
    const { name, phone, crp, specialty } = req.body;
    const data = {};
    if (name?.trim()) data.name = name.trim();
    if (phone !== undefined) data.phone = phone?.trim() || null;
    if (crp !== undefined) data.crp = crp?.trim() || null;
    if (specialty !== undefined) data.specialty = specialty?.trim() || null;

    const user = await prisma.user.update({
      where: { id: req.userId },
      data,
      select: { id: true, name: true, email: true, role: true, crp: true, phone: true, specialty: true }
    });
    res.json(user);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao atualizar perfil', details: err.message });
  }
});

// PATCH /api/auth/change-password - change own password
router.patch('/change-password', authMiddleware, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;

    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: 'Senha atual e nova senha são obrigatórias' });
    }

    if (newPassword.length < 6) {
      return res.status(400).json({ error: 'A nova senha deve ter pelo menos 6 caracteres' });
    }

    const user = await prisma.user.findUnique({ where: { id: req.userId } });
    if (!user) return res.status(404).json({ error: 'Usuário não encontrado' });

    const valid = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!valid) return res.status(400).json({ error: 'Senha atual incorreta' });

    const passwordHash = await bcrypt.hash(newPassword, 10);
    await prisma.user.update({
      where: { id: req.userId },
      data: { passwordHash }
    });

    res.json({ message: 'Senha alterada com sucesso' });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao alterar senha', details: err.message });
  }
});

module.exports = router;
