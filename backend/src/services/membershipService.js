const defaultPrisma = require('../db');
const { CLINICIAN_ROLES } = require('../permissions');

/** Papéis que podem ser atribuídos a um membro da clínica. */
const MEMBER_ROLES = ['admin', 'professional', 'secretary', 'financial', 'secretary_financial'];

class MembershipError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

/**
 * Normaliza o papel recebido. "supervisor" (legado) vira psicólogo com a
 * marcação de supervisor; "psychologist" vira "professional".
 */
function normalizeMemberInput({ role, isSupervisor }) {
  let normalizedRole = role === 'psychologist' ? 'professional' : role;
  let supervisor = Boolean(isSupervisor);
  if (normalizedRole === 'supervisor') {
    normalizedRole = 'professional';
    supervisor = true;
  }
  if (!MEMBER_ROLES.includes(normalizedRole)) {
    throw new MembershipError('Perfil inválido. Use: dono, psicólogo, secretária, financeiro ou secretária+financeiro.');
  }
  // Só psicólogos (e o dono) podem supervisionar.
  if (supervisor && !CLINICIAN_ROLES.includes(normalizedRole)) {
    throw new MembershipError('Somente psicólogos podem ser supervisores');
  }
  return { role: normalizedRole, isSupervisor: supervisor };
}

/**
 * Valida a lista de agendas liberadas. Só psicólogos recebem a lista (dono e
 * secretária já veem todas); cada ID precisa ser um psicólogo ativo da clínica.
 * Retorna undefined quando a lista não foi enviada (mantém a atual).
 */
async function resolveVisibleAgendaIds(prisma, { organizationId, userId, role, visibleAgendaIds }) {
  if (role !== 'professional') return [];
  if (visibleAgendaIds === undefined) return undefined;
  if (!Array.isArray(visibleAgendaIds)) throw new MembershipError('Lista de agendas inválida');
  const ids = [...new Set(visibleAgendaIds.filter((id) => typeof id === 'string' && id && id !== userId))];
  if (!ids.length) return [];
  const found = await prisma.clinicMember.findMany({
    where: { organizationId, userId: { in: ids }, status: 'active', role: { in: CLINICIAN_ROLES } },
    select: { userId: true },
  });
  if (found.length !== ids.length) throw new MembershipError('Agenda inválida: escolha psicólogos ativos desta clínica');
  return ids;
}

/**
 * Grava o vínculo do usuário com a clínica e espelha o papel em users.role,
 * para que exista uma única fonte de papel.
 */
async function setMembership(prisma, {
  organizationId, userId, role, isSupervisor, supervisorId, permissions, visibleAgendaIds, actorId,
}) {
  const normalized = normalizeMemberInput({ role, isSupervisor });
  const agendaIds = await resolveVisibleAgendaIds(prisma, {
    organizationId, userId, role: normalized.role, visibleAgendaIds,
  });

  if (supervisorId) {
    if (supervisorId === userId) throw new MembershipError('O psicólogo não pode supervisionar a si mesmo');
    if (normalized.role !== 'professional') throw new MembershipError('Só psicólogos têm supervisor');
    const supervisor = await prisma.clinicMember.findFirst({
      where: {
        organizationId,
        userId: supervisorId,
        status: 'active',
        OR: [{ isSupervisor: true }, { role: 'admin' }],
      },
      select: { id: true },
    });
    if (!supervisor) throw new MembershipError('Supervisor inválido: marque o psicólogo como supervisor antes');
  }

  const data = {
    role: normalized.role,
    isSupervisor: normalized.isSupervisor,
    supervisorId: supervisorId || null,
    ...(Array.isArray(permissions) ? { permissions } : {}),
    ...(agendaIds !== undefined ? { visibleAgendaIds: agendaIds } : {}),
  };

  const member = await prisma.clinicMember.upsert({
    where: { organizationId_userId: { organizationId, userId } },
    create: { organizationId, userId, ...data, status: 'active', createdBy: actorId || null },
    // Editar não reativa quem está desativado: isso é só do botão Ativar.
    update: data,
    include: { user: { select: { id: true, name: true, email: true } } },
  });
  await prisma.user.update({ where: { id: userId }, data: { role: normalized.role } });

  // Quem deixa de ser supervisor deixa de supervisionar.
  if (!normalized.isSupervisor && normalized.role !== 'admin') {
    await prisma.clinicMember.updateMany({
      where: { organizationId, supervisorId: userId },
      data: { supervisorId: null },
    });
  }
  return member;
}

module.exports = {
  MEMBER_ROLES,
  MembershipError,
  normalizeMemberInput,
  setMembership: (args, prisma = defaultPrisma) => setMembership(prisma, args),
};
