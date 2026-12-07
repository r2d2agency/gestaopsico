const test = require('node:test');
const assert = require('node:assert/strict');
const { createAccessService } = require('../src/services/accessService');

function context(overrides = {}) {
  return {
    userId: 'pro-1',
    organizationId: 'org-1',
    role: 'professional',
    accountRole: 'professional',
    mode: 'clinic',
    hasActiveClinicMember: true,
    permissions: [],
    supervisedProfessionalIds: [],
    ...overrides,
  };
}

function fakeDb(overrides = {}) {
  return {
    user: {
      findFirst: async () => ({ id: 'pro-2', role: 'professional' }),
    },
    clinicMember: {
      findFirst: async () => ({ id: 'member-2' }),
    },
    patient: {
      findFirst: async () => ({ id: 'patient-1', professionalId: 'pro-2', scope: 'clinic', organizationId: 'org-1' }),
    },
    appointment: {
      findFirst: async () => ({ id: 'apt-1', professionalId: 'pro-2', scope: 'clinic', patientId: 'patient-1', organizationId: 'org-1' }),
    },
    record: {
      findFirst: async () => ({ id: 'record-1', professionalId: 'pro-2', scope: 'clinic', patientId: 'patient-1', organizationId: 'org-1' }),
    },
    organization: {
      findUnique: async () => ({ id: 'org-1' }),
    },
    ...overrides,
  };
}

test('resolveProfessionalId rejeita profissional de outra organização', async () => {
  const service = createAccessService(fakeDb({
    user: { findFirst: async () => null },
  }));
  const result = await service.resolveProfessionalId(context(), 'pro-2', 'agenda:manage');
  assert.equal(result, null);
});

test('resolveProfessionalId rejeita profissional sem vínculo clínico ativo', async () => {
  const service = createAccessService(fakeDb({
    clinicMember: { findFirst: async () => null },
  }));
  const result = await service.resolveProfessionalId(context({ role: 'admin', accountRole: 'admin' }), 'pro-2', 'agenda:manage');
  assert.equal(result, null);
});

test('resolveProfessionalId aceita profissional validado', async () => {
  const service = createAccessService(fakeDb());
  const result = await service.resolveProfessionalId(context({ role: 'admin', accountRole: 'admin' }), 'pro-2', 'agenda:manage');
  assert.equal(result, 'pro-2');
});

test('secretaria não acessa prontuário clínico', async () => {
  const service = createAccessService(fakeDb());
  const result = await service.canAccessRecord(context({ role: 'secretary', accountRole: 'secretary' }), 'record-1');
  assert.equal(result, null);
});

test('supervisor só acessa prontuário de profissionais supervisionados', async () => {
  const service = createAccessService(fakeDb());
  const supervisor = context({
    role: 'professional',
    accountRole: 'professional',
    isSupervisor: true,
    supervisedProfessionalIds: ['pro-3'],
  });
  assert.equal(await service.canAccessRecord(supervisor, 'record-1'), null);

  const allowed = context({
    role: 'professional',
    accountRole: 'professional',
    isSupervisor: true,
    supervisedProfessionalIds: ['pro-2'],
  });
  assert.equal((await service.canAccessRecord(allowed, 'record-1')).id, 'record-1');
});

test('prontuário particular de outro profissional é negado', async () => {
  const service = createAccessService(fakeDb({
    record: { findFirst: async () => ({ id: 'record-1', professionalId: 'pro-2', scope: 'private', organizationId: 'org-1' }) },
  }));
  assert.equal(await service.canAccessRecord(context(), 'record-1'), null);
});

test('paciente clínico sem vínculo e sem permissão é negado', async () => {
  const service = createAccessService(fakeDb({
    patientClinicLink: { findFirst: async () => null },
  }));
  assert.equal(await service.canAccessPatient(context(), 'patient-1'), null);
});

test('psicólogo não acessa consulta de outro psicólogo', async () => {
  const service = createAccessService(fakeDb());
  const result = await service.canAccessAppointment(context(), 'apt-1');
  assert.equal(result, null);
});

test('secretária acessa consulta de qualquer psicólogo da clínica', async () => {
  const service = createAccessService(fakeDb());
  const result = await service.canAccessAppointment(context({ role: 'secretary', accountRole: 'secretary' }), 'apt-1', 'agenda:manage');
  assert.equal(result.id, 'apt-1');
});

test('secretária de outra clínica não acessa paciente nem consulta', async () => {
  const service = createAccessService(fakeDb());
  const outsider = context({ role: 'secretary', accountRole: 'secretary', organizationId: 'org-2' });
  assert.equal(await service.canAccessPatient(outsider, 'patient-1'), null);
  assert.equal(await service.canAccessAppointment(outsider, 'apt-1'), null);
});

test('dono de outra clínica não acessa paciente particular pelo ID', async () => {
  const service = createAccessService(fakeDb({
    patient: { findFirst: async () => ({ id: 'patient-1', professionalId: 'pro-2', scope: 'private', organizationId: 'org-1' }) },
  }));
  const owner = context({ role: 'admin', accountRole: 'admin', organizationId: 'org-2' });
  assert.equal(await service.canAccessPatient(owner, 'patient-1'), null);
});

test('supervisor lê, mas não edita, prontuário do supervisionado', async () => {
  const service = createAccessService(fakeDb());
  const supervisor = context({ isSupervisor: true, supervisedProfessionalIds: ['pro-2'] });
  assert.equal((await service.canAccessRecord(supervisor, 'record-1', 'record:read')).id, 'record-1');
  assert.equal(await service.canAccessRecord(supervisor, 'record-1', 'record:write'), null);
});

test('paciente compartilhado por vínculo é acessível ao psicólogo vinculado', async () => {
  const service = createAccessService(fakeDb({
    patientClinicLink: { findFirst: async () => ({ id: 'link-1' }) },
  }));
  assert.equal((await service.canAccessPatient(context(), 'patient-1')).id, 'patient-1');
});

test('secretária só indica psicólogo com vínculo de psicólogo ativo', async () => {
  const service = createAccessService(fakeDb());
  const secretary = context({ role: 'secretary', accountRole: 'secretary' });
  assert.equal(await service.resolveProfessionalId(secretary, 'pro-2', 'agenda:manage'), 'pro-2');
  assert.equal(await service.resolveProfessionalId(secretary, null, 'agenda:manage'), null);
});

test('setMembership: agendas liberadas só para psicólogos e só colegas ativos', async () => {
  const { setMembership, MembershipError } = require('../src/services/membershipService');
  const saved = [];
  const fakePrisma = {
    clinicMember: {
      findMany: async ({ where }) => where.userId.in.filter((id) => id === 'pro-2').map((userId) => ({ userId })),
      findFirst: async () => null,
      upsert: async ({ create, update }) => { saved.push(update); return { id: 'm1', ...create, ...update }; },
      updateMany: async () => ({ count: 0 }),
    },
    user: { update: async () => ({}) },
  };
  const base = { organizationId: 'org-1', userId: 'pro-1', role: 'professional' };

  const ok = await setMembership({ ...base, visibleAgendaIds: ['pro-2', 'pro-2', 'pro-1'] }, fakePrisma);
  assert.deepEqual(ok.visibleAgendaIds, ['pro-2']);

  await assert.rejects(setMembership({ ...base, visibleAgendaIds: ['pro-9'] }, fakePrisma), MembershipError);

  const kept = await setMembership(base, fakePrisma);
  assert.equal('visibleAgendaIds' in saved[saved.length - 1], false);
  assert.equal(kept.visibleAgendaIds, undefined);

  const secretary = await setMembership({ ...base, role: 'secretary', visibleAgendaIds: ['pro-2'] }, fakePrisma);
  assert.deepEqual(secretary.visibleAgendaIds, []);
});
