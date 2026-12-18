import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  assertSafePathSegment,
  encryptJsonEnvelope,
  decryptJsonEnvelope,
  buildGroupRosterPath,
  buildImparticionRosterPath,
  sanitizeDepartmentSlug,
  buildTeacherHistoryPath,
  createCloudEducaStorage
} from './cloudEducaStorage.js';
import {
  generateGroupSalt,
  generateCampaignSecret,
  computeGroupStudentHash,
  computeChainedVoteHash,
  computeEffectiveRosterHashes,
  diffRosterHashes
} from './surveyCrypto.js';

const TEST_AES_KEY_HEX = crypto.randomBytes(32).toString('hex');
const TEST_PEPPER = crypto.randomBytes(32).toString('hex');

test('assertSafePathSegment bloquea path traversal y caracteres peligrosos', () => {
  assert.equal(assertSafePathSegment('curso_2026-2027', 'curso'), 'curso_2026-2027');
  assert.throws(() => assertSafePathSegment('../secret', 'curso'));
  assert.throws(() => assertSafePathSegment('a/b', 'curso'));
  assert.throws(() => assertSafePathSegment('', 'curso'));
});

test('encryptJsonEnvelope y decryptJsonEnvelope cifran y detectan manipulación GCM', () => {
  const key = Buffer.from(TEST_AES_KEY_HEX, 'hex');
  const payload = { grupoId: 'daw1', studentHashes: ['abc123', 'def456'] };
  const envelope = encryptJsonEnvelope(payload, key);

  // El sobre cifrado no debe exponer texto plano
  assert.equal(envelope.includes('daw1'), false);
  assert.equal(envelope.includes('abc123'), false);

  const restored = decryptJsonEnvelope(envelope, key);
  assert.deepEqual(restored, payload);

  // Alterar un byte del ciphertext debe fallar la autenticación GCM
  const parsed = JSON.parse(envelope);
  const ctBuf = Buffer.from(parsed.ct, 'base64');
  ctBuf[0] ^= 0xff;
  parsed.ct = ctBuf.toString('base64');
  assert.throws(() => decryptJsonEnvelope(JSON.stringify(parsed), key));
});

test('2 sales encadenadas + herencia viva Grupo -> Impartición -> Campaña', () => {
  const groupSalt = generateGroupSalt();
  const hAna = computeGroupStudentHash(groupSalt, TEST_PEPPER, 'ana@educa.madrid.org');
  const hLuis = computeGroupStudentHash(groupSalt, TEST_PEPPER, 'luis@educa.madrid.org');
  const hExtra = computeGroupStudentHash(groupSalt, TEST_PEPPER, 'repetidor@educa.madrid.org');

  // Grupo base: Ana y Luis. Impartición excluye a Luis y añade repetidor
  const effective = computeEffectiveRosterHashes([hAna, hLuis], [hLuis], [hExtra]);
  assert.deepEqual(new Set(effective), new Set([hAna, hExtra]));

  // Diff al pegar una lista del profesor con [Ana, nuevo]
  const hNuevo = computeGroupStudentHash(groupSalt, TEST_PEPPER, 'nuevo@educa.madrid.org');
  const diff = diffRosterHashes(effective, [hAna, hNuevo]);
  assert.equal(diff.alreadyPresentCount, 1);
  assert.equal(diff.newCount, 1);
  assert.equal(diff.existingNotInIncomingCount, 1);

  // Dos campañas distintas sobre el mismo grupo producen hashes de voto totalmente distintos
  const secEval1 = generateCampaignSecret();
  const secEval2 = generateCampaignSecret();
  const v1 = computeChainedVoteHash(secEval1.salt, secEval1.campaignGroupId, hAna);
  const v2 = computeChainedVoteHash(secEval2.salt, secEval2.campaignGroupId, hAna);
  assert.equal(v1.length, 64);
  assert.notEqual(v1, v2);
  assert.notEqual(v1, hAna);
});

test('createCloudEducaStorage gestiona MKCOL, PUT, GET, DELETE y reintentos ante conflicto 412', async () => {
  const files = new Map();
  const dirs = new Set();
  let etagCounter = 1;
  let forceOneConflict = true;

  const mockFetch = async (url, options = {}) => {
    const method = (options.method || 'GET').toUpperCase();
    assert.equal(options.headers['X-Requested-With'], 'XMLHttpRequest');
    assert.ok(options.headers.Authorization.startsWith('Basic '));
    const relPath = url.replace('https://mock.cloud/public.php/webdav/', '');

    if (method === 'MKCOL') {
      if (dirs.has(relPath)) return new Response('', { status: 405 });
      dirs.add(relPath);
      return new Response('', { status: 201 });
    }

    if (method === 'GET') {
      if (!files.has(relPath)) return new Response('', { status: 404 });
      const entry = files.get(relPath);
      return new Response(entry.body, { status: 200, headers: { etag: entry.etag } });
    }

    if (method === 'PUT') {
      const existing = files.get(relPath);
      const ifMatch = options.headers['If-Match'];
      if (ifMatch && existing) {
        if (forceOneConflict) {
          forceOneConflict = false;
          return new Response('', { status: 412 });
        }
        if (ifMatch !== existing.etag) {
          return new Response('', { status: 412 });
        }
      }
      const nextEtag = `"etag-${etagCounter++}"`;
      files.set(relPath, { body: options.body, etag: nextEtag });
      return new Response(null, { status: existing ? 204 : 201, headers: { etag: nextEtag } });
    }

    if (method === 'DELETE') {
      const existed = files.delete(relPath);
      return new Response(null, { status: existed ? 204 : 404 });
    }

    return new Response('', { status: 500 });
  };

  const storage = createCloudEducaStorage({
    token: 'tok',
    password: 'pwd',
    aesKeyHex: TEST_AES_KEY_HEX,
    baseUrl: 'https://mock.cloud/public.php/webdav',
    fetchImpl: mockFetch
  });

  const gPath = buildGroupRosterPath('2026_2027', 'daw1');
  const iPath = buildImparticionRosterPath('2026_2027', 'imp_dwes');
  assert.equal(gPath, 'cursos/2026_2027/grupos/daw1.enc.json');
  assert.equal(iPath, 'cursos/2026_2027/imparticiones/imp_dwes.enc.json');

  // Escritura inicial
  await storage.writeEncryptedJson(gPath, { count: 1 });
  const r1 = await storage.readEncryptedJson(gPath);
  assert.equal(r1.exists, true);
  assert.equal(r1.data.count, 1);

  // Actualización concurrente: el primer intento recibe 412 y el segundo tiene éxito
  const upd = await storage.updateEncryptedJson(gPath, (cur) => ({
    nextData: { count: (cur?.count || 0) + 1 },
    result: { ok: true }
  }));
  assert.equal(upd.written, true);
  assert.equal(upd.data.count, 2);

  // Borrado
  const del = await storage.deletePath(gPath);
  assert.equal(del.deleted, true);
  const r2 = await storage.readEncryptedJson(gPath);
  assert.equal(r2.exists, false);
});

test('sanitizeDepartmentSlug y buildTeacherHistoryPath construyen rutas seguras', () => {
  assert.equal(sanitizeDepartmentSlug('Informática'), 'informatica');
  assert.equal(sanitizeDepartmentSlug('Administración y Gestión'), 'administracion_y_gestion');
  assert.equal(sanitizeDepartmentSlug(''), 'general');
  assert.equal(
    buildTeacherHistoryPath('ies_rey_fernando', 'Informática'),
    'historico_docentes/ies_rey_fernando/informatica.enc.json'
  );
  assert.throws(() => buildTeacherHistoryPath('../otro', 'Informática'));
});
