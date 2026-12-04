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
