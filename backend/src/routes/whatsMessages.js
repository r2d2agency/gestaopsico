/** Mensagens de WhatsApp agendadas pela clínica. Quem envia é o Whats Gleego. */
const express = require('express');
const prisma = require('../db');
const tenant = require('../tenant');
const { authMiddleware } = require('../middleware/auth');
const { loadAccess, requireCapability } = require('../middleware/access');
const { hasPermission } = require('../permissions');
const { canAccessPatient } = require('../services/accessService');
const { logAudit } = require('../services/auditService');
const { GleegoError, bookingRules, parseDay, phoneKey } = require('../services/gleegoService');
const {
  DEFAULT_REMINDER, PATIENT_VARS, REMINDER_HOURS, REMINDER_VARS,
  patientVars, plannedReminders, render, toInstant, validateText,
} = require('../services/messageService');

const router = express.Router();
const UPCOMING_DAYS = 7;

router.use(authMiddleware, loadAccess, requireCapability('patient:manage'));
router.use((req, res, next) => (req.access.organizationId
  ? next()
  : res.status(400).json({ error: 'Usuário sem clínica vinculada' })));

const handle = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err instanceof GleegoError) return res.status(err.status).json({ error: err.message });
    console.error('Mensagens de WhatsApp:', err);
    return res.status(500).json({ error: 'Erro nas mensagens de WhatsApp' });
  }
};

const isId = (value) => /^[0-9a-f-]{36}$/i.test(String(value || ''));

async function loadClinic(req) {
  const { organizationId } = req.access;
  const organization = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { name: true, settings: true, messageSetting: { include: { access: true } } },
  });
  const settings = organization.messageSetting;
  return {
    organizationId,
    settings,
    sender: settings?.access && !settings.access.revokedAt ? settings.access : null,
    timezone: bookingRules(organization.settings).timezone,
    clinic: organization.settings?.businessName || organization.name,
  };
}

async function requirePatient(req, id) {
  const patient = isId(id) && await canAccessPatient(req.access, id, 'patient:manage')
    && await prisma.patient.findUnique({ where: { id }, select: { id: true, name: true, phone: true, messagesOptOut: true } });
  if (!patient) throw new GleegoError(404, 'PACIENTE', 'Paciente não encontrado');
  return patient;
}

// GET / - configuração, próximos lembretes e envios
router.get('/', handle(async (req, res) => {
  const clinic = await loadClinic(req);
  const { settings, sender, organizationId } = clinic;
  const canConfigure = hasPermission(req.access, 'clinic:manage');
  const patient = tenant.patientWhere(req.access);
  const wide = tenant.isOrgWide(req.access, 'patient');
  const now = new Date();

  const [messages, optedOut, senders, reminders] = await Promise.all([
    prisma.outboundMessage.findMany({
      where: { organizationId, patient }, orderBy: { sendAt: 'desc' }, take: 200,
      include: { patient: { select: { id: true, name: true } } },
    }),
    prisma.patient.findMany({ where: { AND: [patient, { messagesOptOut: true }] }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    canConfigure
      ? prisma.gleegoAccess.findMany({ where: { organizationId, kind: 'agent', revokedAt: null }, select: { id: true, name: true } })
      : [],
    sender
      ? plannedReminders(prisma, {
        ...clinic, now, until: new Date(now.getTime() + UPCOMING_DAYS * 86400000),
        professionalIds: sender.professionalIds.filter((id) => wide || id === req.access.userId),
      })
      : [],
  ]);
  const handled = reminders.length
    ? new Set((await prisma.outboundMessage.findMany({
      where: { organizationId, reminderKey: { in: reminders.map((r) => r.key) } }, select: { reminderKey: true },
    })).map((m) => m.reminderKey))
    : new Set();

  res.json({
    timezone: clinic.timezone,
    canConfigure,
    senders,
    sender: sender && { id: sender.id, name: sender.name, lastUsedAt: sender.lastUsedAt },
    reminder: {
      enabled: Boolean(settings?.reminderEnabledAt),
      hours: settings?.reminderHours || 24,
      text: settings?.reminderText || DEFAULT_REMINDER,
    },
    upcoming: reminders.filter((r) => !handled.has(r.key)).map((r) => ({
      key: r.key,
      patient: { id: r.patient.id, name: r.patient.name },
      sendAt: r.sendAt,
      body: r.body,
      problem: r.patient.messagesOptOut ? 'Não quer receber' : phoneKey(r.patient.phone) ? null : 'Sem telefone válido',
    })),
    messages: messages.map((m) => ({
      id: m.id, kind: m.kind, patient: m.patient, body: m.body, sendAt: m.sendAt,
      sentAt: m.sentAt, status: m.status, error: m.error,
    })),
    optedOut,
  });
}));

// PUT /configuracao - agente que envia e lembrete automático (só o dono)
router.put('/configuracao', requireCapability('clinic:manage'), handle(async (req, res) => {
  const { organizationId } = req.access;
  const { accessId, reminder = {} } = req.body || {};
  const access = isId(accessId) && await prisma.gleegoAccess.findFirst({
    where: { id: accessId, organizationId, kind: 'agent', revokedAt: null }, select: { id: true },
  });
  if (!access) throw new GleegoError(400, 'AGENTE', 'Escolha o agente que vai enviar as mensagens');
  if (!REMINDER_HOURS.includes(reminder.hours)) throw new GleegoError(400, 'HORAS', 'Antecedência inválida');
  const existing = await prisma.messageSetting.findUnique({ where: { organizationId } });
  const data = {
    accessId: access.id,
    reminderHours: reminder.hours,
    reminderText: validateText(reminder.text, REMINDER_VARS),
    reminderEnabledAt: reminder.enabled === true ? existing?.reminderEnabledAt || new Date() : null,
  };
  await prisma.messageSetting.upsert({ where: { organizationId }, create: { organizationId, ...data }, update: data });
  await logAudit(req, 'mensagens.configuradas', 'MessageSetting', organizationId, {
    accessId: access.id, lembrete: reminder.enabled === true, horas: reminder.hours,
  });
  res.json({ ok: true });
}));

// POST / - agenda uma mensagem avulsa
router.post('/', handle(async (req, res) => {
  const { patientId, text, date, time } = req.body || {};
  const patient = await requirePatient(req, patientId);
  const clinic = await loadClinic(req);
  if (!clinic.sender) throw new GleegoError(400, 'AGENTE', 'O dono da clínica precisa escolher o agente que envia as mensagens');
  if (patient.messagesOptOut) throw new GleegoError(400, 'PACIENTE', 'Este paciente pediu para não receber mensagens');
  if (!phoneKey(patient.phone)) throw new GleegoError(400, 'PACIENTE', 'Paciente sem telefone com DDD no cadastro');
  if (!parseDay(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(time))) throw new GleegoError(400, 'DATA', 'Informe dia e hora');
  const sendAt = toInstant(date, time, clinic.timezone);
  if (sendAt.getTime() < Date.now() - 60000) throw new GleegoError(400, 'DATA', 'Escolha um horário futuro');
  const variables = patientVars(patient, clinic.clinic);
  const message = await prisma.outboundMessage.create({
    data: {
      organizationId: req.access.organizationId, patientId: patient.id, kind: 'manual', variables, sendAt,
      body: render(validateText(text, PATIENT_VARS), variables), createdBy: req.access.userId,
    },
  });
  await logAudit(req, 'mensagens.agendada', 'OutboundMessage', message.id, { patientId: patient.id });
  res.status(201).json({ id: message.id });
}));

// POST /lembretes/pular - não envia um lembrete previsto
router.post('/lembretes/pular', handle(async (req, res) => {
  const key = String(req.body?.key || '');
  const [appointmentId, patientId, day] = key.split(':');
  const appointment = isId(appointmentId) && parseDay(day) && await prisma.appointment.findFirst({
    where: { id: appointmentId, organizationId: req.access.organizationId },
    select: { id: true, organizationId: true, professionalId: true },
  });
  if (!appointment || !tenant.canManageAppointment(req.access, appointment)) {
    throw new GleegoError(404, 'LEMBRETE', 'Lembrete não encontrado');
  }
  const patient = await requirePatient(req, patientId);
  await prisma.outboundMessage.createMany({
    data: [{
      organizationId: req.access.organizationId, patientId: patient.id, appointmentId, reminderKey: key.slice(0, 120),
      kind: 'reminder', body: 'Lembrete não enviado a pedido da clínica', sendAt: new Date(), status: 'cancelled', createdBy: req.access.userId,
    }],
    skipDuplicates: true,
  });
  await logAudit(req, 'mensagens.lembrete_pulado', 'Appointment', appointmentId);
  res.json({ ok: true });
}));

// PUT /pacientes/:id - paciente quer ou não receber mensagens
router.put('/pacientes/:id', handle(async (req, res) => {
  const patient = await requirePatient(req, req.params.id);
  const optOut = req.body?.optOut === true;
  await prisma.patient.update({ where: { id: patient.id }, data: { messagesOptOut: optOut } });
  await logAudit(req, optOut ? 'mensagens.paciente_saiu' : 'mensagens.paciente_voltou', 'Patient', patient.id);
  res.json({ ok: true });
}));

// DELETE /:id - cancela o que ainda não saiu
router.delete('/:id', handle(async (req, res) => {
  const message = isId(req.params.id) && await prisma.outboundMessage.findFirst({
    where: { id: req.params.id, organizationId: req.access.organizationId }, select: { id: true, patientId: true },
  });
  if (!message) throw new GleegoError(404, 'MENSAGEM', 'Mensagem não encontrada');
  await requirePatient(req, message.patientId);
  const { count } = await prisma.outboundMessage.updateMany({
    where: { id: message.id, status: 'scheduled' }, data: { status: 'cancelled' },
  });
  if (!count) throw new GleegoError(409, 'MENSAGEM', 'Esta mensagem já saiu para envio');
  await logAudit(req, 'mensagens.cancelada', 'OutboundMessage', message.id);
  res.json({ ok: true });
}));

module.exports = router;
