const test = require('node:test');
const assert = require('node:assert/strict');
const tenant = require('../src/tenant');
const { normalizeMemberInput } = require('../src/services/membershipService');

function ctx(overrides = {}) {
  return {
    userId: 'pro-1',
    organizationId: 'org-1',
    role: 'professional',
    permissions: [],
    supervisedProfessionalIds: [],
    ...overrides,
  };
}

const owner = ctx({ userId: 'owner-1', role: 'admin' });
const secretary = ctx({ userId: 'sec-1', role: 'secretary' });
const financial = ctx({ userId: 'fin-1', role: 'financial' });
const professional = ctx();
const supervisor = ctx({ userId: 'sup-1', supervisedProfessionalIds: ['pro-2', 'pro-3'] });

test('toda listagem é presa à organização do usuário', () => {
  for (const c of [owner, secretary, financial, professional, supervisor]) {
    for (const where of [tenant.patientWhere(c), tenant.appointmentWhere(c), tenant.accountWhere(c), tenant.paymentWhere(c)]) {
      assert.equal(where.organizationId, 'org-1');
    }
  }
});

test('secretária vê agenda de todos e pode filtrar por psicólogo', () => {
  assert.deepEqual(tenant.appointmentWhere(secretary), { organizationId: 'org-1' });
  assert.deepEqual(tenant.appointmentWhere(secretary, 'pro-2'), { organizationId: 'org-1', professionalId: 'pro-2' });
});

test('psicólogo vê só a própria agenda e não pede a de outro', () => {
  assert.deepEqual(tenant.appointmentWhere(professional), { organizationId: 'org-1', professionalId: 'pro-1' });
  assert.equal(tenant.appointmentWhere(professional, 'pro-2'), null);
});

test('supervisor pode consultar a agenda do supervisionado', () => {
  assert.deepEqual(tenant.appointmentWhere(supervisor, 'pro-2'), { organizationId: 'org-1', professionalId: 'pro-2' });
  assert.equal(tenant.appointmentWhere(supervisor, 'pro-9'), null);
});

test('secretária e financeiro não leem prontuário', () => {
  assert.equal(tenant.recordWhere(secretary), null);
  assert.equal(tenant.recordWhere(financial), null);
});

test('dono lê todos os prontuários da clínica; psicólogo só os seus; supervisor também os supervisionados', () => {
  assert.deepEqual(tenant.recordWhere(owner), { organizationId: 'org-1' });
  assert.deepEqual(tenant.recordWhere(professional), { organizationId: 'org-1', professionalId: { in: ['pro-1'] } });
  assert.deepEqual(tenant.recordWhere(supervisor), { organizationId: 'org-1', professionalId: { in: ['sup-1', 'pro-2', 'pro-3'] } });
});

test('secretária vê as cobranças da clínica inteira; psicólogo só as dele', () => {
  assert.deepEqual(tenant.accountWhere(secretary), { organizationId: 'org-1' });
  assert.deepEqual(tenant.accountWhere(professional), { organizationId: 'org-1', professionalId: 'pro-1' });
  assert.equal(tenant.canManageAccount(secretary, { organizationId: 'org-1', professionalId: 'pro-2' }), true);
  assert.equal(tenant.canManageAccount(professional, { organizationId: 'org-1', professionalId: 'pro-2' }), false);
});

test('objeto de outra organização é negado para qualquer papel', () => {
  const foreign = { organizationId: 'org-2', professionalId: 'owner-1' };
  assert.equal(tenant.canReadPatient(owner, foreign), false);
  assert.equal(tenant.canReadAppointment(secretary, foreign), false);
  assert.equal(tenant.canReadRecord(owner, foreign), false);
  assert.equal(tenant.canReadAccount(financial, foreign), false);
});

test('só o autor edita o prontuário', () => {
  const record = { organizationId: 'org-1', professionalId: 'pro-2' };
  assert.equal(tenant.canWriteRecord(owner, record), false);
  assert.equal(tenant.canWriteRecord(supervisor, record), false);
  assert.equal(tenant.canWriteRecord(ctx({ userId: 'pro-2' }), record), true);
});

test('secretária recebe o paciente sem campos clínicos', () => {
  const patient = { id: 'p1', name: 'Ana', clinicalNotes: 'x', triggers: 'y', phone: '1' };
  assert.deepEqual(tenant.stripClinicalPatientFields(secretary, patient), { id: 'p1', name: 'Ana', phone: '1' });
  assert.equal(tenant.stripClinicalPatientFields(professional, patient).clinicalNotes, 'x');
});

test('usuário legado sem organização só vê o que é dele', () => {
  const legacy = ctx({ organizationId: null, role: 'admin' });
  assert.deepEqual(tenant.appointmentWhere(legacy), { professionalId: 'pro-1' });
  assert.equal(tenant.canReadPatient(legacy, { organizationId: 'org-1', professionalId: 'x' }), false);
});

test('supervisor é marcação de psicólogo, não papel', () => {
  assert.deepEqual(normalizeMemberInput({ role: 'supervisor' }), { role: 'professional', isSupervisor: true });
  assert.deepEqual(normalizeMemberInput({ role: 'professional', isSupervisor: true }), { role: 'professional', isSupervisor: true });
  assert.throws(() => normalizeMemberInput({ role: 'secretary', isSupervisor: true }));
  assert.throws(() => normalizeMemberInput({ role: 'hacker' }));
});

test('agenda liberada: psicólogo lê só a agenda dos colegas escolhidos', () => {
  const viewer = ctx({ userId: 'pro-1', visibleAgendaIds: ['pro-2'] });
  assert.deepEqual(tenant.appointmentWhere(viewer, 'pro-2'), { organizationId: 'org-1', professionalId: 'pro-2' });
  assert.equal(tenant.appointmentWhere(viewer, 'pro-3'), null);
  assert.deepEqual(tenant.appointmentWhere(viewer, 'all'), {
    organizationId: 'org-1',
    professionalId: { in: ['pro-1', 'pro-2'] },
  });
  assert.deepEqual(tenant.appointmentWhere(viewer), { organizationId: 'org-1', professionalId: 'pro-1' });

  const colleagueApt = { organizationId: 'org-1', professionalId: 'pro-2' };
  assert.equal(tenant.canReadAppointment(viewer, colleagueApt), true);
  assert.equal(tenant.canManageAppointment(viewer, colleagueApt), false);
  assert.equal(tenant.canReadAppointment(viewer, { organizationId: 'org-2', professionalId: 'pro-2' }), false);
});

test('agenda liberada não abre pacientes, prontuários nem dados clínicos', () => {
  const viewer = ctx({ userId: 'pro-1', visibleAgendaIds: ['pro-2'] });
  assert.equal(tenant.canReadPatient(viewer, { organizationId: 'org-1', professionalId: 'pro-2' }), false);
  assert.equal(tenant.canReadRecord(viewer, { organizationId: 'org-1', professionalId: 'pro-2' }), false);
  assert.deepEqual(tenant.recordWhere(viewer).professionalId, { in: ['pro-1'] });
  const stripped = tenant.stripClinicalPatientFields(viewer, { name: 'Ana', clinicalNotes: 'x' }, { force: true });
  assert.deepEqual(stripped, { name: 'Ana' });
});

test('supervisor também escolhe "todas" e vê os supervisionados na agenda', () => {
  assert.deepEqual(tenant.appointmentWhere(supervisor, 'all').professionalId, { in: ['sup-1', 'pro-2', 'pro-3'] });
});
