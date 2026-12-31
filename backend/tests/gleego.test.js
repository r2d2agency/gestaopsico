const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

// Banco em memória só com o que as rotas do Whats Gleego usam.
const db = {};
function matches(row, where = {}) {
  return Object.entries(where).every(([k, cond]) => {
    if (cond === undefined) return true;
    if (k === 'OR') return cond.some((c) => matches(row, c));
    if (k === 'clinicLinks') return false;
    if (k === 'appointments') return db.appointment.some((a) => a.patientId === row.id && matches(a, cond.some));
    const value = row[k];
    if (cond === null || typeof cond !== 'object') return value === cond;
    if (cond instanceof Date) return new Date(value).getTime() === cond.getTime();
    return Object.entries(cond).every(([op, arg]) => {
      if (op === 'in') return arg.includes(value);
      if (op === 'not') return (value ?? null) !== arg;
      if (op === 'gte') return value >= arg;
      if (op === 'lte') return value <= arg;
      if (op === 'contains') return String(value || '').includes(arg);
      if (op === 'endsWith') return String(value || '').endsWith(arg);
      throw new Error(`operador ${op}`);
    });
  });
}
let nextId = 1;
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
function table(name, join = (r) => r) {
  return {
    findMany: async ({ where } = {}) => db[name].filter((r) => matches(r, where)).map(join),
    findFirst: async ({ where } = {}) => { const r = db[name].find((x) => matches(x, where)); return r ? join(r) : null; },
    findUnique: async ({ where }) => { const r = db[name].find((x) => matches(x, where)); return r ? join(r) : null; },
    create: async ({ data }) => { const r = { id: uuid(1000 + nextId++), ...(name === 'appointment' ? { accountId: null } : {}), ...data }; db[name].push(r); return join(r); },
    count: async ({ where }) => db[name].filter((r) => matches(r, where)).length,
    updateMany: async ({ where, data }) => { const rows = db[name].filter((r) => matches(r, where)); rows.forEach((r) => Object.assign(r, data)); return { count: rows.length }; },
    update: async ({ where, data }) => { const r = db[name].find((x) => matches(x, where)); Object.assign(r, data); return join(r); },
  };
}
const withPatient = (a) => ({ ...a, patient: db.patient.find((p) => p.id === a.patientId) || null, couple: null });
const prisma = {
  gleegoAccess: table('gleegoAccess', (a) => ({ ...a, organization: db.organization.find((o) => o.id === a.organizationId) })),
  clinicMember: table('clinicMember', (m) => ({ ...m, user: { id: m.userId, name: m.userId } })),
  patient: table('patient'),
  appointment: table('appointment', withPatient),
  record: table('record'),
  account: table('account'),
  payment: table('payment'),
  auditEvent: table('auditEvent'),
  notification: { createMany: async () => ({}) },
  $executeRaw: async () => 1,
  $transaction: async (fn) => fn(prisma),
};
require.cache[require.resolve('../src/db')] = { exports: prisma };
const removed = [];
const billing = require('../src/services/billingService');
billing.removeReceivableForAppointment = async (id) => { removed.push(id); };

const { hashKey, phoneKey, freeSlots, bookingRules, clinicNow, parseDay, publicAppointment } = require('../src/services/gleegoService');
const express = require('express');
const app = express();
app.use(express.json());
let access;
const stub = (path, exports) => { require.cache[require.resolve(path)] = { exports }; };
stub('../src/middleware/auth', { authMiddleware: (req, res, next) => next() });
stub('../src/middleware/access', { ...require('../src/middleware/access'), loadAccess: (req, res, next) => { req.access = access; next(); } });
app.use('/v1/app', require('../src/routes/appointments'));
app.use('/v1/records', require('../src/routes/records'));
app.use('/v1', require('../src/routes/gleegoApi'));

const day = '2099-03-02'; // segunda-feira
const date = new Date(`${day}T00:00:00.000Z`);

test.beforeEach(() => {
  removed.length = 0;
  const access = (key, kind, professionalIds, extra) => ({
    id: key, name: key, kind, professionalIds, organizationId: 'org-1', keyHash: hashKey(key),
    revokedAt: null, lastUsedAt: new Date(), showPatientNames: false, ...extra,
  });
  Object.assign(db, {
    organization: [
      { id: 'org-1', name: 'Clínica 1', status: 'active', settings: null },
      { id: 'org-2', name: 'Clínica 2', status: 'suspended', settings: null },
    ],
    clinicMember: ['ana', 'bia', 'saiu'].map((u) => ({
      userId: u, organizationId: 'org-1', role: 'professional', status: u === 'saiu' ? 'suspended' : 'active',
    })),
    gleegoAccess: [
      access('agente', 'agent', ['ana', 'saiu'], { canRegister: true }), access('restrito', 'agent', ['ana']), access('usuario', 'user', ['ana']),
      access('nomes', 'user', ['ana'], { showPatientNames: true }),
      access('atendente', 'user', ['ana'], { canBook: true, canRegister: true }),
      access('recepcao', 'user', ['ana'], { canBook: true }),
      access('revogada', 'agent', ['ana'], { revokedAt: new Date() }),
      access('suspensa', 'agent', ['ana'], { organizationId: 'org-2' }),
    ],
    patient: [
      { id: 'p1', status: 'active', name: 'Paulo', phone: '(11) 98888-1234', organizationId: 'org-1' },
      { id: 'p2', name: 'Outro', phone: '(11) 97777-5555', organizationId: 'org-1' },
      { id: 'p9', name: 'De fora', phone: '(11) 96666-0000', organizationId: 'org-2' },
    ],
    appointment: [
      { id: uuid(1), professionalId: 'ana', organizationId: 'org-1', patientId: 'p1', date, time: '09:00', duration: 50, status: 'scheduled', type: 'individual', notes: 'SEGREDO', secretaryNote: 'SEGREDO', value: 321 },
      { id: uuid(2), professionalId: 'bia', organizationId: 'org-1', patientId: 'p1', date, time: '10:00', duration: 50, status: 'scheduled', type: 'individual' },
      { id: uuid(3), professionalId: 'ana', organizationId: 'org-1', patientId: null, date, time: '14:00', duration: 120, status: 'blocked', type: 'blocked', notes: 'SEGREDO' },
    ],
    auditEvent: [], record: [], payment: [], account: [],
  });
});

let server; let base;
test.before(async () => {
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/v1`;
});
test.after(() => server.close());

async function call(key, path, body, method = body ? 'POST' : 'GET') {
  const res = await fetch(base + path, {
    method,
    headers: { ...(key ? { 'X-API-Key': key } : {}), 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}
const phone = '5511988881234';

test('telefone do WhatsApp casa com o cadastrado, com ou sem 55 e nono dígito', () => {
  assert.equal(phoneKey('5511988881234'), phoneKey('(11) 98888-1234'));
  assert.equal(phoneKey('551188881234'), phoneKey('11988881234'));
  assert.notEqual(phoneKey('21988881234'), phoneKey('11988881234'));
  assert.equal(phoneKey('1234'), null);
});

test('horários livres respeitam duração, bloqueio, fim de semana e passado', () => {
  const rules = bookingRules(null);
  const now = { day: '2099-03-01', minutes: 0 };
  const slots = freeSlots(date, [{ time: '08:30', duration: 60 }], rules, now);
  assert.ok(!slots.includes('08:00') && !slots.includes('08:50'));
  assert.ok(slots.includes('09:40'));
  assert.deepEqual(freeSlots(parseDay('2099-03-07'), [], rules, now), []);
  assert.deepEqual(freeSlots(date, [], rules, { day: '2099-03-03', minutes: 0 }), []);
  assert.equal(parseDay('2099-02-31'), null);
  assert.deepEqual(clinicNow('America/Sao_Paulo', new Date('2099-03-02T01:30:00Z')), { day: '2099-03-01', minutes: 22 * 60 + 30 });
});

test('consulta pública nunca leva notas nem valores', () => {
  const text = JSON.stringify(publicAppointment({ ...db.appointment[0], patient: { name: 'Paulo' } }));
  assert.ok(!/SEGREDO|321|Paulo/.test(text));
});

test('chave ausente, errada, revogada ou de clínica suspensa é recusada', async () => {
  for (const key of [null, 'errada', 'revogada', 'suspensa']) {
    assert.equal((await call(key, '/conexao')).status, 401);
  }
});

test('conexão lista só agendas liberadas e ativas', async () => {
  const { body } = await call('agente', '/conexao');
  assert.deepEqual(body.agendas.map((a) => a.id), ['ana']);
});

test('usuário vê só as agendas dele, sem nomes por padrão e sem notas', async () => {
  const hidden = await call('usuario', `/agenda?inicio=${day}&fim=${day}`);
  assert.deepEqual(hidden.body.consultas.map((c) => c.titulo), ['Ocupado', 'Bloqueado']);
  assert.ok(!/SEGREDO|Paulo/.test(JSON.stringify(hidden.body)));
  const named = await call('nomes', `/agenda?inicio=${day}&fim=${day}`);
  assert.equal(named.body.consultas[0].titulo, 'Paulo');
  assert.equal((await call('usuario', `/agenda?inicio=${day}&fim=${day}&agenda_id=bia`)).status, 403);
});

test('usuário não agenda e agente não lê a agenda com pacientes', async () => {
  assert.equal((await call('usuario', '/consultas', { agenda_id: 'ana' })).status, 403);
  assert.equal((await call('agente', `/agenda?inicio=${day}&fim=${day}`)).status, 403);
});

test('usuário liberado agenda, remarca, confirma e cancela sem precisar de aprovação', async () => {
  db.organization[0].settings = { requireBookingApproval: true };
  assert.equal((await call('usuario', '/conexao')).body.pode_agendar, false);
  assert.equal((await call('atendente', '/conexao')).body.pode_agendar, true);
  const list = (await call('atendente', `/consultas?telefone=${phone}`)).body;
  assert.deepEqual([list.pacientes, list.consultas.length], [[{ id: 'p1', nome: 'Paulo' }], 1]);
  assert.equal((await call('agente', `/consultas?telefone=${phone}`)).body.pacientes, undefined);
  const made = await call('atendente', '/consultas', { agenda_id: 'ana', data: day, hora: '11:20', telefone: phone, modalidade: 'presencial' });
  assert.deepEqual([made.status, made.body.consulta.status, made.body.aguarda_aprovacao], [201, 'scheduled', false]);
  assert.equal((await call('atendente', '/consultas', { agenda_id: 'bia', data: day, hora: '11:20', telefone: phone })).status, 403);
  const path = `/consultas/${made.body.consulta.id}`;
  assert.equal((await call('usuario', `${path}/cancelar`, { telefone: phone })).status, 403);
  assert.equal((await call('atendente', `${path}/remarcar`, { telefone: phone, data: day, hora: '12:10' })).body.consulta.status, 'scheduled');
  assert.equal((await call('atendente', `${path}/confirmar`, { telefone: phone })).body.consulta.status, 'confirmed');
  assert.equal((await call('atendente', `${path}/cancelar`, { telefone: phone })).status, 200);
});

test('agente agenda para o paciente do telefone e recusa horário ocupado', async () => {
  const input = { agenda_id: 'ana', data: day, hora: '10:30', telefone: phone };
  const ok = await call('agente', '/consultas', input);
  assert.equal(ok.status, 201);
  assert.equal(db.appointment.at(-1).patientId, 'p1');
  assert.equal(db.patient.length, 3);
  assert.equal(db.auditEvent.length, 1);
  const again = await call('agente', '/consultas', input);
  assert.equal(again.body.codigo, 'HORARIO_INDISPONIVEL');
  assert.ok(again.body.horarios.length > 0);
});

test('agente não agenda em agenda não liberada nem de quem saiu', async () => {
  for (const agenda_id of ['bia', 'saiu']) {
    const r = await call('agente', '/consultas', { agenda_id, data: day, hora: '10:30', telefone: phone });
    assert.equal(r.body.codigo, 'AGENDA_NAO_LIBERADA');
  }
});

test('telefone novo exige nome e cadastra na clínica da chave, mesmo se existir em outra', async () => {
  const input = { agenda_id: 'ana', data: day, hora: '10:30', telefone: '5511966660000' };
  assert.equal((await call('agente', '/consultas', input)).body.codigo, 'NOME_OBRIGATORIO');
  assert.equal((await call('agente', '/consultas', { ...input, nome: 'Novo' })).status, 201);
  const created = db.patient.at(-1);
  assert.deepEqual([created.name, created.organizationId, created.professionalId], ['Novo', 'org-1', 'ana']);
});

test('dois pacientes no mesmo telefone pedem escolha', async () => {
  db.patient.push({ id: 'p3', name: 'Filha', phone: '11988881234', organizationId: 'org-1' });
  const input = { agenda_id: 'ana', data: day, hora: '10:30', telefone: phone };
  assert.equal((await call('agente', '/consultas', input)).body.codigo, 'VARIOS_PACIENTES');
  assert.equal((await call('agente', '/consultas', { ...input, paciente_id: 'p3' })).status, 201);
  assert.equal(db.appointment.at(-1).patientId, 'p3');
});

test('só o dono do telefone lista, remarca e cancela, e só em agenda liberada', async () => {
  const list = await call('agente', `/consultas?telefone=${phone}`);
  assert.deepEqual(list.body.consultas.map((c) => c.id), [uuid(1)]);
  const other = { telefone: '5511977775555', data: day, hora: '10:30' };
  assert.equal((await call('agente', `/consultas/${uuid(1)}/remarcar`, other)).status, 404);
  assert.equal((await call('agente', `/consultas/${uuid(1)}/cancelar`, other)).status, 404);
  assert.equal((await call('agente', `/consultas/${uuid(2)}/cancelar`, { telefone: phone })).status, 404);
  assert.equal((await call('agente', '/consultas/abc/cancelar', { telefone: phone })).status, 404);
  assert.equal((await call('agente', `/consultas/${uuid(1)}/remarcar`, { telefone: phone, data: day, hora: '10:30' })).status, 200);
  assert.equal(db.appointment[0].time, '10:30');
  assert.equal((await call('agente', `/consultas/${uuid(1)}/cancelar`, { telefone: phone })).status, 200);
  assert.equal(db.appointment[0].status, 'cancelled');
  assert.deepEqual(removed, [uuid(1)]);
});

const as = (role, userId = role, extra = {}) => { access = { role, userId, organizationId: 'org-1', permissions: [], supervisedProfessionalIds: [], ...extra }; };
const review = (id, body) => call(null, `/app/${id}/paciente`, body, 'PUT');
const bookAs = async (telefone, nome, hora, extra) => (await call('atendente', '/consultas', { agenda_id: 'ana', data: day, hora, telefone, nome, ...extra })).body.consulta.id;
const apt = (id) => db.appointment.find((a) => a.id === id);

test('consulta pelo WhatsApp guarda o telefone e marca o que precisa conferir', async () => {
  const known = apt(await bookAs(phone, 'paulo Reis', '11:20'));
  assert.deepEqual([known.contactPhone, known.contactName, known.patientReview], [phone, 'paulo Reis', null]);
  assert.equal(apt(await bookAs(phone, 'Lucas', '12:10')).patientReview, 'name');
  const other = apt(await bookAs(phone, 'Lucas', '13:00', { novo_paciente: true }));
  assert.equal(other.patientReview, 'new');
  assert.notEqual(other.patientId, 'p1');
  const first = apt(await bookAs('5511955554444', 'Paulo', '08:00'));
  const second = apt(await bookAs('5511955554444', '', '16:20'));
  assert.deepEqual([second.patientId, second.patientReview], [first.patientId, 'new']);
});

test('confirmar o paciente limpa a marcação de todas as consultas dele', async () => {
  as('secretary');
  const first = await bookAs('5511955554444', 'Nova', '08:00');
  const second = await bookAs('5511955554444', '', '16:20');
  assert.equal((await review(first, { patientId: apt(first).patientId })).status, 200);
  assert.deepEqual([apt(first).patientReview, apt(second).patientReview], [null, null]);
});

test('trocar o paciente liga ao cadastro certo e tira o repetido de uso', async () => {
  as('secretary');
  db.patient[0].sessionValue = 180;
  const first = await bookAs('5511955554444', 'Paulo', '08:00');
  const second = await bookAs('5511955554444', '', '16:20');
  const duplicate = db.patient.find((p) => p.id === apt(first).patientId);
  assert.equal((await review(first, { patientId: 'p9' })).status, 404);
  assert.equal((await review(first, { patientId: 'p1', savePhone: true })).status, 200);
  assert.deepEqual([apt(first).patientId, apt(first).value, db.patient[0].phone], ['p1', 180, '5511955554444']);
  assert.ok(duplicate.phone, 'ainda tem outra consulta');
  await review(second, { patientId: 'p1' });
  assert.deepEqual([duplicate.status, duplicate.phone], ['inactive', null]);
});

test('não troca paciente de consulta realizada ou com prontuário, nem na agenda de outro', async () => {
  as('secretary');
  const id = await bookAs(phone, 'Paulo', '11:20');
  db.record.push({ id: 'r', appointmentId: id });
  assert.equal((await review(id, { patientId: 'p2' })).status, 409);
  db.record = []; apt(id).status = 'completed';
  assert.equal((await review(id, { patientId: 'p2' })).status, 409);
  apt(id).status = 'scheduled';
  as('professional', 'bia', { visibleAgendaIds: ['ana'] });
  assert.equal((await review(id, { patientId: 'p1' })).status, 404);
});

test('colega com agenda liberada não recebe notas, valor nem telefone', async () => {
  await bookAs(phone, 'Lucas', '11:20');
  const list = async () => (await call(null, `/app?date=${day}&professional_id=ana`)).body;
  as('professional', 'bia', { visibleAgendaIds: ['ana'] });
  const rows = await list();
  assert.equal(rows.length, 3);
  assert.ok(rows.filter((a) => a.type !== 'blocked').every((a) => !('notes' in a) && !('value' in a) && !('secretaryNote' in a) && !('contactPhone' in a)));
  as('professional', 'ana');
  assert.ok((await list()).some((a) => a.contactPhone === phone));
});

test('sem permissão de cadastro, só agenda para paciente já cadastrado', async () => {
  const stranger = '5511955554444';
  const total = db.patient.length;
  for (const key of ['restrito', 'recepcao']) {
    assert.equal((await call(key, '/conexao')).body.pode_cadastrar, false);
    const body = { agenda_id: 'ana', data: day, hora: '11:20', nome: 'Novo Nome' };
    assert.equal((await call(key, '/consultas', { ...body, telefone: stranger })).body.codigo, 'PACIENTE_NAO_CADASTRADO');
    assert.equal((await call(key, '/consultas', { ...body, telefone: phone, novo_paciente: true })).body.codigo, 'PACIENTE_NAO_CADASTRADO');
  }
  assert.equal(db.patient.length, total);
  assert.equal((await call('restrito', '/consultas', { agenda_id: 'ana', data: day, hora: '11:20', nome: 'Paulo', telefone: phone })).status, 201);
});

test('equipe acha pelo nome quem mudou de número; o agente não', async () => {
  const lia = uuid(500); const fora = uuid(501); const stranger = '5511955554444';
  db.patient.push(
    { id: lia, status: 'active', name: 'Lívia José', phone: '11944443333', organizationId: 'org-1', professionalId: 'ana' },
    { id: fora, status: 'active', name: 'Livia da Bia', phone: '11944442222', organizationId: 'org-1', professionalId: 'bia' },
  );
  assert.deepEqual((await call('recepcao', '/pacientes?busca=livia')).body.pacientes, [{ id: lia, nome: 'Lívia José', final_telefone: '3333' }]);
  assert.equal((await call('recepcao', '/pacientes?busca=li')).status, 400);
  assert.equal((await call('usuario', '/pacientes?busca=livia')).status, 403);
  assert.equal((await call('restrito', '/pacientes?busca=livia')).status, 403);
  const book = (key, paciente_id) => call(key, '/consultas', { agenda_id: 'ana', data: day, hora: '11:20', telefone: stranger, paciente_id });
  assert.equal((await book('recepcao', fora)).status, 404);
  assert.equal((await book('restrito', lia)).body.codigo, 'PACIENTE_NAO_CADASTRADO');
  const { id } = (await book('recepcao', lia)).body.consulta;
  assert.deepEqual([apt(id).patientId, apt(id).patientReview], [lia, 'phone']);
  assert.equal((await call('recepcao', `/consultas?telefone=${stranger}`)).body.consultas[0].id, id);
  assert.equal((await call('recepcao', `/consultas/${id}/confirmar`, { telefone: stranger })).status, 200);
  assert.equal((await call('recepcao', `/consultas/${id}/confirmar`, { telefone: '5511900000000' })).status, 404);
  as('secretary');
  assert.equal((await review(id, { patientId: lia, savePhone: true })).status, 200);
  assert.deepEqual([apt(id).patientReview, db.patient.find((p) => p.id === lia).phone], [null, stranger]);
});

test('sem conferir o paciente, não gera cobrança nem prontuário', async () => {
  as('professional', 'ana');
  Object.assign(db.patient[0], { sessionValue: 180, professionalId: 'ana' });
  const id = await bookAs(phone, 'Lucas', '11:20');
  assert.equal(apt(id).patientReview, 'name');
  assert.equal((await call(null, `/app/${id}/attend`, {})).status, 409);
  assert.equal((await call(null, `/app/${id}/miss`, {})).status, 409);
  assert.equal((await call(null, '/records', { patientId: 'p1', appointmentId: id, content: 'x' })).status, 409);
  // A teleconsulta marca presença sozinha: a cobrança espera a conferência.
  const online = await bookAs(phone, 'Lucas', '13:00');
  Object.assign(apt(online), { attended: true, status: 'completed' });
  assert.deepEqual([db.account.length, db.record.length], [0, 0]);
  assert.equal((await review(id, { patientId: 'p1' })).status, 200);
  assert.deepEqual(db.account.map((a) => [a.patientId, Number(a.value)]), [['p1', 180]]);
  assert.equal((await call(null, `/app/${id}/attend`, {})).status, 200);
  assert.equal(db.account.length, 2);
});
