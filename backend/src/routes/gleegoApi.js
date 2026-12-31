/**
 * API chamada pelo servidor do Whats Gleego. Contrato em docs/INTEGRACAO_WHATS_GLEEGO.md.
 * Autentica pela chave do acesso (X-API-Key) e só alcança as agendas dele.
 */
const express = require('express');
const prisma = require('../db');
const { CLINICIAN_ROLES } = require('../permissions');
const { logAudit } = require('../services/auditService');
const { notifyUsers } = require('../services/notificationService');
const { removeReceivableForAppointment, sessionBillingValue } = require('../services/billingService');
const {
  ACTIVE_STATUSES, GleegoError, addDays, bookingRules, clinicNow, dayKey, freeSlots,
  hashKey, parseDay, phoneKey, publicAppointment, toMinutes,
} = require('../services/gleegoService');
const { claimDue } = require('../services/messageService');

const router = express.Router();
const MAX_AGENDA_DAYS = 62;
const MAX_SLOT_DAYS = 14;

function handle(fn) {
  return async (req, res, next) => {
    try {
      await fn(req, res, next);
    } catch (err) {
      if (err instanceof GleegoError) {
        return res.status(err.status).json({ error: err.message, codigo: err.code, ...err.extra });
      }
      console.error('API Whats Gleego:', err);
      return res.status(500).json({ error: 'Erro interno', codigo: 'ERRO_INTERNO' });
    }
  };
}

const authenticate = handle(async (req, res, next) => {
  const key = req.get('x-api-key');
  const access = key && await prisma.gleegoAccess.findUnique({
    where: { keyHash: hashKey(key) },
    include: { organization: { select: { id: true, name: true, status: true, settings: true } } },
  });
  if (!access || access.revokedAt || access.organization.status !== 'active') {
    throw new GleegoError(401, 'CHAVE_INVALIDA', 'Chave inválida ou acesso encerrado');
  }
  // Quem saiu da clínica deixa de aparecer, mesmo que continue na lista.
  const members = await prisma.clinicMember.findMany({
    where: {
      organizationId: access.organizationId, status: 'active',
      role: { in: CLINICIAN_ROLES }, userId: { in: access.professionalIds },
    },
    select: { user: { select: { id: true, name: true } } },
  });
  req.gleego = {
    access,
    agendas: members.map((m) => m.user),
    rules: bookingRules(access.organization.settings),
  };
  req.access = { organizationId: access.organizationId, userId: null };
  if (!access.lastUsedAt || Date.now() - access.lastUsedAt.getTime() > 60000) {
    await prisma.gleegoAccess.update({ where: { id: access.id }, data: { lastUsedAt: new Date() } });
  }
  next();
});

const only = (kind) => handle(async (req, res, next) => {
  if (req.gleego.access.kind !== kind) {
    throw new GleegoError(403, 'SEM_PERMISSAO', 'Este acesso não permite esta operação');
  }
  next();
});

function requireAgenda(req, id) {
  const agenda = req.gleego.agendas.find((a) => a.id === id);
  if (!agenda) throw new GleegoError(403, 'AGENDA_NAO_LIBERADA', 'Agenda não liberada para este acesso');
  return agenda;
}

function requireDay(value, field) {
  const day = parseDay(value);
  if (!day) throw new GleegoError(400, 'DATA_INVALIDA', `${field} deve estar no formato AAAA-MM-DD`);
  return day;
}

function requirePhone(value) {
  const key = phoneKey(value);
  if (!key) throw new GleegoError(400, 'TELEFONE_INVALIDO', 'Informe o telefone com DDD');
  return key;
}

async function patientsByPhone(req, key) {
  const patients = await prisma.patient.findMany({
    where: { organizationId: req.access.organizationId, phone: { endsWith: key.slice(-4) } },
    select: { id: true, name: true, phone: true, sessionValue: true },
  });
  return patients.filter((p) => phoneKey(p.phone) === key);
}

function busyWhere(professionalId, date, excludeId) {
  return {
    professionalId, date, status: { not: 'cancelled' },
    ...(excludeId ? { id: { not: excludeId } } : {}),
  };
}

/** Garante, com trava por agenda e dia, que o horário ainda está livre antes de gravar. */
async function withFreeSlot(req, { professionalId, date, time, excludeId }, write) {
  return prisma.$transaction(async (tx) => {
    const lock = `gleego:${professionalId}:${dayKey(date)}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lock}))`;
    const busy = await tx.appointment.findMany({
      where: busyWhere(professionalId, date, excludeId), select: { time: true, duration: true },
    });
    const slots = freeSlots(date, busy, req.gleego.rules);
    if (!slots.includes(time)) {
      throw new GleegoError(409, 'HORARIO_INDISPONIVEL', 'Este horário não está livre', { horarios: slots });
    }
    return write(tx);
  });
}

/** Consulta futura do dono do telefone, em uma agenda liberada. */
async function ownAppointment(req) {
  const patients = await patientsByPhone(req, requirePhone(req.body?.telefone));
  const appointment = patients.length && await prisma.appointment.findFirst({
    where: {
      id: req.params.id,
      organizationId: req.access.organizationId,
      patientId: { in: patients.map((p) => p.id) },
      professionalId: { in: req.gleego.agendas.map((a) => a.id) },
      status: { in: ACTIVE_STATUSES },
    },
  });
  const now = clinicNow(req.gleego.rules.timezone);
  const day = appointment && dayKey(appointment.date);
  if (!appointment || day < now.day || (day === now.day && toMinutes(appointment.time) <= now.minutes)) {
    throw new GleegoError(404, 'CONSULTA_NAO_ENCONTRADA', 'Consulta não encontrada para este telefone');
  }
  return appointment;
}

async function finish(req, appointment, action, title) {
  await logAudit(req, action, 'Appointment', appointment.id, {
    origem: 'whats_gleego', acesso: req.gleego.access.name, professionalId: appointment.professionalId,
  });
  try {
    await notifyUsers(req.access.organizationId, [appointment.professionalId], 'agenda.gleego', title,
      `${dayKey(appointment.date)} ${appointment.time}`, { appointmentId: appointment.id, scope: 'clinic' });
  } catch (err) {
    console.error('Falha ao notificar agendamento do Whats Gleego:', err.message);
  }
}

router.use(authenticate);
// IDs malformados viram 404 em vez de erro do banco.
router.param('id', (req, res, next, id) => (/^[0-9a-f-]{36}$/i.test(id)
  ? next()
  : res.status(404).json({ error: 'Consulta não encontrada', codigo: 'CONSULTA_NAO_ENCONTRADA' })));

// Testa a chave e informa o que ela alcança
router.get('/conexao', handle(async (req, res) => {
  const { access, agendas, rules } = req.gleego;
  res.json({
    clinica: access.organization.settings?.businessName || access.organization.name,
    acesso: access.name,
    tipo: access.kind === 'agent' ? 'agente' : 'usuario',
    agendas: agendas.map((a) => ({ id: a.id, nome: a.name })),
    duracao_sessao: rules.duration,
    fuso: rules.timezone,
  });
}));

// Agenda para visualização (acesso do tipo usuário)
router.get('/agenda', only('user'), handle(async (req, res) => {
  const start = requireDay(req.query.inicio, 'inicio');
  const end = requireDay(req.query.fim, 'fim');
  if (end < start || end > addDays(start, MAX_AGENDA_DAYS)) {
    throw new GleegoError(400, 'PERIODO_INVALIDO', `O período deve ter até ${MAX_AGENDA_DAYS} dias`);
  }
  const ids = req.query.agenda_id
    ? [requireAgenda(req, String(req.query.agenda_id)).id]
    : req.gleego.agendas.map((a) => a.id);
  const appointments = await prisma.appointment.findMany({
    where: {
      organizationId: req.access.organizationId, professionalId: { in: ids },
      date: { gte: start, lte: end }, status: { not: 'cancelled' },
    },
    include: { patient: { select: { name: true } }, couple: { select: { name: true } } },
    orderBy: [{ date: 'asc' }, { time: 'asc' }],
  });
  const showNames = req.gleego.access.showPatientNames;
  res.json({ consultas: appointments.map((a) => publicAppointment(a, { showNames })) });
}));

// Horários livres, a partir de um dia
router.get('/horarios', handle(async (req, res) => {
  const agenda = requireAgenda(req, String(req.query.agenda_id || ''));
  const start = requireDay(req.query.data, 'data');
  const days = Math.min(Math.max(parseInt(req.query.dias, 10) || 1, 1), MAX_SLOT_DAYS);
  const appointments = await prisma.appointment.findMany({
    where: { professionalId: agenda.id, date: { gte: start, lte: addDays(start, days - 1) }, status: { not: 'cancelled' } },
    select: { date: true, time: true, duration: true },
  });
  const result = Array.from({ length: days }, (_, i) => {
    const date = addDays(start, i);
    const busy = appointments.filter((a) => dayKey(a.date) === dayKey(date));
    return { data: dayKey(date), horarios: freeSlots(date, busy, req.gleego.rules) };
  });
  res.json({ agenda: { id: agenda.id, nome: agenda.name }, dias: result });
}));

// Próximas consultas de quem está na conversa
router.get('/consultas', only('agent'), handle(async (req, res) => {
  const patients = await patientsByPhone(req, requirePhone(req.query.telefone));
  const now = clinicNow(req.gleego.rules.timezone);
  const appointments = patients.length ? await prisma.appointment.findMany({
    where: {
      organizationId: req.access.organizationId,
      patientId: { in: patients.map((p) => p.id) },
      professionalId: { in: req.gleego.agendas.map((a) => a.id) },
      date: { gte: parseDay(now.day) }, status: { in: ACTIVE_STATUSES },
    },
    include: { patient: { select: { name: true } } },
    orderBy: [{ date: 'asc' }, { time: 'asc' }],
    take: 20,
  }) : [];
  res.json({ cadastrado: patients.length > 0, consultas: appointments.map((a) => publicAppointment(a, { showNames: true })) });
}));

// Agenda para o telefone da conversa; cadastra o paciente se for novo
router.post('/consultas', only('agent'), handle(async (req, res) => {
  const body = req.body || {};
  const agenda = requireAgenda(req, String(body.agenda_id || ''));
  const date = requireDay(body.data, 'data');
  const key = requirePhone(body.telefone);
  const matches = await patientsByPhone(req, key);
  let patient = matches[0];
  if (matches.length > 1) {
    patient = matches.find((p) => p.id === body.paciente_id);
    if (!patient) {
      throw new GleegoError(409, 'VARIOS_PACIENTES', 'Há mais de um paciente com este telefone', {
        pacientes: matches.map((p) => ({ id: p.id, nome: p.name })),
      });
    }
  }
  const name = String(body.nome || '').trim().slice(0, 255);
  if (!patient && !name) throw new GleegoError(400, 'NOME_OBRIGATORIO', 'Informe o nome para cadastrar o paciente');

  const { access, rules } = req.gleego;
  const time = String(body.hora || '');
  const appointment = await withFreeSlot(req, { professionalId: agenda.id, date, time }, async (tx) => {
    const target = patient || await tx.patient.create({
      data: {
        name, phone: String(body.telefone).replace(/\D/g, '').slice(0, 20), professionalId: agenda.id,
        organizationId: access.organizationId, scope: 'clinic',
      },
    });
    return tx.appointment.create({
      data: {
        professionalId: agenda.id, organizationId: access.organizationId, patientId: target.id, scope: 'clinic',
        type: 'individual', date, time, duration: rules.duration, value: target.sessionValue || 0,
        status: rules.requireApproval ? 'pending_approval' : 'scheduled', paymentStatus: 'pending',
        mode: body.modalidade === 'online' ? 'video' : 'in_person',
        secretaryNote: `Agendado pelo Whats Gleego (${access.name})`,
      },
      include: { patient: { select: { name: true } } },
    });
  });
  await finish(req, appointment, 'gleego.appointment_created', 'Nova consulta pelo Whats Gleego');
  res.status(201).json({ consulta: publicAppointment(appointment, { showNames: true }), aguarda_aprovacao: rules.requireApproval });
}));

// Muda dia e horário, na mesma agenda
router.post('/consultas/:id/remarcar', only('agent'), handle(async (req, res) => {
  const existing = await ownAppointment(req);
  const date = requireDay(req.body?.data, 'data');
  const time = String(req.body?.hora || '');
  const { rules } = req.gleego;
  const appointment = await withFreeSlot(
    req,
    { professionalId: existing.professionalId, date, time, excludeId: existing.id },
    (tx) => tx.appointment.update({
      where: { id: existing.id },
      data: { date, time, status: rules.requireApproval ? 'pending_approval' : 'scheduled' },
      include: { patient: { select: { name: true } } },
    }),
  );
  await finish(req, appointment, 'gleego.appointment_rescheduled', 'Consulta remarcada pelo Whats Gleego');
  res.json({ consulta: publicAppointment(appointment, { showNames: true }), aguarda_aprovacao: rules.requireApproval });
}));

// O paciente confirmou presença
router.post('/consultas/:id/confirmar', only('agent'), handle(async (req, res) => {
  const existing = await ownAppointment(req);
  if (existing.status === 'pending_approval') {
    throw new GleegoError(409, 'AGUARDA_APROVACAO', 'A clínica ainda precisa aprovar esta consulta');
  }
  const appointment = await prisma.appointment.update({
    where: { id: existing.id }, data: { status: 'confirmed' }, include: { patient: { select: { name: true } } },
  });
  if (existing.status !== 'confirmed') {
    await finish(req, appointment, 'gleego.appointment_confirmed', 'Consulta confirmada pelo Whats Gleego');
  }
  res.json({ consulta: publicAppointment(appointment, { showNames: true }) });
}));

router.post('/consultas/:id/cancelar', only('agent'), handle(async (req, res) => {
  const existing = await ownAppointment(req);
  const appointment = await prisma.appointment.update({
    where: { id: existing.id }, data: { status: 'cancelled', attended: false }, include: { patient: true },
  });
  await removeReceivableForAppointment(
    appointment.id, appointment.professionalId, sessionBillingValue(appointment, appointment.patient), prisma,
  );
  await finish(req, appointment, 'gleego.appointment_cancelled', 'Consulta cancelada pelo Whats Gleego');
  res.json({ ok: true });
}));

/** Só o agente escolhido pela clínica envia mensagens. */
async function isSender(req) {
  const settings = await prisma.messageSetting.findUnique({ where: { organizationId: req.access.organizationId } });
  return settings?.accessId === req.gleego.access.id;
}

// Entrega ao Whats Gleego as mensagens que já podem sair
router.post('/mensagens/retirar', only('agent'), handle(async (req, res) => {
  if (!await isSender(req)) return res.json({ mensagens: [] });
  const { access, agendas, rules } = req.gleego;
  const mensagens = await prisma.$transaction((tx) => claimDue(tx, {
    organizationId: access.organizationId, professionalIds: agendas.map((a) => a.id),
    timezone: rules.timezone, clinic: access.organization.settings?.businessName || access.organization.name,
  }), { timeout: 20000 });
  return res.json({ mensagens });
}));

// Recebe o resultado dos envios
router.post('/mensagens/resultados', only('agent'), handle(async (req, res) => {
  const results = Array.isArray(req.body?.resultados) ? req.body.resultados.slice(0, 100) : [];
  if (await isSender(req)) {
    for (const { id, status, erro } of results) {
      if (!/^[0-9a-f-]{36}$/i.test(String(id)) || !['enviada', 'falhou'].includes(status)) continue;
      const sent = status === 'enviada';
      await prisma.outboundMessage.updateMany({
        where: { id, organizationId: req.access.organizationId, status: { in: ['sending', 'failed'] } },
        data: sent
          ? { status: 'sent', sentAt: new Date(), error: null }
          : { status: 'failed', error: String(erro || 'Falha no envio').slice(0, 500) },
      });
    }
  }
  res.json({ ok: true });
}));

module.exports = router;
