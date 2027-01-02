/** Rotas do financeiro com um banco em memória que entende só os filtros usados por elas. */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const db = { user: [], organization: [], clinicMember: [], patient: [], couple: [], appointment: [], account: [], payment: [], record: [], auditEvent: [], notification: [], payoutRun: [], payoutItem: [], compensationAgreement: [], outboundMessage: [], patientPortalMessage: [] };
let seq = 0;
const LINKS = {
  appointment: { patient: ['patient', 'patientId'], couple: ['couple', 'coupleId'], account: ['account', 'accountId'], professional: ['user', 'professionalId'] },
  couple: { patient1: ['patient', 'patient1Id'], patient2: ['patient', 'patient2Id'], professional: ['user', 'professionalId'] },
  account: { patient: ['patient', 'patientId'] },
  clinicMember: { user: ['user', 'userId'] },
  payoutItem: { run: ['payoutRun', 'runId'] },
  user: { organization: ['organization', 'organizationId'] },
};
const MANY = { patient: { accounts: ['account', 'patientId'] }, account: { appointments: ['appointment', 'accountId'] } };
/** Valores que o banco preenche sozinho. */
const DEFAULTS = { account: { status: 'pending', referenceMonth: null, paidAt: null }, compensationAgreement: { isActive: true, createdAt: new Date() } };
const plain = (v) => (v instanceof Date ? v.getTime() : v ?? null);

function matches(model, row, where = {}) {
  return Object.entries(where).every(([key, cond]) => {
    if (cond === undefined) return true;
    if (key === 'AND') return [].concat(cond).every((w) => matches(model, row, w));
    if (key === 'OR') return cond.some((w) => matches(model, row, w));
    const many = MANY[model]?.[key];
    if (many) return !db[many[0]].some((child) => child[many[1]] === row.id && matches(many[0], child, cond.none));
    const one = LINKS[model]?.[key];
    if (one) { const target = db[one[0]].find((r) => r.id === row[one[1]]); return Boolean(target) && matches(one[0], target, cond); }
    const value = plain(row[key]);
    if (cond === null || typeof cond !== 'object' || cond instanceof Date) return value === plain(cond);
    return Object.entries(cond).every(([op, arg]) => {
      if (op === 'in') return arg.includes(value);
      if (op === 'not') return value !== plain(arg);
      if (value === null) return false;
      if (op === 'gte') return value >= plain(arg);
      if (op === 'lte') return value <= plain(arg);
      if (op === 'gt') return value > plain(arg);
      if (op === 'lt') return value < plain(arg);
      throw new Error(`filtro ${key}.${op} sem suporte no teste`);
    });
  });
}

function view(model, row, { include, select } = {}) {
  if (!row) return null;
  const out = { ...row };
  for (const [key, opts] of Object.entries(include || select || {})) {
    if (!opts) continue;
    const args = opts === true ? {} : opts;
    const one = LINKS[model]?.[key];
    const many = MANY[model]?.[key];
    if (model === 'account' && key === 'payoutItem') out[key] = db.payoutItem.find((r) => r.accountId === row.id) || null;
    if (one) out[key] = view(one[0], db[one[0]].find((r) => r.id === row[one[1]]), args);
    if (many) out[key] = db[many[0]].filter((r) => r[many[1]] === row.id && matches(many[0], r, args.where));
  }
  return out;
}

const table = (model) => ({
  findMany: async ({ where, ...args } = {}) => db[model].filter((r) => matches(model, r, where)).map((r) => view(model, r, args)),
  findFirst: async ({ where, ...args } = {}) => view(model, db[model].find((r) => matches(model, r, where)), args),
  findUnique: async ({ where, ...args } = {}) => {
    const flat = Object.values(where).some((v) => v && typeof v === 'object') ? Object.values(where)[0] : where;
    return view(model, db[model].find((r) => matches(model, r, flat)), args);
  },
  count: async ({ where } = {}) => db[model].filter((r) => matches(model, r, where)).length,
  aggregate: async ({ where }) => {
    const rows = db[model].filter((r) => matches(model, r, where));
    return { _count: { id: rows.length }, _sum: { value: rows.reduce((s, r) => s + Number(r.value), 0) } };
  },
  create: async ({ data, ...args }) => { const row = { id: `${model}-${seq += 1}`, ...DEFAULTS[model], ...data }; db[model].push(row); return view(model, row, args); },
  createMany: async ({ data }) => {
    const same = { account: (r, d) => r.patientId === d.patientId && plain(r.referenceMonth) === plain(d.referenceMonth), payoutItem: (r, d) => r.accountId === d.accountId }[model] || (() => false);
    const fresh = data.filter((d) => !db[model].some((r) => same(r, d)));
    for (const d of fresh) db[model].push({ id: `${model}-${seq += 1}`, ...d });
    return { count: fresh.length };
  },
  update: async ({ where, data, ...args }) => { const row = db[model].find((r) => matches(model, r, where)); Object.assign(row, data); return view(model, row, args); },
  updateMany: async ({ where, data }) => { const rows = db[model].filter((r) => matches(model, r, where)); rows.forEach((r) => Object.assign(r, data)); return { count: rows.length }; },
  upsert: async ({ where, create }) => {
    const [key] = Object.values(where);
    const found = db[model].find((r) => matches(model, r, key));
    if (found) return found;
    db[model].push({ id: `${model}-${seq += 1}`, ...create });
    return db[model].at(-1);
  },
  deleteMany: async ({ where }) => { const before = db[model].length; db[model] = db[model].filter((r) => !matches(model, r, where)); return { count: before - db[model].length }; },
  delete: async ({ where }) => {
    db[model] = db[model].filter((r) => !matches(model, r, where));
    if (model === 'account') db.appointment.forEach((a) => { if (a.accountId === where.id) a.accountId = null; });
  },
});
const prisma = Object.fromEntries(Object.keys(db).map((m) => [m, table(m)]));
require.cache[require.resolve('../src/db')] = { exports: prisma };

const express = require('express');
const { generateToken } = require('../src/middleware/auth');
const billing = require('../src/services/billingService');

const app = express();
app.use(express.json());
app.use('/consultas', require('../src/routes/appointments'));
app.use('/accounts', require('../src/routes/accounts'));
app.use('/invoices', require('../src/routes/invoices'));
app.use('/dashboard', require('../src/routes/dashboard'));
app.use('/financeiro', require('../src/routes/financial'));
app.use('/pacientes', require('../src/routes/patients'));
app.use('/payouts', require('../src/routes/payouts'));
const server = http.createServer(app);
test.before(() => new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); }));
test.after(() => server.close());

async function call(user, method, path, body) {
  const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
    method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${generateToken(user)}` }, ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, body: await res.json() };
}

const day = (text) => new Date(`${text}T00:00:00.000Z`);
const todayKey = billing.today();
const month = todayKey.slice(0, 7);
const shift = (days) => new Date(day(todayKey).getTime() + days * 864e5);

test.beforeEach(() => {
  Object.keys(db).forEach((m) => { db[m] = []; });
  db.organization.push({ id: 'org-1', status: 'active', mode: 'clinic' }, { id: 'org-2', status: 'active', mode: 'clinic' });
  for (const [id, role, organizationId] of [['dono', 'admin', 'org-1'], ['ana', 'professional', 'org-1'], ['bia', 'professional', 'org-1'], ['sec', 'secretary', 'org-1'], ['fora', 'admin', 'org-2']]) {
    db.user.push({ id, role, status: 'active', organizationId, name: id });
    db.clinicMember.push({ id: `m-${id}`, userId: id, organizationId, role, status: 'active', permissions: [] });
  }
  const base = { organizationId: 'org-1', scope: 'clinic', status: 'active', professionalId: 'ana', chargeDay: 5 };
  db.patient.push(
    { ...base, id: 'paulo', name: 'Paulo', billingMode: 'per_session', sessionValue: 200 },
    { ...base, id: 'livia', name: 'Lívia', billingMode: 'per_session', sessionValue: 180 },
    { ...base, id: 'marta', name: 'Marta', billingMode: 'monthly', monthlyValue: 800 },
  );
  db.couple.push({ id: 'casal', name: 'Paulo e Lívia', professionalId: 'ana', patient1Id: 'paulo', patient2Id: 'livia' });
});
const session = (id, extra = {}) => {
  const row = { id, organizationId: 'org-1', scope: 'clinic', professionalId: 'ana', patientId: 'paulo', coupleId: null, type: 'individual', date: day(`${month}-01`), time: '09:00', duration: 50, value: 200, status: 'scheduled', attended: false, paymentStatus: 'pending', accountId: null, patientReview: null, ...extra };
  db.appointment.push(row);
  return row;
};
const account = (id, extra = {}) => {
  const row = { id, organizationId: 'org-1', professionalId: 'ana', type: 'receivable', description: id, value: 100, dueDate: shift(3), status: 'pending', patientId: 'paulo', referenceMonth: null, ...extra };
  db.account.push(row);
  return row;
};

test('sessão realizada gera uma cobrança só, mesmo clicando duas vezes', async () => {
  const apt = session('s1');
  const [a, b] = await Promise.all([call('sec', 'POST', '/consultas/s1/attend'), call('sec', 'POST', '/consultas/s1/attend')]);
  assert.deepEqual([a.status, b.status], [200, 200]);
  await call('sec', 'POST', '/consultas/s1/attend');
  assert.equal(db.account.length, 1);
  assert.equal(apt.accountId, db.account[0].id);
  assert.equal(db.account[0].organizationId, 'org-1');
  assert.equal(db.account[0].value, 200);
});

test('editar a observação não solta a sessão da cobrança', async () => {
  session('s1');
  await call('sec', 'POST', '/consultas/s1/attend');
  const { id } = db.account[0];
  assert.equal((await call('sec', 'PUT', `/accounts/${id}`, { notes: 'pagou metade' })).status, 200);
  await call('sec', 'POST', '/consultas/s1/attend');
  assert.equal(db.account.length, 1);
  const view1 = await call('sec', 'GET', '/accounts/patient/paulo/financial');
  assert.equal(view1.body.sessions[0].billed, true);
});

test('sessão de casal gera uma cobrança no nome do primeiro paciente', async () => {
  session('s1', { type: 'couple', patientId: null, coupleId: 'casal', value: 300 });
  await call('sec', 'POST', '/consultas/s1/attend');
  assert.equal(db.account.length, 1);
  assert.equal(db.account[0].patientId, 'paulo');
  assert.equal(db.account[0].value, 300);
  assert.match(db.account[0].description, /Paulo e Lívia/);
});

test('falta cobrada cobra; desfazer apaga a cobrança em aberto e mantém a paga', async () => {
  const apt = session('s1');
  await call('sec', 'POST', '/consultas/s1/miss', { charge: true });
  assert.equal(db.account.length, 1);
  await call('sec', 'POST', '/consultas/s1/reset-status');
  assert.equal(db.account.length, 0);
  assert.equal(apt.accountId, null);
  await call('sec', 'POST', '/consultas/s1/attend');
  await call('sec', 'POST', '/accounts/bulk-pay', { ids: [db.account[0].id] });
  assert.equal(apt.paymentStatus, 'paid');
  await call('sec', 'POST', '/consultas/s1/reset-status');
  assert.equal(db.account.length, 1);
});

test('fatura agrupa sessões sem cobrança e o valor diminui ao tirar uma', async () => {
  session('s1', { attended: true, status: 'completed' });
  session('s2', { attended: true, status: 'completed' });
  const made = await call('sec', 'POST', '/invoices/generate', { patientId: 'paulo', sessionIds: ['s1', 's2'] });
  assert.equal(made.status, 201);
  assert.equal(db.account[0].value, 400);
  assert.equal((await call('sec', 'POST', '/invoices/generate', { patientId: 'paulo', sessionIds: ['s1'] })).status, 409);
  await call('sec', 'POST', '/consultas/s1/cancel');
  assert.equal(db.account[0].value, 200);
  assert.deepEqual(db.appointment.map((a) => Boolean(a.accountId)), [false, true]);
});

test('mensalidade: uma por mês, no vencimento do cadastro, sem cobrança por sessão', async () => {
  const at = (text) => new Date(`${text}T15:00:00.000Z`);
  assert.equal(await billing.generateMonthlyCharges({ now: at('2027-01-10') }), 0, 'vencimento já passou: começa no mês seguinte');
  assert.equal(await billing.generateMonthlyCharges({ now: at('2027-02-01') }), 1);
  assert.equal(await billing.generateMonthlyCharges({ now: at('2027-02-01') }), 0);
  assert.equal(await billing.generateMonthlyCharges({ now: at('2027-03-20') }), 1, 'quem já é mensal não perde o mês');
  assert.equal(db.account[0].dueDate.toISOString().slice(0, 10), '2027-02-05');
  assert.equal(db.account[0].value, 800);
  assert.equal(db.account[0].organizationId, 'org-1');
  session('s1', { patientId: 'marta' });
  await call('sec', 'POST', '/consultas/s1/attend');
  assert.equal(db.account.length, 2);
});

test('mensalidade não repete a que a clínica já lançou à mão, nem volta depois de excluída', async () => {
  const now = new Date('2027-02-02T15:00:00.000Z');
  const manual = account('manual', { patientId: 'marta', value: 800, dueDate: day('2027-02-10') });
  assert.equal(await billing.generateMonthlyCharges({ now }), 0);
  db.account = db.account.filter((a) => a !== manual);
  assert.equal(await billing.generateMonthlyCharges({ now }), 1);
  await call('sec', 'DELETE', `/accounts/${db.account[0].id}`);
  assert.equal(db.account[0].status, 'cancelled');
  assert.equal(await billing.generateMonthlyCharges({ now }), 0);
  const list = await call('sec', 'GET', '/accounts?type=receivable');
  assert.equal(list.body.data.length, 0);
});

test('paciente inativo ou sem valor não recebe mensalidade', async () => {
  const now = new Date('2027-02-02T15:00:00.000Z');
  const marta = db.patient.find((p) => p.id === 'marta');
  marta.status = 'inactive';
  assert.equal(await billing.generateMonthlyCharges({ now }), 0);
  Object.assign(marta, { status: 'active', monthlyValue: null });
  assert.equal(await billing.generateMonthlyCharges({ now }), 0);
});

test('vencida é calculada pelo vencimento, em qualquer consulta', async () => {
  account('ontem', { dueDate: shift(-1) });
  account('hoje', { dueDate: shift(0) });
  account('antiga', { dueDate: shift(5), status: 'overdue' });
  account('paga', { dueDate: shift(-9), status: 'paid' });
  const byStatus = async (status) => (await call('sec', 'GET', `/accounts?status=${status}`)).body.data.map((a) => a.id).sort();
  assert.deepEqual(await byStatus('overdue'), ['ontem']);
  assert.deepEqual(await byStatus('pending'), ['antiga', 'hoje']);
  assert.deepEqual(await byStatus('paid'), ['paga']);
});

test('Financeiro, Dashboard e Relatórios mostram os mesmos valores', async () => {
  const inMonth = day(`${month}-01`);
  account('paga', { value: 300, dueDate: inMonth, status: 'paid', paidAt: new Date() });
  account('aberta', { value: 200, dueDate: inMonth });
  account('cancelada', { value: 999, dueDate: inMonth, status: 'cancelled' });
  account('despesa', { value: 50, dueDate: inMonth, type: 'payable', status: 'paid', paidAt: new Date(), patientId: null });
  account('outra-clinica', { value: 7000, dueDate: inMonth, organizationId: 'org-2', professionalId: 'fora' });
  const { totals, expenses } = (await call('dono', 'GET', `/accounts/month?month=${month}`)).body;
  assert.deepEqual([totals.received, totals.pending + totals.overdue, totals.expenses, expenses.length], [300, 200, 50, 1]);
  const dash = (await call('dono', 'GET', '/dashboard')).body.finance;
  assert.deepEqual([dash.received, dash.pending + dash.overdue, dash.expenses], [300, 200, 50]);
  const list = (await call('dono', 'GET', '/financeiro')).body;
  assert.equal(list.reduce((s, a) => s + a.value, 0), 500);
});

test('despesa lançada na tela aparece no mês e aceita pagamento em outra data', async () => {
  const made = await call('sec', 'POST', '/accounts', { type: 'payable', description: 'Internet', value: 119.9, dueDate: todayKey });
  assert.equal(made.status, 201);
  const get = async () => (await call('sec', 'GET', `/accounts/month?month=${month}`)).body;
  assert.deepEqual((await get()).expenses.map((a) => [a.description, a.status]), [['Internet', 'pending']]);
  await call('sec', 'POST', '/accounts/bulk-pay', { ids: [made.body.id], paymentMethod: 'pix', paidAt: `${month}-01T12:00:00-03:00` });
  assert.deepEqual((await get()).totals, { received: 0, pending: 0, overdue: 0, expenses: 119.9, expensesPaid: 119.9 });
});

test('cada pagamento aparece no mês em que foi pago, e a dívida antiga no mês atual', async () => {
  const next = billing.monthRange(month, 1).gte.toISOString().slice(0, 7);
  account('antiga', { dueDate: day('2025-03-10') });
  account('antiga-paga-hoje', { dueDate: day('2025-03-10'), status: 'paid', paidAt: new Date() });
  account('proxima', { dueDate: day(`${next}-10`) });
  account('paga-23h', { status: 'paid', dueDate: day('2025-03-10'), paidAt: new Date('2025-04-01T02:00:00.000Z') });
  const ids = async (m) => (await call('sec', 'GET', `/accounts/month?month=${m}`)).body.patients.flatMap((p) => p.accounts.map((a) => a.id)).sort();
  assert.deepEqual(await ids(month), ['antiga', 'antiga-paga-hoje']);
  assert.deepEqual(await ids('2025-03'), ['antiga', 'paga-23h']);
  assert.deepEqual(await ids('2025-04'), []);
  assert.deepEqual(await ids(next), ['proxima']);
  assert.equal((await call('sec', 'GET', '/accounts/month?month=2025-13')).status, 400);
});

test('psicólogo vê só o próprio dinheiro e outra clínica não vê nem altera', async () => {
  account('da-ana');
  account('da-bia', { professionalId: 'bia' });
  assert.deepEqual((await call('ana', 'GET', '/financeiro')).body.map((a) => a.id), ['da-ana']);
  assert.equal((await call('ana', 'GET', '/dashboard')).body.finance.pending, 100);
  assert.equal((await call('fora', 'GET', '/financeiro')).body.length, 0);
  assert.equal((await call('fora', 'PUT', '/accounts/da-ana', { status: 'paid' })).status, 404);
  assert.equal((await call('fora', 'POST', '/accounts/bulk-pay', { ids: ['da-ana'] })).status, 404);
  assert.equal(db.account[0].status, 'pending');
});

test('observação antiga com código interno não aparece na tela', async () => {
  account('a1', { notes: 'appointment_id:abc-123' });
  account('a2', { notes: 'session_ids:abc-1,abc-2 combinado pix' });
  assert.deepEqual((await call('sec', 'GET', '/accounts')).body.data.map((a) => a.notes), [null, 'combinado pix']);
});

test('Receber junta as cobranças por paciente e aponta sessões sem cobrança', async () => {
  const invoice = account('fatura', { value: 400, dueDate: day(`${month}-01`) });
  session('s1', { attended: true, status: 'completed', accountId: invoice.id });
  session('s2', { attended: true, status: 'completed', accountId: invoice.id, time: '10:00' });
  session('s3', { attended: true, status: 'completed', time: '11:00' });
  session('s4', { attended: true, status: 'completed', time: '12:00', patientId: 'marta' });
  session('s5', { attended: true, status: 'completed', time: '13:00', patientReview: 'new' });
  const { patients } = (await call('sec', 'GET', `/accounts/month?month=${month}`)).body;
  assert.equal(patients.length, 1);
  assert.deepEqual([patients[0].name, patients[0].total, patients[0].sessions], ['Paulo', 400, 3]);
  assert.deepEqual(patients[0].unbilled.map((s) => [s.id, s.value]), [['s3', 200]]);
});

const rule = (extra) => db.compensationAgreement.push({ id: `r${seq += 1}`, organizationId: 'org-1', professionalId: 'ana', patientId: null, ruleType: 'percent', percentage: 60, fixedAmount: null, isActive: true, effectiveFrom: day('2025-01-01'), effectiveUntil: null, createdAt: new Date(), ...extra });
const payouts = async (user = 'dono') => (await call(user, 'GET', `/payouts/summary?month=${month}`)).body;
const paid = { status: 'paid', paidAt: new Date() };

test('repasse conta só o que foi pago: sessão, falta cobrada e mensalidade', async () => {
  rule();
  rule({ patientId: 'livia', ruleType: 'fixed', fixedAmount: 50, percentage: null });
  account('sessao', { value: 200, ...paid });
  account('falta', { value: 100, ...paid });
  account('mensal', { value: 800, patientId: 'marta', referenceMonth: day(`${month}-01`), ...paid });
  const two = account('duas-da-livia', { value: 360, patientId: 'livia', ...paid });
  session('l1', { patientId: 'livia', accountId: two.id });
  session('l2', { patientId: 'livia', accountId: two.id });
  account('em-aberto', { value: 999 });
  account('de-outra', { value: 999, organizationId: 'org-2', professionalId: 'fora', ...paid });
  const ana = (await payouts()).professionals.find((p) => p.professionalId === 'ana');
  assert.deepEqual([ana.received, ana.share, ana.clinic, ana.toPay], [1460, 760, 700, 760]);
});

test('repasse pago não repete, soma o que chegar depois e pode ser desfeito', async () => {
  rule();
  account('a1', { value: 200, ...paid });
  const pay = (amount, user = 'dono') => call(user, 'POST', '/payouts/pay', { month, professionalId: 'ana', amount });
  assert.equal((await pay(999)).status, 409, 'valor diferente do que está na tela');
  await Promise.all([pay(120), pay(120)]);
  assert.equal(db.payoutItem.length, 1);
  assert.equal((await pay(120)).status, 409);
  db.compensationAgreement[0].percentage = 10;
  account('a2', { value: 100, ...paid });
  const ana = (await payouts()).professionals.find((p) => p.professionalId === 'ana');
  assert.deepEqual([ana.paid, ana.toPay], [120, 10]);
  assert.equal((await call('dono', 'POST', '/payouts/undo', { month, professionalId: 'ana' })).status, 200);
  assert.equal(db.payoutItem.length, 0);
});

test('sessão já paga em um fechamento antigo não é repassada de novo', async () => {
  rule();
  const old = account('a1', { value: 200, ...paid });
  session('s1', { accountId: old.id });
  db.payoutItem.push({ id: 'velho', organizationId: 'org-1', professionalId: 'ana', appointmentId: 's1', accountId: null, status: 'paid', netAmount: 90 });
  const ana = (await payouts()).professionals.find((p) => p.professionalId === 'ana');
  assert.deepEqual([ana.paid, ana.toPay], [90, 0]);
});

test('repasse: psicólogo vê só o dele e não marca como pago; secretária não vê', async () => {
  rule();
  account('a1', { value: 200, ...paid });
  account('b1', { value: 200, professionalId: 'bia', ...paid });
  const mine = await payouts('ana');
  assert.deepEqual([mine.canManage, mine.professionals.map((p) => p.professionalId)], [false, ['ana']]);
  assert.equal((await call('ana', 'POST', '/payouts/pay', { month, professionalId: 'ana', amount: 120 })).status, 403);
  assert.equal((await call('sec', 'GET', `/payouts/summary?month=${month}`)).status, 403);
  const bia = (await payouts()).professionals.find((p) => p.professionalId === 'bia');
  assert.deepEqual([bia.rule, bia.withoutRule, bia.toPay], [null, 200, 0]);
  assert.equal((await call('dono', 'POST', '/payouts/agreements', { professionalId: 'bia', ruleType: 'percent', percentage: 150, effectiveFrom: `${month}-01` })).status, 400);
  assert.equal((await call('sec', 'POST', '/payouts/agreements', { professionalId: 'bia', ruleType: 'percent', percentage: 50, effectiveFrom: `${month}-01` })).status, 403);
  assert.equal((await call('dono', 'POST', '/payouts/agreements', { professionalId: 'bia', ruleType: 'percent', percentage: 62.5, effectiveFrom: `${month}-01` })).status, 201);
  assert.equal((await payouts()).professionals.find((p) => p.professionalId === 'bia').toPay, 125);
});

test('valor por sessão respeita o modo de cobrança do paciente', () => {
  assert.equal(billing.sessionBillingValue({ value: 200 }, { billingMode: 'monthly', sessionValue: 100 }), 0);
  assert.equal(billing.sessionBillingValue({ value: 200 }, { billingMode: 'per_session', sessionValue: 100 }), 100);
  assert.equal(billing.sessionBillingValue({ value: 200 }, { billingMode: 'per_session' }), 200);
});

test('Início: secretária vê o dia da clínica e psicólogo só o próprio', async () => {
  db.user.push({ id: 'fin', role: 'financial', status: 'active', organizationId: 'org-1', name: 'fin' });
  db.clinicMember.push({ id: 'm-fin', userId: 'fin', organizationId: 'org-1', role: 'financial', status: 'active', permissions: [] });
  session('hoje-ana', { date: shift(0), time: '10:00' });
  session('hoje-bia', { date: shift(0), time: '09:00', professionalId: 'bia' });
  session('hoje-fora', { date: shift(0), organizationId: 'org-2', professionalId: 'fora' });
  session('cancelada', { date: shift(0), status: 'cancelled' });
  session('bloqueio', { date: shift(0), type: 'blocked', status: 'blocked', patientId: null });
  session('ontem', { date: shift(-1) });
  session('antiga', { date: shift(-60) });
  session('depois', { date: shift(2) });
  session('depois-ok', { date: shift(2), status: 'confirmed' });
  session('mais-tarde', { date: shift(3) });
  session('pedido', { date: shift(20), status: 'pending_approval' });
  session('conferir', { date: shift(-2), patientReview: 'new' });
  account('vencida', { value: 90, dueDate: shift(-1) });
  db.patientPortalMessage.push({ id: 'd1', patientId: 'paulo', professionalId: 'ana', sender: 'patient', readAt: null });
  const home = async (user) => (await call(user, 'GET', '/dashboard')).body;
  const ids = (h, kind) => h.tasks.find((t) => t.kind === kind)?.items.map((i) => i.id);

  const sec = await home('sec');
  assert.deepEqual(sec.schedule.map((a) => [a.id, a.professional, a.canStart]), [['hoje-bia', 'bia', false], ['hoje-ana', 'ana', false]]);
  assert.deepEqual(['approval', 'review', 'attendance', 'confirm'].map((k) => ids(sec, k)), [['pedido'], ['conferir'], ['ontem'], ['depois']]);
  assert.equal(sec.tasks.some((t) => ['diary', 'payout'].includes(t.kind)), false);
  assert.deepEqual(sec.tasks.find((t) => t.kind === 'overdue'), { kind: 'overdue', count: 1, amount: 90 });

  const ana = await home('ana');
  assert.deepEqual(ana.schedule.map((a) => [a.id, a.professional, a.canStart]), [['hoje-ana', null, true]]);
  assert.equal(ana.tasks.find((t) => t.kind === 'diary').count, 1);
  assert.deepEqual((await home('bia')).tasks, []);

  const fin = await home('fin');
  assert.equal(fin.schedule, null);
  assert.deepEqual(fin.due.map((a) => [a.id, a.status, a.patient]), [['vencida', 'overdue', 'Paulo']]);
  assert.equal(JSON.stringify(fin).includes('hoje-ana'), false);
  assert.equal((await home('fora')).schedule.length, 1);
});

test('confirmar pelo Início: só quem cuida da agenda, e só consulta em aberto', async () => {
  const apt = session('s1', { date: shift(1) });
  assert.equal((await call('bia', 'POST', '/consultas/s1/confirm')).status, 404);
  assert.equal((await call('fora', 'POST', '/consultas/s1/confirm')).status, 404);
  assert.equal((await call('sec', 'POST', '/consultas/s1/confirm')).status, 200);
  assert.equal(apt.status, 'confirmed');
  apt.status = 'cancelled';
  assert.equal((await call('sec', 'POST', '/consultas/s1/confirm')).status, 409);
  assert.equal(apt.status, 'cancelled');
});
