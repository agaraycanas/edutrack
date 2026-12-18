import crypto from 'node:crypto';

export const DEFAULT_CLOUD_EDUCA_WEBDAV_BASE = 'https://cloud.educa.madrid.org/public.php/webdav';

const SAFE_SEGMENT_RE = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * Valida que un segmento de ruta (cursoAcademicoId, grupoId, imparticionId)
 * sea seguro y no permita path traversal.
 */
export function assertSafePathSegment(segment, label = 'segmento') {
  if (typeof segment !== 'string' || !SAFE_SEGMENT_RE.test(segment)) {
    throw new Error(`Identificador no válido para ${label}.`);
  }
  return segment;
}

/**
 * Cifra un objeto JSON con AES-256-GCM en un sobre autenticado.
 */
export function encryptJsonEnvelope(data, aesKeyBuffer) {
  if (!Buffer.isBuffer(aesKeyBuffer) || aesKeyBuffer.length !== 32) {
    throw new Error('Clave AES-256 inválida (se requieren 32 bytes).');
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', aesKeyBuffer, iv);
  const plaintext = JSON.stringify(data);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return JSON.stringify({
    v: 1,
    alg: 'aes-256-gcm',
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ct: ciphertext.toString('base64')
  });
}

/**
 * Descifra un sobre AES-256-GCM y devuelve el objeto JSON original.
 */
export function decryptJsonEnvelope(rawText, aesKeyBuffer) {
  if (!Buffer.isBuffer(aesKeyBuffer) || aesKeyBuffer.length !== 32) {
    throw new Error('Clave AES-256 inválida (se requieren 32 bytes).');
  }
  const parsed = typeof rawText === 'string' ? JSON.parse(rawText) : rawText;
  if (!parsed || parsed.alg !== 'aes-256-gcm' || !parsed.iv || !parsed.tag || !parsed.ct) {
    throw new Error('Formato de archivo cifrado no reconocido.');
  }

  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    aesKeyBuffer,
    Buffer.from(parsed.iv, 'base64')
  );
  decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(parsed.ct, 'base64')),
    decipher.final()
  ]).toString('utf8');

  return JSON.parse(plaintext);
}

/**
 * Construye rutas relativas dentro de la carpeta dedicada en Cloud EducaMadrid.
 */
export function buildGroupRosterPath(cursoAcademicoId, grupoId) {
  const y = assertSafePathSegment(cursoAcademicoId, 'cursoAcademicoId');
  const g = assertSafePathSegment(grupoId, 'grupoId');
  return `cursos/${y}/grupos/${g}.enc.json`;
}

export function buildImparticionRosterPath(cursoAcademicoId, imparticionId) {
  const y = assertSafePathSegment(cursoAcademicoId, 'cursoAcademicoId');
  const imp = assertSafePathSegment(imparticionId, 'imparticionId');
  return `cursos/${y}/imparticiones/${imp}.enc.json`;
}

export function buildAcademicYearDirPath(cursoAcademicoId) {
  const y = assertSafePathSegment(cursoAcademicoId, 'cursoAcademicoId');
  return `cursos/${y}`;
}

/**
 * Normaliza un nombre de departamento (ej. "Informática") a un segmento seguro de ruta WebDAV.
 */
export function sanitizeDepartmentSlug(departamento = '') {
  const normalized = String(departamento || 'general')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);
  return assertSafePathSegment(normalized || 'general', 'departamento');
}

/**
 * Ruta cifrada en Cloud EducaMadrid para el histórico nominal de encuestas docentes
 * de un centro y departamento (nunca almacenado en claro en Firestore).
 */
export function buildTeacherHistoryPath(iesId, departamento = 'general') {
  const safeIes = assertSafePathSegment(iesId, 'iesId');
  const safeDept = sanitizeDepartmentSlug(departamento);
  return `historico_docentes/${safeIes}/${safeDept}.enc.json`;
}

/**
 * Adaptador desacoplado de almacenamiento cifrado sobre Cloud EducaMadrid (Nextcloud Public WebDAV).
 * Diseñado con interfaz simple (readEncryptedJson / writeEncryptedJson / updateEncryptedJson / deletePath)
 * para facilitar en el futuro sustituirlo por almacenamiento local en el servidor propio del IES.
 */
export function createCloudEducaStorage({
  token,
  password,
  aesKeyHex,
  baseUrl = DEFAULT_CLOUD_EDUCA_WEBDAV_BASE,
  fetchImpl = globalThis.fetch
}) {
  const cleanToken = String(token || '').trim();
  const cleanPassword = String(password || '').trim();
  const cleanAesHex = String(aesKeyHex || '').trim();

  if (!cleanToken || !cleanPassword) {
    throw new Error('Faltan credenciales WebDAV de Cloud EducaMadrid.');
  }
  if (!/^[0-9a-fA-F]{64}$/.test(cleanAesHex)) {
    throw new Error('La clave AES-256 (CENSO_AES_KEY) debe tener 64 caracteres hexadecimales.');
  }

  const aesKey = Buffer.from(cleanAesHex, 'hex');
  const normalizedBase = baseUrl.replace(/\/+$/, '');
  const baseHeaders = {
    Authorization: `Basic ${Buffer.from(`${cleanToken}:${cleanPassword}`, 'utf8').toString('base64')}`,
    'X-Requested-With': 'XMLHttpRequest'
  };

  // Caché en memoria por instancia para evitar MKCOL redundantes en la misma invocación
  const ensuredDirs = new Set();

  const buildUrl = (relPath) => {
    const clean = String(relPath || '').replace(/^\/+/, '');
    return `${normalizedBase}/${clean}`;
  };

  async function ensureDirectory(dirRelPath) {
    const parts = String(dirRelPath || '')
      .replace(/^\/+|\/+$/g, '')
      .split('/')
      .filter(Boolean);

    let acc = '';
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part;
      if (ensuredDirs.has(acc)) continue;

      const res = await fetchImpl(buildUrl(acc), {
        method: 'MKCOL',
        headers: baseHeaders
      });

      // 201 Created, 405 Method Not Allowed (ya existe en WebDAV)
      if (res.status === 201 || res.status === 405) {
        ensuredDirs.add(acc);
        continue;
      }

      throw new Error(`No se pudo preparar la carpeta "${acc}" en Cloud EducaMadrid (HTTP ${res.status}).`);
    }
  }

  async function readEncryptedJson(relPath) {
    const res = await fetchImpl(buildUrl(relPath), {
      method: 'GET',
      headers: baseHeaders
    });

    if (res.status === 404) {
      return { exists: false, data: null, etag: null };
    }
    if (res.status !== 200) {
      throw new Error(`Error leyendo "${relPath}" desde Cloud EducaMadrid (HTTP ${res.status}).`);
    }

    const rawText = await res.text();
    const data = decryptJsonEnvelope(rawText, aesKey);
    const etag = res.headers.get('etag') || null;
    return { exists: true, data, etag };
  }

  async function writeEncryptedJson(relPath, data, { expectedEtag = null } = {}) {
    const idx = relPath.lastIndexOf('/');
    if (idx > 0) {
      await ensureDirectory(relPath.slice(0, idx));
    }

    const body = encryptJsonEnvelope(data, aesKey);
    const headers = {
      ...baseHeaders,
      'Content-Type': 'application/json; charset=utf-8'
    };
    if (expectedEtag) {
      headers['If-Match'] = expectedEtag;
    }

    const res = await fetchImpl(buildUrl(relPath), {
      method: 'PUT',
      headers,
      body
    });

    if (res.status === 412) {
      const conflictErr = new Error('Conflicto de concurrencia (ETag modificado por otra operación).');
      conflictErr.code = 'CONFLICT_412';
      throw conflictErr;
    }

    if (res.status !== 201 && res.status !== 204 && res.status !== 200) {
      throw new Error(`Error escribiendo "${relPath}" en Cloud EducaMadrid (HTTP ${res.status}).`);
    }

    return {
      etag: res.headers.get('etag') || null,
      status: res.status
    };
  }

  /**
   * Lee, transforma y guarda un documento JSON cifrado con reintento automático
   * ante colisiones de concurrencia optimista (HTTP 412 Precondition Failed).
   */
  async function updateEncryptedJson(relPath, mutatorFn, { maxRetries = 3 } = {}) {
    for (let attempt = 1; attempt <= maxRetries; attempt += 1) {
      const current = await readEncryptedJson(relPath);
      const outcome = await mutatorFn(current.exists ? current.data : null);

      if (outcome && outcome.skipWrite) {
        return { data: current.data, result: outcome.result, written: false };
      }

      const nextData = outcome && 'nextData' in outcome ? outcome.nextData : outcome;
      try {
        const writeInfo = await writeEncryptedJson(relPath, nextData, {
          expectedEtag: current.exists ? current.etag : null
        });
        return {
          data: nextData,
          result: outcome && 'result' in outcome ? outcome.result : undefined,
          etag: writeInfo.etag,
          written: true
        };
      } catch (err) {
        if (err?.code === 'CONFLICT_412' && attempt < maxRetries) {
          continue;
        }
        throw err;
      }
    }

    throw new Error('No se pudo completar la escritura por conflictos concurrentes repetidos.');
  }

  async function deletePath(relPath) {
    const res = await fetchImpl(buildUrl(relPath), {
      method: 'DELETE',
      headers: baseHeaders
    });
    if (res.status === 204 || res.status === 200 || res.status === 404) {
      // Invalidar caché de directorios si borramos una carpeta
      for (const d of Array.from(ensuredDirs)) {
        if (d === relPath || d.startsWith(`${relPath}/`)) {
          ensuredDirs.delete(d);
        }
      }
      return { deleted: res.status !== 404 };
    }
    throw new Error(`Error eliminando "${relPath}" en Cloud EducaMadrid (HTTP ${res.status}).`);
  }

  return {
    ensureDirectory,
    readEncryptedJson,
    writeEncryptedJson,
    updateEncryptedJson,
    deletePath
  };
}
