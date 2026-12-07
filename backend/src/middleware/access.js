const prisma = require('../db');
const { hasPermission, canUseScope, normalizeRole, CLINICIAN_ROLES } = require('../permissions');

function deny(res, status, error) {
  return res.status(status).json({ error });
}

/**
 * Carrega o contexto de autorização usado por todas as rotas do modo Clínica.
 * Deve ser registrado depois de `authMiddleware`.
 */
async function loadAccess(req, res, next) {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.userId },
      select: {
        id: true,
        role: true,
        status: true,
        organizationId: true,
        organization: {
          select: {
            id: true,
            mode: true,
            status: true,
            plan: true,
            planId: true,
            planRef: { select: { id: true, name: true, slug: true, hasClinicMode: true } },
          },
        },
      },
    });

    if (!user) return deny(res, 404, 'Usuário não encontrado');
    if (user.status !== 'active') return deny(res, 403, 'Conta desativada');
    if (user.role !== 'superadmin' && user.organization?.status !== 'active') {
      return deny(res, 403, 'Organização inativa ou suspensa');
    }

    let planRef = user.organization?.planRef || null;
    if (!planRef && user.organization?.plan) {
      planRef = await prisma.plan.findFirst({
        where: { slug: user.organization.plan },
        select: { id: true, name: true, slug: true, hasClinicMode: true },
      });
    }

    let clinicMember = null;
    if (user.organizationId) {
      clinicMember = await prisma.clinicMember.findUnique({
        where: {
          organizationId_userId: {
            organizationId: user.organizationId,
            userId: user.id,
          },
        },
        select: {
          id: true,
          role: true,
          status: true,
          permissions: true,
          supervisorId: true,
          isSupervisor: true,
          visibleAgendaIds: true,
        },
      });
    }

    // O vínculo com a clínica é a fonte do papel. Vínculo suspenso ou encerrado
    // bloqueia o acesso (antes caía no users.role e o usuário seguia entrando).
    if (clinicMember && clinicMember.status !== 'active' && user.role !== 'superadmin') {
      return deny(res, 403, 'Seu vínculo com a clínica está suspenso ou encerrado');
    }

    const activeClinicMember = clinicMember?.status === 'active' ? clinicMember : null;
    const rawRole = activeClinicMember?.role || user.role;
    const role = normalizeRole(rawRole);
    const isSupervisor = Boolean(activeClinicMember?.isSupervisor) || rawRole === 'supervisor';
    const context = {
      userId: user.id,
      organizationId: user.organizationId,
      role,
      accountRole: user.role === 'superadmin' ? 'superadmin' : role,
      isSupervisor,
      mode: user.organization?.mode || 'clinic',
      plan: planRef || null,
      canActivateClinic: planRef?.hasClinicMode === true,
      hasActiveClinicMember: Boolean(activeClinicMember),
      permissions: activeClinicMember?.permissions || [],
      supervisorId: activeClinicMember?.supervisorId || null,
      supervisedProfessionalIds: [],
      visibleAgendaIds: [],
    };

    // Agendas liberadas: só valem para colegas psicólogos ainda ativos na clínica.
    const requestedAgendas = (activeClinicMember?.visibleAgendaIds || []).filter((id) => id && id !== user.id);
    if (requestedAgendas.length && user.organizationId) {
      const visible = await prisma.clinicMember.findMany({
        where: {
          organizationId: user.organizationId,
          userId: { in: requestedAgendas },
          status: 'active',
          role: { in: CLINICIAN_ROLES },
        },
        select: { userId: true },
      });
      context.visibleAgendaIds = visible.map((item) => item.userId);
    }

    if (isSupervisor && user.organizationId) {
      const supervised = await prisma.clinicMember.findMany({
        where: {
          organizationId: user.organizationId,
          supervisorId: user.id,
          status: 'active',
        },
        select: { userId: true },
      });
      context.supervisedProfessionalIds = supervised.map((item) => item.userId).filter((id) => id !== user.id);
    }

    req.access = context;
    req.userRole = context.role;
    req.userOrgId = context.organizationId;
    return next();
  } catch (err) {
    return res.status(500).json({ error: 'Erro de autorização', details: err.message });
  }
}

function requireCapability(capability) {
  return (req, res, next) => {
    if (!hasPermission(req.access, capability)) return deny(res, 403, 'Sem permissão para esta ação');
    return next();
  };
}

function requireClinicMember(req, res, next) {
  if (!req.access?.hasActiveClinicMember) return deny(res, 403, 'Vínculo ativo com a clínica necessário');
  if (!canUseScope(req.access, 'clinic')) return deny(res, 403, 'Organização não opera em modo clínico');
  return next();
}

/**
 * O escopo (private/clinic) virou rótulo legado: a visibilidade é decidida por
 * organização e papel em `src/tenant.js`. Aqui só validamos o valor recebido.
 */
function requireScope(...scopes) {
  return (req, res, next) => {
    const requested = req.query?.scope || req.body?.scope || req.params?.scope || scopes[0] || 'private';
    if (!scopes.includes(requested)) return deny(res, 400, 'Escopo inválido');
    req.scope = requested;
    return next();
  };
}

function requireAnyCapability(...capabilities) {
  return (req, res, next) => {
    if (!capabilities.some((capability) => hasPermission(req.access, capability))) {
      return deny(res, 403, 'Sem permissão para esta ação');
    }
    return next();
  };
}

module.exports = {
  deny,
  loadAccess,
  requireAnyCapability,
  requireCapability,
  requireClinicMember,
  requireScope,
};
