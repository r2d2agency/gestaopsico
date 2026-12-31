/**
 * Mensagens agendadas aqui e enviadas pelo Whats Gleego.
 *
 * Lembretes não ficam gravados com antecedência: são calculados da agenda na hora
 * de enviar. Assim, remarcar ou cancelar a consulta já corrige o lembrete.
 */
const { GleegoError, clinicNow, dayKey, parseDay, phoneKey, toMinutes } = require('./gleegoService');

const REMINDER_HOURS = [12, 24, 48];
const REMINDER_STATUSES = ['scheduled', 'confirmed', 'pending'];
const PATIENT_VARS = ['nome', 'primeiro_nome', 'clinica'];
const REMINDER_VARS = [...PATIENT_VARS, 'data', 'dia_semana', 'hora', 'profissional'];
const DEFAULT_REMINDER = 'Olá, {primeiro_nome}! Lembrete da sua consulta com {profissional}: {dia_semana}, {data}, às {hora}. Se precisar remarcar, responda esta mensagem.';
const MAX_TEXT = 1000;
const FIRST_MINUTE = 8 * 60; // lembretes só saem entre 8h e 20h
const LAST_MINUTE = 20 * 60;
const HOUR = 3600000;
const EXPIRES_MS = 12 * HOUR; // atraso máximo aceito para uma mensagem
const RETRY_MS = 10 * 60000; // sem resposta do Whats Gleego, oferece de novo
const CLAIM_LIMIT = 20;

/** Dia (YYYY-MM-DD) e hora (HH:MM) no fuso da clínica para um instante. */
function toInstant(day, time, timezone) {
  const wall = parseDay(day).getTime() + toMinutes(time) * 60000;
  const offsetAt = (instant) => {
    const local = clinicNow(timezone, new Date(instant));
    return parseDay(local.day).getTime() + local.minutes * 60000 - instant;
  };
  const guess = wall - offsetAt(wall);
  return new Date(wall - offsetAt(guess));
}

/** Momento do lembrete: X horas antes, sem sair de madrugada nem tarde da noite. */
function reminderSendAt(start, hours, timezone) {
  const at = new Date(start.getTime() - hours * HOUR);
  const { minutes } = clinicNow(timezone, at);
  const clamped = Math.min(Math.max(minutes, FIRST_MINUTE), LAST_MINUTE);
  return new Date(at.getTime() + (clamped - minutes) * 60000);
}

function render(text, variables) {
  return String(text).replace(/\{(\w+)\}/g, (match, key) => variables[key] ?? match);
}

function validateText(value, allowed) {
  const text = String(value || '').trim();
  if (!text) throw new GleegoError(400, 'TEXTO', 'Escreva a mensagem');
  if (text.length > MAX_TEXT) throw new GleegoError(400, 'TEXTO', `A mensagem pode ter até ${MAX_TEXT} caracteres`);
  const unknown = [...text.matchAll(/\{([^{}]*)\}/g)].find((m) => !allowed.includes(m[1]));
  if (unknown) throw new GleegoError(400, 'TEXTO', `O campo ${unknown[0]} não existe nesta mensagem`);
  return text;
}

function patientVars(patient, clinic) {
  const nome = patient.name.trim();
  return { nome, primeiro_nome: nome.split(/\s+/)[0], clinica: clinic };
}

function reminderVars(patient, appointment, clinic) {
  const day = dayKey(appointment.date);
  return {
    ...patientVars(patient, clinic),
    data: day.slice(5).split('-').reverse().join('/'),
    dia_semana: new Date(`${day}T12:00:00Z`).toLocaleDateString('pt-BR', { weekday: 'long', timeZone: 'UTC' }),
    hora: appointment.time,
    profissional: appointment.professional?.name || '',
  };
}

/** Quem recebe: o paciente ou os dois do casal, sem repetir telefone. */
function recipients(appointment) {
  const people = appointment.patient ? [appointment.patient] : [appointment.couple?.patient1, appointment.couple?.patient2];
  const seen = new Set();
  return people.filter((p) => {
    const key = p && phoneKey(p.phone);
    if (!p || p.status !== 'active' || (key && seen.has(key))) return false;
    if (key) seen.add(key);
    return true;
  });
}

const reminderKey = (appointment, patient) => `${appointment.id}:${patient.id}:${dayKey(appointment.date)}:${appointment.time}`;

const PERSON = { id: true, name: true, phone: true, status: true, messagesOptOut: true };
const REMINDER_SELECT = {
  id: true, date: true, time: true, status: true, createdAt: true, professionalId: true,
  professional: { select: { name: true } },
  patient: { select: PERSON },
  couple: { select: { patient1: { select: PERSON }, patient2: { select: PERSON } } },
};

/**
 * Lembretes das consultas que começam até `until`, já com a hora de envio.
 * Ficam de fora os que venceram antes de ligar o recurso ou de marcar a consulta.
 */
async function plannedReminders(db, { settings, organizationId, professionalIds, timezone, clinic, until, now = new Date() }) {
  if (!settings?.reminderEnabledAt || !professionalIds.length) return [];
  const today = parseDay(clinicNow(timezone, now).day);
  const appointments = await db.appointment.findMany({
    where: {
      organizationId, professionalId: { in: professionalIds }, status: { in: REMINDER_STATUSES },
      date: { gte: today, lte: parseDay(clinicNow(timezone, until).day) },
    },
    select: REMINDER_SELECT,
    orderBy: [{ date: 'asc' }, { time: 'asc' }],
  });
  return appointments.flatMap((appointment) => {
    if (!/^\d{1,2}:\d{2}/.test(appointment.time)) return [];
    const start = toInstant(dayKey(appointment.date), appointment.time, timezone);
    const sendAt = reminderSendAt(start, settings.reminderHours, timezone);
    if (start.getTime() - now.getTime() < HOUR || start > until) return [];
    if (sendAt < settings.reminderEnabledAt || sendAt < appointment.createdAt) return [];
    return recipients(appointment).map((patient) => {
      const variables = reminderVars(patient, appointment, clinic);
      return {
        key: reminderKey(appointment, patient), appointment, patient, sendAt, variables,
        body: render(settings.reminderText, variables),
      };
    });
  });
}

/** Retira as mensagens vencidas para envio. Deve rodar dentro de uma transação. */
async function claimDue(tx, context) {
  const { settings, organizationId, timezone, now = new Date() } = context;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`mensagens:${organizationId}`}))`;

  const minutes = clinicNow(timezone, now).minutes;
  if (minutes >= FIRST_MINUTE && minutes <= LAST_MINUTE) {
    const until = new Date(now.getTime() + (settings.reminderHours + 24) * HOUR);
    const due = (await plannedReminders(tx, { ...context, until, now }))
      .filter((r) => r.sendAt <= now && phoneKey(r.patient.phone) && !r.patient.messagesOptOut);
    if (due.length) {
      await tx.outboundMessage.createMany({
        data: due.map((r) => ({
          organizationId, patientId: r.patient.id, appointmentId: r.appointment.id, reminderKey: r.key,
          kind: 'reminder', body: r.body, variables: r.variables, sendAt: now,
        })),
        skipDuplicates: true,
      });
    }
  }

  await tx.outboundMessage.updateMany({
    where: { organizationId, status: { in: ['scheduled', 'sending'] }, sendAt: { lt: new Date(now.getTime() - EXPIRES_MS) } },
    data: { status: 'failed', error: 'O Whats Gleego não confirmou o envio a tempo' },
  });

  const include = { patient: { select: PERSON } };
  const pick = { include, orderBy: { sendAt: 'asc' }, take: CLAIM_LIMIT };
  const fresh = await tx.outboundMessage.findMany({ where: { organizationId, status: 'scheduled', sendAt: { lte: now } }, ...pick });
  const stuck = await tx.outboundMessage.findMany({
    where: { organizationId, status: 'sending', claimedAt: { lt: new Date(now.getTime() - RETRY_MS) } }, ...pick,
  });

  const result = [];
  for (const message of [...fresh, ...stuck].slice(0, CLAIM_LIMIT)) {
    const { patient } = message;
    const problem = patient.messagesOptOut ? 'O paciente não quer receber mensagens'
      : !phoneKey(patient.phone) ? 'Paciente sem telefone válido' : null;
    await tx.outboundMessage.update({
      where: { id: message.id },
      data: problem ? { status: 'failed', error: problem } : { status: 'sending', claimedAt: now },
    });
    if (problem) continue;
    result.push({
      id: message.id,
      tipo: message.kind === 'reminder' ? 'lembrete' : 'avulsa',
      telefone: patient.phone.replace(/\D/g, ''),
      nome: patient.name,
      texto: message.body,
      variaveis: message.variables || {},
    });
  }
  return result;
}

module.exports = {
  DEFAULT_REMINDER, PATIENT_VARS, REMINDER_HOURS, REMINDER_VARS,
  claimDue, patientVars, plannedReminders, reminderSendAt, render, toInstant, validateText,
};
