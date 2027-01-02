/** Quem entra onde: rotas reais com um banco em memória, duas clínicas (A e B). */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const db = {};
let seq = 0;
const LINKS = {
  user: { organization: ['organization', 'organizationId'] },
  couple: { patient1: ['patient', 'patient1Id'], patient2: ['patient', 'patient2Id'], professional: ['user', 'professionalId'] },
  clinicMember: { user: ['user', 'userId'] },
  patient: { professional: ['user', 'professionalId'] },
  patientPortalMessage: { patient: ['patient', 'patientId'], professional: ['user', 'professionalId'] },
};
const MANY = { patient: { clinicLinks: ['patientClinicLink', 'patientId'] }, user: { clinicMemberships: ['clinicMember', 'userId'] }, couple: { records: ['record', 'coupleId'], appointments: ['appointment', 'coupleId'] } };
const rows = (model) => (db[model] ||= []);

function matches(model, row, where = {}) {
  return Object.entries(where || {}).every(([key, cond]) => {
    if (cond === undefined) return true;
    if (key === 'OR') return cond.some((w) => matches(model, row, w));
    if (key === 'AND') return cond.every((w) => matches(model, row, w));
    if (key.includes('_')) return matches(model, row, cond);
    const many = MANY[model]?.[key];
    if (many) {
      const hit = (w) => rows(many[0]).some((c) => c[many[1]] === row.id && matches(many[0], c, w));
      return cond.some ? hit(cond.some) : !hit(cond.none);
    }
    const one = LINKS[model]?.[key];
    if (one) { const t = rows(one[0]).find((r) => r.id === row[one[1]]); return Boolean(t) && matches(one[0], t, cond); }
    const value = row[key] ?? null;
    if (cond === null || typeof cond !== 'object') return value === cond;
    if ('in' in cond) return cond.in.includes(value);
    if ('notIn' in cond) return !cond.notIn.includes(value);
    if ('not' in cond) return value !== cond.not;
    if ('gte' in cond) return value >= cond.gte;
    throw new Error(`filtro ${key} sem suporte no teste`);
  });
}
function view(model, row, { include, select } = {}) {
  if (!row) return null;
  const out = select ? {} : { ...row };
  for (const [key, opts] of Object.entries(include || select || {})) {
    if (!opts) continue;
    const one = LINKS[model]?.[key]; const many = MANY[model]?.[key]; const args = opts === true ? {} : opts;
    if (one) out[key] = view(one[0], rows(one[0]).find((r) => r.id === row[one[1]]), args);
    else if (many) out[key] = rows(many[0]).filter((r) => r[many[1]] === row.id && matches(many[0], r, args.where)).map((r) => view(many[0], r, args));
    else out[key] = row[key] ?? null;
  }
  return out;
}
const table = (model) => {
  const find = (where) => rows(model).find((r) => matches(model, r, where));
  return {
    findMany: async ({ where, ...a } = {}) => rows(model).filter((r) => matches(model, r, where)).map((r) => view(model, r, a)),
    findFirst: async ({ where, ...a } = {}) => view(model, find(where), a),
    findUnique: async ({ where, ...a }) => view(model, find(where), a),
    count: async ({ where } = {}) => rows(model).filter((r) => matches(model, r, where)).length,
    create: async ({ data, ...a }) => { const row = { id: `${model}-${seq += 1}`, ...data }; rows(model).push(row); return view(model, row, a); },
    createMany: async ({ data }) => { data.forEach((d) => rows(model).push({ id: `${model}-${seq += 1}`, permissions: [], visibleAgendaIds: [], ...d })); return { count: data.length }; },
    update: async ({ where, data, ...a }) => { const row = find(where); Object.assign(row, data); return view(model, row, a); },
    updateMany: async ({ where, data }) => { const hit = rows(model).filter((r) => matches(model, r, where)); hit.forEach((r) => Object.assign(r, data)); return { count: hit.length }; },
    upsert: async ({ where, create, update, ...a }) => {
      const row = find(where); if (row) { Object.assign(row, update); return view(model, row, a); }
      const fresh = { id: `${model}-${seq += 1}`, ...create }; rows(model).push(fresh); return view(model, fresh, a);
    },
    deleteMany: async ({ where }) => { const n = rows(model).length; db[model] = rows(model).filter((r) => !matches(model, r, where)); return { count: n - rows(model).length }; },
    delete: async ({ where }) => { db[model] = rows(model).filter((r) => !matches(model, r, where)); },
  };
};
const tables = {};
const prisma = new Proxy({}, {
  get: (_, key) => (key === '$transaction' ? (fn) => fn(prisma) : typeof key === 'string' ? (tables[key] ||= table(key)) : undefined),
});
require.cache[require.resolve('../src/db')] = { exports: prisma };

const express = require('express');
const { generateToken } = require('../src/middleware/auth');

const app = express();
app.use(express.json());
const routes = {
  auth: 'auth', team: 'team', clinic: 'clinic', settings: 'settings', org: 'orgSettings', casais: 'couples', portal: 'patientPortal', ai: 'aiAgents',
  tele: 'telehealth', tests: 'tests', admin: 'admin', eventos: 'events', recursos: 'resources', pacientes: 'patients', prontuarios: 'records', mood: 'mood', goals: 'goals', tasks: 'tasks', messages: 'messages', avisos: 'notifications',
};
for (const [path, file] of Object.entries(routes)) app.use(`/${path}`, require(`../src/routes/${file}`));
const server = http.createServer(app);

async function call(user, method, path, body) {
  const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(user ? { Authorization: `Bearer ${generateToken(user)}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, body: await res.json() };
}

test.before(() => new Promise((resolve) => { server.listen(0, resolve); }));
test.after(() => server.close());
test.beforeEach(() => {
  for (const key of Object.keys(db)) delete db[key];
  db.organization = ['A', 'B'].map((id) => ({ id, name: id, status: 'active', mode: 'clinic', maxUsers: 6, plan: null }));
  db.organizationSetting = [{ id: 's', organizationId: 'A', businessName: 'Clínica A' }];
  db.user = []; db.clinicMember = [];
  const add = (id, role, organizationId, extra = {}) => {
    db.user.push({ id, name: id, email: `${id}@x.test`, role, status: 'active', organizationId, patientId: null, ...extra });
    if (!['patient', 'superadmin'].includes(role)) db.clinicMember.push({ id: `m-${id}`, organizationId, userId: id, role, status: 'active', permissions: [], visibleAgendaIds: [] });
  };
  add('dono', 'admin', 'A'); add('psi', 'professional', 'A'); add('psi2', 'professional', 'A');
  add('sec', 'secretary', 'A'); add('fin', 'financial', 'A');
  add('pacUser', 'patient', 'A', { patientId: 'p1' });
  add('donoB', 'admin', 'B'); add('super', 'superadmin', null);
  db.patient = [['p1', 'psi', 'A'], ['p2', 'psi', 'A'], ['p3', 'psi2', 'A'], ['pB', 'donoB', 'B']]
    .map(([id, professionalId, organizationId]) => ({ id, name: `Paciente ${id}`, cpf: '000', professionalId, organizationId }));
  db.couple = [{ id: 'c1', professionalId: 'psi', patient1Id: 'p1', patient2Id: 'p2', name: 'Casal' }];
  db.record = [{ id: 'r1', coupleId: 'c1', professionalId: 'psi', organizationId: 'A', content: 'texto', privateNotes: 'só meu' }];
});
const user = (id) => db.user.find((u) => u.id === id);
const member = (id) => db.clinicMember.find((m) => m.userId === id);

test('login de paciente não aparece na equipe nem ocupa vaga do plano', async () => {
  const list = await call('dono', 'GET', '/team');
  assert.deepEqual(list.body.data.map((u) => u.id).sort(), ['dono', 'fin', 'psi', 'psi2', 'sec']);
  assert.equal(list.body.total, 5);
  const novo = { name: 'Nova', email: 'nova@x.test', password: 'abcdef', role: 'secretary' };
  assert.equal((await call('dono', 'POST', '/team', novo)).status, 201); // 6ª pessoa; o paciente não conta
  assert.equal((await call('dono', 'POST', '/team', { ...novo, email: 'outra@x.test' })).status, 400);
});

test('equipe não troca senha nem status de paciente ou de superadmin', async () => {
  user('super').organizationId = 'A';
  for (const id of ['pacUser', 'super']) {
    assert.equal((await call('dono', 'PATCH', `/team/${id}/password`, { password: 'abcdef' })).status, 404);
    assert.equal((await call('dono', 'PATCH', `/team/${id}/status`, { status: 'inactive' })).status, 404);
  }
  assert.equal((await call('dono', 'PATCH', '/team/sec/password', { password: 'abcdef' })).status, 200);
});

test('desativar ou suspender corta todas as rotas na hora, e reativar devolve', async () => {
  const paths = ['/auth/me', '/casais', '/org', '/settings/professionals', '/ai/chats', '/tele', '/tests/templates', '/pacientes'];
  for (const path of paths) assert.equal((await call('psi', 'GET', path)).status, 200, path);

  member('psi').status = 'suspended';
  for (const path of paths) assert.equal((await call('psi', 'GET', path)).status, 403, path);
  assert.equal((await call('dono', 'GET', '/team')).body.data.find((u) => u.id === 'psi').status, 'inactive');

  await call('dono', 'PATCH', '/team/psi/status', { status: 'active' });
  assert.equal(member('psi').status, 'active');
  assert.equal((await call('psi', 'GET', '/casais')).status, 200);

  await call('dono', 'PATCH', '/team/psi/status', { status: 'inactive' });
  assert.equal((await call('psi', 'GET', '/casais')).status, 403);
  db.organization[0].status = 'suspended';
  assert.equal((await call('sec', 'GET', '/org')).status, 403);
  assert.equal((await call('pacUser', 'GET', '/tests/my')).status, 403);
});

test('login recusa quem está suspenso na clínica', async () => {
  await call('dono', 'PATCH', '/team/sec/password', { password: 'abcdef' });
  const login = () => call(null, 'POST', '/auth/login', { email: 'sec@x.test', password: 'abcdef' });
  assert.equal((await login()).status, 200);
  member('sec').status = 'suspended';
  assert.equal((await login()).status, 403);
});

test('só o dono altera os dados da clínica; os outros leem', async () => {
  for (const id of ['psi', 'sec', 'fin', 'pacUser']) {
    assert.equal((await call(id, 'PUT', '/org', { businessName: 'X' })).status, 403, id);
    assert.equal((await call(id, 'GET', '/org')).body.businessName, 'Clínica A');
  }
  assert.equal((await call('dono', 'PUT', '/org', { businessName: 'Nova' })).body.businessName, 'Nova');
});

test('lista de profissionais traz só quem atende, sem e-mail, e paciente não a vê', async () => {
  db.user.push({ id: 'legado', name: 'legado', role: 'professional', status: 'active', organizationId: 'A' });
  const list = await call('sec', 'GET', '/settings/professionals');
  assert.deepEqual(list.body.map((p) => p.id).sort(), ['dono', 'legado', 'psi', 'psi2']);
  assert.equal('email' in list.body[0], false);
  assert.equal((await call('pacUser', 'GET', '/settings/professionals')).status, 403);
});

test('paciente e secretária não entram nas ferramentas do psicólogo', async () => {
  for (const id of ['pacUser', 'sec']) {
    for (const path of ['/ai/chats', '/tele', '/tests/templates', '/eventos', '/recursos']) assert.equal((await call(id, 'GET', path)).status, 403, `${id} ${path}`);
  }
  assert.equal((await call('pacUser', 'GET', '/tests/my')).status, 200);
  assert.equal((await call('pacUser', 'GET', '/casais')).status, 403);
});

test('casais: dono e secretária veem todos por nome; psicólogo só os seus', async () => {
  for (const id of ['dono', 'sec', 'psi']) {
    const [couple] = (await call(id, 'GET', '/casais')).body;
    assert.deepEqual(couple.patient1, { id: 'p1', name: 'Paciente p1' });
  }
  assert.deepEqual((await call('psi2', 'GET', '/casais')).body, []);
  assert.deepEqual((await call('donoB', 'GET', '/casais')).body, []);
  for (const id of ['psi2', 'donoB']) {
    assert.equal((await call(id, 'GET', '/casais/c1')).status, 404);
    assert.equal((await call(id, 'PUT', '/casais/c1', { name: 'x' })).status, 404);
    assert.equal((await call(id, 'DELETE', '/casais/c1')).status, 404);
    assert.deepEqual((await call(id, 'GET', '/casais/c1/prontuarios')).body, []);
  }
  assert.equal((await call('sec', 'GET', '/casais/c1')).status, 403);
  assert.equal((await call('sec', 'GET', '/casais/c1/prontuarios')).status, 403);
  assert.equal((await call('dono', 'GET', '/casais/c1')).body.records[0].privateNotes, null);
  assert.equal((await call('psi', 'GET', '/casais/c1/prontuarios')).body[0].privateNotes, 'só meu');
});

test('casal só com pacientes desta clínica; o dono cadastra para quem atende', async () => {
  const create = (id, patient1Id, patient2Id) => call(id, 'POST', '/casais', { patient1Id, patient2Id });
  assert.equal((await create('psi', 'p1', 'pB')).status, 404);
  assert.equal((await create('psi', 'p1', 'p3')).status, 404); // paciente do colega
  assert.equal((await create('psi', 'p1', 'p1')).status, 400);
  assert.equal((await create('sec', 'p1', 'p2')).status, 403);
  assert.equal((await call('psi', 'PUT', '/casais/c1', { patient2Id: 'pB' })).status, 404);
  assert.equal((await create('psi', 'p1', 'p2')).body.professionalId, 'psi');
  assert.equal((await create('dono', 'p3', 'p1')).body.professionalId, 'psi2');
  assert.equal((await call('dono', 'PUT', '/casais/c1', { name: 'Novo nome' })).body.name, 'Novo nome');
  // Casal antigo com paciente de fora: sem o cadastro dele.
  db.couple.push({ id: 'velho', professionalId: 'psi', patient1Id: 'p1', patient2Id: 'pB' });
  assert.deepEqual((await call('psi', 'GET', '/casais/velho')).body.patient2, { id: 'pB', name: 'Paciente pB' });
  assert.equal((await call('psi2', 'POST', '/prontuarios', { coupleId: 'c1', content: 'x' })).status, 404);
});

test('acesso do portal: só para paciente que a pessoa atende, na própria clínica', async () => {
  const body = { patientId: 'pB', email: 'x@x.test', password: 'abcdef' };
  for (const id of ['dono', 'sec', 'psi']) assert.equal((await call(id, 'POST', '/portal/create-access', body)).status, 404, id);
  assert.equal((await call('psi', 'POST', '/portal/create-access', { ...body, patientId: 'p3' })).status, 404);
  assert.equal((await call('fin', 'POST', '/portal/create-access', { ...body, patientId: 'p3' })).status, 403);

  assert.equal((await call('sec', 'POST', '/portal/create-access', { ...body, patientId: 'p3', email: ' Novo@X.test ' })).status, 201);
  const created = db.user.find((u) => u.patientId === 'p3');
  assert.deepEqual([created.email, created.role, created.organizationId], ['novo@x.test', 'patient', 'A']);
  assert.deepEqual((await call('sec', 'GET', '/portal/access/p3')).body.access, { email: 'novo@x.test', status: 'active' });
  assert.equal((await call('sec', 'GET', '/portal/access/p2')).body.access, null);
});

test('acesso do portal: troca a senha, bloqueia e libera', async () => {
  assert.equal((await call('donoB', 'PATCH', '/portal/access/p1', { status: 'inactive' })).status, 404);
  assert.equal((await call('psi2', 'PATCH', '/portal/access/p1', { password: 'abcdef' })).status, 404);
  assert.equal((await call('sec', 'PATCH', '/portal/access/p1', { password: '123' })).status, 400);
  assert.equal((await call('sec', 'PATCH', '/portal/access/p1', { password: 'abcdef' })).status, 200);
  const login = () => call(null, 'POST', '/auth/login', { email: 'pacUser@x.test', password: 'abcdef' });
  assert.equal((await login()).status, 200);
  await call('sec', 'PATCH', '/portal/access/p1', { status: 'inactive' });
  assert.equal((await login()).status, 403);
  assert.equal((await call('pacUser', 'GET', '/tests/my')).status, 403);
  await call('sec', 'PATCH', '/portal/access/p1', { status: 'active' });
  assert.equal((await call('pacUser', 'GET', '/tests/my')).status, 200);
});

test('conversa de IA e teleatendimento são só de quem criou', async () => {
  db.aiChat = [{ id: 'chat', userId: 'donoB' }]; db.aiChatMessage = [{ id: 'm', chatId: 'chat', content: 'clínico' }];
  db.telehealthSession = [{ id: 't', professionalId: 'donoB', status: 'waiting' }];
  assert.equal((await call('psi', 'GET', '/ai/chats/chat/messages')).status, 404);
  assert.equal((await call('donoB', 'GET', '/ai/chats/chat/messages')).body.length, 1);
  assert.equal((await call('psi', 'POST', '/tele/t/start')).status, 404);
  assert.equal(db.telehealthSession[0].status, 'waiting');
  assert.equal((await call('donoB', 'POST', '/tele/t/start')).status, 200);
  assert.equal((await call('psi', 'POST', '/tele', { patientId: 'pB' })).status, 404);
  assert.equal((await call('psi', 'POST', '/tele', { coupleId: 'c1', patientId: 'p1' })).status, 200);
});

test('superadmin não transforma login de paciente em conta da equipe', async () => {
  assert.equal((await call('super', 'PATCH', '/admin/users/pacUser/role', { role: 'admin' })).status, 400);
  assert.equal((await call('super', 'PATCH', '/admin/users/psi/role', { role: 'patient' })).status, 400);
  assert.equal(user('pacUser').role, 'patient');
});

test('equipe: conta antiga sem vínculo ganha um, e o papel mostrado é o do vínculo', async () => {
  db.clinicMember = db.clinicMember.filter((m) => m.userId !== 'psi2');
  member('sec').role = 'secretary_financial';
  const { body } = await call('dono', 'GET', '/team');
  assert.equal(member('psi2').role, 'professional');
  assert.equal(body.data.find((u) => u.id === 'sec').role, 'secretary_financial');
  assert.equal(body.maxUsers, 6);
  assert.equal(db.clinicMember.filter((m) => m.userId === 'pacUser').length, 0);
  assert.equal(db.clinicMember.filter((m) => m.organizationId === 'B').length, 1);
});

test('editar papel, supervisor e agendas não reativa quem está desativado', async () => {
  member('psi2').isSupervisor = true;
  await call('dono', 'PATCH', '/team/psi/status', { status: 'inactive' });
  const res = await call('dono', 'PATCH', '/team/psi/role', { role: 'professional', isSupervisor: false, supervisorId: 'psi2', visibleAgendaIds: ['dono'] });
  assert.equal(res.status, 200);
  assert.equal(member('psi').supervisorId, 'psi2');
  assert.deepEqual(member('psi').visibleAgendaIds, ['dono']);
  assert.equal(member('psi').status, 'suspended');
  assert.equal((await call('psi', 'GET', '/auth/me')).status, 403);
});

test('funções avulsas: aparecem para o dono, sobrevivem à edição e só saem quando ele retira', async () => {
  member('fin').permissions = ['agenda:manage', 'finance:read'];
  const extras = async () => (await call('dono', 'GET', '/team')).body.data.find((u) => u.id === 'fin').extraPermissions;
  assert.deepEqual(await extras(), ['agenda:manage']); // finance:read já vem do papel
  await call('dono', 'PATCH', '/team/fin/role', { role: 'financial' });
  assert.deepEqual(await extras(), ['agenda:manage']);
  assert.equal((await call('donoB', 'DELETE', '/team/fin/permissions')).status, 404);
  assert.equal((await call('sec', 'DELETE', '/team/fin/permissions')).status, 403);
  assert.equal((await call('dono', 'DELETE', '/team/fin/permissions')).status, 200);
  assert.deepEqual(await extras(), []);
});

test('cada pessoa troca a própria senha, informando a atual', async () => {
  const bcrypt = require('bcryptjs');
  user('sec').passwordHash = await bcrypt.hash('antiga1', 4);
  const wrong = await call('sec', 'PATCH', '/auth/change-password', { currentPassword: 'errada', newPassword: 'nova123' });
  assert.equal(wrong.status, 400);
  assert.match(wrong.body.error, /atual incorreta/);
  assert.equal((await call('sec', 'PATCH', '/auth/change-password', { currentPassword: 'antiga1', newPassword: 'nova123' })).status, 200);
  assert.ok(await bcrypt.compare('nova123', user('sec').passwordHash));
});

test('superadmin: conta nova já tem vínculo, e papel e situação valem de verdade', async () => {
  const novo = await call('super', 'POST', '/admin/users', { name: 'N', email: 'n@x.test', password: 'abcdef', role: 'secretary', organizationId: 'A' });
  assert.equal(novo.status, 201);
  assert.equal(member(novo.body.id).role, 'secretary');
  await call('super', 'PATCH', '/admin/users/psi/role', { role: 'financial' });
  assert.equal((await call('psi', 'GET', '/auth/me')).body.role, 'financial');
  member('psi').status = 'suspended'; user('psi').status = 'inactive';
  await call('super', 'PATCH', '/admin/users/psi/status', { status: 'active' });
  assert.equal((await call('psi', 'GET', '/auth/me')).status, 200);
});

test('suspender a clínica bloqueia todos sem mexer nas contas; reativar devolve cada um como estava', async () => {
  await call('dono', 'PATCH', '/team/fin/status', { status: 'inactive' });
  await call('super', 'PATCH', '/admin/organizations/A/status', { status: 'suspended' });
  for (const id of ['dono', 'sec', 'pacUser']) {
    assert.equal(user(id).status, 'active');
    assert.equal((await call(id, 'GET', '/auth/me')).status, 403);
  }
  const back = await call('super', 'PATCH', '/admin/organizations/A/status', { status: 'active' });
  assert.equal(back.body.restored, 0);
  for (const id of ['dono', 'sec', 'pacUser']) assert.equal((await call(id, 'GET', '/auth/me')).status, 200);
  assert.equal((await call('fin', 'GET', '/auth/me')).status, 403);
});

test('reativar clínica suspensa do jeito antigo devolve as contas, menos as desativadas de propósito', async () => {
  await call('dono', 'PATCH', '/team/fin/status', { status: 'inactive' });
  db.user.push({ id: 'pac2', name: 'pac2', email: 'pac2@x.test', role: 'patient', status: 'active', organizationId: 'A', patientId: 'p2' });
  await call('psi', 'PATCH', '/portal/access/p2', { status: 'inactive' });
  db.user.filter((u) => u.organizationId === 'A').forEach((u) => { u.status = 'inactive'; });
  db.organization[0].status = 'suspended';
  const back = await call('super', 'PATCH', '/admin/organizations/A/status', { status: 'active' });
  assert.equal(back.body.restored, 5); // dono, psi, psi2, sec e pacUser
  assert.equal(user('fin').status, 'inactive');
  assert.equal(user('pac2').status, 'inactive');
  assert.equal(user('dono').status, 'active');
  assert.equal(user('donoB').status, 'active');
});

test('superadmin: equipe e pacientes em listas separadas, e ninguém muda a própria conta', async () => {
  const ids = async (q) => (await call('super', 'GET', `/admin/users?${q}`)).body.data.map((u) => u.id).sort();
  assert.deepEqual(await ids('kind=patient'), ['pacUser']);
  assert.deepEqual(await ids('kind=patient&role=admin'), ['pacUser']);
  assert.equal((await ids('kind=staff')).includes('pacUser'), false);
  assert.deepEqual(await ids('kind=staff&role=admin'), ['dono', 'donoB']);
  assert.equal((await ids('role=patient')).includes('pacUser'), false);
  assert.equal((await call('super', 'PATCH', '/admin/users/super/status', { status: 'inactive' })).status, 400);
  assert.equal((await call('super', 'PATCH', '/admin/users/super/role', { role: 'admin' })).status, 400);
  assert.equal((await call('dono', 'GET', '/admin/users')).status, 403);
});

test('diário do portal: só quem vê prontuário lê, responde ou marca como lido', async () => {
  db.patientPortalMessage = [{ id: 'm1', patientId: 'p1', professionalId: 'psi', sender: 'patient', type: 'text', content: 'segredo', isDiary: true, readAt: null }];
  for (const id of ['sec', 'fin']) {
    assert.equal((await call(id, 'GET', '/messages')).status, 403);
    assert.equal((await call(id, 'GET', '/messages/p1')).status, 403);
    assert.equal((await call(id, 'PATCH', '/messages/p1/read')).status, 403);
    assert.equal((await call(id, 'POST', '/messages/p1', { type: 'text', content: 'oi' })).status, 403);
  }
  assert.equal(db.patientPortalMessage[0].readAt, null);
  assert.equal((await call('psi', 'GET', '/messages/p1')).body[0].content, 'segredo');
  assert.equal((await call('dono', 'GET', '/messages/p1')).status, 200);
  assert.equal((await call('psi2', 'GET', '/messages/p1')).status, 404);
  assert.equal((await call('donoB', 'GET', '/messages/p1')).status, 404);
});

test('áudio do diário: secretária e financeiro não abrem nem pelo endereço', async () => {
  db.patientPortalMessage = [{ id: 'm1', patientId: 'p1', professionalId: 'psi', sender: 'patient', type: 'audio', content: 'data:audio/webm;base64,QUJD', mimeType: 'audio/webm' }];
  for (const id of ['sec', 'fin', 'psi2', 'donoB']) assert.equal((await call(id, 'GET', '/portal/messages/m1/audio')).status, 404);
});

test('paciente: arquivar guarda tudo; excluir só cadastro sem histórico', async () => {
  const p1 = db.patient.find((p) => p.id === 'p1');
  p1._count = { records: 1 };
  db.appointment = [{ id: 'a1', patientId: 'p1', status: 'scheduled', date: new Date(Date.now() + 864e5) }, { id: 'a2', patientId: 'p1', status: 'completed', date: new Date(0) }];
  const archived = await call('sec', 'PATCH', '/pacientes/p1/archive', { archived: true });
  assert.equal(archived.body.futureAppointments, 1);
  assert.equal(p1.status, 'inactive');
  assert.equal((await call('sec', 'DELETE', '/pacientes/p1')).status, 409);
  assert.equal((await call('dono', 'DELETE', '/pacientes/p1')).status, 409);
  assert.ok(db.patient.includes(p1));
  await call('sec', 'PATCH', '/pacientes/p1/archive', { archived: false });
  assert.equal(p1.status, 'active');
  Object.assign(db.patient.find((p) => p.id === 'p2'), { _count: {}, clinicalNotes: 'nota' });
  assert.equal((await call('dono', 'DELETE', '/pacientes/p2')).status, 409);
  db.patient.find((p) => p.id === 'p3')._count = {};
  assert.equal((await call('sec', 'DELETE', '/pacientes/p3')).status, 200);
  assert.equal((await call('fin', 'PATCH', '/pacientes/p2/archive', { archived: true })).status, 404);
  assert.equal((await call('dono', 'PATCH', '/pacientes/pB/archive', { archived: true })).status, 404);
});

test('avisos: cada um marca só os próprios como lidos', async () => {
  db.notification = [{ id: 'n1', userId: 'psi', readAt: null }, { id: 'n2', userId: 'psi2', readAt: null }];
  assert.equal((await call('psi', 'PATCH', '/avisos/read-all')).body.count, 1);
  assert.ok(db.notification[0].readAt);
  assert.equal(db.notification[1].readAt, null);
  assert.equal((await call('psi', 'PATCH', '/avisos/n2/read')).status, 404);
});

test('iniciar a mesma consulta duas vezes volta para a sessão que espera', async () => {
  db.telehealthSession = []; db.telehealthAuditLog = [];
  db.appointment = [{ id: 'ap', professionalId: 'psi', organizationId: 'A', patientId: 'p1' }];
  const open = async () => (await call('psi', 'POST', '/tele', { patientId: 'p1', appointmentId: 'ap' })).body.id;
  const first = await open();
  db.telehealthSession[0].status = 'waiting'; // valor que o banco preenche sozinho
  assert.equal(await open(), first);
  db.telehealthSession[0].status = 'completed';
  assert.notEqual(await open(), first);
});

/** Simula os provedores: nenhuma chamada sai do teste. */
async function withAi(reply, run) {
  const real = global.fetch; const sent = [];
  global.fetch = async (url, opts) => {
    if (String(url).startsWith('http://127.0.0.1')) return real(url, opts);
    sent.push({ url: String(url), auth: opts.headers.Authorization || opts.headers['x-goog-api-key'], body: opts.body && JSON.parse(opts.body) });
    const { status = 200, body = {} } = reply(String(url));
    return { ok: status < 400, status, json: async () => body };
  };
  try { return await run(sent); } finally { global.fetch = real; }
}
const KEY = 'sk-proj-clinicaA-1234567890abcd';
const openAi = (url) => ({ body: url.endsWith('/models') ? {} : { choices: [{ message: { content: 'resposta' } }] } });

test('chave da OpenAI é da clínica: só o dono cadastra, fica cifrada e a equipe usa', async () => {
  db.aiProviderKey = [{ id: 'g', provider: 'gemini', apiKey: 'plataforma', isGlobal: true, userId: null, organizationId: null }];
  await withAi(openAi, async (sent) => {
    for (const id of ['psi', 'sec', 'fin', 'pacUser']) {
      for (const method of ['GET', 'PUT', 'DELETE']) assert.equal((await call(id, method, '/org/ai-key', method === 'PUT' ? { apiKey: KEY } : undefined)).status, 403, id + method);
    }
    assert.equal((await call('dono', 'PUT', '/org/ai-key', { apiKey: 'qualquer coisa' })).status, 400);
    assert.equal(sent.length, 0);

    assert.equal((await call('dono', 'PUT', '/org/ai-key', { apiKey: ` ${KEY} ` })).status, 200);
    assert.equal((await call('dono', 'PUT', '/org/ai-key', { apiKey: KEY })).status, 200); // troca, não acumula
    const saved = db.aiProviderKey.filter((k) => k.organizationId === 'A');
    assert.equal(saved.length, 1);
    assert.equal(saved[0].apiKey.includes('clinicaA'), false);
    const seen = (await call('dono', 'GET', '/org/ai-key')).body;
    assert.equal(seen.preview, 'sk-...abcd');
    assert.equal(JSON.stringify(seen).includes('clinicaA'), false);
    assert.equal((await call('donoB', 'GET', '/org/ai-key')).body.configured, false);

    sent.length = 0;
    assert.equal((await call('psi', 'POST', '/ai/analyze', { text: 'oi', model: 'gemini' })).body.analysis, 'resposta');
    assert.equal(sent[0].auth, `Bearer ${KEY}`);
    assert.equal(sent[0].body.store, false);
    assert.deepEqual((await call('psi', 'GET', '/ai/status')).body, { source: 'clinic', providers: ['openai'] });
    await call('donoB', 'POST', '/ai/analyze', { text: 'oi' });
    assert.equal(sent[1].auth, 'plataforma'); // a clínica B não usa a chave da A

    assert.equal((await call('dono', 'DELETE', '/org/ai-key')).status, 200);
    assert.equal((await call('psi', 'GET', '/ai/status')).body.source, 'global');
    for (const id of ['dono', 'psi']) assert.equal((await call(id, 'GET', '/ai/providers')).status, 403);
  });
});

test('chave recusada não é salva, e a falta de crédito aparece em português', async () => {
  await withAi(() => ({ status: 401 }), async () => {
    const res = await call('dono', 'PUT', '/org/ai-key', { apiKey: KEY });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /recusou/);
    assert.equal((db.aiProviderKey || []).length, 0);
  });
  assert.match((await call('psi', 'POST', '/ai/analyze', { text: 'oi' })).body.error, /ainda não está ligada/);
  await withAi((url) => (url.endsWith('/models') ? {} : { status: 429, body: { error: { code: 'insufficient_quota' } } }), async () => {
    await call('dono', 'PUT', '/org/ai-key', { apiKey: KEY });
    const res = await call('psi', 'POST', '/ai/analyze', { text: 'oi' });
    assert.match(res.body.error, /sem crédito/);
  });
});

test('objetivos e tarefas: supervisor e paciente leem, só quem cuida altera', async () => {
  const member = (id) => db.clinicMember.find((m) => m.userId === id);
  member('psi2').isSupervisor = true; member('psi').supervisorId = 'psi2';
  for (const path of ['goals', 'tasks']) {
    const made = await call('psi', 'POST', `/${path}`, { patientId: 'p1', title: 'Caminhar' });
    assert.equal(made.status, 201, path);
    assert.equal((await call('psi', 'POST', `/${path}`, { patientId: 'p1', title: ' ' })).status, 400);
    for (const id of ['psi2', 'pacUser', 'dono']) assert.equal((await call(id, 'GET', `/${path}?patientId=p1`)).body.length, 1, id);
    for (const id of ['psi2', 'pacUser', 'sec', 'donoB']) {
      assert.equal((await call(id, 'POST', `/${path}`, { patientId: 'p1', title: 'x' })).status, 404, id);
      assert.equal((await call(id, 'PUT', `/${path}/${made.body.id}`, { title: 'x' })).status, 404, id);
      assert.equal((await call(id, 'DELETE', `/${path}/${made.body.id}`)).status, 404, id);
    }
  }
  const [task] = db.task;
  assert.equal((await call('psi2', 'POST', `/tasks/${task.id}/check-in`)).status, 404);
  assert.equal((await call('pacUser', 'POST', `/tasks/${task.id}/check-in`)).status, 200);
  assert.equal((await call('psi', 'GET', '/pacientes/p1')).body.can_manage, true);
  assert.equal((await call('psi2', 'GET', '/pacientes/p1')).body.can_manage, false);
});

test('IA organiza o prontuário sem trocar o que a pessoa escreveu', async () => {
  db.aiProviderKey = [{ id: 'g', provider: 'openai', apiKey: 'plataforma', isGlobal: true, userId: null, organizationId: null }];
  db.record = [{ id: 'r9', patientId: 'p1', professionalId: 'psi', organizationId: 'A', scope: 'clinic', date: new Date('2027-01-02'), content: 'dormiu mal', complaint: 'Insônia', evolution: '' }];
  const content = JSON.stringify({ complaint: 'Outra coisa', evolution: 'Melhorou', themes: ['sono'] });
  await withAi(() => ({ body: { choices: [{ message: { content } }] } }), async () => {
    assert.equal((await call('dono', 'POST', '/prontuarios/r9/organize-ai')).status, 404); // só quem escreveu
    const { record } = (await call('psi', 'POST', '/prontuarios/r9/organize-ai')).body;
    assert.deepEqual([record.complaint, record.evolution, record.themes], ['Insônia', 'Melhorou', ['sono']]);
  });
  assert.deepEqual(Object.values((await call('psi', 'GET', '/prontuarios/resumo')).body).map((s) => s.count), [1]);
  assert.deepEqual((await call('donoB', 'GET', '/prontuarios/resumo')).body, {});
  assert.equal((await call('sec', 'GET', '/prontuarios/resumo')).status, 403);
});

test('humor do paciente: o psicólogo dele e o dono veem; os outros não', async () => {
  db.moodEntry = [{ id: 'h1', patientId: 'p1', mood: 4, emotions: [], date: new Date() }];
  for (const id of ['psi', 'dono']) assert.equal((await call(id, 'GET', '/mood/patient/p1')).body.entries.length, 1, id);
  for (const id of ['psi2', 'sec', 'fin', 'donoB']) assert.notEqual((await call(id, 'GET', '/mood/patient/p1')).status, 200, id);
});
