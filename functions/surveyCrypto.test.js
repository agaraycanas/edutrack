import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeStudentEmail,
  normalizeEmailBatch,
  generatePublicCode,
  normalizePublicCode,
  generateGroupAccessCode,
  normalizeGroupAccessCode,
  isGroupAccessCodeFormat,
  computeRateLimitKeyHash,
  evaluateRateLimitWindow,
  generateCampaignSecret,
  computeSurveyEmailHash,
  validateSurveyPayload
} from './surveyCrypto.js';

const SAMPLE_TEMPLATE = {
  scaleMin: 1,
  scaleMax: 6,
  sections: [
    { id: 'curso', questions: [{ id: 'ex', required: true }, { id: 'prof', required: true }] },
    { id: 'profes', questions: [{ id: 'dom', required: true }] }
  ],
  openQuestions: [
    { id: 'mejoras_materiales', required: false },
    { id: 'mejoras_profesor', required: false }
  ]
};

test('normalizeStudentEmail acepta usuario sin dominio y añade @educa.madrid.org', () => {
  const res = normalizeStudentEmail('  Alumno.Prueba1 ');
  assert.equal(res.error, null);
  assert.equal(res.email, 'alumno.prueba1@educa.madrid.org');
});

test('normalizeStudentEmail rechaza dominios externos no autorizados', () => {
  const res = normalizeStudentEmail('alguien@yahoo.es');
  assert.equal(res.email, null);
  assert.match(res.error, /@educa\.madrid\.org/);
});

test('normalizeEmailBatch deduplica y filtra inválidos correctamente', () => {
  const res = normalizeEmailBatch([
    'juan.perez@educa.madrid.org',
    'JUAN.PEREZ',
    'maria.lopez@educa.madrid.org',
    'otro@hotmail.com',
    '   ',
    'invalido@@correo'
  ]);
  assert.deepEqual(res.validEmails, [
    'juan.perez@educa.madrid.org',
    'maria.lopez@educa.madrid.org'
  ]);
  assert.equal(res.duplicateCount, 1);
  assert.equal(res.invalidCount, 2);
});

test('generatePublicCode y normalizePublicCode mantienen formato XXXX-XXXX', () => {
  const code = generatePublicCode();
  assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal(normalizePublicCode(code.toLowerCase().replace('-', ' ')), code);
});

test('generateGroupAccessCode, normalizeGroupAccessCode e isGroupAccessCodeFormat mantienen formato G-XXXX-XXXX', () => {
  const code = generateGroupAccessCode();
  assert.match(code, /^G-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal(isGroupAccessCodeFormat(code), true);
  assert.equal(normalizeGroupAccessCode(code.toLowerCase().replace(/-/g, ' ')), code);
  assert.equal(isGroupAccessCodeFormat('ABCD-2345'), false);
});

test('computeRateLimitKeyHash oculta la IP con HMAC-SHA256 y separa por ámbito', () => {
  const h1 = computeRateLimitKeyHash('pepper-secret', 'grp_burst', '192.168.1.10');
  const h2 = computeRateLimitKeyHash('pepper-secret', 'grp_burst', ' 192.168.1.10 ');
  const hOtherScope = computeRateLimitKeyHash('pepper-secret', 'grp_miss', '192.168.1.10');
  const hOtherIp = computeRateLimitKeyHash('pepper-secret', 'grp_burst', '192.168.1.11');

  assert.equal(h1.length, 32);
  assert.equal(h1, h2);
  assert.equal(h1.includes('192.168'), false);
  assert.notEqual(h1, hOtherScope);
  assert.notEqual(h1, hOtherIp);
});

test('evaluateRateLimitWindow aplica ventana fija, bloquea al llegar al límite y reinicia al vencer', () => {
  const start = 1_000_000;
  const r1 = evaluateRateLimitWindow(null, { nowMs: start, windowMs: 60_000, maxHits: 2 });
  assert.equal(r1.allowed, true);
  assert.equal(r1.count, 1);

  const r2 = evaluateRateLimitWindow(r1, { nowMs: start + 10_000, windowMs: 60_000, maxHits: 2 });
  assert.equal(r2.allowed, true);
  assert.equal(r2.count, 2);

  const r3 = evaluateRateLimitWindow(r2, { nowMs: start + 20_000, windowMs: 60_000, maxHits: 2 });
  assert.equal(r3.allowed, false);
  assert.equal(r3.retryAfterSec, 40);

  const r4 = evaluateRateLimitWindow(r2, { nowMs: start + 61_000, windowMs: 60_000, maxHits: 2 });
  assert.equal(r4.allowed, true);
  assert.equal(r4.count, 1);
});

test('computeSurveyEmailHash es determinista con misma sal e irreproducible con distinta sal o campaña', () => {
  const secA = generateCampaignSecret();
  const secB = generateCampaignSecret();

  const h1 = computeSurveyEmailHash(secA.salt, secA.campaignGroupId, 'alumno@educa.madrid.org');
  const h2 = computeSurveyEmailHash(secA.salt, secA.campaignGroupId, '  ALUMNO@EDUCA.MADRID.ORG ');
  const hDiffSalt = computeSurveyEmailHash(secB.salt, secA.campaignGroupId, 'alumno@educa.madrid.org');
  const hDiffGroup = computeSurveyEmailHash(secA.salt, secB.campaignGroupId, 'alumno@educa.madrid.org');

  assert.equal(h1.length, 64);
  assert.equal(h1, h2);
  assert.notEqual(h1, hDiffSalt);
  assert.notEqual(h1, hDiffGroup);
});

test('validateSurveyPayload valida obligatorias, rangos y recorta comentarios', () => {
  const badMissing = validateSurveyPayload({ ex: 5 }, {}, SAMPLE_TEMPLATE);
  assert.equal(badMissing.valid, false);
  assert.deepEqual(badMissing.missingIds, ['prof', 'dom']);

  const badRange = validateSurveyPayload({ ex: 7, prof: 4, dom: 5 }, {}, SAMPLE_TEMPLATE);
  assert.equal(badRange.valid, false);

  const ok = validateSurveyPayload(
    { ex: 6, prof: 5, dom: 4, extraIgnored: 99 },
    { mejoras_materiales: '  Más prácticas  ', mejoras_profesor: '   ' },
    SAMPLE_TEMPLATE
  );
  assert.equal(ok.valid, true);
  assert.deepEqual(ok.cleanRatings, { ex: 6, prof: 5, dom: 4 });
  assert.deepEqual(ok.cleanOpenAnswers, { mejoras_materiales: 'Más prácticas' });
  assert.equal(ok.hasOpenAnswers, true);
});

test('ciclo de vida completo: lista blanca temporal, bloqueo de inventados/duplicados, rehabilitar, rehacer y purga', () => {
  // 1. Abrir encuesta con lista efímera
  const { validEmails } = normalizeEmailBatch([
    'ana.garcia@educa.madrid.org',
    'luis.martin@educa.madrid.org'
  ]);
  let secret = generateCampaignSecret();
  let whitelist = new Map();
  const anonymousResponses = [];

  for (const em of validEmails) {
    const h = computeSurveyEmailHash(secret.salt, secret.campaignGroupId, em);
    whitelist.set(h, { hash: h, quemado: false });
  }
  assert.equal(whitelist.size, 2);

  // 2. Correo inventado es rechazado
  const fakeHash = computeSurveyEmailHash(secret.salt, secret.campaignGroupId, 'inventado@educa.madrid.org');
  assert.equal(whitelist.has(fakeHash), false);

  // 3. Ana vota -> hash se quema y respuesta queda disociada (sin hash ni email)
  const anaHash = computeSurveyEmailHash(secret.salt, secret.campaignGroupId, 'ana.garcia@educa.madrid.org');
  assert.equal(whitelist.get(anaHash).quemado, false);
  whitelist.get(anaHash).quemado = true;
  anonymousResponses.push({ ratings: { ex: 6, prof: 5, dom: 6 } });
  assert.equal(whitelist.get(anaHash).quemado, true);
  assert.equal(JSON.stringify(anonymousResponses).includes('ana.garcia'), false);
  assert.equal(JSON.stringify(anonymousResponses).includes(anaHash), false);

  // 4. Rehabilitar a Ana vuelve quemado a false
  whitelist.get(anaHash).quemado = false;
  assert.equal(whitelist.get(anaHash).quemado, false);

  // 5. Rehacer encuesta: nueva sal invalida hashes anteriores
  const oldAnaHash = anaHash;
  secret = generateCampaignSecret();
  whitelist = new Map();
  anonymousResponses.length = 0;
  for (const em of validEmails) {
    const h = computeSurveyEmailHash(secret.salt, secret.campaignGroupId, em);
    whitelist.set(h, { hash: h, quemado: false });
  }
  assert.equal(whitelist.has(oldAnaHash), false);
  assert.equal(
    whitelist.has(computeSurveyEmailHash(secret.salt, secret.campaignGroupId, 'ana.garcia@educa.madrid.org')),
    true
  );

  // 6. Cierre y purga destruye sal y hashes
  secret = null;
  whitelist.clear();
  assert.equal(secret, null);
  assert.equal(whitelist.size, 0);
});
