/**
 * Regras da integração com o Whats Gleego. Funções puras (sem Prisma) mais a
 * geração da chave. As permissões são sempre aplicadas aqui, no Psico Gleego.
 */
const crypto = require('crypto');

const KINDS = ['user', 'agent'];
const ACTIVE_STATUSES = ['scheduled', 'confirmed', 'pending', 'pending_approval'];

class GleegoError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

function hashKey(key) {
  return crypto.createHash('sha256').update(String(key)).digest('hex');
}

function generateKey() {
  const key = `psg_${crypto.randomBytes(32).toString('hex')}`;
  return { key, keyHash: hashKey(key), keyPrefix: key.slice(0, 10) };
}

/**
 * Telefone comparável: DDD + 8 últimos dígitos. O WhatsApp entrega números com
 * 55 e, às vezes, sem o nono dígito. Retorna null se não for um número completo.
 */
function phoneKey(phone) {
  let digits = String(phone || '').replace(/\D/g, '');
  if (digits.length >= 12 && digits.startsWith('55')) digits = digits.slice(2);
  if (digits.length !== 10 && digits.length !== 11) return null;
  return digits.slice(0, 2) + digits.slice(-8);
}

/** Valida YYYY-MM-DD e devolve a data em UTC, como a coluna DATE espera. */
function parseDay(value) {
  const text = String(value || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const date = new Date(`${text}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || dayKey(date) !== text) return null;
  return date;
}

function dayKey(date) {
  return new Date(date).toISOString().slice(0, 10);
}

function addDays(date, days) {
  return new Date(date.getTime() + days * 86400000);
}

function toMinutes(time) {
  const [h, m] = String(time).split(':').map(Number);
  return h * 60 + (m || 0);
}

function toTime(minutes) {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/** Dia e hora atuais no fuso da clínica. */
function clinicNow(timezone, now = new Date()) {
  const format = (timeZone) => new Intl.DateTimeFormat('sv-SE', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(now);
  let text;
  try { text = format(timezone || 'America/Sao_Paulo'); } catch { text = format('America/Sao_Paulo'); }
  const [day, time] = text.split(' ');
  return { day, minutes: toMinutes(time) };
}

function bookingRules(settings) {
  return {
    startHour: settings?.patientBookingStartHour ?? 8,
    endHour: settings?.patientBookingEndHour ?? 18,
    duration: settings?.sessionDuration || 50,
    weekdays: (settings?.bookingWeekdays || '1,2,3,4,5').split(',').map(Number),
    timezone: settings?.timezone || 'America/Sao_Paulo',
    requireApproval: settings?.requireBookingApproval ?? false,
  };
}

/** Horários livres de um dia. `busy` são as consultas e bloqueios não cancelados. */
function freeSlots(date, busy, rules, now = clinicNow(rules.timezone)) {
  const day = dayKey(date);
  if (day < now.day || !rules.weekdays.includes(date.getUTCDay())) return [];
  const slots = [];
  for (let start = rules.startHour * 60; start + rules.duration <= rules.endHour * 60; start += rules.duration) {
    if (day === now.day && start <= now.minutes) continue;
    const end = start + rules.duration;
    const taken = busy.some((b) => {
      const busyStart = toMinutes(b.time);
      return start < busyStart + (b.duration || rules.duration) && busyStart < end;
    });
    if (!taken) slots.push(toTime(start));
  }
  return slots;
}

/** Consulta como o Whats Gleego vê. Nunca inclui notas, valores nem dados clínicos. */
function publicAppointment(appointment, { showNames = false } = {}) {
  const blocked = appointment.type === 'blocked';
  const name = appointment.patient?.name || (appointment.type === 'couple' ? appointment.couple?.name : null);
  return {
    id: appointment.id,
    agenda_id: appointment.professionalId,
    data: dayKey(appointment.date),
    hora: appointment.time,
    duracao: appointment.duration,
    status: blocked ? 'blocked' : appointment.status,
    modalidade: appointment.mode,
    titulo: blocked ? 'Bloqueado' : showNames && name ? name : 'Ocupado',
  };
}

/** Texto sem acento nem maiúscula, para comparar nomes. */
const plain = (text) => String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const firstName = (name) => plain(name).split(/\s+/)[0];

/** O nome dito na conversa bate com o do cadastro? Compara só o primeiro nome. */
const sameFirstName = (a, b) => firstName(a) === firstName(b);

module.exports = {
  ACTIVE_STATUSES,
  GleegoError,
  KINDS,
  addDays,
  bookingRules,
  clinicNow,
  dayKey,
  freeSlots,
  generateKey,
  hashKey,
  parseDay,
  phoneKey,
  plain,
  publicAppointment,
  sameFirstName,
  toMinutes,
};
