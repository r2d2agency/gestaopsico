/**
 * Isolamento multi-tenant e visibilidade por papel.
 *
 * Toda organização é uma clínica (o psicólogo autônomo é uma clínica de 1).
 * Pacientes, consultas, prontuários, contas e pagamentos têm `organizationId`,
 * e TODA consulta ao banco passa por um dos filtros abaixo. O campo legado
 * `scope` (private/clinic) não decide mais quem vê o quê.
 *
 * Quem vê o quê:
 *   - Dono (admin): tudo da clínica, inclusive prontuários.
 *   - Secretária: agenda de todos, pacientes (só dados cadastrais), cobranças.
 *   - Financeiro: financeiro de todos; agenda e pacientes só para leitura.
 *   - Psicólogo: a própria agenda, os próprios pacientes e prontuários.
 *   - Psicólogo supervisor: além do seu, lê pacientes, agenda e prontuários dos
 *     psicólogos que supervisiona (somente leitura).
 *   - Agendas liberadas: o dono pode liberar a um psicólogo a agenda de colegas
 *     escolhidos. Só a agenda, para leitura: sem pacientes, prontuários nem
 *     dados clínicos.
 *
 * Módulo puro (sem Prisma) para ser testável isoladamente.
 */
const { hasCapability, normalizeRole, CLINICIAN_ROLES } = require('./permissions');

const ORG_WIDE_ROLES = {
  agenda: ['admin', 'superadmin', 'secretary', 'secretary_financial', 'financial'],
  patient: ['admin', 'superadmin', 'secretary', 'secretary_financial', 'financial'],
  finance: ['admin', 'superadmin', 'secretary', 'secretary_financial', 'financial'],
  record: ['admin', 'superadmin'],
};

/** Campos clínicos do cadastro do paciente que só psicólogos podem ver. */
const CLINICAL_PATIENT_FIELDS = [
  'clinicalNotes',
  'healthHistory',
  'medications',
  'allergies',
  'emotionalPatterns',
  'triggers',
  'defenseMechanisms',
];

function roleOf(ctx) {
  return normalizeRole(ctx?.role);
}

function can(ctx, capability) {
  return hasCapability(ctx?.role, capability, ctx?.permissions);
}

/** O papel enxerga a área inteira da organização (e não só o que é dele)? */
function isOrgWide(ctx, area) {
  return Boolean(ctx?.organizationId) && ORG_WIDE_ROLES[area].includes(roleOf(ctx));
}

/** Psicólogos e o dono podem ver dados clínicos; secretária e financeiro não. */
function canSeeClinicalData(ctx) {
  return CLINICIAN_ROLES.includes(roleOf(ctx));
}

function supervisedIds(ctx) {
  return Array.isArray(ctx?.supervisedProfessionalIds) ? ctx.supervisedProfessionalIds : [];
}

/** Outros psicólogos cuja agenda o usuário lê: supervisionados + agendas liberadas. */
function extraAgendaIds(ctx) {
  const visible = Array.isArray(ctx?.visibleAgendaIds) ? ctx.visibleAgendaIds : [];
  return [...new Set([...supervisedIds(ctx), ...visible])].filter((id) => id && id !== ctx?.userId);
}

/**
 * Filtro da organização. Usuários legados sem organização só enxergam o que é
 * deles (o filtro por profissional é aplicado por quem chama).
 */
function orgFilter(ctx) {
  return ctx?.organizationId ? { organizationId: ctx.organizationId } : {};
}

/** O objeto pertence à mesma organização do usuário? */
function sameTenant(ctx, obj) {
  if (!obj) return false;
  if (ctx?.organizationId) return obj.organizationId === ctx.organizationId;
  return !obj.organizationId;
}

function activeLinkFilter(ctx) {
  return {
    professionalId: ctx.userId,
    organizationId: ctx.organizationId,
    OR: [{ validUntil: null }, { validUntil: { gt: new Date() } }],
  };
}

// ---------------------------------------------------------------------------
// Filtros de listagem (Prisma where). Retornam null quando o acesso é negado.
// ---------------------------------------------------------------------------

function patientWhere(ctx) {
  if (!ctx?.userId || !can(ctx, 'patient:read')) return null;
  if (isOrgWide(ctx, 'patient')) return { organizationId: ctx.organizationId };
  const or = [{ professionalId: ctx.userId }];
  if (ctx.organizationId) or.push({ clinicLinks: { some: activeLinkFilter(ctx) } });
  const supervised = supervisedIds(ctx);
  if (supervised.length) or.push({ professionalId: { in: supervised } });
  return { ...orgFilter(ctx), AND: [{ OR: or }] };
}

/**
 * @param {string} [professionalId] filtro opcional por profissional ('all' = todos).
 */
function appointmentWhere(ctx, professionalId) {
  if (!ctx?.userId || !can(ctx, 'agenda:read')) return null;
  const specific = professionalId && professionalId !== 'all' ? professionalId : null;
  if (isOrgWide(ctx, 'agenda')) {
    return { organizationId: ctx.organizationId, ...(specific ? { professionalId: specific } : {}) };
  }
  const allowed = [ctx.userId, ...extraAgendaIds(ctx)];
  if (specific) {
    if (!allowed.includes(specific)) return null;
    return { ...orgFilter(ctx), professionalId: specific };
  }
  // 'all' = todas as agendas que este psicólogo pode ver.
  if (professionalId === 'all' && allowed.length > 1) {
    return { ...orgFilter(ctx), professionalId: { in: allowed } };
  }
  return { ...orgFilter(ctx), professionalId: ctx.userId };
}

function recordWhere(ctx) {
  if (!ctx?.userId || !can(ctx, 'record:read')) return null;
  if (isOrgWide(ctx, 'record')) return { organizationId: ctx.organizationId };
  return { ...orgFilter(ctx), professionalId: { in: [ctx.userId, ...supervisedIds(ctx)] } };
}

/**
 * Casais. O casal não guarda a organização: vale a do psicólogo responsável.
 * Dono, secretária e financeiro veem todos; supervisor lê os dos supervisionados.
 */
function coupleWhere(ctx) {
  if (!ctx?.userId || !can(ctx, 'patient:read')) return null;
  const professional = { organizationId: ctx.organizationId || null };
  if (isOrgWide(ctx, 'patient')) return { professional };
  return { professional, professionalId: { in: [ctx.userId, ...supervisedIds(ctx)] } };
}

/** Só psicólogos mexem em casais: o dono em todos, o psicólogo nos dele. */
function coupleManageWhere(ctx) {
  if (!canSeeClinicalData(ctx)) return null;
  const where = coupleWhere(ctx);
  return where && !isOrgWide(ctx, 'patient') ? { ...where, professionalId: ctx.userId } : where;
}

/** Contas a pagar/receber (Account). */
function accountWhere(ctx) {
  if (!ctx?.userId || !can(ctx, 'finance:read')) return null;
  if (isOrgWide(ctx, 'finance')) return { organizationId: ctx.organizationId };
  return { ...orgFilter(ctx), professionalId: ctx.userId };
}

/** Pagamentos (Payment), que não têm profissional próprio. */
function paymentWhere(ctx) {
  if (!ctx?.userId || !can(ctx, 'finance:read')) return null;
  if (isOrgWide(ctx, 'finance')) return { organizationId: ctx.organizationId };
  return { ...orgFilter(ctx), appointment: { professionalId: ctx.userId } };
}

// ---------------------------------------------------------------------------
// Checagens de um objeto já carregado (precisa de organizationId e professionalId)
// ---------------------------------------------------------------------------

function canReadPatient(ctx, patient, { linked = false } = {}) {
  if (!can(ctx, 'patient:read') || !sameTenant(ctx, patient)) return false;
  if (isOrgWide(ctx, 'patient')) return true;
  return patient.professionalId === ctx.userId || linked || supervisedIds(ctx).includes(patient.professionalId);
}

function canManagePatient(ctx, patient, { linked = false } = {}) {
  if (!can(ctx, 'patient:manage') || !sameTenant(ctx, patient)) return false;
  if (isOrgWide(ctx, 'patient')) return true;
  return patient.professionalId === ctx.userId || linked;
}

function canReadAppointment(ctx, appointment) {
  if (!can(ctx, 'agenda:read') || !sameTenant(ctx, appointment)) return false;
  if (isOrgWide(ctx, 'agenda')) return true;
  return appointment.professionalId === ctx.userId || extraAgendaIds(ctx).includes(appointment.professionalId);
}

function canManageAppointment(ctx, appointment) {
  if (!can(ctx, 'agenda:manage') || !sameTenant(ctx, appointment)) return false;
  if (isOrgWide(ctx, 'agenda')) return true;
  return appointment.professionalId === ctx.userId;
}

function canReadRecord(ctx, record) {
  if (!can(ctx, 'record:read') || !sameTenant(ctx, record)) return false;
  if (isOrgWide(ctx, 'record')) return true;
  return record.professionalId === ctx.userId || supervisedIds(ctx).includes(record.professionalId);
}

/** Quem só vê a agenda de um colega recebe horário e paciente, sem notas, valor nem contato. */
function visibleAppointment(ctx, appointment) {
  if (canManageAppointment(ctx, appointment) || canReadRecord(ctx, appointment)) return appointment;
  const copy = { ...appointment };
  for (const field of ['secretaryNote', 'value', 'paymentStatus', 'contactPhone', 'contactName', 'patientReview', 'accountId']) delete copy[field];
  if (copy.type !== 'blocked') delete copy.notes;
  return copy;
}

/** Só o autor edita o prontuário; dono e supervisor apenas leem. */
function canWriteRecord(ctx, record) {
  if (!can(ctx, 'record:write') || !sameTenant(ctx, record)) return false;
  return record.professionalId === ctx.userId;
}

function canReadAccount(ctx, account) {
  if (!can(ctx, 'finance:read') || !sameTenant(ctx, account)) return false;
  if (isOrgWide(ctx, 'finance')) return true;
  return account.professionalId === ctx.userId;
}

function canManageAccount(ctx, account) {
  return can(ctx, 'finance:manage') && canReadAccount(ctx, account);
}

/**
 * Remove do paciente os campos clínicos quando o usuário não é psicólogo.
 * Com `force`, remove sempre (ex.: psicólogo vendo agenda liberada de colega).
 */
function stripClinicalPatientFields(ctx, patient, { force = false } = {}) {
  if (!patient || (!force && canSeeClinicalData(ctx))) return patient;
  const copy = { ...patient };
  for (const field of CLINICAL_PATIENT_FIELDS) delete copy[field];
  return copy;
}

module.exports = {
  CLINICAL_PATIENT_FIELDS,
  accountWhere,
  appointmentWhere,
  canManageAccount,
  canManageAppointment,
  canManagePatient,
  canReadAccount,
  canReadAppointment,
  canReadPatient,
  canReadRecord,
  canSeeClinicalData,
  canWriteRecord,
  coupleManageWhere,
  coupleWhere,
  extraAgendaIds,
  isOrgWide,
  orgFilter,
  patientWhere,
  paymentWhere,
  recordWhere,
  sameTenant,
  stripClinicalPatientFields,
  visibleAppointment,
  supervisedIds,
};
