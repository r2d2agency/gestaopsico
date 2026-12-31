const test = require('node:test');
const assert = require('node:assert/strict');

require.cache[require.resolve('../src/db')] = { exports: {} };
const { payoutShare, ruleFor } = require('../src/services/payoutService');

test('parte do psicólogo: percentual, fixo por sessão ou os dois', () => {
  assert.equal(payoutShare(200, { ruleType: 'percent', percentage: 60 }), 120);
  assert.equal(payoutShare(400, { ruleType: 'fixed', fixedAmount: 90 }, 2), 180);
  assert.equal(payoutShare(300, { ruleType: 'both', fixedAmount: 50, percentage: 50 }), 200);
  assert.equal(payoutShare(33.33, { ruleType: 'percent', percentage: 33.33 }), 11.11);
});

test('repasse nunca supera o que foi pago e sem regra é zero', () => {
  assert.equal(payoutShare(120, { ruleType: 'fixed', fixedAmount: 200 }), 120);
  assert.equal(payoutShare(300, null), 0);
});

test('vale a regra do paciente e, entre duas, a mais nova na data', () => {
  const base = { professionalId: 'ana', patientId: null, effectiveUntil: null, createdAt: '2026-01-01' };
  const rules = [
    { ...base, id: 'geral', effectiveFrom: '2026-01-01' },
    { ...base, id: 'nova', effectiveFrom: '2026-06-01' },
    { ...base, id: 'corrigida', effectiveFrom: '2026-06-01', createdAt: '2026-06-02' },
    { ...base, id: 'paulo', patientId: 'paulo', effectiveFrom: '2026-01-01', effectiveUntil: '2026-07-31' },
  ];
  const at = (patientId, date) => ruleFor(rules, { professionalId: 'ana', patientId, date })?.id;
  assert.equal(at('livia', '2026-03-10'), 'geral');
  assert.equal(at('livia', '2026-06-10'), 'corrigida');
  assert.equal(at('paulo', '2026-07-31T20:00:00Z'), 'paulo');
  assert.equal(at('paulo', '2026-08-01T12:00:00Z'), 'corrigida');
  assert.equal(at('livia', '2025-12-31'), undefined);
});
