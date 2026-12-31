const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

// Banco em memória só com o que as mensagens usam.
const db = {};
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const comparable = (v) => (v instanceof Date ? v.getTime() : v);
function matches(row, where = {}) {
  return Object.entries(where).every(([k, cond]) => {
    if (cond === undefined) return true;
    if (k === 'AND') return cond.every((c) => matches(row, c));
    if (k === 'OR') return cond.some((c) => matches(row, c));
    if (k === 'patient') return matches(db.patient.find((p) => p.id === row.patientId), cond);
    if (k === 'clinicLinks') return false;
    const value = comparable(row[k] ?? null);
    if (cond === null || typeof cond !== 'object') return value === cond;
    return Object.entries(cond).every(([op, raw]) => {
      const arg = comparable(raw);
      if (op === 'in') return arg.includes(value);
      if (op === 'not') return value !== arg;
      if (op === 'endsWith') return String(value || '').endsWith(arg);
      if (op === 'gte') return value >= arg;
      if (op === 'lte') return value <= arg;
      if (op === 'lt') return value !== null && value < arg;
      throw new Error(`operador ${op}`);
    });
  });
}
let nextId = 1000;
function table(name, join = (r) => r) {
  const find = (where) => db[name].filter((r) => matches(r, where));
  const insert = (data) => { const r = { id: uuid(nextId++), status: 'scheduled', createdAt: new Date(), ...data }; db[name].push(r); return r; };
  return {
    findMany: async ({ where, take } = {}) => find(where).slice(0, take).map(join),
    findFirst: async ({ where }) => (find(where)[0] ? join(find(where)[0]) : null),
    findUnique: async ({ where }) => (find(where)[0] ? join(find(where)[0]) : null),
    create: async ({ data }) => join(insert(data)),
    createMany: async ({ data }) => { data.filter((d) => !db[name].some((r) => r.reminderKey && r.reminderKey === d.reminderKey)).forEach(insert); },
    update: async ({ where, data }) => Object.assign(find(where)[0], data),
    count: async ({ where }) => find(where).length,
    delete: async ({ where }) => { db[name] = db[name].filter((r) => !matches(r, where)); },
    updateMany: async ({ where, data }) => { const rows = find(where); rows.forEach((r) => Object.assign(r, data)); return { count: rows.length }; },
    upsert: async ({ where, create, update }) => (find(where)[0] ? Object.assign(find(where)[0], update) : insert(create)),
  };
}
const byId = (name, id) => db[name].find((r) => r.id === id) || null;
const settingOf = (id) => {
  const s = db.messageSetting.find((x) => x.organizationId === id);
  return s ? { ...s, access: byId('gleegoAccess', s.accessId) } : null;
};
const prisma = {
  organization: table('organization', (o) => ({ ...o, messageSetting: settingOf(o.id) })),
  gleegoAccess: table('gleegoAccess', (a) => ({ ...a, organization: byId('organization', a.organizationId) })),
  clinicMember: table('clinicMember', (m) => ({ ...m, user: { id: m.userId, name: m.userId } })),
  patient: table('patient'),
  patientClinicLink: table('patientClinicLink'),
  appointment: table('appointment', (a) => ({
    ...a, professional: { name: a.professionalId }, patient: byId('patient', a.patientId),
    couple: a.couple && { patient1: byId('patient', a.couple[0]), patient2: byId('patient', a.couple[1]) },
  })),
  messageSetting: table('messageSetting'),
  messageAutomation: table('messageAutomation'),
  outboundMessage: table('outboundMessage', (m) => ({ ...m, patient: byId('patient', m.patientId) })),
  account: table('account', (a) => ({ ...a, patient: byId('patient', a.patientId) })),
  auditEvent: table('auditEvent'),
  notification: { createMany: async () => ({}) },
  $executeRaw: async () => 1,
  $transaction: async (fn) => fn(prisma),
};
let access;
const stub = (path, exports) => { require.cache[require.resolve(path)] = { exports }; };
stub('../src/db', prisma);
stub('../src/middleware/auth', { authMiddleware: (req, res, next) => next() });
const realAccess = require('../src/middleware/access');
stub('../src/middleware/access', { ...realAccess, loadAccess: (req, res, next) => { req.access = access; next(); } });

const { hashKey, clinicNow } = require('../src/services/gleegoService');
const { claimDue, nextSendAt, plannedMessages, automationSendAt, toInstant, validateText } = require('../src/services/messageService');
const express = require('express');
const app = express();
app.use(express.json());
app.use('/v1', require('../src/routes/gleegoApi'));
app.use('/app', require('../src/routes/whatsMessages'));
app.use('/accounts', require('../src/routes/accounts'));

const TZ = 'America/Sao_Paulo';
const ORG = uuid(1);
const as = (role, userId = role) => { access = { role, userId, organizationId: ORG, permissions: [], supervisedProfessionalIds: [] }; };
const at = (day, time) => toInstant(day, time, TZ);
const apptOn = (n, day, time, extra) => ({
  id: uuid(n), organizationId: ORG, professionalId: 'ana', patientId: uuid(11), date: new Date(`${day}T00:00:00.000Z`), time,
  status: 'scheduled', createdAt: at('2030-01-01', '10:00'), notes: 'SEGREDO', ...extra,
});

test.beforeEach(() => {
  as('secretary');
  const gleego = (n, key, extra) => ({
    id: uuid(n), name: key, kind: 'agent', professionalIds: ['ana'], organizationId: ORG, keyHash: hashKey(key),
    revokedAt: null, lastUsedAt: new Date(), ...extra,
  });
  const patient = (n, name, phone, extra) => ({
    id: uuid(n), name, phone, organizationId: ORG, professionalId: 'ana', status: 'active', messagesOptOut: false, ...extra,
  });
  Object.assign(db, {
    organization: [{ id: ORG, name: 'Clínica 1', status: 'active', settings: null }],
    clinicMember: ['ana', 'bia'].map((u) => ({ userId: u, organizationId: ORG, role: 'professional', status: 'active' })),
    gleegoAccess: [gleego(21, 'envia'), gleego(22, 'outro'), gleego(23, 'pessoa', { kind: 'user' })],
    patient: [
      patient(11, 'Paulo Reis', '(11) 98888-1234'), patient(12, 'Lia', '(11) 97777-1234', { professionalId: 'bia' }),
      patient(13, 'Sem Fone', null), patient(14, 'De Fora', '11966660000', { organizationId: uuid(2) }),
    ],
    patientClinicLink: [], appointment: [], outboundMessage: [], auditEvent: [], account: [],
    messageSetting: [{ organizationId: ORG, accessId: uuid(21) }],
    messageAutomation: [{
      id: uuid(61), organizationId: ORG, kind: 'reminder', enabledAt: at('2030-01-01', '00:00'), hoursBefore: 24,
      text: 'Oi, {primeiro_nome}: {dia_semana}, {data} às {hora} com {profissional}',
    }],
  });
});

let server; let base;
test.before(async () => {
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());
async function call(method, path, body, key) {
  const res = await fetch(base + path, {
    method, headers: { 'Content-Type': 'application/json', ...(key ? { 'X-API-Key': key } : {}) }, body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}
const claimAt = (now, extra = {}) => claimDue(prisma, {
  organizationId: ORG, professionalIds: ['ana'], timezone: TZ, clinic: 'Clínica 1', now, ...extra,
});

test('hora da clínica vira o instante certo e o lembrete não sai de madrugada', () => {
  assert.equal(at('2030-03-04', '10:00').toISOString(), '2030-03-04T13:00:00.000Z');
  assert.equal(toInstant('2030-07-01', '10:00', 'America/New_York').toISOString(), '2030-07-01T14:00:00.000Z');
  const local = (time, hours) => clinicNow(TZ, automationSendAt(at('2030-03-05', time), hours, TZ));
  assert.deepEqual(local('10:00', 24), { day: '2030-03-04', minutes: 600 });
  assert.deepEqual(local('10:00', 12), { day: '2030-03-04', minutes: 1200 });
  assert.deepEqual(local('19:00', 12), { day: '2030-03-05', minutes: 480 });
  assert.deepEqual(local('15:00', 3), { day: '2030-03-05', minutes: 720 });
  assert.deepEqual(local('10:00', 3), { day: '2030-03-05', minutes: 480 });
  assert.deepEqual(local('08:00', 3), { day: '2030-03-04', minutes: 1200 });
});

test('texto recusa campo que não existe', () => {
  assert.equal(validateText(' Oi {nome} ', ['nome']), 'Oi {nome}');
  assert.throws(() => validateText('Oi {nome_errado}', ['nome']));
  assert.throws(() => validateText('  ', []));
});

test('lembrete sai uma vez, na hora certa, sem dados clínicos', async () => {
  db.appointment = [apptOn(31, '2030-03-05', '10:00')];
  assert.equal((await claimAt(at('2030-03-04', '09:59'))).length, 0);
  const [message] = await claimAt(at('2030-03-04', '10:00'));
  assert.equal(message.texto, 'Oi, Paulo: terça-feira, 05/03 às 10:00 com ana');
  assert.deepEqual([message.tipo, message.telefone], ['lembrete', '11988881234']);
  assert.ok(!JSON.stringify(message).includes('SEGREDO'));
  assert.equal((await claimAt(at('2030-03-04', '10:01'))).length, 0);
  // sem confirmação, volta com o mesmo id
  assert.equal((await claimAt(at('2030-03-04', '10:11')))[0].id, message.id);
});

test('remarcar gera novo lembrete; cancelar, agenda fora do acesso e pedido de saída não geram', async () => {
  db.appointment = [apptOn(31, '2030-03-05', '10:00')];
  await claimAt(at('2030-03-04', '10:00'));
  Object.assign(db.appointment[0], { date: new Date('2030-03-06T00:00:00.000Z') });
  db.outboundMessage[0].status = 'sent';
  assert.match((await claimAt(at('2030-03-05', '10:00')))[0].texto, /06\/03/);
  db.outboundMessage = [];
  for (const change of [{ status: 'cancelled' }, { professionalId: 'bia' }, { patientId: uuid(13) }]) {
    db.appointment = [apptOn(31, '2030-03-05', '10:00', change)];
    assert.equal((await claimAt(at('2030-03-04', '10:00'))).length, 0);
  }
  db.appointment = [apptOn(31, '2030-03-05', '10:00')];
  db.patient[0].messagesOptOut = true;
  assert.equal((await claimAt(at('2030-03-04', '10:00'))).length, 0);
});

test('ligar o recurso ou marcar em cima da hora não dispara lembrete atrasado', async () => {
  const now = at('2030-03-04', '15:00');
  db.appointment = [apptOn(31, '2030-03-05', '10:00')];
  db.messageAutomation[0].enabledAt = at('2030-03-04', '14:00');
  assert.equal((await claimAt(now)).length, 0);
  db.messageAutomation[0].enabledAt = at('2030-01-01', '00:00');
  db.appointment = [apptOn(31, '2030-03-05', '10:00', { createdAt: at('2030-03-04', '14:00') })];
  assert.equal((await claimAt(now)).length, 0);
  db.messageAutomation[0].enabledAt = null;
  assert.deepEqual(await plannedMessages(prisma, { automations: db.messageAutomation, professionalIds: ['ana'], until: now }), []);
});

test('casal recebe nos dois telefones', async () => {
  db.appointment = [apptOn(31, '2030-03-05', '10:00', { patientId: null, couple: [uuid(11), uuid(12)] })];
  assert.deepEqual((await claimAt(at('2030-03-04', '10:00'))).map((m) => m.nome), ['Paulo Reis', 'Lia']);
});

test('mensagem muito atrasada não é enviada', async () => {
  db.outboundMessage = [{ id: uuid(41), organizationId: ORG, patientId: uuid(11), kind: 'manual', body: 'Oi', status: 'scheduled', sendAt: at('2030-03-03', '10:00') }];
  assert.equal((await claimAt(at('2030-03-04', '10:00'))).length, 0);
  assert.equal(db.outboundMessage[0].status, 'failed');
});

test('aviso na véspera e confirmação horas antes saem cada um na sua hora', async () => {
  db.messageAutomation.push({ id: uuid(62), organizationId: ORG, kind: 'confirm', enabledAt: at('2030-01-01', '00:00'), hoursBefore: 3, text: 'Confirma {hora}?' });
  db.appointment = [apptOn(31, '2030-03-05', '15:00'), apptOn(32, '2030-03-05', '15:00', { patientId: uuid(12), status: 'confirmed' })];
  const eve = await claimAt(at('2030-03-04', '15:00'));
  assert.deepEqual(eve.map((m) => m.tipo), ['lembrete', 'lembrete']);
  db.outboundMessage.forEach((m) => { m.status = 'sent'; });
  assert.equal((await claimAt(at('2030-03-05', '11:59'))).length, 0);
  const [ask, ...rest] = await claimAt(at('2030-03-05', '12:00'));
  assert.deepEqual([ask.tipo, ask.texto, rest.length], ['confirmacao', 'Confirma 15:00?', 0]);
});

test('dono cria, altera e exclui automação; mudar a antecedência não dispara atrasadas', async () => {
  const body = { kind: 'confirm', hoursBefore: 3, text: 'Confirma, {primeiro_nome}?' };
  assert.equal((await call('POST', '/app/automacoes', body)).status, 403);
  as('admin');
  assert.equal((await call('POST', '/app/automacoes', { ...body, hoursBefore: 5 })).status, 400);
  assert.equal((await call('POST', '/app/automacoes', { ...body, text: '{cpf}' })).status, 400);
  const { id } = (await call('POST', '/app/automacoes', body)).body;
  const row = () => db.messageAutomation.find((a) => a.id === id);
  row().enabledAt = new Date(0);
  await call('PUT', `/app/automacoes/${id}`, { ...body, text: 'Oi', enabled: true });
  assert.equal(row().enabledAt.getTime(), 0);
  await call('PUT', `/app/automacoes/${id}`, { ...body, hoursBefore: 6, enabled: true });
  assert.ok(row().enabledAt.getTime() > 0);
  await call('PUT', `/app/automacoes/${id}`, { ...body, enabled: false });
  assert.equal(row().enabledAt, null);
  db.messageAutomation.push({ id: uuid(69), organizationId: uuid(2), kind: 'confirm', hoursBefore: 3, text: 'x' });
  assert.equal((await call('DELETE', `/app/automacoes/${uuid(69)}`)).status, 404);
  assert.equal((await call('DELETE', `/app/automacoes/${id}`)).status, 200);
  assert.equal(row(), undefined);
});

test('confirmação só pelo telefone do paciente e só do que já foi aprovado', async () => {
  db.appointment = [apptOn(31, '2099-03-05', '10:00')];
  const confirm = (telefone) => call('POST', `/v1/consultas/${uuid(31)}/confirmar`, { telefone }, 'envia');
  assert.equal((await confirm('5511977771234')).status, 404);
  db.appointment[0].status = 'pending_approval';
  assert.equal((await confirm('5511988881234')).status, 409);
  db.appointment[0].status = 'scheduled';
  assert.equal((await confirm('5511988881234')).body.consulta.status, 'confirmed');
  assert.equal(db.appointment[0].status, 'confirmed');
});

const bill = (n, day, value, extra) => ({
  id: uuid(n), organizationId: ORG, professionalId: 'ana', patientId: uuid(11), type: 'receivable', status: 'pending', value,
  dueDate: new Date(`${day}T00:00:00.000Z`), createdAt: at('2030-01-01', '10:00'), description: 'SEGREDO', ...extra,
});
const chargeRule = (hoursBefore, extra) => ({
  id: uuid(70), organizationId: ORG, kind: 'charge', hoursBefore, enabledAt: at('2030-01-01', '00:00'),
  text: '{primeiro_nome}: {valor}, {vencimento}. Pix {pix}', ...extra,
});

test('cobrança automática junta o mesmo vencimento, sai uma vez às 9h e só do que está em aberto', async () => {
  db.messageAutomation = [chargeRule(-72)];
  db.account = [
    bill(81, '2030-03-05', 200), bill(82, '2030-03-05', '150.50', { status: 'overdue' }), bill(83, '2030-03-05', 99, { status: 'paid' }),
    bill(84, '2030-03-04', 70), bill(85, '2030-03-05', 70, { type: 'payable' }), bill(86, '2030-03-05', 70, { organizationId: uuid(2) }),
    bill(87, '2030-03-05', 70, { patientId: uuid(13) }),
  ];
  const pix = { pix: 'pix@clinica.test' };
  assert.equal((await claimAt(at('2030-03-08', '08:59'), pix)).length, 0);
  assert.equal((await claimAt(at('2030-03-08', '09:00'))).length, 0, 'sem chave Pix, o texto que usa Pix não sai');
  const [message, ...rest] = await claimAt(at('2030-03-08', '09:00'), pix);
  assert.deepEqual([rest.length, message.tipo, message.texto], [0, 'cobranca', 'Paulo: R$ 350,50, 05/03/2030. Pix pix@clinica.test']);
  assert.ok(!JSON.stringify(message).includes('SEGREDO'));
  db.outboundMessage.forEach((m) => { m.status = 'sent'; });
  assert.equal((await claimAt(at('2030-03-08', '10:00'), pix)).length, 0);
});

test('ligar a cobrança não dispara dívida antiga, e respeita antes, no dia, saída e paciente inativo', async () => {
  const text = 'Oi';
  db.account = [bill(81, '2030-03-05', 200)];
  const count = async (hours, day, time = '09:00', extra) => {
    db.outboundMessage = []; db.messageAutomation = [chargeRule(hours, { text, ...extra })];
    return (await claimAt(at(day, time))).length;
  };
  assert.equal(await count(72, '2030-03-02'), 1);
  assert.equal(await count(0, '2030-03-05'), 1);
  assert.equal(await count(-24, '2030-03-20'), 0);
  assert.equal(await count(-24, '2030-03-06', '15:00', { enabledAt: at('2030-03-06', '14:00') }), 0);
  assert.equal(await count(-24, '2030-03-06', '15:00', { enabledAt: null }), 0);
  assert.equal(await count(-24, '2030-03-06', '22:00'), 0);
  db.account[0].createdAt = at('2030-03-05', '14:00');
  assert.equal(await count(0, '2030-03-05', '15:00'), 0);
  db.patient[0].messagesOptOut = true;
  assert.equal(await count(-24, '2030-03-06'), 0);
  Object.assign(db.patient[0], { messagesOptOut: false, status: 'inactive' });
  assert.equal(await count(-24, '2030-03-06'), 0);
});

test('regras da automação de cobrança e da chave Pix', async () => {
  as('admin');
  const body = { kind: 'charge', hoursBefore: -72, text: 'Pix {pix}' };
  assert.equal((await call('POST', '/app/automacoes', body)).status, 400);
  assert.equal((await call('POST', '/app/automacoes', { ...body, text: '{hora}' })).status, 400);
  assert.equal((await call('POST', '/app/automacoes', { ...body, kind: 'reminder', text: 'Oi' })).status, 400);
  const config = (pixKey) => call('PUT', '/app/configuracao', { accessId: uuid(21), pixKey });
  assert.equal((await config('a\nb')).status, 400);
  assert.equal((await config(' pix@clinica.test ')).status, 200);
  assert.equal((await call('GET', '/app')).body.pixKey, 'pix@clinica.test');
  assert.equal((await call('POST', '/app/automacoes', body)).status, 201);
  assert.equal((await config('')).status, 400);
  assert.equal((await config(undefined)).status, 200);
  assert.equal(db.messageSetting[0].pixKey, 'pix@clinica.test');
});

test('cobrança prevista aparece e pode ser pulada por quem vê o financeiro da clínica', async () => {
  const today = clinicNow(TZ).day;
  const old = new Date(Date.now() - 9 * 86400000);
  const due = new Date(new Date(`${today}T00:00:00.000Z`).getTime() + 5 * 86400000).toISOString().slice(0, 10);
  db.messageAutomation = [chargeRule(72, { text: 'Oi', enabledAt: old })];
  db.account = [bill(81, due, 200, { createdAt: old })];
  const { upcoming } = (await call('GET', '/app')).body;
  assert.deepEqual(upcoming.map((u) => u.kind), ['charge']);
  as('professional', 'ana');
  assert.equal((await call('GET', '/app')).body.upcoming.length, 0);
  assert.equal((await call('POST', '/app/previstas/pular', { key: upcoming[0].key })).status, 404);
  as('secretary');
  assert.equal((await call('POST', '/app/previstas/pular', { key: `${upcoming[0].key}:x` })).status, 404);
  assert.equal((await call('POST', '/app/previstas/pular', { key: upcoming[0].key })).status, 200);
  assert.equal((await call('GET', '/app')).body.upcoming.length, 0);
});

test('cobrar pelo Financeiro: mostra o texto, não repete e para quando o paciente paga', async () => {
  const url = `/accounts/patient/${uuid(11)}/cobranca`;
  assert.equal((await call('GET', url)).status, 404);
  db.account = [bill(81, '2020-03-05', 200), bill(82, '2020-04-05', 100), bill(83, '2099-01-01', 50), bill(84, '2020-01-01', 70, { organizationId: uuid(2) })];
  db.messageSetting[0].pixKey = 'pix@clinica.test';
  const preview = (await call('GET', url)).body;
  assert.deepEqual([preview.value, preview.count, preview.problem], [300, 2, null]);
  assert.match(preview.text, /^Olá, Paulo! Aqui é da Clínica 1\. Está em aberto o valor de R\$ 300,00, referente a 2 cobranças vencidas desde 05\/03\/2020\. .*Pix: pix@clinica\.test\./);
  as('professional', 'bia');
  assert.equal((await call('POST', url, { text: 'Oi' })).status, 404);
  as('financial');
  assert.equal((await call('POST', url, { text: ' ' })).status, 400);
  assert.equal((await call('POST', url, { text: 'Pague, {nome}' })).status, 400);
  assert.equal((await call('POST', url, { text: 'Oi, Paulo' })).status, 201);
  assert.equal((await call('POST', url, { text: 'Oi, Paulo' })).status, 409);
  assert.deepEqual([db.outboundMessage[0].kind, db.outboundMessage[0].variables.valor], ['charge', 'R$ 300,00']);
  assert.equal((await call('POST', '/accounts/bulk-pay', { ids: [uuid(81)] })).status, 200);
  assert.equal(db.outboundMessage[0].status, 'cancelled');
  as('professional', 'ana');
  assert.equal((await call('GET', '/app')).body.messages.length, 0, 'psicólogo não vê cobrança feita pela clínica');
  as('secretary');
  assert.equal((await call('GET', '/app')).body.messages.length, 1);
  db.patient[0].messagesOptOut = true;
  assert.equal((await call('POST', url, { text: 'Oi' })).status, 400);
  db.patient[0].messagesOptOut = false; db.messageSetting = [];
  assert.match((await call('GET', url)).body.problem, /agente/);
});

test('cobrança feita à noite espera as 8h', () => {
  const send = (time) => clinicNow(TZ, nextSendAt(TZ, at('2030-03-04', time)));
  assert.deepEqual(send('15:00'), { day: '2030-03-04', minutes: 900 });
  assert.deepEqual(send('21:30'), { day: '2030-03-05', minutes: 480 });
  assert.deepEqual(send('06:00'), { day: '2030-03-04', minutes: 480 });
});

const future = { date: '2099-03-02', time: '10:00' };
test('secretária agenda e cancela; psicólogo só para os próprios pacientes', async () => {
  const ok = await call('POST', '/app', { patientId: uuid(11), text: 'Oi, {primeiro_nome}', ...future });
  assert.equal(ok.status, 201);
  assert.equal(db.outboundMessage[0].body, 'Oi, Paulo');
  assert.equal((await call('POST', '/app', { patientId: uuid(14), text: 'Oi', ...future })).status, 404);
  assert.equal((await call('POST', '/app', { patientId: uuid(13), text: 'Oi', ...future })).status, 400);
  assert.equal((await call('POST', '/app', { patientId: uuid(11), text: 'Oi', date: '2020-01-01', time: '10:00' })).status, 400);
  as('professional', 'bia');
  assert.equal((await call('POST', '/app', { patientId: uuid(11), text: 'Oi', ...future })).status, 404);
  assert.equal((await call('GET', '/app')).body.messages.length, 0);
  assert.equal((await call('DELETE', `/app/${ok.body.id}`)).status, 404);
  as('financial');
  assert.equal((await call('GET', '/app')).status, 403);
  as('secretary');
  assert.equal((await call('GET', '/app')).body.messages.length, 1);
  assert.equal((await call('DELETE', `/app/${ok.body.id}`)).status, 200);
  assert.equal((await call('DELETE', `/app/${ok.body.id}`)).status, 409);
});

test('só o dono configura, e só com agente ativo da clínica', async () => {
  const body = { accessId: uuid(22) };
  assert.equal((await call('PUT', '/app/configuracao', body)).status, 403);
  as('admin');
  assert.equal((await call('PUT', '/app/configuracao', { ...body, accessId: uuid(23) })).status, 400);
  assert.equal((await call('PUT', '/app/configuracao', body)).status, 200);
  assert.equal(db.messageSetting[0].accessId, uuid(22));
});

test('lembrete previsto aparece, pode ser pulado e some para quem não o vê', async () => {
  const day = clinicNow(TZ, new Date(Date.now() + 3 * 86400000)).day;
  db.appointment = [apptOn(31, day, '10:00', { createdAt: new Date(Date.now() - 86400000) })];
  db.messageAutomation[0].enabledAt = new Date(Date.now() - 86400000);
  const { upcoming } = (await call('GET', '/app')).body;
  assert.equal(upcoming.length, 1);
  as('professional', 'bia');
  assert.equal((await call('GET', '/app')).body.upcoming.length, 0);
  assert.equal((await call('POST', '/app/previstas/pular', { key: upcoming[0].key })).status, 404);
  as('secretary');
  assert.equal((await call('POST', '/app/previstas/pular', { key: upcoming[0].key })).status, 200);
  assert.equal((await call('GET', '/app')).body.upcoming.length, 0);
});

test('só o agente escolhido retira e informa o resultado', async () => {
  const id = uuid(41);
  db.outboundMessage = [{ id, organizationId: ORG, patientId: uuid(11), kind: 'manual', body: 'Oi', status: 'scheduled', sendAt: new Date(Date.now() - 1000) }];
  assert.equal((await call('POST', '/v1/mensagens/retirar', {}, 'pessoa')).status, 403);
  assert.deepEqual((await call('POST', '/v1/mensagens/retirar', {}, 'outro')).body.mensagens, []);
  const { mensagens } = (await call('POST', '/v1/mensagens/retirar', {}, 'envia')).body;
  assert.equal(mensagens[0].id, id);
  assert.equal((await call('DELETE', `/app/${id}`)).status, 409);
  await call('POST', '/v1/mensagens/resultados', { resultados: [{ id, status: 'enviada' }] }, 'outro');
  assert.equal(db.outboundMessage[0].status, 'sending');
  await call('POST', '/v1/mensagens/resultados', { resultados: [{ id, status: 'falhou', erro: 'x' }, { id: 'zzz', status: 'enviada' }] }, 'envia');
  assert.deepEqual([db.outboundMessage[0].status, db.outboundMessage[0].error], ['failed', 'x']);
  await call('POST', '/v1/mensagens/resultados', { resultados: [{ id, status: 'enviada' }] }, 'envia');
  assert.equal(db.outboundMessage[0].status, 'sent');
});
