/**
 * Mensagens agendadas aqui e enviadas pelo Whats Gleego.
 *
 * Automações não ficam gravadas com antecedência: são calculadas da agenda na hora
 * de enviar. Assim, remarcar ou cancelar a consulta já corrige a mensagem.
 */
const { GleegoError, bookingRules, clinicNow, dayKey, parseDay, phoneKey, toMinutes } = require('./gleegoService');

const AUTOMATION_KINDS = ['reminder', 'confirm', 'charge'];
const AUTOMATION_HOURS = [2, 3, 4, 6, 12, 24, 48, 72];
const CHARGE_HOURS = [72, 24, 0, -24, -72, -168]; // a partir do vencimento; negativo = depois
const CHARGE_TIME = '09:00';
const MAX_AUTOMATIONS = 10;
const REMINDER_STATUSES = ['scheduled', 'confirmed', 'pending'];
const PATIENT_VARS = ['nome', 'primeiro_nome', 'clinica'];
const REMINDER_VARS = [...PATIENT_VARS, 'data', 'dia_semana', 'hora', 'profissional'];
const CHARGE_VARS = [...PATIENT_VARS, 'valor', 'vencimento', 'pix'];
const MAX_TEXT = 1000;
const FIRST_MINUTE = 8 * 60; // automações só saem entre 8h e 20h
const LAST_MINUTE = 20 * 60;
const GRACE_MINUTES = 60; // tolerância para o que venceu às 20h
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

/**
 * Momento do envio: X horas antes, entre 8h e 20h. O que cairia antes das 8h sai
 * às 8h; se isso ficar a menos de 2h da consulta, sai às 20h da véspera.
 */
function automationSendAt(start, hours, timezone) {
  const at = new Date(start.getTime() - hours * HOUR);
  const { minutes } = clinicNow(timezone, at);
  const moveTo = (minute) => new Date(at.getTime() + (minute - minutes) * 60000);
  if (minutes > LAST_MINUTE) return moveTo(LAST_MINUTE);
  if (minutes >= FIRST_MINUTE) return at;
  const morning = moveTo(FIRST_MINUTE);
  return start - morning >= 2 * HOUR ? morning : moveTo(LAST_MINUTE - 24 * 60);
}

const addDays = (day, days) => dayKey(new Date(parseDay(day).getTime() + days * 24 * HOUR));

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

const formatDay = (day) => day.split('-').reverse().join('/');

function chargeVars(patient, { value, dueDay }, { clinic, pix }) {
  return {
    ...patientVars(patient, clinic),
    // O Intl usa espaço especial depois do R$, que atrapalha quem copia o valor.
    valor: value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\s/g, ' '),
    vencimento: formatDay(dueDay),
    pix: pix || '',
  };
}

/** Cobrança feita à mão sai na hora; fora das 8h às 20h, espera o próximo horário. */
function nextSendAt(timezone, now = new Date()) {
  const { day, minutes } = clinicNow(timezone, now);
  if (minutes >= FIRST_MINUTE && minutes < LAST_MINUTE) return now;
  return toInstant(minutes < FIRST_MINUTE ? day : addDays(day, 1), '08:00', timezone);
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

const automationKey = (appointment, patient, automation) => `${appointment.id}:${patient.id}:${dayKey(appointment.date)}:${appointment.time}:${automation.id}`;

const PERSON = { id: true, name: true, phone: true, status: true, messagesOptOut: true };
const REMINDER_SELECT = {
  id: true, date: true, time: true, status: true, createdAt: true, professionalId: true,
  professional: { select: { name: true } },
  patient: { select: PERSON },
  couple: { select: { patient1: { select: PERSON }, patient2: { select: PERSON } } },
};

/**
 * Mensagens automáticas das consultas que começam até `until`, com a hora de envio.
 * Ficam de fora as que venceram antes de ligar a automação ou de marcar a consulta,
 * e os pedidos de confirmação de quem já confirmou.
 */
async function plannedMessages(db, { automations, organizationId, professionalIds, timezone, clinic, until, now = new Date() }) {
  const active = automations.filter((a) => a.enabledAt && a.kind !== 'charge');
  if (!active.length || !professionalIds.length) return [];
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
    if (start.getTime() - now.getTime() < HOUR || start > until) return [];
    return active.flatMap((automation) => {
      const sendAt = automationSendAt(start, automation.hoursBefore, timezone);
      if (sendAt < automation.enabledAt || sendAt < appointment.createdAt) return [];
      if (automation.kind === 'confirm' && appointment.status === 'confirmed') return [];
      return recipients(appointment).map((patient) => {
        const variables = reminderVars(patient, appointment, clinic);
        return {
          key: automationKey(appointment, patient, automation), kind: automation.kind,
          appointment, patient, sendAt, variables, body: render(automation.text, variables),
        };
      });
    });
  });
}

/**
 * Cobranças automáticas a enviar de hoje até `until`, às 9h do dia combinado.
 * O que está em aberto com o mesmo vencimento vai em uma mensagem só por paciente.
 * Contas pagas saem sozinhas; ligar a automação não cobra o que já venceu antes.
 */
async function plannedCharges(db, { automations, organizationId, timezone, clinic, pix, until, now = new Date() }) {
  const today = clinicNow(timezone, now).day;
  const runs = automations
    .filter((a) => a.kind === 'charge' && a.enabledAt && (pix || !a.text.includes('{pix}')))
    .flatMap((automation) => {
      const list = [];
      for (let day = today; ; day = addDays(day, 1)) {
        const sendAt = toInstant(day, CHARGE_TIME, timezone);
        if (sendAt > until) return list;
        if (sendAt >= automation.enabledAt) list.push({ automation, sendAt, dueDay: addDays(day, automation.hoursBefore / 24) });
      }
    });
  if (!runs.length) return [];
  const days = runs.map((r) => r.dueDay).sort();
  const accounts = await db.account.findMany({
    where: {
      organizationId, type: 'receivable', status: { in: ['pending', 'overdue'] }, patientId: { not: null },
      dueDate: { gte: parseDay(days[0]), lte: parseDay(days[days.length - 1]) },
    },
    select: { value: true, dueDate: true, createdAt: true, patient: { select: PERSON } },
  });
  return runs.flatMap(({ automation, sendAt, dueDay }) => {
    const byPatient = new Map();
    for (const account of accounts) {
      const { patient } = account;
      if (dayKey(account.dueDate) !== dueDay || account.createdAt > sendAt || patient?.status !== 'active') continue;
      const entry = byPatient.get(patient.id) || { patient, value: 0 };
      entry.value += Number(account.value);
      byPatient.set(patient.id, entry);
    }
    return [...byPatient.values()].filter((e) => e.value > 0).map(({ patient, value }) => {
      const variables = chargeVars(patient, { value, dueDay }, { clinic, pix });
      return {
        key: `charge:${patient.id}:${dueDay}:${automation.id}`, kind: 'charge',
        patient, sendAt, variables, body: render(automation.text, variables),
      };
    });
  });
}

/** Quem envia, fuso, nome e Pix usados nas mensagens da clínica. */
async function loadMessageClinic(db, organizationId) {
  const organization = await db.organization.findUnique({
    where: { id: organizationId },
    select: { name: true, settings: true, messageSetting: { include: { access: true } } },
  });
  const setting = organization.messageSetting;
  return {
    organizationId,
    sender: setting?.access && !setting.access.revokedAt ? setting.access : null,
    timezone: bookingRules(organization.settings).timezone,
    clinic: organization.settings?.businessName || organization.name,
    pix: setting?.pixKey || null,
  };
}

const KIND_NAMES = { manual: 'avulsa', reminder: 'lembrete', confirm: 'confirmacao', charge: 'cobranca' };

/** Retira as mensagens vencidas para envio. Deve rodar dentro de uma transação. */
async function claimDue(tx, context) {
  const { organizationId, timezone, now = new Date() } = context;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`mensagens:${organizationId}`}))`;

  const minutes = clinicNow(timezone, now).minutes;
  if (minutes >= FIRST_MINUTE && minutes <= LAST_MINUTE + GRACE_MINUTES) {
    const automations = await tx.messageAutomation.findMany({ where: { organizationId } });
    const until = new Date(now.getTime() + (Math.max(...AUTOMATION_HOURS) + 24) * HOUR);
    const due = [
      ...await plannedMessages(tx, { ...context, automations, until, now }),
      ...await plannedCharges(tx, { ...context, automations, until: now, now }),
    ].filter((r) => r.sendAt <= now && phoneKey(r.patient.phone) && !r.patient.messagesOptOut);
    if (due.length) {
      await tx.outboundMessage.createMany({
        data: due.map((r) => ({
          organizationId, patientId: r.patient.id, appointmentId: r.appointment?.id, reminderKey: r.key,
          kind: r.kind, body: r.body, variables: r.variables, sendAt: now,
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
      tipo: KIND_NAMES[message.kind],
      telefone: patient.phone.replace(/\D/g, ''),
      nome: patient.name,
      texto: message.body,
      variaveis: message.variables || {},
    });
  }
  return result;
}

module.exports = {
  AUTOMATION_HOURS, AUTOMATION_KINDS, CHARGE_HOURS, CHARGE_VARS, MAX_AUTOMATIONS, PATIENT_VARS, REMINDER_VARS,
  automationSendAt, chargeVars, claimDue, loadMessageClinic, nextSendAt, patientVars, plannedCharges, plannedMessages, render, toInstant, validateText,
};
