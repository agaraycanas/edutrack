import crypto from 'node:crypto';
import { Buffer } from 'node:buffer';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { setGlobalOptions } from 'firebase-functions/v2';
import { defineSecret } from 'firebase-functions/params';
import admin from 'firebase-admin';
import {
  DEFAULT_EXPIRATION_DAYS,
  normalizeStudentEmail,
  normalizeEmailBatch,
  normalizePublicCode,
  generateGroupAccessCode,
  normalizeGroupAccessCode,
  computeRateLimitKeyHash,
  evaluateRateLimitWindow,
  generateCampaignSecret,
  generateGroupSalt,
  computeSurveyEmailHash,
  computeGroupStudentHash,
  computeChainedVoteHash,
  computeEffectiveRosterHashes,
  diffRosterHashes,
  validateSurveyPayload
} from './surveyCrypto.js';
import {
  createCloudEducaStorage,
  buildGroupRosterPath,
  buildImparticionRosterPath,
  buildAcademicYearDirPath,
  buildTeacherHistoryPath
} from './cloudEducaStorage.js';

if (!admin.apps.length) {
  admin.initializeApp();
}

const db = admin.firestore();
const { FieldValue, Timestamp } = admin.firestore;

// Todas las funciones corren exclusivamente en Madrid (europe-southwest1)
setGlobalOptions({
  region: 'europe-southwest1',
  maxInstances: 10
});

// Secretos del censo anual cifrado/hasheado en Cloud EducaMadrid (Secret Manager)
const CLOUD_EDUCA_WEBDAV_TOKEN = defineSecret('CLOUD_EDUCA_WEBDAV_TOKEN');
const CLOUD_EDUCA_WEBDAV_PASSWORD = defineSecret('CLOUD_EDUCA_WEBDAV_PASSWORD');
const CENSO_HMAC_PEPPER = defineSecret('CENSO_HMAC_PEPPER');
const CENSO_AES_KEY = defineSecret('CENSO_AES_KEY');

const ROSTER_SECRETS = [
  CLOUD_EDUCA_WEBDAV_TOKEN,
  CLOUD_EDUCA_WEBDAV_PASSWORD,
  CENSO_HMAC_PEPPER,
  CENSO_AES_KEY
];
const PEPPER_SECRETS = [CENSO_HMAC_PEPPER];

function getCloudRosterStorage() {
  return createCloudEducaStorage({
    token: CLOUD_EDUCA_WEBDAV_TOKEN.value(),
    password: CLOUD_EDUCA_WEBDAV_PASSWORD.value(),
    aesKeyHex: CENSO_AES_KEY.value()
  });
}

function getHmacPepper() {
  const p = CENSO_HMAC_PEPPER.value().trim();
  if (!p) {
    throw new HttpsError('failed-precondition', 'Falta el secreto CENSO_HMAC_PEPPER en servidor.');
  }
  return p;
}

function getCallerDisplayName(caller) {
  const full = `${caller?.data?.nombre || ''} ${caller?.data?.apellidos || ''}`.trim();
  return full || caller?.data?.email || 'Docente';
}

const LOWERCASE_PARTICLES_SERVER = new Set([
  'de', 'del', 'la', 'las', 'los', 'y', 'e', 'i',
  'da', 'do', 'dos', 'das', 'van', 'von'
]);

const SPANISH_ACCENT_MAP_SERVER = {
  sanchez: 'Sánchez',
  saenz: 'Sáenz',
  perez: 'Pérez',
  victor: 'Víctor',
  maria: 'María',
  jose: 'José',
  jesus: 'Jesús',
  lopez: 'López',
  martinez: 'Martínez',
  garcia: 'García',
  gonzalez: 'González',
  rodriguez: 'Rodríguez',
  fernandez: 'Fernández',
  hernandez: 'Hernández',
  gomez: 'Gómez',
  jimenez: 'Jiménez',
  diaz: 'Díaz',
  alvarez: 'Álvarez',
  gutierrez: 'Gutiérrez',
  ramirez: 'Ramírez',
  vazquez: 'Vázquez',
  suarez: 'Suárez',
  dominguez: 'Domínguez',
  benitez: 'Benítez',
  marquez: 'Márquez',
  mendez: 'Méndez',
  nunez: 'Núñez',
  ibanez: 'Ibáñez',
  martin: 'Martín',
  marin: 'Marín',
  cortes: 'Cortés',
  leon: 'León',
  ramon: 'Ramón',
  tomas: 'Tomás',
  andres: 'Andrés',
  alvaro: 'Álvaro',
  oscar: 'Óscar',
  angel: 'Ángel',
  angela: 'Ángela',
  ines: 'Inés',
  belen: 'Belén',
  ruben: 'Rubén',
  raul: 'Raúl',
  hector: 'Héctor',
  cesar: 'César',
  felix: 'Félix',
  ivan: 'Iván',
  julian: 'Julián',
  adrian: 'Adrián',
  sebastian: 'Sebastián',
  nicolas: 'Nicolás',
  joaquin: 'Joaquín',
  agustin: 'Agustín',
  german: 'Germán',
  sofia: 'Sofía',
  lucia: 'Lucía',
  rocio: 'Rocío',
  monica: 'Mónica',
  veronica: 'Verónica',
  fatima: 'Fátima',
  barbara: 'Bárbara',
  matias: 'Matías',
  elias: 'Elías',
  catala: 'Catalá',
  boigues: 'Boígues',
  fontan: 'Fontán'
};

function normalizePersonNameServer(raw, { isSurname = false } = {}) {
  if (!raw || typeof raw !== 'string') return '';
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  if (!cleaned) return '';

  return cleaned
    .split(' ')
    .map((word, index) => {
      const lowerWord = word.toLocaleLowerCase('es-ES');
      if (LOWERCASE_PARTICLES_SERVER.has(lowerWord) && (isSurname || index > 0)) {
        return lowerWord;
      }
      if (/^m\.?ª$/i.test(word)) {
        return word.includes('.') ? 'M.ª' : 'Mª';
      }
      return word
        .split(/([-.'’])/)
        .map((part) => {
          if (!part || /^[-.'’]$/.test(part)) return part;
          if (/^mª$/i.test(part)) return 'Mª';
          const lower = part.toLocaleLowerCase('es-ES');
          if (SPANISH_ACCENT_MAP_SERVER[lower]) {
            return SPANISH_ACCENT_MAP_SERVER[lower];
          }
          return part.charAt(0).toLocaleUpperCase('es-ES') + lower.slice(1);
        })
        .join('');
    })
    .join(' ');
}

function computeInstanceEmailHash(secretData, cleanEmail) {
  if (secretData?.hashMode === 'chained_v2') {
    if (!secretData.groupSalt) {
      throw new HttpsError('failed-precondition', 'Falta la sal de grupo en el secreto de la encuesta.');
    }
    const groupHash = computeGroupStudentHash(secretData.groupSalt, getHmacPepper(), cleanEmail);
    return computeChainedVoteHash(secretData.salt, secretData.campaignGroupId, groupHash);
  }
  return computeSurveyEmailHash(secretData.salt, secretData.campaignGroupId, cleanEmail);
}

const MANAGER_ROLES = new Set(['jefe_departamento', 'jefe_estudios', 'superadmin']);
const ADMIN_ROLES = new Set(['jefe_estudios', 'superadmin']);
const MAX_EMAILS_PER_INSTANCE = 500;

// Fallback estructural de la plantilla estándar para validación en servidor
const FALLBACK_TEMPLATE = {
  id: 'estandar_calidad_docente',
  scaleMin: 1,
  scaleMax: 6,
  sections: [
    { id: 'curso', questions: [{ id: 'ex', required: true }, { id: 'prof', required: true }] },
    {
      id: 'materia',
      questions: [
        { id: 'dur', required: true },
        { id: 'teo', required: true },
        { id: 'prac', required: true },
        { id: 'eva', required: true },
        { id: 'aula', required: true }
      ]
    },
    {
      id: 'profes',
      questions: [
        { id: 'dom', required: true },
        { id: 'exp', required: true },
        { id: 'rdud', required: true },
        { id: 'mot', required: true }
      ]
    },
    { id: 'alu', questions: [{ id: 'est', required: true }, { id: 'asis', required: true }] }
  ],
  openQuestions: [
    { id: 'mejoras_materiales', required: false },
    { id: 'mejoras_profesor', required: false },
    { id: 'otras_mejoras', required: false }
  ]
};

// ============================================================================
// HELPERS DE AUTORIZACIÓN Y LIMPIEZA EN LOTES
// ============================================================================

async function getCallerProfile(request) {
  if (!request.auth?.uid) {
    throw new HttpsError('unauthenticated', 'Debes iniciar sesión para realizar esta operación.');
  }
  const uid = request.auth.uid;
  const snap = await db.collection('usuarios').doc(uid).get();
  if (!snap.exists) {
    throw new HttpsError('permission-denied', 'No se encontró perfil docente activo.');
  }
  const data = snap.data() || {};
  const activeRoles = (Array.isArray(data.roles) ? data.roles : []).filter(
    (r) => r && r.estado === 'activo'
  );
  if (activeRoles.length === 0) {
    throw new HttpsError('permission-denied', 'Tu cuenta no tiene roles activos.');
  }
  return { uid, data, activeRoles };
}

function isManagerForScope(activeRoles, iesId, departamento = '') {
  return activeRoles.some((r) => {
    if (!MANAGER_ROLES.has(r.rol)) return false;
    if (r.rol === 'superadmin') return true;
    if (iesId && r.iesId && r.iesId !== iesId) return false;
    if (ADMIN_ROLES.has(r.rol)) return true;
    // jefe_departamento: mismo IES y (si hay departamento) mismo departamento
    if (r.rol === 'jefe_departamento') {
      if (departamento && r.departamento && r.departamento !== departamento) return false;
      return true;
    }
    return false;
  });
}

async function assertCanManageInstance(request, instanciaId) {
  if (!instanciaId || typeof instanciaId !== 'string') {
    throw new HttpsError('invalid-argument', 'Falta el identificador de la encuesta.');
  }
  const caller = await getCallerProfile(request);
  const instRef = db.collection('encuesta_instancias').doc(instanciaId);
  const instSnap = await instRef.get();
  if (!instSnap.exists) {
    throw new HttpsError('not-found', 'La encuesta indicada no existe.');
  }
  const inst = instSnap.data();

  const isOwnerTeacher = inst.profesorId && inst.profesorId === caller.uid;
  const isMgr = isManagerForScope(caller.activeRoles, inst.iesId, inst.departamento);

  if (!isOwnerTeacher && !isMgr) {
    throw new HttpsError(
      'permission-denied',
      'Solo el profesor del módulo o un responsable del departamento puede gestionar esta encuesta.'
    );
  }

  return { caller, instRef, inst, isManager: isMgr };
}

async function assertCanManageCampaign(request, campanaId) {
  if (!campanaId || typeof campanaId !== 'string') {
    throw new HttpsError('invalid-argument', 'Falta el identificador de la convocatoria.');
  }
  const caller = await getCallerProfile(request);
  const campRef = db.collection('encuesta_campanas').doc(campanaId);
  const campSnap = await campRef.get();
  if (!campSnap.exists) {
    throw new HttpsError('not-found', 'La convocatoria indicada no existe.');
  }
  const camp = campSnap.data();

  if (!isManagerForScope(caller.activeRoles, camp.iesId, camp.departamento)) {
    throw new HttpsError(
      'permission-denied',
      'Solo el Jefe de Departamento o Dirección puede gestionar toda la convocatoria.'
    );
  }

  return { caller, campRef, camp };
}

async function deleteDocRefsInBatches(refs) {
  for (let i = 0; i < refs.length; i += 400) {
    const batch = db.batch();
    refs.slice(i, i + 400).forEach((ref) => batch.delete(ref));
    await batch.commit();
  }
}

async function deleteQueryInBatches(queryRef) {
  const snap = await queryRef.get();
  if (snap.empty) return 0;
  await deleteDocRefsInBatches(snap.docs.map((d) => d.ref));
  return snap.size;
}

/**
 * Purga completamente la sal efímera y todos los hashes de una instancia.
 */
async function purgeInstanceCryptoArtifacts(instanciaId) {
  const [hashesDeleted, legacyPartDeleted] = await Promise.all([
    deleteQueryInBatches(
      db.collection('encuesta_hashes').where('instanciaId', '==', instanciaId)
    ),
    deleteQueryInBatches(
      db.collection('encuesta_participaciones').where('instanciaId', '==', instanciaId)
    )
  ]);

  const secretRef = db.collection('encuesta_secretos').doc(instanciaId);
  const secretSnap = await secretRef.get();
  if (secretSnap.exists) {
    await secretRef.delete();
  }

  return { hashesDeleted, legacyPartDeleted, secretDeleted: secretSnap.exists };
}

function isInstanceExpired(inst) {
  if (!inst?.expiresAt) return false;
  const expMs =
    typeof inst.expiresAt.toMillis === 'function'
      ? inst.expiresAt.toMillis()
      : new Date(inst.expiresAt).getTime();
  return !Number.isNaN(expMs) && Date.now() > expMs;
}

// ============================================================================
// RATE LIMITING PRIVADO (SIN GUARDAR IP EN CLARO) Y ENLACES DE GRUPO
// ============================================================================

const RATE_LIMIT_CONFIG = {
  // Permite una clase entera (30-35 alumnos tras el mismo NAT del IES) sin bloqueos
  groupLookupBurst: { scope: 'grp_burst', windowMs: 60 * 1000, maxHits: 45 },
  // Frena enumeración de correos inexistentes o ya votados
  groupLookupMiss: { scope: 'grp_miss', windowMs: 2 * 60 * 1000, maxHits: 10 },
  verifyBurst: { scope: 'ver_burst', windowMs: 60 * 1000, maxHits: 45 },
  verifyMiss: { scope: 'ver_miss', windowMs: 2 * 60 * 1000, maxHits: 10 },
  codeLookupMiss: { scope: 'code_miss', windowMs: 5 * 60 * 1000, maxHits: 12 }
};

function extractClientIp(request) {
  const xff = request?.rawRequest?.headers?.['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  const ip = request?.rawRequest?.ip || request?.rawRequest?.socket?.remoteAddress;
  return typeof ip === 'string' && ip.trim() ? ip.trim() : 'unknown';
}

async function checkOrConsumeRateLimit(request, { scope, windowMs, maxHits }, { consume = true } = {}) {
  let keyHash;
  try {
    keyHash = computeRateLimitKeyHash(getHmacPepper(), scope, extractClientIp(request));
  } catch {
    return { allowed: true, retryAfterSec: 0 };
  }

  const ref = db.collection('encuesta_rate_limits').doc(`${scope}__${keyHash}`);
  const nowMs = Date.now();

  if (!consume) {
    const snap = await ref.get();
    if (!snap.exists) return { allowed: true, retryAfterSec: 0 };
    const evalRes = evaluateRateLimitWindow(snap.data(), { nowMs, windowMs, maxHits });
    return { allowed: evalRes.allowed, retryAfterSec: evalRes.retryAfterSec };
  }

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const prev = snap.exists ? snap.data() : null;
    const evalRes = evaluateRateLimitWindow(prev, { nowMs, windowMs, maxHits });
    if (!evalRes.allowed) {
      return { allowed: false, retryAfterSec: evalRes.retryAfterSec };
    }
    const expiresAt = Timestamp.fromMillis(nowMs + Math.max(windowMs * 2, 3600 * 1000));
    tx.set(ref, {
      scope,
      count: evalRes.count,
      windowStartMs: evalRes.windowStartMs,
      expiresAt,
      updatedAt: FieldValue.serverTimestamp()
    });
    return { allowed: true, retryAfterSec: 0 };
  });
}

async function assertRateLimitAllowed(request, config, { consume = true } = {}) {
  const res = await checkOrConsumeRateLimit(request, config, { consume });
  if (!res.allowed) {
    throw new HttpsError(
      'resource-exhausted',
      `Demasiados intentos desde esta conexión. Espera ${Math.max(5, res.retryAfterSec)} segundos e inténtalo de nuevo.`
    );
  }
}

async function recordRateLimitMiss(request, config) {
  try {
    await checkOrConsumeRateLimit(request, config, { consume: true });
  } catch {
    // Nunca fallar el flujo principal por error al registrar un contador de rate limit
  }
}

function buildGroupAccessDocId(campanaId, grupoId) {
  return `${String(campanaId || '').trim()}__${String(grupoId || '').trim()}`;
}

async function ensureGroupAccessCode({
  campanaId,
  grupoId,
  grupoNombre = '',
  iesId = '',
  cursoAcademicoId = '',
  departamento = '',
  campanaTitulo = ''
}) {
  const docId = buildGroupAccessDocId(campanaId, grupoId);
  const ref = db.collection('encuesta_grupo_accesos').doc(docId);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (snap.exists && snap.data()?.groupCode) {
      const existing = snap.data();
      // Actualizar metadatos legibles si han cambiado (p. ej. renombrado de campaña)
      if (
        (campanaTitulo && existing.campanaTitulo !== campanaTitulo) ||
        (grupoNombre && existing.grupoNombre !== grupoNombre)
      ) {
        tx.update(ref, {
          campanaTitulo: campanaTitulo || existing.campanaTitulo || '',
          grupoNombre: grupoNombre || existing.grupoNombre || '',
          updatedAt: FieldValue.serverTimestamp()
        });
      }
      return existing.groupCode;
    }

    const groupCode = generateGroupAccessCode();
    tx.set(ref, {
      campanaId,
      grupoId,
      grupoNombre: grupoNombre || '',
      iesId: iesId || '',
      cursoAcademicoId: cursoAcademicoId || '',
      departamento: departamento || '',
      campanaTitulo: campanaTitulo || '',
      groupCode,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });
    return groupCode;
  });
}

async function cleanupGroupAccessIfNoActiveInstances(campanaId, grupoId) {
  if (!campanaId || !grupoId) return false;
  const instSnap = await db
    .collection('encuesta_instancias')
    .where('campanaId', '==', campanaId)
    .get();

  const hasActiveForGroup = instSnap.docs.some((d) => {
    const data = d.data();
    if (data.grupoId !== grupoId) return false;
    return data.estado === 'abierta' || data.estado === 'pendiente';
  });

  if (!hasActiveForGroup) {
    const ref = db.collection('encuesta_grupo_accesos').doc(buildGroupAccessDocId(campanaId, grupoId));
    const snap = await ref.get();
    if (snap.exists) {
      await ref.delete();
      return true;
    }
  }
  return false;
}

async function syncCampaignStatusAfterInstanceClose(campanaId) {
  if (!campanaId) return;
  const instSnap = await db
    .collection('encuesta_instancias')
    .where('campanaId', '==', campanaId)
    .get();
  if (instSnap.empty) return;
  const anyOpenOrPending = instSnap.docs.some((d) => {
    const st = d.data()?.estado;
    return st === 'abierta' || st === 'pendiente';
  });
  if (!anyOpenOrPending) {
    await db.collection('encuesta_campanas').doc(campanaId).update({
      estado: 'cerrada',
      closedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });
  }
}

async function writeWhitelistHashes({
  instanciaId,
  campanaId,
  iesId,
  validEmails = null,
  groupHashes = null,
  groupSalt = null,
  expirationDays
}) {
  // Asegurar limpieza previa de secretos/hashes residuales
  await purgeInstanceCryptoArtifacts(instanciaId);

  const { salt, campaignGroupId, publicCode } = generateCampaignSecret();
  const days = Math.min(30, Math.max(1, Number(expirationDays) || DEFAULT_EXPIRATION_DAYS));
  const expiresAt = Timestamp.fromDate(new Date(Date.now() + days * 24 * 60 * 60 * 1000));
  const isChained = Array.isArray(groupHashes) && Boolean(groupSalt);

  // 1. Guardar secreto efímero SOLO en colección inaccesible desde cliente
  const secretDoc = {
    instanciaId,
    campanaId: campanaId || '',
    iesId: iesId || '',
    salt,
    campaignGroupId,
    hashMode: isChained ? 'chained_v2' : 'direct_v1',
    createdAt: FieldValue.serverTimestamp(),
    expiresAt
  };
  if (isChained) {
    secretDoc.groupSalt = groupSalt;
  }
  await db.collection('encuesta_secretos').doc(instanciaId).set(secretDoc);

  // 2. Calcular hashes HMAC-SHA256 en memoria y escribir SOLO { hash, quemado: false }
  const hashDocs = isChained
    ? groupHashes.map((gHash) => {
        const hash = computeChainedVoteHash(salt, campaignGroupId, gHash);
        return {
          ref: db.collection('encuesta_hashes').doc(`${instanciaId}__${hash}`),
          data: {
            instanciaId,
            campanaId: campanaId || '',
            iesId: iesId || '',
            hash,
            quemado: false
          }
        };
      })
    : validEmails.map((email) => {
        const hash = computeSurveyEmailHash(salt, campaignGroupId, email);
        return {
          ref: db.collection('encuesta_hashes').doc(`${instanciaId}__${hash}`),
          data: {
            instanciaId,
            campanaId: campanaId || '',
            iesId: iesId || '',
            hash,
            quemado: false
          }
        };
      });

  for (let i = 0; i < hashDocs.length; i += 400) {
    const batch = db.batch();
    hashDocs.slice(i, i + 400).forEach((item) => batch.set(item.ref, item.data));
    await batch.commit();
  }

  return { publicCode, expiresAt, count: hashDocs.length };
}

async function loadEffectiveRosterForInstance(inst) {
  if (!inst?.cursoAcademicoId || !inst?.grupoId || !inst?.imparticionId) {
    throw new HttpsError(
      'failed-precondition',
      'La instancia no tiene vinculados curso académico, grupo o impartición.'
    );
  }
  const storage = getCloudRosterStorage();
  const groupPath = buildGroupRosterPath(inst.cursoAcademicoId, inst.grupoId);
  const impPath = buildImparticionRosterPath(inst.cursoAcademicoId, inst.imparticionId);

  const [groupRes, impRes] = await Promise.all([
    storage.readEncryptedJson(groupPath),
    storage.readEncryptedJson(impPath)
  ]);

  const groupData = groupRes.exists ? groupRes.data : null;
  const impData = impRes.exists ? impRes.data : null;

  if (!groupData?.groupSalt) {
    throw new HttpsError(
      'failed-precondition',
      'Este grupo aún no tiene censo anual cargado en Cloud EducaMadrid. Cárgalo en Alumnado o abre la encuesta pegando los correos manualmente.'
    );
  }

  const effectiveHashes = computeEffectiveRosterHashes(
    groupData.studentHashes || [],
    impData?.excludedHashes || [],
    impData?.extraHashes || []
  );

  if (effectiveHashes.length === 0) {
    throw new HttpsError(
      'failed-precondition',
      'El censo efectivo de este módulo tiene 0 alumnos. Añade alumnos en Alumnado o pega los correos manualmente.'
    );
  }

  return { groupSalt: groupData.groupSalt, effectiveHashes };
}

// ============================================================================
// 1. GESTIÓN DOCENTE / DEPARTAMENTO (REQUIERE AUTH)
// ============================================================================

/**
 * Abre una encuesta de módulo generando una lista blanca temporal de hashes.
 * Soporta dos modos:
 * - useRoster=true: lee el censo anual cifrado/hasheado desde Cloud EducaMadrid y encadena HMAC con sal efímera.
 * - emails=[...]: carga efímera directa en memoria (sin guardar correos).
 */
export const openSurveyInstance = onCall({ secrets: ROSTER_SECRETS }, async (request) => {
  const { instanciaId, emails = null, useRoster = false, expirationDays } = request.data || {};
  const { instRef, inst } = await assertCanManageInstance(request, instanciaId);

  if (inst.estado === 'abierta' && (inst.respuestasCount || 0) > 0) {
    throw new HttpsError(
      'failed-precondition',
      'Esta encuesta ya está abierta y tiene respuestas. Usa "Rehabilitar" para añadir/reactivar un alumno o "Rehacer" para reiniciarla.'
    );
  }

  let writeResult;
  let invalidCount = 0;
  let duplicateCount = 0;

  if (useRoster) {
    const { groupSalt, effectiveHashes } = await loadEffectiveRosterForInstance(inst);
    writeResult = await writeWhitelistHashes({
      instanciaId,
      campanaId: inst.campanaId,
      iesId: inst.iesId,
      groupHashes: effectiveHashes,
      groupSalt,
      expirationDays
    });
  } else {
    if (!Array.isArray(emails) || emails.length === 0) {
      throw new HttpsError(
        'invalid-argument',
        'Debes usar el censo anual o proporcionar al menos un correo @educa.madrid.org del grupo.'
      );
    }
    if (emails.length > MAX_EMAILS_PER_INSTANCE) {
      throw new HttpsError(
        'invalid-argument',
        `Se superó el máximo permitido de ${MAX_EMAILS_PER_INSTANCE} correos por encuesta.`
      );
    }

    const batchRes = normalizeEmailBatch(emails);
    invalidCount = batchRes.invalidCount;
    duplicateCount = batchRes.duplicateCount;
    if (batchRes.validEmails.length === 0) {
      throw new HttpsError(
        'invalid-argument',
        'No se encontró ningún correo @educa.madrid.org válido en el listado proporcionado.'
      );
    }

    writeResult = await writeWhitelistHashes({
      instanciaId,
      campanaId: inst.campanaId,
      iesId: inst.iesId,
      validEmails: batchRes.validEmails,
      expirationDays
    });
  }

  const { publicCode, expiresAt, count } = writeResult;

  await instRef.update({
    estado: 'abierta',
    publicCode,
    totalAlumnosSnapshot: count,
    openedFromRoster: Boolean(useRoster),
    openedAt: FieldValue.serverTimestamp(),
    expiresAt,
    privacyPurged: false,
    purgedAt: null,
    updatedAt: FieldValue.serverTimestamp()
  });

  if (inst.campanaId) {
    await db.collection('encuesta_campanas').doc(inst.campanaId).update({
      estado: 'abierta',
      updatedAt: FieldValue.serverTimestamp()
    });
  }

  return {
    ok: true,
    instanciaId,
    publicCode,
    count,
    usedRoster: Boolean(useRoster),
    invalidCount,
    duplicateCount,
    expiresAt: expiresAt.toDate().toISOString()
  };
});

async function runWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let nextIdx = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (nextIdx < items.length) {
      const cur = nextIdx;
      nextIdx += 1;
      results[cur] = await worker(items[cur], cur);
    }
  });
  await Promise.all(runners);
  return results;
}

/**
 * Abre automáticamente en lote las instancias pendientes de una convocatoria leyendo
 * el censo anual cifrado en Cloud EducaMadrid (deduplicando lecturas por grupo).
 * Las instancias cuyo grupo aún no tenga censo quedan en 'pendiente' y se devuelven en skippedNoRoster.
 */
export const openCampaignInstancesFromRoster = onCall(
  { secrets: ROSTER_SECRETS, timeoutSeconds: 180, memory: '512MiB' },
  async (request) => {
    const { campanaId, instanciaIds = null, expirationDays } = request.data || {};
    const { campRef, camp } = await assertCanManageCampaign(request, campanaId);

    if (camp.estado === 'cerrada') {
      throw new HttpsError(
        'failed-precondition',
        'Esta convocatoria ya está cerrada y no se pueden abrir nuevas encuestas.'
      );
    }

    const instSnap = await db
      .collection('encuesta_instancias')
      .where('campanaId', '==', campanaId)
      .get();

    const filterSet =
      Array.isArray(instanciaIds) && instanciaIds.length > 0
        ? new Set(instanciaIds.filter((id) => typeof id === 'string' && id.trim()))
        : null;

    const allInstances = instSnap.docs.map((d) => ({ id: d.id, ref: d.ref, ...d.data() }));
    const scopedInstances = filterSet
      ? allInstances.filter((inst) => filterSet.has(inst.id))
      : allInstances;

    let alreadyOpenCount = 0;
    const toOpen = [];

    for (const inst of scopedInstances) {
      if (inst.estado === 'abierta' && !isInstanceExpired(inst)) {
        alreadyOpenCount += 1;
      } else if (inst.estado === 'pendiente') {
        toOpen.push(inst);
      }
    }

    if (toOpen.length === 0) {
      return {
        ok: true,
        campanaId,
        openedCount: 0,
        alreadyOpenCount,
        skippedNoRosterCount: 0,
        skippedNoRoster: []
      };
    }

    const storage = getCloudRosterStorage();
    const days = Math.min(30, Math.max(1, Number(expirationDays) || DEFAULT_EXPIRATION_DAYS));

    // 1. Leer cada archivo de grupo en Cloud EducaMadrid UNA sola vez (concurrencia controlada)
    const uniqueGroupKeys = [];
    const groupKeySet = new Set();
    for (const inst of toOpen) {
      if (!inst.cursoAcademicoId || !inst.grupoId) continue;
      const key = `${inst.cursoAcademicoId}::${inst.grupoId}`;
      if (!groupKeySet.has(key)) {
        groupKeySet.add(key);
        uniqueGroupKeys.push({
          key,
          cursoAcademicoId: inst.cursoAcademicoId,
          grupoId: inst.grupoId
        });
      }
    }

    const groupDataByKey = new Map();
    await runWithConcurrency(uniqueGroupKeys, 5, async ({ key, cursoAcademicoId, grupoId }) => {
      try {
        const res = await storage.readEncryptedJson(buildGroupRosterPath(cursoAcademicoId, grupoId));
        if (res.exists && res.data?.groupSalt) {
          groupDataByKey.set(key, res.data);
        }
      } catch (err) {
        console.error(`Error leyendo censo del grupo ${grupoId} al abrir convocatoria:`, err?.message || err);
      }
    });

    // 2. Leer overrides por impartición en Cloud EducaMadrid (solo para instancias cuyo grupo existe)
    const impCandidates = toOpen.filter(
      (inst) =>
        inst.cursoAcademicoId &&
        inst.grupoId &&
        inst.imparticionId &&
        groupDataByKey.has(`${inst.cursoAcademicoId}::${inst.grupoId}`)
    );

    const impDataById = new Map();
    await runWithConcurrency(impCandidates, 5, async (inst) => {
      try {
        const res = await storage.readEncryptedJson(
          buildImparticionRosterPath(inst.cursoAcademicoId, inst.imparticionId)
        );
        if (res.exists && res.data) {
          impDataById.set(inst.imparticionId, res.data);
        }
      } catch (err) {
        console.error(
          `Error leyendo censo de impartición ${inst.imparticionId} al abrir convocatoria:`,
          err?.message || err
        );
      }
    });

    // 3. Generar hashes encadenados y marcar cada instancia como 'abierta'
    let openedCount = 0;
    const skippedNoRoster = [];

    await runWithConcurrency(toOpen, 6, async (inst) => {
      const gKey = `${inst.cursoAcademicoId || ''}::${inst.grupoId || ''}`;
      const groupData = groupDataByKey.get(gKey);
      const impData = inst.imparticionId ? impDataById.get(inst.imparticionId) : null;

      if (!groupData?.groupSalt) {
        skippedNoRoster.push({
          id: inst.id,
          grupoNombre: inst.grupoNombre || '',
          asignaturaSigla: inst.asignaturaSigla || inst.asignaturaNombre || ''
        });
        return;
      }

      const effectiveHashes = computeEffectiveRosterHashes(
        groupData.studentHashes || [],
        impData?.excludedHashes || [],
        impData?.extraHashes || []
      );

      if (effectiveHashes.length === 0) {
        skippedNoRoster.push({
          id: inst.id,
          grupoNombre: inst.grupoNombre || '',
          asignaturaSigla: inst.asignaturaSigla || inst.asignaturaNombre || ''
        });
        return;
      }

      const { publicCode, expiresAt, count } = await writeWhitelistHashes({
        instanciaId: inst.id,
        campanaId,
        iesId: inst.iesId || camp.iesId || '',
        groupHashes: effectiveHashes,
        groupSalt: groupData.groupSalt,
        expirationDays: days
      });

      await inst.ref.update({
        estado: 'abierta',
        publicCode,
        totalAlumnosSnapshot: count,
        openedFromRoster: true,
        openedAt: FieldValue.serverTimestamp(),
        expiresAt,
        privacyPurged: false,
        purgedAt: null,
        updatedAt: FieldValue.serverTimestamp()
      });

      openedCount += 1;
    });

    if (openedCount > 0 || alreadyOpenCount > 0) {
      await campRef.update({
        estado: 'abierta',
        updatedAt: FieldValue.serverTimestamp()
      });
    }

    return {
      ok: true,
      campanaId,
      openedCount,
      alreadyOpenCount,
      skippedNoRosterCount: skippedNoRoster.length,
      skippedNoRoster
    };
  }
);

/**
 * Rehabilita el voto de un alumno (p. ej. si un compañero quemó su correo)
 * o, si addIfMissing=true, incorpora su hash a la lista blanca abierta.
 */
export const rehabilitateSurveyEmail = onCall({ secrets: PEPPER_SECRETS }, async (request) => {
  const { instanciaId, email, addIfMissing = false } = request.data || {};
  const { instRef, inst } = await assertCanManageInstance(request, instanciaId);

  if (inst.estado !== 'abierta' || isInstanceExpired(inst)) {
    throw new HttpsError(
      'failed-precondition',
      'Solo se puede rehabilitar acceso en una encuesta abierta.'
    );
  }

  const { email: cleanEmail, error } = normalizeStudentEmail(email);
  if (error || !cleanEmail) {
    throw new HttpsError('invalid-argument', error || 'Correo electrónico no válido.');
  }

  const secretSnap = await db.collection('encuesta_secretos').doc(instanciaId).get();
  if (!secretSnap.exists) {
    throw new HttpsError(
      'failed-precondition',
      'La encuesta no dispone de lista blanca criptográfica activa.'
    );
  }
  const secretData = secretSnap.data();
  const hash = computeInstanceEmailHash(secretData, cleanEmail);
  const hashRef = db.collection('encuesta_hashes').doc(`${instanciaId}__${hash}`);
  const hashSnap = await hashRef.get();

  if (!hashSnap.exists) {
    if (!addIfMissing) {
      return {
        ok: false,
        status: 'not_found',
        message:
          'Ese correo no figuraba en el listado cargado al abrir la encuesta. Activa la opción "Añadir si no figuraba" para incluirlo ahora.'
      };
    }

    await hashRef.set({
      instanciaId,
      campanaId: inst.campanaId || '',
      iesId: inst.iesId || '',
      hash,
      quemado: false
    });
    await instRef.update({
      totalAlumnosSnapshot: FieldValue.increment(1),
      updatedAt: FieldValue.serverTimestamp()
    });

    return {
      ok: true,
      status: 'added',
      message: 'Alumno incorporado a la lista blanca temporal (solo hash). Ya puede votar.'
    };
  }

  if (hashSnap.data()?.quemado === false) {
    return {
      ok: true,
      status: 'already_available',
      message: 'Ese correo ya figura como disponible y puede votar en este momento.'
    };
  }

  await hashRef.update({ quemado: false });
  await instRef.update({
    rehabilitationsCount: FieldValue.increment(1),
    updatedAt: FieldValue.serverTimestamp()
  });

  return {
    ok: true,
    status: 'rehabilitated',
    message: 'Acceso rehabilitado correctamente. El alumno ya puede volver a votar.'
  };
});

/**
 * «Rehacer encuesta»: borra todas las respuestas, comentarios y hashes de la instancia.
 * Si useRoster=true o se aporta un nuevo listado de correos, la republica inmediatamente con nueva sal.
 * Si no, la deja en estado 'pendiente' lista para abrir de nuevo.
 */
export const resetSurveyInstance = onCall({ secrets: ROSTER_SECRETS }, async (request) => {
  const { instanciaId, emails = null, useRoster = false, expirationDays } = request.data || {};
  const { instRef, inst } = await assertCanManageInstance(request, instanciaId);

  // 1. Borrar respuestas, comentarios privados y artefactos criptográficos previos
  const [responsesDeleted, commentsDeleted] = await Promise.all([
    deleteQueryInBatches(
      db.collection('encuesta_respuestas').where('instanciaId', '==', instanciaId)
    ),
    deleteQueryInBatches(
      db.collection('encuesta_comentarios_privados').where('instanciaId', '==', instanciaId)
    ),
    purgeInstanceCryptoArtifacts(instanciaId)
  ]);

  // 2. Reapertura inmediata desde censo anual o listado manual
  const shouldReopen = Boolean(useRoster) || (Array.isArray(emails) && emails.length > 0);
  if (shouldReopen) {
    let writeResult;
    let invalidCount = 0;
    let duplicateCount = 0;

    if (useRoster) {
      const { groupSalt, effectiveHashes } = await loadEffectiveRosterForInstance(inst);
      writeResult = await writeWhitelistHashes({
        instanciaId,
        campanaId: inst.campanaId,
        iesId: inst.iesId,
        groupHashes: effectiveHashes,
        groupSalt,
        expirationDays
      });
    } else {
      if (emails.length > MAX_EMAILS_PER_INSTANCE) {
        throw new HttpsError(
          'invalid-argument',
          `Se superó el máximo permitido de ${MAX_EMAILS_PER_INSTANCE} correos.`
        );
      }
      const batchRes = normalizeEmailBatch(emails);
      invalidCount = batchRes.invalidCount;
      duplicateCount = batchRes.duplicateCount;
      if (batchRes.validEmails.length === 0) {
        throw new HttpsError(
          'invalid-argument',
          'No se encontró ningún correo @educa.madrid.org válido en el listado proporcionado.'
        );
      }

      writeResult = await writeWhitelistHashes({
        instanciaId,
        campanaId: inst.campanaId,
        iesId: inst.iesId,
        validEmails: batchRes.validEmails,
        expirationDays
      });
    }

    const { publicCode, expiresAt, count } = writeResult;

    await instRef.update({
      estado: 'abierta',
      publicCode,
      totalAlumnosSnapshot: count,
      openedFromRoster: Boolean(useRoster),
      respuestasCount: 0,
      rehacerCount: FieldValue.increment(1),
      openedAt: FieldValue.serverTimestamp(),
      expiresAt,
      closedAt: null,
      privacyPurged: false,
      purgedAt: null,
      updatedAt: FieldValue.serverTimestamp()
    });

    if (inst.campanaId) {
      await db.collection('encuesta_campanas').doc(inst.campanaId).update({
        estado: 'abierta',
        updatedAt: FieldValue.serverTimestamp()
      });
    }

    return {
      ok: true,
      reopened: true,
      usedRoster: Boolean(useRoster),
      publicCode,
      count,
      invalidCount,
      duplicateCount,
      responsesDeleted,
      commentsDeleted
    };
  }

  // Sin listado: dejar en 'pendiente' limpia
  await instRef.update({
    estado: 'pendiente',
    publicCode: null,
    totalAlumnosSnapshot: 0,
    respuestasCount: 0,
    rehacerCount: FieldValue.increment(1),
    expiresAt: null,
    closedAt: null,
    privacyPurged: true,
    purgedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp()
  });

  return {
    ok: true,
    reopened: false,
    responsesDeleted,
    commentsDeleted
  };
});

/**
 * Cierra una instancia de encuesta y purga definitivamente su sal y todos sus hashes.
 */
export const closeAndPurgeSurveyInstance = onCall(async (request) => {
  const { instanciaId } = request.data || {};
  const { instRef, inst } = await assertCanManageInstance(request, instanciaId);

  const purgeStats = await purgeInstanceCryptoArtifacts(instanciaId);

  await instRef.update({
    estado: 'cerrada',
    closedAt: FieldValue.serverTimestamp(),
    privacyPurged: true,
    purgedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp()
  });

  const teacherAnon = await applyTeacherCloseAnonymizationIfEnabled(instRef, inst);

  await Promise.all([
    syncCampaignStatusAfterInstanceClose(inst.campanaId),
    cleanupGroupAccessIfNoActiveInstances(inst.campanaId, inst.grupoId)
  ]);

  return {
    ok: true,
    instanciaId,
    ...purgeStats,
    teacherAnonymized: teacherAnon.anonymized
  };
});

/**
 * Cierra y purga TODAS las instancias de una convocatoria (Jefe de Departamento / Dirección).
 */
export const closeAndPurgeCampaign = onCall(async (request) => {
  const { campanaId } = request.data || {};
  const { campRef } = await assertCanManageCampaign(request, campanaId);

  const instSnap = await db
    .collection('encuesta_instancias')
    .where('campanaId', '==', campanaId)
    .get();

  let totalHashesDeleted = 0;
  let totalSecretsDeleted = 0;

  for (const instDoc of instSnap.docs) {
    const stats = await purgeInstanceCryptoArtifacts(instDoc.id);
    totalHashesDeleted += stats.hashesDeleted;
    if (stats.secretDeleted) totalSecretsDeleted += 1;
  }

  for (let i = 0; i < instSnap.docs.length; i += 400) {
    const batch = db.batch();
    instSnap.docs.slice(i, i + 400).forEach((d) => {
      batch.update(d.ref, {
        estado: 'cerrada',
        closedAt: FieldValue.serverTimestamp(),
        privacyPurged: true,
        purgedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp()
      });
    });
    await batch.commit();
  }

  for (const instDoc of instSnap.docs) {
    await applyTeacherCloseAnonymizationIfEnabled(instDoc.ref, instDoc.data());
  }

  await Promise.all([
    campRef.update({
      estado: 'cerrada',
      closedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    }),
    deleteQueryInBatches(
      db.collection('encuesta_grupo_accesos').where('campanaId', '==', campanaId)
    )
  ]);

  return {
    ok: true,
    campanaId,
    instancesClosed: instSnap.size,
    totalHashesDeleted,
    totalSecretsDeleted
  };
});

/**
 * Elimina por completo una convocatoria y todos sus documentos asociados (incluidos secretos y hashes).
 */
export const deleteCampaignSecure = onCall(async (request) => {
  const { campanaId } = request.data || {};
  const { campRef } = await assertCanManageCampaign(request, campanaId);

  await Promise.all([
    deleteQueryInBatches(db.collection('encuesta_instancias').where('campanaId', '==', campanaId)),
    deleteQueryInBatches(db.collection('encuesta_respuestas').where('campanaId', '==', campanaId)),
    deleteQueryInBatches(
      db.collection('encuesta_comentarios_privados').where('campanaId', '==', campanaId)
    ),
    deleteQueryInBatches(db.collection('encuesta_hashes').where('campanaId', '==', campanaId)),
    deleteQueryInBatches(db.collection('encuesta_secretos').where('campanaId', '==', campanaId)),
    deleteQueryInBatches(db.collection('encuesta_grupo_accesos').where('campanaId', '==', campanaId)),
    deleteQueryInBatches(
      db.collection('encuesta_participaciones').where('campanaId', '==', campanaId)
    )
  ]);

  await campRef.delete();
  return { ok: true, campanaId };
});

/**
 * Obtiene o crea el enlace/código QR compartido de un grupo para una convocatoria (Opción B).
 * Accesible para cualquier profesor que imparta al menos un módulo en ese grupo o para Jefatura/Dirección.
 */
export const getOrCreateGroupSurveyLink = onCall(async (request) => {
  const { campanaId, grupoId } = request.data || {};
  if (!campanaId || typeof campanaId !== 'string' || !grupoId || typeof grupoId !== 'string') {
    throw new HttpsError('invalid-argument', 'Faltan campanaId o grupoId.');
  }

  const caller = await getCallerProfile(request);
  const campSnap = await db.collection('encuesta_campanas').doc(campanaId).get();
  if (!campSnap.exists) {
    throw new HttpsError('not-found', 'La convocatoria indicada no existe.');
  }
  const camp = campSnap.data();

  if (camp.estado === 'cerrada') {
    throw new HttpsError(
      'failed-precondition',
      'Esta convocatoria ya está cerrada y no admite nuevos enlaces de acceso.'
    );
  }

  const instSnap = await db
    .collection('encuesta_instancias')
    .where('campanaId', '==', campanaId)
    .get();

  const groupInstances = instSnap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter((inst) => inst.grupoId === grupoId);

  if (groupInstances.length === 0) {
    throw new HttpsError(
      'not-found',
      'No existen encuestas para este grupo en la convocatoria seleccionada.'
    );
  }

  const isMgr = isManagerForScope(caller.activeRoles, camp.iesId, camp.departamento);
  let teachesGroup = groupInstances.some((inst) => inst.profesorId === caller.uid);

  if (!isMgr && !teachesGroup && camp.cursoAcademicoId) {
    const impSnap = await db
      .collection('ies_imparticiones')
      .where('usuarioId', '==', caller.uid)
      .get();
    teachesGroup = impSnap.docs.some((d) => {
      const imp = d.data();
      return imp.cursoAcademicoId === camp.cursoAcademicoId && imp.grupoId === grupoId;
    });
  }

  if (!isMgr && !teachesGroup) {
    throw new HttpsError(
      'permission-denied',
      'Solo el profesorado que imparte clase en este grupo o un responsable puede obtener su enlace QR.'
    );
  }

  const grupoNombre = groupInstances[0]?.grupoNombre || '';
  const groupCode = await ensureGroupAccessCode({
    campanaId,
    grupoId,
    grupoNombre,
    iesId: camp.iesId || groupInstances[0]?.iesId || '',
    cursoAcademicoId: camp.cursoAcademicoId || groupInstances[0]?.cursoAcademicoId || '',
    departamento: camp.departamento || groupInstances[0]?.departamento || '',
    campanaTitulo: camp.titulo || groupInstances[0]?.campanaTitulo || ''
  });

  const openInstances = groupInstances
    .filter((inst) => inst.estado === 'abierta' && !isInstanceExpired(inst))
    .map((inst) => ({
      id: inst.id,
      asignaturaSigla: inst.asignaturaSigla || '',
      asignaturaNombre: inst.asignaturaNombre || '',
      profesorNombre: inst.profesorNombre || ''
    }))
    .sort((a, b) =>
      (a.asignaturaSigla || a.asignaturaNombre).localeCompare(
        b.asignaturaSigla || b.asignaturaNombre,
        'es'
      )
    );

  return {
    ok: true,
    groupCode,
    campanaId,
    campanaTitulo: camp.titulo || groupInstances[0]?.campanaTitulo || '',
    cursoAcademicoLabel: camp.cursoAcademicoLabel || groupInstances[0]?.cursoAcademicoLabel || '',
    grupoId,
    grupoNombre,
    openInstancesCount: openInstances.length,
    totalInstancesCount: groupInstances.length,
    openInstances
  };
});

// ============================================================================
// 2. FLUJO PÚBLICO ANÓNIMO DEL ALUMNADO (SIN FIREBASE AUTH)
// ============================================================================

/**
 * Devuelve únicamente la información pública de una encuesta por instanciaId o código corto.
 * No expone censos, secretos ni hashes.
 */
export const getPublicSurveyInfo = onCall({ secrets: PEPPER_SECRETS }, async (request) => {
  await assertRateLimitAllowed(request, RATE_LIMIT_CONFIG.codeLookupMiss, { consume: false });
  const { instanciaId, publicCode } = request.data || {};

  let instDoc = null;

  if (typeof instanciaId === 'string' && instanciaId.trim()) {
    const snap = await db.collection('encuesta_instancias').doc(instanciaId.trim()).get();
    if (snap.exists) instDoc = snap;
  } else if (typeof publicCode === 'string' && publicCode.trim()) {
    const normalized = normalizePublicCode(publicCode.trim());
    const snap = await db
      .collection('encuesta_instancias')
      .where('publicCode', '==', normalized)
      .limit(1)
      .get();
    if (!snap.empty) instDoc = snap.docs[0];
  }

  if (!instDoc) {
    await recordRateLimitMiss(request, RATE_LIMIT_CONFIG.codeLookupMiss);
    throw new HttpsError(
      'not-found',
      'No se encontró ninguna encuesta con ese enlace o código. Comprueba el código con tu profesor/a.'
    );
  }

  const inst = instDoc.data();
  const expired = isInstanceExpired(inst);

  let template = null;
  if (inst.plantillaId) {
    const tplSnap = await db.collection('encuesta_plantillas').doc(inst.plantillaId).get();
    if (tplSnap.exists) {
      template = { id: tplSnap.id, ...tplSnap.data() };
    }
  }

  return {
    ok: true,
    survey: {
      id: instDoc.id,
      publicCode: inst.publicCode || '',
      campanaTitulo: inst.campanaTitulo || 'Encuesta de Calidad',
      cursoAcademicoLabel: inst.cursoAcademicoLabel || '',
      asignaturaNombre: inst.asignaturaNombre || '',
      asignaturaSigla: inst.asignaturaSigla || '',
      grupoNombre: inst.grupoNombre || '',
      profesorNombre: inst.profesorNombre || '',
      estado: expired && inst.estado === 'abierta' ? 'cerrada' : inst.estado,
      plantillaId: inst.plantillaId || 'estandar_calidad_docente'
    },
    template
  };
});

/**
 * Devuelve únicamente la información pública mínima de un portal de grupo por groupCode (G-XXXX-XXXX).
 * No expone módulos, profesores ni listados antes de comprobar acceso.
 */
export const getPublicGroupInfo = onCall({ secrets: PEPPER_SECRETS }, async (request) => {
  await assertRateLimitAllowed(request, RATE_LIMIT_CONFIG.codeLookupMiss, { consume: false });
  const { groupCode } = request.data || {};

  const normalized = normalizeGroupAccessCode(groupCode);
  if (!normalized) {
    await recordRateLimitMiss(request, RATE_LIMIT_CONFIG.codeLookupMiss);
    throw new HttpsError(
      'not-found',
      'No se encontró ningún enlace de grupo con ese código. Comprueba el código con tu profesor/a.'
    );
  }

  const accessSnap = await db
    .collection('encuesta_grupo_accesos')
    .where('groupCode', '==', normalized)
    .limit(1)
    .get();

  if (accessSnap.empty) {
    await recordRateLimitMiss(request, RATE_LIMIT_CONFIG.codeLookupMiss);
    throw new HttpsError(
      'not-found',
      'No se encontró ningún enlace de grupo activo con ese código.'
    );
  }

  const access = accessSnap.docs[0].data();
  const [campSnap, instSnap] = await Promise.all([
    db.collection('encuesta_campanas').doc(access.campanaId).get(),
    db.collection('encuesta_instancias').where('campanaId', '==', access.campanaId).get()
  ]);

  const camp = campSnap.exists ? campSnap.data() : null;
  const groupInsts = instSnap.docs
    .map((d) => d.data())
    .filter((i) => i.grupoId === access.grupoId);

  const hasNonClosed = groupInsts.some(
    (i) => (i.estado === 'abierta' && !isInstanceExpired(i)) || i.estado === 'pendiente'
  );
  const isClosed = !camp || camp.estado === 'cerrada' || !hasNonClosed;

  return {
    ok: true,
    group: {
      groupCode: access.groupCode,
      campanaTitulo: camp?.titulo || access.campanaTitulo || 'Encuesta de Calidad',
      cursoAcademicoLabel: camp?.cursoAcademicoLabel || '',
      grupoNombre: access.grupoNombre || '',
      estado: isClosed ? 'cerrada' : 'abierta'
    }
  };
});

/**
 * Comprueba en memoria (sin guardar ni loguear el correo) qué encuestas abiertas de ESE grupo
 * tiene pendientes de responder el alumno.
 * Salvaguardas de privacidad aplicadas:
 * 1. Aislamiento estricto a (campanaId, grupoId) del código de grupo.
 * 2. Sin fugas de estado: solo devuelve pendientes (nunca completadas ni distingue no-matriculado de ya-votado).
 * 3. Rate limiting por IP hasheada (burst apto para NAT de aula + límite estricto de fallos/vacíos).
 */
export const getGroupPendingSurveys = onCall({ secrets: PEPPER_SECRETS }, async (request) => {
  await assertRateLimitAllowed(request, RATE_LIMIT_CONFIG.groupLookupBurst, { consume: true });
  await assertRateLimitAllowed(request, RATE_LIMIT_CONFIG.groupLookupMiss, { consume: false });

  const { groupCode, email } = request.data || {};
  const normalizedCode = normalizeGroupAccessCode(groupCode);
  if (!normalizedCode) {
    await recordRateLimitMiss(request, RATE_LIMIT_CONFIG.codeLookupMiss);
    return {
      ok: false,
      reason: 'closed',
      message: 'Este enlace de grupo ya no está activo o ha sido cerrado.'
    };
  }

  const { email: cleanEmail, error } = normalizeStudentEmail(email);
  if (error || !cleanEmail) {
    return { ok: false, reason: 'invalid_email', message: error || 'Correo no válido.' };
  }

  const accessSnap = await db
    .collection('encuesta_grupo_accesos')
    .where('groupCode', '==', normalizedCode)
    .limit(1)
    .get();

  if (accessSnap.empty) {
    await recordRateLimitMiss(request, RATE_LIMIT_CONFIG.codeLookupMiss);
    return {
      ok: false,
      reason: 'closed',
      message: 'Este enlace de grupo ya no está activo o ha sido cerrado.'
    };
  }

  const access = accessSnap.docs[0].data();
  const [campSnap, instSnap] = await Promise.all([
    db.collection('encuesta_campanas').doc(access.campanaId).get(),
    db.collection('encuesta_instancias').where('campanaId', '==', access.campanaId).get()
  ]);

  if (!campSnap.exists || campSnap.data()?.estado === 'cerrada') {
    return {
      ok: false,
      reason: 'closed',
      message: 'Esta convocatoria ya ha sido cerrada.'
    };
  }

  const openGroupInstances = instSnap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter(
      (inst) =>
        inst.grupoId === access.grupoId &&
        inst.estado === 'abierta' &&
        !isInstanceExpired(inst)
    );

  if (openGroupInstances.length === 0) {
    return { ok: true, pendingSurveys: [], templatesById: {} };
  }

  // Leer en paralelo los secretos efímeros de las instancias abiertas de este grupo
  const secretRefs = openGroupInstances.map((inst) =>
    db.collection('encuesta_secretos').doc(inst.id)
  );
  const secretSnaps = await db.getAll(...secretRefs);

  const candidatePairs = [];
  for (let i = 0; i < openGroupInstances.length; i += 1) {
    const inst = openGroupInstances[i];
    const secSnap = secretSnaps[i];
    if (!secSnap.exists) continue;
    try {
      const hash = computeInstanceEmailHash(secSnap.data(), cleanEmail);
      candidatePairs.push({
        inst,
        hashRef: db.collection('encuesta_hashes').doc(`${inst.id}__${hash}`)
      });
    } catch {
      // Ignorar instancias con secreto incompleto sin exponer detalles
    }
  }

  if (candidatePairs.length === 0) {
    return { ok: true, pendingSurveys: [], templatesById: {} };
  }

  const hashSnaps = await db.getAll(...candidatePairs.map((p) => p.hashRef));
  const pendingInstances = [];

  for (let i = 0; i < candidatePairs.length; i += 1) {
    const hSnap = hashSnaps[i];
    if (hSnap.exists && hSnap.data()?.quemado === false) {
      pendingInstances.push(candidatePairs[i].inst);
    }
  }

  // Salvaguarda 1 y 2: si no hay pendientes, registrar intento vacío (anti-enumeración)
  // y devolver respuesta neutra idéntica tanto para no-matriculados como para quien ya votó todo.
  if (pendingInstances.length === 0) {
    await recordRateLimitMiss(request, RATE_LIMIT_CONFIG.groupLookupMiss);
    return { ok: true, pendingSurveys: [], templatesById: {} };
  }

  // Cargar plantillas distintas necesarias en una sola lectura por lotes
  const uniqueTplIds = [
    ...new Set(
      pendingInstances
        .map((inst) => inst.plantillaId)
        .filter((id) => typeof id === 'string' && id.trim())
    )
  ];
  const templatesById = {};
  if (uniqueTplIds.length > 0) {
    const tplSnaps = await db.getAll(
      ...uniqueTplIds.map((id) => db.collection('encuesta_plantillas').doc(id))
    );
    tplSnaps.forEach((snap) => {
      if (snap.exists) {
        templatesById[snap.id] = { id: snap.id, ...snap.data() };
      }
    });
  }

  const pendingSurveys = pendingInstances
    .map((inst) => ({
      id: inst.id,
      campanaTitulo: inst.campanaTitulo || access.campanaTitulo || 'Encuesta de Calidad',
      cursoAcademicoLabel: inst.cursoAcademicoLabel || campSnap.data()?.cursoAcademicoLabel || '',
      asignaturaNombre: inst.asignaturaNombre || '',
      asignaturaSigla: inst.asignaturaSigla || '',
      grupoNombre: inst.grupoNombre || access.grupoNombre || '',
      profesorNombre: inst.profesorNombre || '',
      estado: 'abierta',
      plantillaId: inst.plantillaId || 'estandar_calidad_docente'
    }))
    .sort((a, b) =>
      (a.asignaturaSigla || a.asignaturaNombre).localeCompare(
        b.asignaturaSigla || b.asignaturaNombre,
        'es'
      )
    );

  return {
    ok: true,
    pendingSurveys,
    templatesById
  };
});

/**
 * Comprueba en memoria si el correo introducido pertenece a la lista blanca temporal
 * y no ha votado todavía. Nunca guarda ni loguea el correo.
 */
export const verifySurveyAccess = onCall({ secrets: PEPPER_SECRETS }, async (request) => {
  await assertRateLimitAllowed(request, RATE_LIMIT_CONFIG.verifyBurst, { consume: true });
  await assertRateLimitAllowed(request, RATE_LIMIT_CONFIG.verifyMiss, { consume: false });

  const { instanciaId, email } = request.data || {};
  if (!instanciaId || typeof instanciaId !== 'string') {
    throw new HttpsError('invalid-argument', 'Falta el identificador de la encuesta.');
  }

  const { email: cleanEmail, error } = normalizeStudentEmail(email);
  if (error || !cleanEmail) {
    return { ok: false, reason: 'invalid_email', message: error || 'Correo no válido.' };
  }

  const [instSnap, secretSnap] = await Promise.all([
    db.collection('encuesta_instancias').doc(instanciaId).get(),
    db.collection('encuesta_secretos').doc(instanciaId).get()
  ]);

  if (!instSnap.exists) {
    return { ok: false, reason: 'not_found', message: 'La encuesta indicada no existe.' };
  }

  const inst = instSnap.data();
  if (inst.estado !== 'abierta' || isInstanceExpired(inst) || !secretSnap.exists) {
    return {
      ok: false,
      reason: 'closed',
      message: 'Esta encuesta no está abierta actualmente o ya ha sido cerrada.'
    };
  }

  const secretData = secretSnap.data();
  const hash = computeInstanceEmailHash(secretData, cleanEmail);
  const hashSnap = await db.collection('encuesta_hashes').doc(`${instanciaId}__${hash}`).get();

  if (!hashSnap.exists) {
    await recordRateLimitMiss(request, RATE_LIMIT_CONFIG.verifyMiss);
    return {
      ok: false,
      reason: 'not_in_list',
      message:
        'Tu correo no figura en la lista de este módulo o la encuesta no corresponde a tu grupo. Si crees que es un error, avisa a tu profesor/a.'
    };
  }

  if (hashSnap.data()?.quemado === true) {
    return {
      ok: false,
      reason: 'already_voted',
      message:
        'Ya consta una participación registrada para este correo en esta encuesta. Si no has sido tú, avisa a tu profesor/a para que rehabilite tu acceso.'
    };
  }

  return { ok: true, canVote: true };
});

/**
 * Registra de forma atómica una respuesta 100% anónima y quema el hash en la lista blanca.
 * La respuesta y los comentarios privados no contienen ningún identificador del alumno ni el hash.
 */
export const submitAnonymousSurvey = onCall({ secrets: PEPPER_SECRETS }, async (request) => {
  const { instanciaId, email, ratings, openAnswers } = request.data || {};
  if (!instanciaId || typeof instanciaId !== 'string') {
    throw new HttpsError('invalid-argument', 'Falta el identificador de la encuesta.');
  }

  const { email: cleanEmail, error } = normalizeStudentEmail(email);
  if (error || !cleanEmail) {
    throw new HttpsError('invalid-argument', error || 'Correo electrónico no válido.');
  }

  const instRef = db.collection('encuesta_instancias').doc(instanciaId);
  const secretRef = db.collection('encuesta_secretos').doc(instanciaId);

  const [preInstSnap, preSecretSnap] = await Promise.all([instRef.get(), secretRef.get()]);
  if (!preInstSnap.exists) {
    throw new HttpsError('not-found', 'La encuesta ya no existe.');
  }

  const preInst = preInstSnap.data();
  if (preInst.estado !== 'abierta' || isInstanceExpired(preInst) || !preSecretSnap.exists) {
    throw new HttpsError('failed-precondition', 'Esta encuesta ya ha sido cerrada.');
  }

  // Cargar plantilla para validar los ítems
  let template = FALLBACK_TEMPLATE;
  if (preInst.plantillaId) {
    const tplSnap = await db.collection('encuesta_plantillas').doc(preInst.plantillaId).get();
    if (tplSnap.exists) {
      template = tplSnap.data();
    }
  }

  const validation = validateSurveyPayload(ratings, openAnswers, template);
  if (!validation.valid) {
    throw new HttpsError('invalid-argument', validation.error);
  }

  const secretData = preSecretSnap.data();
  const hash = computeInstanceEmailHash(secretData, cleanEmail);
  const hashRef = db.collection('encuesta_hashes').doc(`${instanciaId}__${hash}`);
  const todayDay = new Date().toISOString().split('T')[0];

  await db.runTransaction(async (tx) => {
    const [instSnap, hashSnap] = await Promise.all([tx.get(instRef), tx.get(hashRef)]);

    if (!instSnap.exists) {
      throw new HttpsError('not-found', 'La encuesta ya no existe.');
    }
    const inst = instSnap.data();
    if (inst.estado !== 'abierta' || isInstanceExpired(inst)) {
      throw new HttpsError('failed-precondition', 'Esta encuesta ya ha sido cerrada.');
    }
    if (!hashSnap.exists) {
      throw new HttpsError(
        'permission-denied',
        'Tu correo no figura en la lista autorizada para esta encuesta.'
      );
    }
    if (hashSnap.data()?.quemado === true) {
      throw new HttpsError(
        'already-exists',
        'Ya consta una participación registrada para este correo en esta encuesta.'
      );
    }

    // 1. Marcar el hash como quemado (sin vínculo a la respuesta)
    tx.update(hashRef, { quemado: true });

    // 2. Guardar respuesta numérica 100% anónima con ID aleatorio independiente
    const respRef = db.collection('encuesta_respuestas').doc();
    tx.set(respRef, {
      iesId: inst.iesId || '',
      cursoAcademicoId: inst.cursoAcademicoId || '',
      departamento: inst.departamento || '',
      campanaId: inst.campanaId || '',
      instanciaId,
      imparticionId: inst.imparticionId || '',
      grupoId: inst.grupoId || '',
      grupoNombre: inst.grupoNombre || '',
      asignaturaSigla: inst.asignaturaSigla || '',
      profesorId: inst.profesorId || '',
      ratings: validation.cleanRatings,
      submittedDay: todayDay
    });

    // 3. Guardar comentarios abiertos en colección separada (privados solo para el profesor)
    if (validation.hasOpenAnswers) {
      const commentRef = db.collection('encuesta_comentarios_privados').doc();
      tx.set(commentRef, {
        iesId: inst.iesId || '',
        cursoAcademicoId: inst.cursoAcademicoId || '',
        campanaId: inst.campanaId || '',
        instanciaId,
        imparticionId: inst.imparticionId || '',
        profesorId: inst.profesorId || '',
        openAnswers: validation.cleanOpenAnswers,
        submittedDay: todayDay
      });
    }

    // 4. Incrementar contador agregado de respuestas
    tx.update(instRef, {
      respuestasCount: FieldValue.increment(1),
      updatedAt: FieldValue.serverTimestamp()
    });
  });

  return { ok: true };
});

// ============================================================================
// 3. PURGA AUTOMÁTICA PROGRAMADA (PRINCIPIO DE LIMITACIÓN DE PLAZO RGPD)
// ============================================================================

/**
 * Cierra y purga automáticamente cualquier encuesta abierta cuya fecha de expiración
 * haya vencido, destruyendo su sal y sus hashes incluso si nadie la cerró manualmente.
 */
export const autoPurgeExpiredSurveys = onSchedule(
  {
    schedule: 'every 24 hours',
    region: 'europe-west1',
    timeZone: 'Europe/Madrid'
  },
  async () => {
  const now = Timestamp.now();
  // Limpiar contadores caducados de rate limiting (minimización de datos)
  await deleteQueryInBatches(
    db.collection('encuesta_rate_limits').where('expiresAt', '<=', now)
  );

  const expiredSnap = await db
    .collection('encuesta_instancias')
    .where('estado', '==', 'abierta')
    .where('expiresAt', '<=', now)
    .get();

  if (expiredSnap.empty) return;

  const affectedCampaigns = new Set();
  const affectedGroups = new Map();

  for (const docSnap of expiredSnap.docs) {
    const inst = docSnap.data();
    await purgeInstanceCryptoArtifacts(docSnap.id);
    await docSnap.ref.update({
      estado: 'cerrada',
      closedAt: FieldValue.serverTimestamp(),
      privacyPurged: true,
      purgedAt: FieldValue.serverTimestamp(),
      autoClosed: true,
      updatedAt: FieldValue.serverTimestamp()
    });
    await applyTeacherCloseAnonymizationIfEnabled(docSnap.ref, inst);
    if (inst.campanaId) affectedCampaigns.add(inst.campanaId);
    if (inst.campanaId && inst.grupoId) {
      affectedGroups.set(`${inst.campanaId}__${inst.grupoId}`, {
        campanaId: inst.campanaId,
        grupoId: inst.grupoId
      });
    }
  }

  for (const campanaId of affectedCampaigns) {
    await syncCampaignStatusAfterInstanceClose(campanaId);
  }

  for (const { campanaId, grupoId } of affectedGroups.values()) {
    await cleanupGroupAccessIfNoActiveInstances(campanaId, grupoId);
  }
});

// ============================================================================
// 4. CENSO ANUAL CIEGO (CIFRADO AES-256-GCM + HASHEADO EN CLOUD EDUCAMADRID)
// ============================================================================

async function assertCanManageGroupRoster(request, grupoId) {
  if (!grupoId || typeof grupoId !== 'string') {
    throw new HttpsError('invalid-argument', 'Falta el identificador del grupo.');
  }
  const caller = await getCallerProfile(request);
  const groupSnap = await db.collection('ies_grupos').doc(grupoId).get();
  if (!groupSnap.exists) {
    throw new HttpsError('not-found', 'El grupo indicado no existe.');
  }
  const group = { id: groupSnap.id, ...groupSnap.data() };
  if (!isManagerForScope(caller.activeRoles, group.iesId, '')) {
    throw new HttpsError(
      'permission-denied',
      'Solo el Jefe de Departamento o Dirección puede gestionar el censo base de un grupo.'
    );
  }
  return { caller, group };
}

async function assertCanManageImparticionRoster(request, imparticionId) {
  if (!imparticionId || typeof imparticionId !== 'string') {
    throw new HttpsError('invalid-argument', 'Falta el identificador de la impartición.');
  }
  const caller = await getCallerProfile(request);
  const impSnap = await db.collection('ies_imparticiones').doc(imparticionId).get();
  if (!impSnap.exists) {
    throw new HttpsError('not-found', 'La impartición indicada no existe.');
  }
  const imp = { id: impSnap.id, ...impSnap.data() };
  const isOwner = imp.usuarioId && imp.usuarioId === caller.uid;
  const isMgr = isManagerForScope(caller.activeRoles, imp.iesId, imp.departamento);
  if (!isOwner && !isMgr) {
    throw new HttpsError(
      'permission-denied',
      'Solo el profesor titular del módulo o un responsable puede gestionar el censo de esta impartición.'
    );
  }
  return { caller, imp, isManager: isMgr };
}

async function ensureGroupRosterDoc(storage, { iesId, cursoAcademicoId, grupoId, grupoNombre, caller }) {
  const groupPath = buildGroupRosterPath(cursoAcademicoId, grupoId);
  const existing = await storage.readEncryptedJson(groupPath);
  if (existing.exists && existing.data?.groupSalt) {
    return existing.data;
  }

  const initRes = await storage.updateEncryptedJson(groupPath, (cur) => {
    if (cur && cur.groupSalt) {
      return { skipWrite: true };
    }
    return {
      nextData: {
        v: 1,
        iesId: iesId || '',
        cursoAcademicoId,
        grupoId,
        grupoNombre: grupoNombre || '',
        groupSalt: generateGroupSalt(),
        studentHashes: [],
        updatedAt: new Date().toISOString(),
        updatedBy: caller.uid,
        updatedByName: getCallerDisplayName(caller)
      }
    };
  });

  return initRes.data;
}

/**
 * Devuelve únicamente contadores y metadatos (CERO correos, CERO hashes)
 * del censo anual almacenado en Cloud EducaMadrid para los grupos e imparticiones
 * visibles por el docente o responsable autenticado.
 */
export const getRosterSummary = onCall({ secrets: ROSTER_SECRETS }, async (request) => {
  const { iesId, cursoAcademicoId, groupIds = [], imparticionIds = [] } = request.data || {};
  if (!iesId || !cursoAcademicoId) {
    throw new HttpsError('invalid-argument', 'Faltan iesId o cursoAcademicoId.');
  }

  const caller = await getCallerProfile(request);
  const hasIesRole = caller.activeRoles.some(
    (r) => r.rol === 'superadmin' || r.iesId === iesId
  );
  if (!hasIesRole) {
    throw new HttpsError('permission-denied', 'No tienes rol activo en este centro.');
  }

  const uniqueGroupIds = [...new Set((Array.isArray(groupIds) ? groupIds : []).filter(Boolean))].slice(0, 100);
  const uniqueImpIds = [...new Set((Array.isArray(imparticionIds) ? imparticionIds : []).filter(Boolean))].slice(0, 200);

  const storage = getCloudRosterStorage();

  // Leer documentos de imparticiones en Firestore para verificar pertenencia a grupoId
  const impDocsMap = {};
  if (uniqueImpIds.length > 0) {
    const impRefs = uniqueImpIds.map((id) => db.collection('ies_imparticiones').doc(id));
    const impSnaps = await db.getAll(...impRefs);
    impSnaps.forEach((snap) => {
      if (!snap.exists) return;
      const d = snap.data();
      if (d.iesId !== iesId || d.cursoAcademicoId !== cursoAcademicoId) return;
      const canSee =
        d.usuarioId === caller.uid ||
        isManagerForScope(caller.activeRoles, d.iesId, d.departamento);
      if (canSee) {
        impDocsMap[snap.id] = { id: snap.id, ...d };
        if (d.grupoId && !uniqueGroupIds.includes(d.grupoId)) {
          uniqueGroupIds.push(d.grupoId);
        }
      }
    });
  }

  // Leer en paralelo desde Cloud EducaMadrid
  const groupDataMap = {};
  await Promise.all(
    uniqueGroupIds.map(async (gId) => {
      try {
        const res = await storage.readEncryptedJson(buildGroupRosterPath(cursoAcademicoId, gId));
        if (res.exists && res.data) {
          groupDataMap[gId] = res.data;
        }
      } catch (err) {
        console.error(`Error leyendo censo del grupo ${gId}:`, err?.message || err);
      }
    })
  );

  const impDataMap = {};
  const allowedImpIds = Object.keys(impDocsMap);
  await Promise.all(
    allowedImpIds.map(async (impId) => {
      try {
        const res = await storage.readEncryptedJson(buildImparticionRosterPath(cursoAcademicoId, impId));
        if (res.exists && res.data) {
          impDataMap[impId] = res.data;
        }
      } catch (err) {
        console.error(`Error leyendo censo de impartición ${impId}:`, err?.message || err);
      }
    })
  );

  const groupsSummary = {};
  uniqueGroupIds.forEach((gId) => {
    const gData = groupDataMap[gId];
    groupsSummary[gId] = {
      count: Array.isArray(gData?.studentHashes) ? gData.studentHashes.length : 0,
      initialized: Boolean(gData?.groupSalt),
      updatedAt: gData?.updatedAt || null,
      updatedByName: gData?.updatedByName || null
    };
  });

  const imparticionesSummary = {};
  allowedImpIds.forEach((impId) => {
    const impMeta = impDocsMap[impId];
    const gData = groupDataMap[impMeta.grupoId] || null;
    const iData = impDataMap[impId] || null;
    const groupHashes = Array.isArray(gData?.studentHashes) ? gData.studentHashes : [];
    const excludedHashes = Array.isArray(iData?.excludedHashes) ? iData.excludedHashes : [];
    const extraHashes = Array.isArray(iData?.extraHashes) ? iData.extraHashes : [];
    const effective = computeEffectiveRosterHashes(groupHashes, excludedHashes, extraHashes);

    imparticionesSummary[impId] = {
      grupoId: impMeta.grupoId,
      groupCount: groupHashes.length,
      excludedCount: excludedHashes.length,
      extraCount: extraHashes.length,
      effectiveCount: effective.length,
      isCustomized: excludedHashes.length > 0 || extraHashes.length > 0,
      updatedAt: iData?.updatedAt || gData?.updatedAt || null,
      updatedByName: iData?.updatedByName || gData?.updatedByName || null
    };
  });

  return {
    ok: true,
    groups: groupsSummary,
    imparticiones: imparticionesSummary
  };
});

/**
 * Caso de Uso 1 — Jefe de Departamento: gestionar censo ciego de un grupo.
 * Acciones: 'replace_list' | 'add_one' | 'remove_one'
 */
export const manageGroupRoster = onCall({ secrets: ROSTER_SECRETS }, async (request) => {
  const { grupoId, action, emails = null, email = null } = request.data || {};
  const { caller, group } = await assertCanManageGroupRoster(request, grupoId);

  if (!group.cursoAcademicoId) {
    throw new HttpsError('failed-precondition', 'El grupo no tiene curso académico asignado.');
  }

  const storage = getCloudRosterStorage();
  const pepper = getHmacPepper();
  const groupPath = buildGroupRosterPath(group.cursoAcademicoId, grupoId);
  const actorName = getCallerDisplayName(caller);

  if (action === 'replace_list') {
    if (!Array.isArray(emails)) {
      throw new HttpsError('invalid-argument', 'Debes proporcionar una lista de correos.');
    }
    if (emails.length > MAX_EMAILS_PER_INSTANCE) {
      throw new HttpsError(
        'invalid-argument',
        `Se superó el máximo permitido de ${MAX_EMAILS_PER_INSTANCE} correos.`
      );
    }

    const { validEmails, invalidCount, duplicateCount } = normalizeEmailBatch(emails);
    if ((action === 'merge_list' || emails.length > 0) && validEmails.length === 0) {
      throw new HttpsError(
        'invalid-argument',
        'No se encontró ningún correo @educa.madrid.org válido en el listado proporcionado.'
      );
    }

    const { result } = await storage.updateEncryptedJson(groupPath, (cur) => {
      const groupSalt = cur?.groupSalt || generateGroupSalt();
      const prevHashes = Array.isArray(cur?.studentHashes) ? cur.studentHashes : [];
      const incomingHashes = validEmails.map((em) =>
        computeGroupStudentHash(groupSalt, pepper, em)
      );
      const diff = diffRosterHashes(prevHashes, incomingHashes);

      return {
        nextData: {
          v: 1,
          iesId: group.iesId || '',
          cursoAcademicoId: group.cursoAcademicoId,
          grupoId,
          grupoNombre: group.nombre || '',
          groupSalt,
          studentHashes: incomingHashes,
          updatedAt: new Date().toISOString(),
          updatedBy: caller.uid,
          updatedByName: actorName
        },
        result: {
          status: 'replaced',
          totalCount: incomingHashes.length,
          previousCount: prevHashes.length,
          keptCount: diff.alreadyPresentCount,
          addedCount: diff.newCount,
          removedCount: diff.existingNotInIncomingCount,
          invalidCount,
          duplicateCount
        }
      };
    });

    return { ok: true, ...result };
  }

  if (action === 'add_one') {
    const { email: cleanEmail, error } = normalizeStudentEmail(email);
    if (error || !cleanEmail) {
      throw new HttpsError('invalid-argument', error || 'Correo no válido.');
    }

    const { result } = await storage.updateEncryptedJson(groupPath, (cur) => {
      const groupSalt = cur?.groupSalt || generateGroupSalt();
      const prevHashes = Array.isArray(cur?.studentHashes) ? cur.studentHashes : [];
      const h = computeGroupStudentHash(groupSalt, pepper, cleanEmail);

      if (prevHashes.includes(h)) {
        return {
          skipWrite: true,
          result: {
            status: 'already_exists',
            totalCount: prevHashes.length,
            message: 'Ese alumno ya estaba registrado en este grupo.'
          }
        };
      }

      const nextHashes = [...prevHashes, h];
      return {
        nextData: {
          v: 1,
          iesId: group.iesId || '',
          cursoAcademicoId: group.cursoAcademicoId,
          grupoId,
          grupoNombre: group.nombre || '',
          groupSalt,
          studentHashes: nextHashes,
          updatedAt: new Date().toISOString(),
          updatedBy: caller.uid,
          updatedByName: actorName
        },
        result: {
          status: 'added',
          totalCount: nextHashes.length,
          message: 'Alumno añadido al censo cifrado del grupo.'
        }
      };
    });

    return { ok: true, ...result };
  }

  if (action === 'remove_one') {
    const { email: cleanEmail, error } = normalizeStudentEmail(email);
    if (error || !cleanEmail) {
      throw new HttpsError('invalid-argument', error || 'Correo no válido.');
    }

    const { result } = await storage.updateEncryptedJson(groupPath, (cur) => {
      if (!cur || !cur.groupSalt || !Array.isArray(cur.studentHashes)) {
        return {
          skipWrite: true,
          result: {
            ok: false,
            status: 'not_found',
            totalCount: 0,
            message: 'Este grupo todavía no tiene alumnos registrados.'
          }
        };
      }

      const h = computeGroupStudentHash(cur.groupSalt, pepper, cleanEmail);
      if (!cur.studentHashes.includes(h)) {
        return {
          skipWrite: true,
          result: {
            ok: false,
            status: 'not_found',
            totalCount: cur.studentHashes.length,
            message: 'Ese correo no figura en el censo de este grupo.'
          }
        };
      }

      const nextHashes = cur.studentHashes.filter((item) => item !== h);
      return {
        nextData: {
          ...cur,
          studentHashes: nextHashes,
          updatedAt: new Date().toISOString(),
          updatedBy: caller.uid,
          updatedByName: actorName
        },
        result: {
          ok: true,
          status: 'removed',
          totalCount: nextHashes.length,
          message: 'Alumno eliminado del censo del grupo.'
        }
      };
    });

    return { ok: result.ok !== false, ...result };
  }

  throw new HttpsError('invalid-argument', `Acción no soportada: "${action}".`);
});

/**
 * Caso de Uso 2 — Profesor: gestionar censo ciego de una impartición con herencia viva del grupo.
 * Acciones: 'add_one' | 'remove_one' | 'merge_list' | 'replace_list' | 'reset_inherit'
 */
export const manageImparticionRoster = onCall({ secrets: ROSTER_SECRETS }, async (request) => {
  const { imparticionId, action, emails = null, email = null } = request.data || {};
  const { caller, imp } = await assertCanManageImparticionRoster(request, imparticionId);

  if (!imp.cursoAcademicoId || !imp.grupoId) {
    throw new HttpsError('failed-precondition', 'La impartición no tiene curso o grupo asignado.');
  }

  const storage = getCloudRosterStorage();
  const pepper = getHmacPepper();
  const impPath = buildImparticionRosterPath(imp.cursoAcademicoId, imparticionId);
  const actorName = getCallerDisplayName(caller);

  const groupData = await ensureGroupRosterDoc(storage, {
    iesId: imp.iesId,
    cursoAcademicoId: imp.cursoAcademicoId,
    grupoId: imp.grupoId,
    grupoNombre: imp.grupoNombre || '',
    caller
  });

  const groupSalt = groupData.groupSalt;
  const groupHashes = Array.isArray(groupData.studentHashes) ? groupData.studentHashes : [];
  const groupSet = new Set(groupHashes);

  if (action === 'reset_inherit') {
    await storage.deletePath(impPath);
    return {
      ok: true,
      status: 'reset_inherit',
      effectiveCount: groupHashes.length,
      message: 'El módulo vuelve a heredar exactamente el listado del grupo.'
    };
  }

  if (action === 'add_one') {
    const { email: cleanEmail, error } = normalizeStudentEmail(email);
    if (error || !cleanEmail) {
      throw new HttpsError('invalid-argument', error || 'Correo no válido.');
    }
    const h = computeGroupStudentHash(groupSalt, pepper, cleanEmail);

    const { result } = await storage.updateEncryptedJson(impPath, (cur) => {
      const excluded = Array.isArray(cur?.excludedHashes) ? cur.excludedHashes : [];
      const extra = Array.isArray(cur?.extraHashes) ? cur.extraHashes : [];
      const effectiveBefore = computeEffectiveRosterHashes(groupHashes, excluded, extra);

      if (effectiveBefore.includes(h)) {
        return {
          skipWrite: true,
          result: {
            status: 'already_exists',
            effectiveCount: effectiveBefore.length,
            message: 'Ese alumno ya estaba incluido en este módulo (heredado del grupo o añadido previamente).'
          }
        };
      }

      let nextExcluded = excluded;
      let nextExtra = extra;
      let status = 'added_extra';
      let message = 'Alumno añadido a este módulo (fuera del grupo base).';

      if (groupSet.has(h) && excluded.includes(h)) {
        nextExcluded = excluded.filter((x) => x !== h);
        status = 'restored';
        message = 'Alumno reactivado en este módulo (pertenece al grupo base).';
      } else if (!groupSet.has(h)) {
        nextExtra = [...extra, h];
      }

      const effectiveAfter = computeEffectiveRosterHashes(groupHashes, nextExcluded, nextExtra);
      return {
        nextData: {
          v: 1,
          iesId: imp.iesId || '',
          cursoAcademicoId: imp.cursoAcademicoId,
          imparticionId,
          grupoId: imp.grupoId,
          excludedHashes: nextExcluded,
          extraHashes: nextExtra,
          updatedAt: new Date().toISOString(),
          updatedBy: caller.uid,
          updatedByName: actorName
        },
        result: {
          status,
          effectiveCount: effectiveAfter.length,
          message
        }
      };
    });

    return { ok: true, ...result };
  }

  if (action === 'remove_one') {
    const { email: cleanEmail, error } = normalizeStudentEmail(email);
    if (error || !cleanEmail) {
      throw new HttpsError('invalid-argument', error || 'Correo no válido.');
    }
    const h = computeGroupStudentHash(groupSalt, pepper, cleanEmail);

    const { result } = await storage.updateEncryptedJson(impPath, (cur) => {
      const excluded = Array.isArray(cur?.excludedHashes) ? cur.excludedHashes : [];
      const extra = Array.isArray(cur?.extraHashes) ? cur.extraHashes : [];
      const effectiveBefore = computeEffectiveRosterHashes(groupHashes, excluded, extra);

      if (!effectiveBefore.includes(h)) {
        return {
          skipWrite: true,
          result: {
            ok: false,
            status: 'not_found',
            effectiveCount: effectiveBefore.length,
            message: 'Ese alumno no figuraba en el censo efectivo de este módulo.'
          }
        };
      }

      const nextExtra = extra.filter((x) => x !== h);
      const nextExcluded =
        groupSet.has(h) && !excluded.includes(h) ? [...excluded, h] : excluded;
      const effectiveAfter = computeEffectiveRosterHashes(groupHashes, nextExcluded, nextExtra);

      return {
        nextData: {
          v: 1,
          iesId: imp.iesId || '',
          cursoAcademicoId: imp.cursoAcademicoId,
          imparticionId,
          grupoId: imp.grupoId,
          excludedHashes: nextExcluded,
          extraHashes: nextExtra,
          updatedAt: new Date().toISOString(),
          updatedBy: caller.uid,
          updatedByName: actorName
        },
        result: {
          ok: true,
          status: 'removed',
          effectiveCount: effectiveAfter.length,
          message: 'Alumno retirado de este módulo (no afectará al grupo ni a otros módulos).'
        }
      };
    });

    return { ok: result.ok !== false, ...result };
  }

  if (action === 'merge_list' || action === 'replace_list') {
    if (!Array.isArray(emails)) {
      throw new HttpsError('invalid-argument', 'Debes proporcionar una lista de correos.');
    }
    if (emails.length > MAX_EMAILS_PER_INSTANCE) {
      throw new HttpsError(
        'invalid-argument',
        `Se superó el máximo permitido de ${MAX_EMAILS_PER_INSTANCE} correos.`
      );
    }

    const { validEmails, invalidCount, duplicateCount } = normalizeEmailBatch(emails);
    if ((action === 'merge_list' || emails.length > 0) && validEmails.length === 0) {
      throw new HttpsError(
        'invalid-argument',
        'No se encontró ningún correo @educa.madrid.org válido en el listado proporcionado.'
      );
    }

    const incomingHashes = validEmails.map((em) =>
      computeGroupStudentHash(groupSalt, pepper, em)
    );
    const incomingSet = new Set(incomingHashes);

    const { result } = await storage.updateEncryptedJson(impPath, (cur) => {
      const excluded = Array.isArray(cur?.excludedHashes) ? cur.excludedHashes : [];
      const extra = Array.isArray(cur?.extraHashes) ? cur.extraHashes : [];
      const effectiveBefore = computeEffectiveRosterHashes(groupHashes, excluded, extra);
      const diff = diffRosterHashes(effectiveBefore, incomingHashes);

      let nextExcluded;
      let nextExtra;

      if (action === 'replace_list') {
        nextExcluded = groupHashes.filter((gh) => !incomingSet.has(gh));
        nextExtra = incomingHashes.filter((ih) => !groupSet.has(ih));
      } else {
        // merge_list: añadir faltantes y reactivar excluidos presentes, manteniendo los ya existentes
        nextExcluded = excluded.filter((eh) => !incomingSet.has(eh));
        const extraSet = new Set(extra);
        for (const ih of incomingHashes) {
          if (!groupSet.has(ih)) {
            extraSet.add(ih);
          }
        }
        nextExtra = Array.from(extraSet);
      }

      const effectiveAfter = computeEffectiveRosterHashes(groupHashes, nextExcluded, nextExtra);
      return {
        nextData: {
          v: 1,
          iesId: imp.iesId || '',
          cursoAcademicoId: imp.cursoAcademicoId,
          imparticionId,
          grupoId: imp.grupoId,
          excludedHashes: nextExcluded,
          extraHashes: nextExtra,
          updatedAt: new Date().toISOString(),
          updatedBy: caller.uid,
          updatedByName: actorName
        },
        result: {
          status: action === 'replace_list' ? 'replaced' : 'merged',
          effectiveCount: effectiveAfter.length,
          previousCount: effectiveBefore.length,
          alreadyPresentCount: diff.alreadyPresentCount,
          addedCount: diff.newCount,
          existingNotInListCount: diff.existingNotInIncomingCount,
          invalidCount,
          duplicateCount
        }
      };
    });

    return { ok: true, ...result };
  }

  throw new HttpsError('invalid-argument', `Acción no soportada: "${action}".`);
});

/**
 * Purga anual (Art. 5.1.e RGPD): elimina por completo el directorio cifrado
 * de un curso académico en Cloud EducaMadrid (grupos, sales de grupo e imparticiones).
 */
export const purgeAcademicYearRoster = onCall({ secrets: ROSTER_SECRETS }, async (request) => {
  const { iesId, cursoAcademicoId } = request.data || {};
  if (!iesId || !cursoAcademicoId) {
    throw new HttpsError('invalid-argument', 'Faltan iesId o cursoAcademicoId.');
  }
  const caller = await getCallerProfile(request);
  if (!isManagerForScope(caller.activeRoles, iesId, '')) {
    throw new HttpsError(
      'permission-denied',
      'Solo el Jefe de Departamento o Dirección puede purgar el censo anual de un curso.'
    );
  }

  const storage = getCloudRosterStorage();
  const res = await storage.deletePath(buildAcademicYearDirPath(cursoAcademicoId));
  return {
    ok: true,
    cursoAcademicoId,
    deleted: res.deleted
  };
});

/**
 * Comprueba en servidor si un correo @educa.madrid.org ya figura como personal docente
 * registrado en `usuarios` antes de disparar un Enlace Mágico de Firebase Auth.
 * Evita que alumnado despistado dispare correos/cuentas en Firebase Auth o llene solicitudes.
 * No consulta el censo de alumnado ni expone ningún dato personal.
 */
export const checkTeacherLoginAccess = onCall(async (request) => {
  const rawEmail = request.data?.email;
  if (typeof rawEmail !== 'string' || !rawEmail.trim()) {
    throw new HttpsError('invalid-argument', 'Introduce un usuario o correo de EducaMadrid.');
  }

  let clean = rawEmail.trim().toLowerCase();
  if (!clean.includes('@')) {
    clean = `${clean}@educa.madrid.org`;
  }
  if (!clean.endsWith('@educa.madrid.org')) {
    throw new HttpsError(
      'invalid-argument',
      'Solo se permiten cuentas oficiales @educa.madrid.org.'
    );
  }

  const snap = await db
    .collection('usuarios')
    .where('email', '==', clean)
    .limit(1)
    .get();

  return {
    ok: true,
    isRegistered: !snap.empty
  };
});

// ============================================================================
// PALABRA DE PASO DE DEPARTAMENTO PARA ALTA DOCENTE (AUTO-ALTA ROL PROFESOR)
// ============================================================================

const normalizeDepartmentPassphrase = (raw) =>
  String(raw || '')
    .trim()
    .toLowerCase();

const hashDepartmentPassphrase = (salt, cleanPassphrase) =>
  crypto.createHmac('sha256', String(salt)).update(cleanPassphrase).digest('hex');

const buildDeptPassphraseDocId = (iesId, departamento) => {
  const safeIes = String(iesId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  const safeDept = String(departamento || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `${safeIes}__${safeDept || 'general'}`;
};

const findActiveDepartmentByPassphrase = async (cleanPassphrase) => {
  if (!cleanPassphrase || cleanPassphrase.length < 6) return null;
  const activeSnap = await db
    .collection('ies_departamento_accesos')
    .where('active', '==', true)
    .get();

  for (const docSnap of activeSnap.docs) {
    const data = docSnap.data();
    if (!data?.salt || !data?.passphraseHash) continue;
    const candidateHex = hashDepartmentPassphrase(data.salt, cleanPassphrase);
    const a = Buffer.from(candidateHex, 'hex');
    const b = Buffer.from(String(data.passphraseHash), 'hex');
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return { id: docSnap.id, ...data };
    }
  }
  return null;
};

const isDepartmentHeadForScope = (activeRoles = [], iesId, departamento) => {
  const targetDept = String(departamento || '').trim().toLowerCase();
  if (!iesId || !targetDept) return false;
  return activeRoles.some(
    (r) =>
      r.rol === 'jefe_departamento' &&
      r.iesId === iesId &&
      String(r.departamento || '').trim().toLowerCase() === targetDept
  );
};

/**
 * Devuelve el estado de la palabra de paso de un departamento (nunca la palabra ni el hash).
 * Solo accesible para el Jefe de Departamento de ese departamento concreto.
 */
export const getDepartmentPassphraseStatus = onCall(async (request) => {
  const { iesId, departamento } = request.data || {};
  if (!iesId || !departamento) {
    throw new HttpsError('invalid-argument', 'Faltan iesId o departamento.');
  }

  const caller = await getCallerProfile(request);
  if (!isDepartmentHeadForScope(caller.activeRoles, iesId, departamento)) {
    throw new HttpsError(
      'permission-denied',
      'Solo el Jefe de Departamento de este departamento puede consultar su palabra de paso.'
    );
  }

  const docId = buildDeptPassphraseDocId(iesId, departamento);
  const snap = await db.collection('ies_departamento_accesos').doc(docId).get();
  if (!snap.exists) {
    return {
      ok: true,
      configured: false,
      active: false,
      updatedAt: null,
      updatedByName: null
    };
  }

  const d = snap.data();
  return {
    ok: true,
    configured: Boolean(d.passphraseHash),
    active: Boolean(d.active && d.passphraseHash),
    updatedAt: d.updatedAt || null,
    updatedByName: d.updatedByName || null
  };
});

/**
 * Crea, modifica, pausa o reactiva la palabra de paso de alta docente de un departamento.
 * Acciones: 'set' | 'toggle' | 'delete'
 */
export const manageDepartmentPassphrase = onCall(async (request) => {
  const { iesId, departamento, action, passphrase, active } = request.data || {};
  if (!iesId || !departamento || !action) {
    throw new HttpsError('invalid-argument', 'Faltan iesId, departamento o action.');
  }

  const caller = await getCallerProfile(request);
  if (!isDepartmentHeadForScope(caller.activeRoles, iesId, departamento)) {
    throw new HttpsError(
      'permission-denied',
      'Solo el Jefe de Departamento de este departamento puede gestionar su palabra de paso.'
    );
  }

  const docId = buildDeptPassphraseDocId(iesId, departamento);
  const docRef = db.collection('ies_departamento_accesos').doc(docId);
  const actorName =
    `${caller.userData?.nombre || ''} ${caller.userData?.apellidos || ''}`.trim() ||
    caller.email ||
    request.auth?.token?.email ||
    caller.uid ||
    'Jefe de Departamento';
  const nowIso = new Date().toISOString();

  if (action === 'set') {
    const clean = normalizeDepartmentPassphrase(passphrase);
    if (clean.length < 6) {
      throw new HttpsError(
        'invalid-argument',
        'La palabra de paso debe tener al menos 6 caracteres.'
      );
    }

    // Evitar colisión exacta con otra palabra activa de otro departamento
    const existingCollision = await findActiveDepartmentByPassphrase(clean);
    if (existingCollision && existingCollision.id !== docId) {
      throw new HttpsError(
        'already-exists',
        'Esa palabra de paso ya está en uso por otro departamento. Elige una más específica (p. ej. añade el curso o siglas).'
      );
    }

    const salt = crypto.randomBytes(32).toString('hex');
    const passphraseHash = hashDepartmentPassphrase(salt, clean);

    const iesSnap = await db.collection('ies').doc(iesId).get();
    const iesNombre = iesSnap.exists ? iesSnap.data()?.nombre || '' : '';

    await docRef.set(
      {
        iesId,
        iesNombre,
        departamento: String(departamento).trim(),
        salt,
        passphraseHash,
        active: true,
        updatedAt: nowIso,
        updatedBy: caller.uid,
        updatedByName: actorName
      },
      { merge: true }
    );

    return {
      ok: true,
      configured: true,
      active: true,
      updatedAt: nowIso,
      updatedByName: actorName
    };
  }

  if (action === 'toggle') {
    const snap = await docRef.get();
    if (!snap.exists || !snap.data()?.passphraseHash) {
      throw new HttpsError(
        'failed-precondition',
        'Primero debes crear una palabra de paso para este departamento.'
      );
    }
    const nextActive = typeof active === 'boolean' ? active : !snap.data().active;
    await docRef.update({
      active: nextActive,
      updatedAt: nowIso,
      updatedBy: caller.uid,
      updatedByName: actorName
    });
    return {
      ok: true,
      configured: true,
      active: nextActive,
      updatedAt: nowIso,
      updatedByName: actorName
    };
  }

  if (action === 'delete') {
    await docRef.delete();
    return {
      ok: true,
      configured: false,
      active: false,
      updatedAt: null,
      updatedByName: null
    };
  }

  throw new HttpsError('invalid-argument', `Acción no soportada: "${action}".`);
});

/**
 * Valida en servidor la palabra de paso del departamento antes de enviar el Enlace Mágico
 * a un profesor nuevo en /login (evita que alumnado dispare correos en Firebase Auth).
 */
export const verifyDepartmentPassphraseForLogin = onCall(async (request) => {
  const { email, passphrase } = request.data || {};
  if (typeof email !== 'string' || !email.trim()) {
    throw new HttpsError('invalid-argument', 'Introduce un correo de EducaMadrid.');
  }

  let cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail.includes('@')) {
    cleanEmail = `${cleanEmail}@educa.madrid.org`;
  }
  if (!cleanEmail.endsWith('@educa.madrid.org')) {
    throw new HttpsError(
      'invalid-argument',
      'Solo se permiten cuentas oficiales @educa.madrid.org.'
    );
  }

  const cleanPass = normalizeDepartmentPassphrase(passphrase);
  if (cleanPass.length < 6) {
    return { ok: true, valid: false };
  }

  const match = await findActiveDepartmentByPassphrase(cleanPass);
  if (!match) {
    return { ok: true, valid: false };
  }

  return {
    ok: true,
    valid: true,
    iesId: match.iesId,
    iesNombre: match.iesNombre || '',
    departamento: match.departamento
  };
});

/**
 * Completa el alta directa de un nuevo profesor validando de nuevo la palabra de paso
 * en servidor. Activa únicamente el rol 'profesor' en el IES y departamento correspondientes
 * (nunca roles privilegiados como jefatura o superadmin).
 */
export const completeTeacherRegistrationWithPassphrase = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Debes iniciar sesión con tu enlace de EducaMadrid.');
  }

  const authEmail = (request.auth.token?.email || '').trim().toLowerCase();
  if (!authEmail.endsWith('@educa.madrid.org')) {
    throw new HttpsError(
      'permission-denied',
      'Solo se permiten cuentas oficiales @educa.madrid.org.'
    );
  }

  const { nombre, apellidos, passphrase } = request.data || {};
  const cleanNombre = normalizePersonNameServer(String(nombre || ''));
  const cleanApellidos = normalizePersonNameServer(String(apellidos || ''), { isSurname: true });
  if (!cleanNombre || !cleanApellidos) {
    throw new HttpsError('invalid-argument', 'Debes indicar tu nombre y apellidos.');
  }

  const cleanPass = normalizeDepartmentPassphrase(passphrase);
  const match = await findActiveDepartmentByPassphrase(cleanPass);
  if (!match) {
    throw new HttpsError(
      'permission-denied',
      'La palabra de paso no es válida o las altas están pausadas. Pídesela a tu Jefe de Departamento.'
    );
  }

  const uid = request.auth.uid;
  const userRef = db.collection('usuarios').doc(uid);
  const existingSnap = await userRef.get();

  const newRole = {
    iesId: match.iesId,
    rol: 'profesor',
    departamento: match.departamento,
    estado: 'activo'
  };

  if (existingSnap.exists) {
    const existing = existingSnap.data() || {};
    const prevRoles = Array.isArray(existing.roles) ? existing.roles : [];
    const alreadyHas = prevRoles.some(
      (r) => r.iesId === match.iesId && r.rol === 'profesor' && r.estado === 'activo'
    );
    const nextRoles = alreadyHas ? prevRoles : [...prevRoles, newRole];
    const prevIes = Array.isArray(existing.iesIds) ? existing.iesIds : [];
    const nextIes = prevIes.includes(match.iesId) ? prevIes : [...prevIes, match.iesId];

    await userRef.set(
      {
        nombre: cleanNombre,
        apellidos: cleanApellidos,
        email: authEmail,
        roles: nextRoles,
        iesIds: nextIes,
        updatedAt: FieldValue.serverTimestamp()
      },
      { merge: true }
    );
  } else {
    await userRef.set({
      nombre: cleanNombre,
      apellidos: cleanApellidos,
      email: authEmail,
      foto: request.auth.token?.picture || null,
      roles: [newRole],
      iesIds: [match.iesId],
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });
  }

  return {
    ok: true,
    iesId: match.iesId,
    iesNombre: match.iesNombre || '',
    departamento: match.departamento,
    rol: 'profesor'
  };
});

// ============================================================================
// 6. PRIVACIDAD DOCENTE, VISIBILIDAD GRANULAR E HISTÓRICO EN CLOUD EDUCAMADRID
// ============================================================================

const TEACHER_VISIBILITY_LEVELS = new Set(['anon_close', 'private', 'dept', 'studies']);
const DEFAULT_TEACHER_VISIBILITY = 'private';
const PRIVACY_NOTICE_VERSION = '2026-12-v1';

function normalizeTeacherVisibilityLevel(raw) {
  const clean = String(raw || '').trim();
  return TEACHER_VISIBILITY_LEVELS.has(clean) ? clean : DEFAULT_TEACHER_VISIBILITY;
}

function canViewerRoleSeeTeacherNominal(viewerRole, visibilityLevel) {
  const level = normalizeTeacherVisibilityLevel(visibilityLevel);
  if (viewerRole === 'jefe_departamento') {
    return level === 'dept' || level === 'studies';
  }
  if (viewerRole === 'jefe_estudios' || viewerRole === 'superadmin') {
    return level === 'studies';
  }
  return false;
}

/**
 * Si el docente de una instancia ha elegido "anon_close", al cerrarse la instancia
 * destruye sus comentarios abiertos y desvincula irreversiblemente su identidad
 * de respuestas e instancia, conservando solo el aporte anónimo a medias agregadas.
 */
async function anonymizeSingleClosedInstance(instRef) {
  const instId = instRef.id;
  const commentsDeleted = await deleteQueryInBatches(
    db.collection('encuesta_comentarios_privados').where('instanciaId', '==', instId)
  );

  const respSnap = await db
    .collection('encuesta_respuestas')
    .where('instanciaId', '==', instId)
    .get();

  for (let i = 0; i < respSnap.docs.length; i += 400) {
    const batch = db.batch();
    respSnap.docs.slice(i, i + 400).forEach((d) => {
      batch.update(d.ref, {
        profesorId: null,
        anonymizedByTeacher: true,
        anonymizedAt: FieldValue.serverTimestamp()
      });
    });
    await batch.commit();
  }

  await instRef.update({
    profesorId: null,
    profesorNombre: null,
    profesorSiglas: null,
    anonymizedByTeacher: true,
    anonymizedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp()
  });

  return { anonymized: true, commentsDeleted, responsesAnonymized: respSnap.size };
}

async function applyTeacherCloseAnonymizationIfEnabled(instRef, instData) {
  const profUid = instData?.profesorId;
  if (!profUid || instData?.anonymizedByTeacher) {
    return { anonymized: false, commentsDeleted: 0, responsesAnonymized: 0 };
  }
  const prefSnap = await db.collection('encuesta_privacidad_docente').doc(profUid).get();
  const level = normalizeTeacherVisibilityLevel(prefSnap.exists ? prefSnap.data()?.visibilityLevel : null);
  if (level !== 'anon_close') {
    return { anonymized: false, commentsDeleted: 0, responsesAnonymized: 0 };
  }
  return anonymizeSingleClosedInstance(instRef);
}

function stripNominalFieldsFromHistoricalRecord(rec = {}) {
  const out = { ...rec };
  delete out.profesorNombre;
  delete out.profesorEmail;
  delete out.profesorUid;
  delete out.profesorSiglas;
  return out;
}

function serializeFirestoreValue(val) {
  if (val === null || val === undefined) return val;
  if (typeof val?.toDate === 'function') {
    return val.toDate().toISOString();
  }
  if (Array.isArray(val)) {
    return val.map(serializeFirestoreValue);
  }
  if (typeof val === 'object') {
    const out = {};
    Object.entries(val).forEach(([k, v]) => {
      out[k] = serializeFirestoreValue(v);
    });
    return out;
  }
  return val;
}

async function loadHistoricalSourceForDepartment(iesId, departamento) {
  const cleanDept = String(departamento || '').trim();
  const storage = getCloudRosterStorage();
  const relPath = buildTeacherHistoryPath(iesId, cleanDept || 'general');

  try {
    const res = await storage.readEncryptedJson(relPath);
    if (res?.exists && Array.isArray(res.data?.records)) {
      return {
        records: res.data.records,
        storageSource: 'cloud_educamadrid',
        relPath,
        updatedAt: res.data.updatedAt || null
      };
    }
  } catch (err) {
    console.warn('No se pudo leer histórico cifrado de Cloud EducaMadrid (se usa fallback):', err?.message || err);
  }

  // Fallback transparente a Firestore mientras no se haya ejecutado la migración a Cloud EducaMadrid
  const q = cleanDept
    ? db
        .collection('encuesta_historicos')
        .where('iesId', '==', iesId)
        .where('departamento', '==', cleanDept)
    : db.collection('encuesta_historicos').where('iesId', '==', iesId);

  const snap = await q.get();
  const records = snap.docs.map((d) => serializeFirestoreValue({ id: d.id, ...d.data() }));
  return {
    records,
    storageSource: 'firestore_legacy',
    relPath,
    updatedAt: null
  };
}

/**
 * Devuelve la configuración de privacidad docente del usuario autenticado.
 */
export const getMySurveyPrivacySettings = onCall(async (request) => {
  const caller = await getCallerProfile(request);
  const prefSnap = await db.collection('encuesta_privacidad_docente').doc(caller.uid).get();
  const data = prefSnap.exists ? prefSnap.data() : {};
  const visibilityLevel = normalizeTeacherVisibilityLevel(data.visibilityLevel);
  const ackVersion = data.privacyNoticeAckVersion || '';

  return {
    visibilityLevel,
    privacyNoticeVersion: PRIVACY_NOTICE_VERSION,
    privacyNoticeAckVersion: ackVersion,
    hasAcknowledgedNotice: ackVersion === PRIVACY_NOTICE_VERSION,
    updatedAt: data.updatedAt ? serializeFirestoreValue(data.updatedAt) : null
  };
});

/**
 * Actualiza la preferencia de visibilidad docente y/o registra el acuse del aviso de privacidad.
 * Si se indica anonymizeClosedNow=true con nivel 'anon_close', anonimiza al instante las instancias
 * ya cerradas del propio docente en el curso indicado (o en todos los cursos cerrados).
 */
export const updateMySurveyPrivacySettings = onCall(async (request) => {
  const caller = await getCallerProfile(request);
  const {
    visibilityLevel,
    acknowledgeNotice = false,
    anonymizeClosedNow = false,
    cursoAcademicoId = ''
  } = request.data || {};

  const prefRef = db.collection('encuesta_privacidad_docente').doc(caller.uid);
  const patch = {
    uid: caller.uid,
    email: String(caller.data?.email || request.auth.token?.email || '').trim().toLowerCase(),
    updatedAt: FieldValue.serverTimestamp()
  };

  let nextLevel = null;
  if (visibilityLevel !== undefined) {
    if (!TEACHER_VISIBILITY_LEVELS.has(String(visibilityLevel))) {
      throw new HttpsError('invalid-argument', 'Nivel de visibilidad no válido.');
    }
    nextLevel = String(visibilityLevel);
    patch.visibilityLevel = nextLevel;
  }

  if (acknowledgeNotice) {
    patch.privacyNoticeAckVersion = PRIVACY_NOTICE_VERSION;
    patch.privacyNoticeAckAt = FieldValue.serverTimestamp();
  }

  await prefRef.set(patch, { merge: true });

  let anonymizedInstances = 0;
  let anonymizedComments = 0;
  if (nextLevel === 'anon_close' && anonymizeClosedNow) {
    let instQuery = db
      .collection('encuesta_instancias')
      .where('profesorId', '==', caller.uid)
      .where('estado', '==', 'cerrada');
    if (cursoAcademicoId && typeof cursoAcademicoId === 'string') {
      instQuery = instQuery.where('cursoAcademicoId', '==', cursoAcademicoId);
    }
    const closedSnap = await instQuery.get();
    for (const d of closedSnap.docs) {
      if (d.data()?.anonymizedByTeacher) continue;
      const res = await anonymizeSingleClosedInstance(d.ref);
      if (res.anonymized) {
        anonymizedInstances += 1;
        anonymizedComments += res.commentsDeleted;
      }
    }
  }

  const fresh = await prefRef.get();
  const freshData = fresh.data() || {};

  return {
    ok: true,
    visibilityLevel: normalizeTeacherVisibilityLevel(freshData.visibilityLevel),
    privacyNoticeVersion: PRIVACY_NOTICE_VERSION,
    privacyNoticeAckVersion: freshData.privacyNoticeAckVersion || '',
    hasAcknowledgedNotice: freshData.privacyNoticeAckVersion === PRIVACY_NOTICE_VERSION,
    anonymizedInstances,
    anonymizedComments
  };
});

/**
 * Devuelve para Jefatura/Dirección el mapa de qué docentes del centro/departamento han autorizado
 * compartir sus resultados nominales con el rol consultante.
 */
export const getDepartmentTeacherVisibilityMap = onCall(async (request) => {
  const caller = await getCallerProfile(request);
  const { iesId, departamento = '', viewerRole = 'jefe_departamento' } = request.data || {};
  if (!iesId || typeof iesId !== 'string') {
    throw new HttpsError('invalid-argument', 'Falta el identificador del centro (iesId).');
  }

  const effectiveRole = ['jefe_departamento', 'jefe_estudios', 'superadmin'].includes(viewerRole)
    ? viewerRole
    : 'jefe_departamento';

  if (!isManagerForScope(caller.activeRoles, iesId, departamento)) {
    throw new HttpsError('permission-denied', 'No tienes permisos de gestión en este ámbito.');
  }

  const [staffSnap, prefsSnap] = await Promise.all([
    db.collection('usuarios').where('iesIds', 'array-contains', iesId).get(),
    db.collection('encuesta_privacidad_docente').get()
  ]);

  const prefByUid = new Map();
  prefsSnap.docs.forEach((d) => {
    prefByUid.set(d.id, normalizeTeacherVisibilityLevel(d.data()?.visibilityLevel));
  });

  const visibilityByUid = {};
  let totalInScope = 0;
  let sharedCount = 0;
  let privateCount = 0;

  staffSnap.docs.forEach((d) => {
    const u = d.data() || {};
    const rolesInIes = (Array.isArray(u.roles) ? u.roles : []).filter(
      (r) => r && r.iesId === iesId && r.estado === 'activo'
    );
    if (rolesInIes.length === 0) return;
    if (departamento) {
      const sameDept = rolesInIes.some(
        (r) => String(r.departamento || '').trim().toLowerCase() === String(departamento).trim().toLowerCase()
      );
      if (!sameDept) return;
    }

    const level = prefByUid.get(d.id) || DEFAULT_TEACHER_VISIBILITY;
    const allowed = canViewerRoleSeeTeacherNominal(effectiveRole, level);
    visibilityByUid[d.id] = { allowed, level };
    totalInScope += 1;
    if (allowed) sharedCount += 1;
    else privateCount += 1;
  });

  return {
    viewerRole: effectiveRole,
    visibilityByUid,
    summary: {
      totalInScope,
      sharedCount,
      privateCount
    }
  };
});

/**
 * Devuelve al profesor autenticado el 100 % de SUS propios registros históricos
 * leyendo desde Cloud EducaMadrid cifrado (con fallback transparente a Firestore si aún no se migró).
 */
export const getMyHistoricalSurveys = onCall({ secrets: ROSTER_SECRETS }, async (request) => {
  const caller = await getCallerProfile(request);
  const { iesId = '', departamento = '' } = request.data || {};
  const myEmail = String(caller.data?.email || request.auth.token?.email || '').trim().toLowerCase();

  // Deducir pares (iesId, departamento) del perfil del profesor si no se pasaron explícitos
  const scopes = new Map();
  if (iesId) {
    const deptFromRoles =
      departamento ||
      caller.activeRoles.find((r) => r.iesId === iesId && r.departamento)?.departamento ||
      '';
    scopes.set(`${iesId}__${deptFromRoles}`, { iesId, departamento: deptFromRoles });
  } else {
    caller.activeRoles.forEach((r) => {
      if (r.iesId) {
        const key = `${r.iesId}__${r.departamento || ''}`;
        scopes.set(key, { iesId: r.iesId, departamento: r.departamento || '' });
      }
    });
  }

  const matchedMap = new Map();
  let storageSource = 'firestore_legacy';

  for (const sc of scopes.values()) {
    const loaded = await loadHistoricalSourceForDepartment(sc.iesId, sc.departamento);
    if (loaded.storageSource === 'cloud_educamadrid') {
      storageSource = 'cloud_educamadrid';
    }
    loaded.records.forEach((rec) => {
      const recEmail = String(rec.profesorEmail || '').trim().toLowerCase();
      const isMine =
        (rec.profesorUid && rec.profesorUid === caller.uid) ||
        (myEmail && recEmail && recEmail === myEmail);
      if (isMine) {
        matchedMap.set(rec.id || `${rec.cursoAcademicoLabel}_${rec.grupoNombre}_${rec.asignaturaSigla}`, rec);
      }
    });
  }

  return {
    records: Array.from(matchedMap.values()),
    storageSource
  };
});

/**
 * Devuelve el histórico departamental filtrado estrictamente en servidor según RGPD:
 * - aggregatedRecords: 100 % sin identidades docentes (para Departamento, Ciclos y Módulos).
 * - sharedTeacherRecords: únicamente docentes ACTIVOS cuya visibilidad autoriza al rol que consulta.
 *   Los ex-docentes y los docentes en modo "Solo yo" nunca salen con nombre/correo.
 */
export const getDepartmentHistoricalSurveys = onCall({ secrets: ROSTER_SECRETS }, async (request) => {
  const caller = await getCallerProfile(request);
  const { iesId, departamento = '', viewerRole = 'jefe_departamento' } = request.data || {};
  if (!iesId || typeof iesId !== 'string') {
    throw new HttpsError('invalid-argument', 'Falta el identificador del centro (iesId).');
  }

  const effectiveRole = ['jefe_departamento', 'jefe_estudios', 'superadmin'].includes(viewerRole)
    ? viewerRole
    : 'jefe_departamento';

  if (!isManagerForScope(caller.activeRoles, iesId, departamento)) {
    throw new HttpsError('permission-denied', 'No tienes permisos de gestión para consultar este histórico.');
  }

  const [loaded, staffSnap, prefsSnap] = await Promise.all([
    loadHistoricalSourceForDepartment(iesId, departamento),
    db.collection('usuarios').where('iesIds', 'array-contains', iesId).get(),
    db.collection('encuesta_privacidad_docente').get()
  ]);

  const activeUsersByUid = new Map();
  const activeUsersByEmail = new Map();
  staffSnap.docs.forEach((d) => {
    const u = { id: d.id, ...d.data() };
    const hasActiveInIes = (Array.isArray(u.roles) ? u.roles : []).some(
      (r) => r && r.iesId === iesId && r.estado === 'activo'
    );
    if (!hasActiveInIes) return;
    activeUsersByUid.set(d.id, u);
    if (u.email) activeUsersByEmail.set(String(u.email).trim().toLowerCase(), u);
  });

  const prefByUid = new Map();
  prefsSnap.docs.forEach((d) => {
    prefByUid.set(d.id, normalizeTeacherVisibilityLevel(d.data()?.visibilityLevel));
  });

  const aggregatedRecords = [];
  const sharedTeacherRecords = [];
  const activeSharedUids = new Set();
  const activeHiddenUids = new Set();
  const exTeacherKeys = new Set();

  loaded.records.forEach((rec) => {
    // 1. Siempre suma a los agregados anónimos de Departamento, Ciclos y Módulos
    aggregatedRecords.push(stripNominalFieldsFromHistoricalRecord(rec));

    // 2. Para la vista nominal Por Profesor: solo docentes ACTIVOS que hayan dado permiso al rol actual
    const recEmail = String(rec.profesorEmail || '').trim().toLowerCase();
    const matchedUser =
      (rec.profesorUid && activeUsersByUid.get(rec.profesorUid)) ||
      (recEmail && activeUsersByEmail.get(recEmail)) ||
      null;

    if (!matchedUser) {
      const exKey = recEmail || String(rec.profesorNombre || '').trim().toLowerCase();
      if (exKey) exTeacherKeys.add(exKey);
      return;
    }

    const level = prefByUid.get(matchedUser.id) || DEFAULT_TEACHER_VISIBILITY;
    if (canViewerRoleSeeTeacherNominal(effectiveRole, level)) {
      activeSharedUids.add(matchedUser.id);
      sharedTeacherRecords.push({
        ...rec,
        profesorUid: matchedUser.id,
        profesorEmail: matchedUser.email ? String(matchedUser.email).trim().toLowerCase() : recEmail || null
      });
    } else {
      activeHiddenUids.add(matchedUser.id);
    }
  });

  return {
    storageSource: loaded.storageSource,
    updatedAt: loaded.updatedAt,
    aggregatedRecords,
    sharedTeacherRecords,
    privacySummary: {
      viewerRole: effectiveRole,
      totalRecords: loaded.records.length,
      sharedActiveTeachersCount: activeSharedUids.size,
      hiddenActiveTeachersCount: activeHiddenUids.size,
      anonymizedExTeachersCount: exTeacherKeys.size
    }
  };
});

/**
 * Migra los registros históricos de Firestore (`encuesta_historicos`) al archivo cifrado
 * AES-256-GCM en Cloud EducaMadrid (`historico_docentes/<iesId>/<dept>.enc.json`),
 * verifica la lectura/descifrado íntegro, asegura agregados anónimos en `encuesta_historicos_modulos`,
 * y opcionalmente purga los registros nominales de `encuesta_historicos` en Firestore.
 */
export const migrateHistoricalSurveysToCloudEduca = onCall({ secrets: ROSTER_SECRETS }, async (request) => {
  const caller = await getCallerProfile(request);
  const { iesId, departamento = '', purgeFirestoreAfterBackup = false } = request.data || {};
  if (!iesId || typeof iesId !== 'string') {
    throw new HttpsError('invalid-argument', 'Falta el identificador del centro (iesId).');
  }
  if (!isManagerForScope(caller.activeRoles, iesId, departamento)) {
    throw new HttpsError('permission-denied', 'Solo Jefatura de Departamento o Dirección puede ejecutar esta migración.');
  }

  const cleanDept = String(departamento || '').trim();
  const q = cleanDept
    ? db
        .collection('encuesta_historicos')
        .where('iesId', '==', iesId)
        .where('departamento', '==', cleanDept)
    : db.collection('encuesta_historicos').where('iesId', '==', iesId);

  const snap = await q.get();
  if (snap.empty) {
    throw new HttpsError('failed-precondition', 'No hay registros históricos pendientes en Firestore para migrar.');
  }

  const records = snap.docs.map((d) => serializeFirestoreValue({ id: d.id, ...d.data() }));
  const storage = getCloudRosterStorage();
  const relPath = buildTeacherHistoryPath(iesId, cleanDept || 'general');

  // Combinar con un posible archivo ya existente en Cloud EducaMadrid para no perder registros previos
  let existingRecords = [];
  const existingRes = await storage.readEncryptedJson(relPath);
  if (existingRes?.exists && Array.isArray(existingRes.data?.records)) {
    existingRecords = existingRes.data.records;
  }

  const mergedMap = new Map();
  existingRecords.forEach((r) => {
    if (r?.id) mergedMap.set(r.id, r);
  });
  records.forEach((r) => {
    if (r?.id) mergedMap.set(r.id, r);
  });
  const mergedRecords = Array.from(mergedMap.values());

  const payload = {
    schemaVersion: 1,
    iesId,
    departamento: cleanDept || 'general',
    updatedAt: new Date().toISOString(),
    updatedBy: caller.uid,
    recordsCount: mergedRecords.length,
    records: mergedRecords
  };

  await storage.writeEncryptedJson(relPath, payload);

  // Verificación obligatoria de integridad antes de plantear cualquier purga en Firestore
  const verifyRes = await storage.readEncryptedJson(relPath);
  if (!verifyRes?.exists || !Array.isArray(verifyRes.data?.records) || verifyRes.data.records.length !== mergedRecords.length) {
    throw new HttpsError('internal', 'La verificación de lectura en Cloud EducaMadrid falló; no se ha borrado ningún dato de Firestore.');
  }

  // Asegurar que la colección anónima encuesta_historicos_modulos esté poblada (sin datos nominales)
  for (let i = 0; i < snap.docs.length; i += 400) {
    const batch = db.batch();
    snap.docs.slice(i, i + 400).forEach((d) => {
      const anonDoc = stripNominalFieldsFromHistoricalRecord(d.data());
      batch.set(
        db.collection('encuesta_historicos_modulos').doc(d.id),
        {
          ...anonDoc,
          anonymizedSource: true,
          updatedAt: FieldValue.serverTimestamp()
        },
        { merge: true }
      );
    });
    await batch.commit();
  }

  let firestoreDocsPurged = 0;
  if (purgeFirestoreAfterBackup) {
    for (let i = 0; i < snap.docs.length; i += 400) {
      const batch = db.batch();
      snap.docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
      await batch.commit();
      firestoreDocsPurged += snap.docs.slice(i, i + 400).length;
    }
  }

  return {
    ok: true,
    relPath,
    migratedCount: records.length,
    totalInCloudEduca: mergedRecords.length,
    firestoreDocsPurged
  };
});
