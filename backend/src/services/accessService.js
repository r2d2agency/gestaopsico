const defaultPrisma = require('../db');
const { hasPermission, CLINICIAN_ROLES } = require('../permissions');
const tenant = require('../tenant');

/**
 * Cria os serviços de acesso com um cliente Prisma injetável. A injeção permite
 * testar negações de acesso sem banco de dados real.
 *
 * Todas as checagens passam por `src/tenant.js`: mesma organização e papel.
 */
function createAccessService(prisma = defaultPrisma) {
  /**
   * Resolve um ID de profissional enviado pelo cliente. Nunca confia no valor
   * recebido sem verificar organização, vínculo ativo e papel do solicitante.
   * Psicólogo só pode indicar a si mesmo; dono e secretária indicam qualquer
   * psicólogo ativo da clínica.
   */
  async function resolveProfessionalId(context, requestedId, capability = 'agenda:manage') {
    if (!hasPermission(context, capability)) return null;
    if (!requestedId || requestedId === 'all' || requestedId === context.userId) {
      // Secretária e financeiro não atendem: precisam indicar o psicólogo.
      return CLINICIAN_ROLES.includes(context.role) ? context.userId : null;
    }
    if (!context.organizationId) return null;
    if (!tenant.isOrgWide(context, 'agenda')) return null;

    const professional = await prisma.user.findFirst({
      where: { id: requestedId, status: 'active', organizationId: context.organizationId },
      select: { id: true, role: true },
    });
    if (!professional) return null;

    const member = await prisma.clinicMember.findFirst({
      where: {
        organizationId: context.organizationId,
        userId: requestedId,
        status: 'active',
        role: { in: CLINICIAN_ROLES },
      },
      select: { id: true },
    });
    if (!member) return null;
    return requestedId;
  }

  async function hasActiveLink(context, patientId) {
    if (!context.organizationId || !prisma.patientClinicLink) return false;
    const link = await prisma.patientClinicLink.findFirst({
      where: {
        organizationId: context.organizationId,
        patientId,
        professionalId: context.userId,
        OR: [{ validUntil: null }, { validUntil: { gt: new Date() } }],
      },
      select: { id: true },
    });
    return Boolean(link);
  }

  async function canAccessPatient(context, patientId, capability = 'patient:read') {
    if (!patientId) return null;
    const patient = await prisma.patient.findFirst({
      where: { id: patientId },
      select: { id: true, professionalId: true, organizationId: true, scope: true },
    });
    if (!patient || !tenant.sameTenant(context, patient)) return null;
    const check = capability === 'patient:manage' ? tenant.canManagePatient : tenant.canReadPatient;
    if (check(context, patient)) return patient;
    if (await hasActiveLink(context, patientId) && check(context, patient, { linked: true })) return patient;
    return null;
  }

  async function canAccessAppointment(context, appointmentId, capability = 'agenda:read') {
    const appointment = await prisma.appointment.findFirst({
      where: { id: appointmentId },
      select: { id: true, professionalId: true, organizationId: true, scope: true, patientId: true },
    });
    if (!appointment) return null;
    const check = capability === 'agenda:manage' ? tenant.canManageAppointment : tenant.canReadAppointment;
    return check(context, appointment) ? appointment : null;
  }

  async function canAccessRecord(context, recordId, capability = 'record:read') {
    const record = await prisma.record.findFirst({
      where: { id: recordId },
      select: {
        id: true,
        professionalId: true,
        organizationId: true,
        scope: true,
        patientId: true,
        appointmentId: true,
      },
    });
    if (!record) return null;
    const check = capability === 'record:write' ? tenant.canWriteRecord : tenant.canReadRecord;
    return check(context, record) ? record : null;
  }

  async function canAccessCouple(context, coupleId) {
    const where = tenant.coupleWhere(context);
    if (!coupleId || !where) return null;
    return prisma.couple.findFirst({ where: { id: coupleId, ...where }, select: { id: true, professionalId: true } });
  }

  return {
    canAccessAppointment,
    canAccessCouple,
    canAccessPatient,
    canAccessRecord,
    resolveProfessionalId,
  };
}

const defaultService = createAccessService();

module.exports = {
  ...defaultService,
  createAccessService,
};
