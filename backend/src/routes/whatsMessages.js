/** Mensagens de WhatsApp agendadas pela clínica. Quem envia é o Whats Gleego. */
const express = require('express');
const prisma = require('../db');
const tenant = require('../tenant');
const { authMiddleware } = require('../middleware/auth');
const { loadAccess, requireCapability } = require('../middleware/access');
const { hasPermission } = require('../permissions');
const { canAccessPatient } = require('../services/accessService');
const { logAudit } = require('../services/auditService');
const { GleegoError, parseDay, phoneKey } = require('../services/gleegoService');
const {
  AUTOMATION_HOURS, AUTOMATION_KINDS, CHARGE_HOURS, CHARGE_VARS, MAX_AUTOMATIONS, PATIENT_VARS, REMINDER_VARS,
  loadMessageClinic, patientVars, plannedCharges, plannedMessages, render, toInstant, validateText,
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

const loadClinic = (req) => loadMessageClinic(prisma, req.access.organizationId);

/** Quem vê o financeiro da clínica inteira. Os demais só veem as cobranças que enviaram. */
const seesCharges = (req) => tenant.isOrgWide(req.access, 'finance');
const chargeFilter = (req) => (seesCharges(req) ? {} : { OR: [{ kind: { not: 'charge' } }, { createdBy: req.access.userId }] });

async function requirePatient(req, id) {
  const patient = isId(id) && await canAccessPatient(req.access, id, 'patient:manage')
    && await prisma.patient.findUnique({ where: { id }, select: { id: true, name: true, phone: true, messagesOptOut: true } });
  if (!patient) throw new GleegoError(404, 'PACIENTE', 'Paciente não encontrado');
  return patient;
}

// GET / - configuração, automações, próximas mensagens e envios
router.get('/', handle(async (req, res) => {
  const clinic = await loadClinic(req);
  const { sender, organizationId } = clinic;
  const canConfigure = hasPermission(req.access, 'clinic:manage');
  const patient = tenant.patientWhere(req.access);
  const wide = tenant.isOrgWide(req.access, 'patient');
  const now = new Date();

  const automations = await prisma.messageAutomation.findMany({ where: { organizationId }, orderBy: { hoursBefore: 'desc' } });
  const until = new Date(now.getTime() + UPCOMING_DAYS * 86400000);
  const [messages, optedOut, senders, reminders, charges] = await Promise.all([
    prisma.outboundMessage.findMany({
      where: { organizationId, patient, ...chargeFilter(req) }, orderBy: { sendAt: 'desc' }, take: 200,
      include: { patient: { select: { id: true, name: true } } },
    }),
    prisma.patient.findMany({ where: { AND: [patient, { messagesOptOut: true }] }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    canConfigure
      ? prisma.gleegoAccess.findMany({ where: { organizationId, kind: 'agent', revokedAt: null }, select: { id: true, name: true } })
      : [],
    sender
      ? plannedMessages(prisma, {
        ...clinic, automations, now, until,
        professionalIds: sender.professionalIds.filter((id) => wide || id === req.access.userId),
      })
      : [],
    sender && seesCharges(req) ? plannedCharges(prisma, { ...clinic, automations, now, until }) : [],
  ]);
  const planned = [...reminders, ...charges];
  const handled = planned.length
    ? new Set((await prisma.outboundMessage.findMany({
      where: { organizationId, reminderKey: { in: planned.map((r) => r.key) } }, select: { reminderKey: true },
    })).map((m) => m.reminderKey))
    : new Set();

  res.json({
    timezone: clinic.timezone,
    canConfigure,
    pixKey: clinic.pix,
    senders,
    sender: sender && { id: sender.id, name: sender.name, lastUsedAt: sender.lastUsedAt },
    automations: automations.map((a) => ({
      id: a.id, kind: a.kind, hoursBefore: a.hoursBefore, text: a.text, enabled: Boolean(a.enabledAt),
    })),
    upcoming: planned.filter((r) => !handled.has(r.key)).map((r) => ({
      key: r.key,
      kind: r.kind,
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

// PUT /configuracao - agente que envia e chave Pix das cobranças (só o dono)
router.put('/configuracao', requireCapability('clinic:manage'), handle(async (req, res) => {
  const { organizationId } = req.access;
  const { accessId } = req.body || {};
  const access = isId(accessId) && await prisma.gleegoAccess.findFirst({
    where: { id: accessId, organizationId, kind: 'agent', revokedAt: null }, select: { id: true },
  });
  if (!access) throw new GleegoError(400, 'AGENTE', 'Escolha o agente que vai enviar as mensagens');
  const data = { accessId: access.id };
  if (req.body.pixKey !== undefined) {
    data.pixKey = String(req.body.pixKey || '').trim() || null;
    if (data.pixKey && (data.pixKey.length > 140 || /[\r\n{}]/.test(data.pixKey))) throw new GleegoError(400, 'PIX', 'Chave Pix inválida');
    if (!data.pixKey) {
      const charges = await prisma.messageAutomation.findMany({ where: { organizationId, kind: 'charge' } });
      if (charges.some((a) => a.text.includes('{pix}'))) throw new GleegoError(400, 'PIX', 'Uma automação de cobrança usa a chave Pix. Tire o campo {pix} do texto dela antes');
    }
  }
  await prisma.messageSetting.upsert({ where: { organizationId }, create: { organizationId, ...data }, update: data });
  await logAudit(req, 'mensagens.configuradas', 'MessageSetting', organizationId, { accessId: access.id, pixAlterado: data.pixKey !== undefined });
  res.json({ ok: true });
}));

async function automationInput(req) {
  const { kind, hoursBefore, text } = req.body || {};
  if (!AUTOMATION_KINDS.includes(kind)) throw new GleegoError(400, 'TIPO', 'Tipo de automação inválido');
  const charge = kind === 'charge';
  if (!(charge ? CHARGE_HOURS : AUTOMATION_HOURS).includes(hoursBefore)) throw new GleegoError(400, 'HORAS', 'Antecedência inválida');
  const input = { kind, hoursBefore, text: validateText(text, charge ? CHARGE_VARS : REMINDER_VARS) };
  if (charge && input.text.includes('{pix}') && !(await loadClinic(req)).pix) {
    throw new GleegoError(400, 'PIX', 'Cadastre a chave Pix na aba Configurar ou tire o campo {pix} do texto');
  }
  return input;
}

async function requireAutomation(req) {
  const automation = isId(req.params.id) && await prisma.messageAutomation.findFirst({
    where: { id: req.params.id, organizationId: req.access.organizationId },
  });
  if (!automation) throw new GleegoError(404, 'AUTOMACAO', 'Automação não encontrada');
  return automation;
}

// Automações de consulta e de cobrança (só o dono)
router.post('/automacoes', requireCapability('clinic:manage'), handle(async (req, res) => {
  const { organizationId } = req.access;
  const input = await automationInput(req);
  if (await prisma.messageAutomation.count({ where: { organizationId } }) >= MAX_AUTOMATIONS) {
    throw new GleegoError(400, 'LIMITE', `A clínica pode ter até ${MAX_AUTOMATIONS} automações`);
  }
  const automation = await prisma.messageAutomation.create({
    data: { ...input, organizationId, enabledAt: req.body.enabled === false ? null : new Date() },
  });
  await logAudit(req, 'mensagens.automacao_criada', 'MessageAutomation', automation.id, { kind: input.kind, horas: input.hoursBefore });
  res.status(201).json({ id: automation.id });
}));

router.put('/automacoes/:id', requireCapability('clinic:manage'), handle(async (req, res) => {
  const existing = await requireAutomation(req);
  const input = await automationInput(req);
  // Mudar o tipo ou a antecedência conta como ligar agora, para não disparar o que já venceu.
  const keeps = existing.enabledAt && existing.kind === input.kind && existing.hoursBefore === input.hoursBefore;
  const enabledAt = req.body.enabled === true ? (keeps ? existing.enabledAt : new Date()) : null;
  await prisma.messageAutomation.update({ where: { id: existing.id }, data: { ...input, enabledAt } });
  await logAudit(req, 'mensagens.automacao_alterada', 'MessageAutomation', existing.id, {
    kind: input.kind, horas: input.hoursBefore, ligada: Boolean(enabledAt),
  });
  res.json({ ok: true });
}));

router.delete('/automacoes/:id', requireCapability('clinic:manage'), handle(async (req, res) => {
  const existing = await requireAutomation(req);
  await prisma.messageAutomation.delete({ where: { id: existing.id } });
  await logAudit(req, 'mensagens.automacao_excluida', 'MessageAutomation', existing.id);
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

/** Não envia uma cobrança prevista. Chave: charge:paciente:vencimento:automação. */
async function skipCharge(req, res, key) {
  const { organizationId, userId } = req.access;
  const [, patientId, dueDay, automationId, extra] = key.split(':');
  const automation = seesCharges(req) && hasPermission(req.access, 'finance:manage') && extra === undefined
    && parseDay(dueDay) && isId(automationId)
    && await prisma.messageAutomation.findFirst({ where: { id: automationId, organizationId, kind: 'charge' } });
  if (!automation) throw new GleegoError(404, 'PREVISTA', 'Mensagem não encontrada');
  const patient = await requirePatient(req, patientId);
  await prisma.outboundMessage.createMany({
    data: [{
      organizationId, patientId: patient.id, reminderKey: key, kind: 'charge',
      body: 'Não enviada a pedido da clínica', sendAt: new Date(), status: 'cancelled', createdBy: userId,
    }],
    skipDuplicates: true,
  });
  await logAudit(req, 'mensagens.cobranca_pulada', 'Patient', patient.id, { vencimento: dueDay });
  return res.json({ ok: true });
}

// POST /previstas/pular - não envia uma mensagem automática prevista
router.post('/previstas/pular', handle(async (req, res) => {
  const key = String(req.body?.key || '');
  if (key.startsWith('charge:')) return skipCharge(req, res, key);
  const [appointmentId, patientId, day, , , automationId] = key.split(':');
  const automation = isId(automationId) && await prisma.messageAutomation.findFirst({
    where: { id: automationId, organizationId: req.access.organizationId },
  });
  const appointment = automation && isId(appointmentId) && parseDay(day) && await prisma.appointment.findFirst({
    where: { id: appointmentId, organizationId: req.access.organizationId },
    select: { id: true, organizationId: true, professionalId: true },
  });
  if (!appointment || !tenant.canManageAppointment(req.access, appointment)) {
    throw new GleegoError(404, 'PREVISTA', 'Mensagem não encontrada');
  }
  const patient = await requirePatient(req, patientId);
  await prisma.outboundMessage.createMany({
    data: [{
      organizationId: req.access.organizationId, patientId: patient.id, appointmentId, reminderKey: key.slice(0, 200),
      kind: automation.kind, body: 'Não enviada a pedido da clínica', sendAt: new Date(), status: 'cancelled', createdBy: req.access.userId,
    }],
    skipDuplicates: true,
  });
  await logAudit(req, 'mensagens.prevista_pulada', 'Appointment', appointmentId);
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
    where: { id: req.params.id, organizationId: req.access.organizationId, ...chargeFilter(req) }, select: { id: true, patientId: true },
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
