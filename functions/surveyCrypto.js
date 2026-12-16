import crypto from 'node:crypto';

export const ALLOWED_DOMAIN = '@educa.madrid.org';

// Cuenta temporal de pruebas (misma lista que src/config/surveysConfig.js; vaciar antes de producción)
export const TEMP_TEST_STUDENT_EMAILS = ['alberto.garay.canas@gmail.com'];

// Alfabeto sin caracteres ambiguos (0/O, 1/I/L) para códigos cortos de encuesta
const PUBLIC_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export const DEFAULT_EXPIRATION_DAYS = 14;
export const MAX_OPEN_ANSWER_LENGTH = 4000;

/**
 * Normaliza y valida un usuario o correo electrónico de alumno.
 * Si no contiene '@', añade automáticamente '@educa.madrid.org'.
 * Nunca registra ni persiste el correo.
 */
export function normalizeStudentEmail(rawInput) {
  if (typeof rawInput !== 'string' || !rawInput.trim()) {
    return { email: null, error: 'Introduce tu usuario o correo de EducaMadrid.' };
  }

  let clean = rawInput.trim().toLowerCase();
  if (!clean.includes('@')) {
    clean = `${clean}${ALLOWED_DOMAIN}`;
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
    return { email: null, error: 'El formato del correo electrónico no es válido.' };
  }

  const isAllowed =
    clean.endsWith(ALLOWED_DOMAIN) || TEMP_TEST_STUDENT_EMAILS.includes(clean);

  if (!isAllowed) {
    return {
      email: null,
      error: `Solo se permiten cuentas oficiales ${ALLOWED_DOMAIN}.`
    };
  }

  return { email: clean, error: null };
}

/**
 * Normaliza y deduplica una lista de correos en memoria (sin persistir).
 */
export function normalizeEmailBatch(rawEmails) {
  if (!Array.isArray(rawEmails)) {
    return { validEmails: [], invalidCount: 0, duplicateCount: 0 };
  }

  const seen = new Set();
  const validEmails = [];
  let invalidCount = 0;
  let duplicateCount = 0;

  for (const raw of rawEmails) {
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    if (!trimmed) continue;

    const { email, error } = normalizeStudentEmail(trimmed);
    if (error || !email) {
      invalidCount += 1;
      continue;
    }

    if (seen.has(email)) {
      duplicateCount += 1;
      continue;
    }

    seen.add(email);
    validEmails.push(email);
  }

  return { validEmails, invalidCount, duplicateCount };
}

/**
 * Genera un código corto legible de 8 caracteres con formato XXXX-XXXX
 * para acceso rápido desde el navegador o la pizarra del aula.
 */
export function generatePublicCode() {
  const bytes = crypto.randomBytes(8);
  let raw = '';
  for (let i = 0; i < 8; i += 1) {
    raw += PUBLIC_CODE_ALPHABET[bytes[i] % PUBLIC_CODE_ALPHABET.length];
  }
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
}

/**
 * Normaliza un código corto introducido por el alumno (ignora espacios/guiones y mayúsculas).
 */
export function normalizePublicCode(rawCode) {
  if (typeof rawCode !== 'string') return '';
  const cleaned = rawCode.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (cleaned.length === 8) {
    return `${cleaned.slice(0, 4)}-${cleaned.slice(4, 8)}`;
  }
  return cleaned;
}

/**
 * Genera un código corto legible de acceso por grupo con formato G-XXXX-XXXX.
 * Aísla el portal unificado a un único grupo y convocatoria.
 */
export function generateGroupAccessCode() {
  return `G-${generatePublicCode()}`;
}

/**
 * Normaliza un código de acceso de grupo (formato G-XXXX-XXXX).
 */
export function normalizeGroupAccessCode(rawCode) {
  if (typeof rawCode !== 'string') return '';
  const cleaned = rawCode.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (cleaned.startsWith('G') && cleaned.length === 9) {
    return `G-${cleaned.slice(1, 5)}-${cleaned.slice(5, 9)}`;
  }
  return cleaned;
}

/**
 * Comprueba si el texto tiene formato válido de código de grupo (G-XXXX-XXXX).
 */
export function isGroupAccessCodeFormat(rawCode) {
  const normalized = normalizeGroupAccessCode(rawCode);
  return /^G-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(normalized);
}

/**
 * Calcula un identificador HMAC-SHA256 truncado para limitar peticiones por IP
 * sin persistir nunca la dirección IP en claro en Firestore (minimización RGPD).
 */
export function computeRateLimitKeyHash(pepper, scope, rawIp) {
  const cleanScope = String(scope || 'default').trim().toLowerCase();
  const cleanIp = String(rawIp || 'unknown').trim().toLowerCase();
  const key = String(pepper || '').trim();
  if (!key) {
    throw new Error('Falta pepper para calcular el identificador de rate limit.');
  }
  return crypto
    .createHmac('sha256', key)
    .update(`rl:${cleanScope}:${cleanIp}`)
    .digest('hex')
    .slice(0, 32);
}

/**
 * Evalúa una ventana fija de rate limiting.
 */
export function evaluateRateLimitWindow(prevRecord, { nowMs, windowMs, maxHits }) {
  const hasActiveWindow =
    prevRecord &&
    typeof prevRecord.windowStartMs === 'number' &&
    typeof prevRecord.count === 'number' &&
    nowMs - prevRecord.windowStartMs < windowMs;

  if (!hasActiveWindow) {
    return {
      allowed: true,
      count: 1,
      windowStartMs: nowMs,
      retryAfterSec: 0
    };
  }

  if (prevRecord.count >= maxHits) {
    const remainingMs = Math.max(1000, prevRecord.windowStartMs + windowMs - nowMs);
    return {
      allowed: false,
      count: prevRecord.count,
      windowStartMs: prevRecord.windowStartMs,
      retryAfterSec: Math.ceil(remainingMs / 1000)
    };
  }

  return {
    allowed: true,
    count: prevRecord.count + 1,
    windowStartMs: prevRecord.windowStartMs,
    retryAfterSec: 0
  };
}

/**
 * Genera el secreto efímero de campaña/instancia (solo reside en servidor).
 */
export function generateCampaignSecret() {
  return {
    salt: crypto.randomBytes(32).toString('hex'),
    campaignGroupId: crypto.randomUUID(),
    publicCode: generatePublicCode()
  };
}

/**
 * Calcula HMAC-SHA256(salDeCampaña, emailNormalizado + ":" + idGrupoCampaña).
 * Devuelve 64 caracteres hexadecimales irreversibles sin la sal de servidor.
 */
export function computeSurveyEmailHash(salt, campaignGroupId, normalizedEmail) {
  if (!salt || !campaignGroupId || !normalizedEmail) {
    throw new Error('Parámetros criptográficos incompletos para calcular el hash.');
  }
  const cleanEmail = String(normalizedEmail).trim().toLowerCase();
  return crypto
    .createHmac('sha256', String(salt))
    .update(`${cleanEmail}:${String(campaignGroupId)}`)
    .digest('hex');
}

/**
 * Genera una sal aleatoria de 256 bits (64 hex) para un grupo académico anual.
 */
export function generateGroupSalt() {
  return crypto.randomBytes(32).toString('hex');
}

/**
 * Capa 1 (Censo anual por grupo):
 * Calcula H_grupo = HMAC-SHA256(groupSalt + ":" + pepper, emailNormalizado).
 */
export function computeGroupStudentHash(groupSalt, pepper, normalizedEmail) {
  if (!groupSalt || !pepper || !normalizedEmail) {
    throw new Error('Parámetros incompletos para calcular el hash de grupo.');
  }
  const cleanEmail = String(normalizedEmail).trim().toLowerCase();
  return crypto
    .createHmac('sha256', `${String(groupSalt)}:${String(pepper)}`)
    .update(cleanEmail)
    .digest('hex');
}

/**
 * Capa 2 (Encuesta efímera por impartición + campaña):
 * Encadena H_voto = HMAC-SHA256(salInstancia, H_grupo + ":" + campaignGroupId).
 * Al cerrar la encuesta se destruyen salInstancia y los H_voto.
 */
export function computeChainedVoteHash(instanceSalt, campaignGroupId, groupHash) {
  if (!instanceSalt || !campaignGroupId || !groupHash) {
    throw new Error('Parámetros incompletos para calcular el hash encadenado de votación.');
  }
  return crypto
    .createHmac('sha256', String(instanceSalt))
    .update(`${String(groupHash)}:${String(campaignGroupId)}`)
    .digest('hex');
}

/**
 * Calcula el conjunto efectivo de hashes de una impartición heredando del grupo:
 * (groupHashes \ excludedHashes) ∪ extraHashes
 */
export function computeEffectiveRosterHashes(
  groupHashes = [],
  excludedHashes = [],
  extraHashes = []
) {
  const excludedSet = new Set(Array.isArray(excludedHashes) ? excludedHashes : []);
  const effective = new Set();

  for (const h of Array.isArray(groupHashes) ? groupHashes : []) {
    if (h && !excludedSet.has(h)) {
      effective.add(h);
    }
  }
  for (const h of Array.isArray(extraHashes) ? extraHashes : []) {
    if (h) {
      effective.add(h);
    }
  }
  return Array.from(effective);
}

/**
 * Compara una lista nueva de hashes frente a un conjunto actual para informar
 * con precisión sin revelar identidades.
 */
export function diffRosterHashes(currentHashes = [], incomingHashes = []) {
  const currentSet = new Set(Array.isArray(currentHashes) ? currentHashes : []);
  const incomingSet = new Set(Array.isArray(incomingHashes) ? incomingHashes : []);

  let alreadyPresentCount = 0;
  let newCount = 0;
  for (const h of incomingSet) {
    if (currentSet.has(h)) alreadyPresentCount += 1;
    else newCount += 1;
  }

  let existingNotInIncomingCount = 0;
  for (const h of currentSet) {
    if (!incomingSet.has(h)) existingNotInIncomingCount += 1;
  }

  return {
    alreadyPresentCount,
    newCount,
    existingNotInIncomingCount,
    incomingTotal: incomingSet.size,
    currentTotal: currentSet.size
  };
}

/**
 * Valida las respuestas numéricas y comentarios abiertos frente a la plantilla.
 */
export function validateSurveyPayload(ratingsInput, openAnswersInput, template) {
  const scaleMin = Number(template?.scaleMin ?? 1);
  const scaleMax = Number(template?.scaleMax ?? 6);
  const sections = Array.isArray(template?.sections) ? template.sections : [];
  const openQuestions = Array.isArray(template?.openQuestions) ? template.openQuestions : [];

  const ratings = ratingsInput && typeof ratingsInput === 'object' ? ratingsInput : {};
  const cleanRatings = {};
  const missingIds = [];

  for (const sec of sections) {
    for (const q of sec.questions || []) {
      const rawVal = ratings[q.id];
      if (rawVal === undefined || rawVal === null || rawVal === '') {
        if (q.required !== false) {
          missingIds.push(q.id);
        }
        continue;
      }

      const numVal = Number(rawVal);
      if (!Number.isInteger(numVal) || numVal < scaleMin || numVal > scaleMax) {
        return {
          valid: false,
          error: `Valor fuera de rango en la pregunta "${q.shortLabel || q.id}".`,
          missingIds: [q.id]
        };
      }
      cleanRatings[q.id] = numVal;
    }
  }

  if (missingIds.length > 0) {
    return {
      valid: false,
      error: `Faltan ${missingIds.length} preguntas obligatorias por responder.`,
      missingIds
    };
  }

  const openInput = openAnswersInput && typeof openAnswersInput === 'object' ? openAnswersInput : {};
  const cleanOpenAnswers = {};
  let hasOpenAnswers = false;

  for (const oq of openQuestions) {
    const rawText = openInput[oq.id];
    if (typeof rawText === 'string') {
      const trimmed = rawText.trim().slice(0, MAX_OPEN_ANSWER_LENGTH);
      if (trimmed.length > 0) {
        cleanOpenAnswers[oq.id] = trimmed;
        hasOpenAnswers = true;
      }
    }
  }

  return {
    valid: true,
    error: null,
    cleanRatings,
    cleanOpenAnswers,
    hasOpenAnswers
  };
}
