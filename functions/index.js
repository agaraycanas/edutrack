import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { setGlobalOptions } from 'firebase-functions/v2';
import { defineSecret } from 'firebase-functions/params';
import crypto from 'node:crypto';
import admin from 'firebase-admin';
import {
  DEFAULT_EXPIRATION_DAYS,
  normalizeStudentEmail,
  normalizeEmailBatch,
  normalizePublicCode,
  generateCampaignSecret,
  computeSurveyEmailHash,
  validateSurveyPayload
} from './surveyCrypto.js';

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

async function writeWhitelistHashes({ instanciaId, campanaId, iesId, validEmails, expirationDays }) {
  // Asegurar limpieza previa de secretos/hashes residuales
  await purgeInstanceCryptoArtifacts(instanciaId);

  const { salt, campaignGroupId, publicCode } = generateCampaignSecret();
  const days = Math.min(30, Math.max(1, Number(expirationDays) || DEFAULT_EXPIRATION_DAYS));
  const expiresAt = Timestamp.fromDate(new Date(Date.now() + days * 24 * 60 * 60 * 1000));

  // 1. Guardar secreto efímero SOLO en colección inaccesible desde cliente
  await db.collection('encuesta_secretos').doc(instanciaId).set({
    instanciaId,
    campanaId: campanaId || '',
    iesId: iesId || '',
    salt,
    campaignGroupId,
    createdAt: FieldValue.serverTimestamp(),
    expiresAt
  });

  // 2. Calcular hashes HMAC-SHA256 en memoria y escribir SOLO { hash, quemado: false }
  const hashDocs = validEmails.map((email) => {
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

// ============================================================================
// 1. GESTIÓN DOCENTE / DEPARTAMENTO (REQUIERE AUTH)
// ============================================================================

/**
 * Abre una encuesta de módulo cargando una lista blanca temporal de hashes.
 * Los correos se procesan exclusivamente en memoria RAM en Madrid y nunca se guardan.
 */
export const openSurveyInstance = onCall(async (request) => {
  const { instanciaId, emails, expirationDays } = request.data || {};
  const { instRef, inst } = await assertCanManageInstance(request, instanciaId);

  if (inst.estado === 'abierta' && (inst.respuestasCount || 0) > 0) {
    throw new HttpsError(
      'failed-precondition',
      'Esta encuesta ya está abierta y tiene respuestas. Usa "Rehabilitar" para añadir/reactivar un alumno o "Rehacer" para reiniciarla.'
    );
  }

  if (!Array.isArray(emails) || emails.length === 0) {
    throw new HttpsError(
      'invalid-argument',
      'Debes proporcionar al menos un correo @educa.madrid.org del grupo.'
    );
  }
  if (emails.length > MAX_EMAILS_PER_INSTANCE) {
    throw new HttpsError(
      'invalid-argument',
      `Se superó el máximo permitido de ${MAX_EMAILS_PER_INSTANCE} correos por encuesta.`
    );
  }

  const { validEmails, invalidCount, duplicateCount } = normalizeEmailBatch(emails);
  if (validEmails.length === 0) {
    throw new HttpsError(
      'invalid-argument',
      'No se encontró ningún correo @educa.madrid.org válido en el listado proporcionado.'
    );
  }

  const { publicCode, expiresAt, count } = await writeWhitelistHashes({
    instanciaId,
    campanaId: inst.campanaId,
    iesId: inst.iesId,
    validEmails,
    expirationDays
  });

  await instRef.update({
    estado: 'abierta',
    publicCode,
    totalAlumnosSnapshot: count,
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
    invalidCount,
    duplicateCount,
    expiresAt: expiresAt.toDate().toISOString()
  };
});

/**
 * Rehabilita el voto de un alumno (p. ej. si un compañero quemó su correo)
 * o, si addIfMissing=true, incorpora su hash a la lista blanca abierta.
 */
export const rehabilitateSurveyEmail = onCall(async (request) => {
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
  const { salt, campaignGroupId } = secretSnap.data();
  const hash = computeSurveyEmailHash(salt, campaignGroupId, cleanEmail);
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
 * Si se aporta un nuevo listado de correos, la republica inmediatamente con nueva sal.
 * Si no se aporta listado, la deja en estado 'pendiente' lista para abrir de nuevo.
 */
export const resetSurveyInstance = onCall(async (request) => {
  const { instanciaId, emails = null, expirationDays } = request.data || {};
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

  // 2. Si el profesor pasó un nuevo listado de correos, reabrir inmediatamente con nueva sal
  if (Array.isArray(emails) && emails.length > 0) {
    if (emails.length > MAX_EMAILS_PER_INSTANCE) {
      throw new HttpsError(
        'invalid-argument',
        `Se superó el máximo permitido de ${MAX_EMAILS_PER_INSTANCE} correos.`
      );
    }
    const { validEmails, invalidCount, duplicateCount } = normalizeEmailBatch(emails);
    if (validEmails.length === 0) {
      throw new HttpsError(
        'invalid-argument',
        'No se encontró ningún correo @educa.madrid.org válido en el listado proporcionado.'
      );
    }

    const { publicCode, expiresAt, count } = await writeWhitelistHashes({
      instanciaId,
      campanaId: inst.campanaId,
      iesId: inst.iesId,
      validEmails,
      expirationDays
    });

    await instRef.update({
      estado: 'abierta',
      publicCode,
      totalAlumnosSnapshot: count,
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

  await syncCampaignStatusAfterInstanceClose(inst.campanaId);

  return {
    ok: true,
    instanciaId,
    ...purgeStats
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

  await campRef.update({
    estado: 'cerrada',
    closedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp()
  });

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
    deleteQueryInBatches(
      db.collection('encuesta_participaciones').where('campanaId', '==', campanaId)
    )
  ]);

  await campRef.delete();
  return { ok: true, campanaId };
});

// ============================================================================
// 2. FLUJO PÚBLICO ANÓNIMO DEL ALUMNADO (SIN FIREBASE AUTH)
// ============================================================================

/**
 * Devuelve únicamente la información pública de una encuesta por instanciaId o código corto.
 * No expone censos, secretos ni hashes.
 */
export const getPublicSurveyInfo = onCall(async (request) => {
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
 * Comprueba en memoria si el correo introducido pertenece a la lista blanca temporal
 * y no ha votado todavía. Nunca guarda ni loguea el correo.
 */
export const verifySurveyAccess = onCall(async (request) => {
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

  const { salt, campaignGroupId } = secretSnap.data();
  const hash = computeSurveyEmailHash(salt, campaignGroupId, cleanEmail);
  const hashSnap = await db.collection('encuesta_hashes').doc(`${instanciaId}__${hash}`).get();

  if (!hashSnap.exists) {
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
export const submitAnonymousSurvey = onCall(async (request) => {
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

  const { salt, campaignGroupId } = preSecretSnap.data();
  const hash = computeSurveyEmailHash(salt, campaignGroupId, cleanEmail);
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
export const autoPurgeExpiredSurveys = onSchedule('every 24 hours', async () => {
  const now = Timestamp.now();
  const expiredSnap = await db
    .collection('encuesta_instancias')
    .where('estado', '==', 'abierta')
    .where('expiresAt', '<=', now)
    .get();

  if (expiredSnap.empty) return;

  const affectedCampaigns = new Set();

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
    if (inst.campanaId) affectedCampaigns.add(inst.campanaId);
  }

  for (const campanaId of affectedCampaigns) {
    await syncCampaignStatusAfterInstanceClose(campanaId);
  }
});

// ============================================================================
// 4. DIAGNÓSTICO TEMPORAL DE CONECTIVIDAD WEBDAV (CLOUD EDUCAMADRID)
// ============================================================================

const CLOUD_EDUCA_WEBDAV_TOKEN = defineSecret('CLOUD_EDUCA_WEBDAV_TOKEN');
const CLOUD_EDUCA_WEBDAV_PASSWORD = defineSecret('CLOUD_EDUCA_WEBDAV_PASSWORD');
const CENSO_AES_KEY = defineSecret('CENSO_AES_KEY');

const CLOUD_EDUCA_WEBDAV_BASE = 'https://cloud.educa.madrid.org/public.php/webdav';

/**
 * Prueba temporal (solo admin) para verificar conectividad, cifrado AES-256-GCM,
 * lectura/escritura, control de concurrencia ETag/If-Match y limpieza desde
 * europe-southwest1 (Madrid) contra Cloud EducaMadrid.
 */
export const testCloudEducaWebDav = onCall(
  {
    secrets: [CLOUD_EDUCA_WEBDAV_TOKEN, CLOUD_EDUCA_WEBDAV_PASSWORD, CENSO_AES_KEY]
  },
  async (request) => {
    const caller = await getCallerProfile(request);
    const isAdmin = caller.activeRoles.some((r) => ADMIN_ROLES.has(r.rol));
    if (!isAdmin) {
      throw new HttpsError('permission-denied', 'Solo administradores pueden ejecutar este diagnóstico.');
    }

    const token = CLOUD_EDUCA_WEBDAV_TOKEN.value().trim();
    const password = CLOUD_EDUCA_WEBDAV_PASSWORD.value().trim();
    const aesKeyHex = CENSO_AES_KEY.value().trim();

    if (!token || !password || aesKeyHex.length !== 64) {
      throw new HttpsError('failed-precondition', 'Faltan secretos válidos en Secret Manager.');
    }

    const authHeader = `Basic ${Buffer.from(`${token}:${password}`, 'utf8').toString('base64')}`;
    const aesKey = Buffer.from(aesKeyHex, 'hex');
    const testFileName = `_healthcheck_${Date.now()}.enc.json`;
    const testUrl = `${CLOUD_EDUCA_WEBDAV_BASE}/${testFileName}`;

    const steps = {};

    try {
      // 1. PROPFIND raíz
      const propRes = await fetch(`${CLOUD_EDUCA_WEBDAV_BASE}/`, {
        method: 'PROPFIND',
        headers: { Authorization: authHeader, Depth: '1' }
      });
      steps.propfind = { status: propRes.status, ok: propRes.status === 207 };
      if (!steps.propfind.ok) {
        return { ok: false, region: 'europe-southwest1', steps };
      }

      // 2. Cifrar payload de prueba con AES-256-GCM y subir con PUT
      const payload = { ok: true, region: 'europe-southwest1', ts: new Date().toISOString() };
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', aesKey, iv);
      const enc = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
      const tag = cipher.getAuthTag();
      const envelope = JSON.stringify({
        v: 1,
        alg: 'aes-256-gcm',
        iv: iv.toString('base64'),
        tag: tag.toString('base64'),
        ct: enc.toString('base64')
      });

      const putRes = await fetch(testUrl, {
        method: 'PUT',
        headers: {
          Authorization: authHeader,
          'Content-Type': 'application/json; charset=utf-8'
        },
        body: envelope
      });
      const etag = putRes.headers.get('etag');
      steps.put = { status: putRes.status, ok: putRes.status === 201 || putRes.status === 204, hasEtag: Boolean(etag) };
      if (!steps.put.ok) {
        return { ok: false, region: 'europe-southwest1', steps };
      }

      // 3. GET + descifrado
      const getRes = await fetch(testUrl, {
        method: 'GET',
        headers: { Authorization: authHeader }
      });
      const getEtag = getRes.headers.get('etag') || etag;
      let decryptedMatch = false;
      if (getRes.status === 200) {
        const parsed = await getRes.json();
        const decipher = crypto.createDecipheriv('aes-256-gcm', aesKey, Buffer.from(parsed.iv, 'base64'));
        decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'));
        const dec = Buffer.concat([
          decipher.update(Buffer.from(parsed.ct, 'base64')),
          decipher.final()
        ]).toString('utf8');
        const restored = JSON.parse(dec);
        decryptedMatch = restored.ts === payload.ts && restored.ok === true;
      }
      steps.getAndDecrypt = { status: getRes.status, ok: getRes.status === 200 && decryptedMatch };

      // 4. Control de concurrencia: If-Match erróneo -> debe devolver 412
      const badMatchRes = await fetch(testUrl, {
        method: 'PUT',
        headers: {
          Authorization: authHeader,
          'Content-Type': 'application/json; charset=utf-8',
          'If-Match': '"etag-invalido-123"'
        },
        body: envelope
      });
      steps.etagConflict412 = { status: badMatchRes.status, ok: badMatchRes.status === 412 };

      // 5. Control de concurrencia: If-Match válido -> debe devolver 204/201
      const goodMatchRes = await fetch(testUrl, {
        method: 'PUT',
        headers: {
          Authorization: authHeader,
          'Content-Type': 'application/json; charset=utf-8',
          ...(getEtag ? { 'If-Match': getEtag } : {})
        },
        body: envelope
      });
      steps.etagMatch = {
        status: goodMatchRes.status,
        ok: Boolean(getEtag) && (goodMatchRes.status === 204 || goodMatchRes.status === 201)
      };

      // 6. Limpieza DELETE
      const delRes = await fetch(testUrl, {
        method: 'DELETE',
        headers: { Authorization: authHeader }
      });
      steps.cleanupDelete = { status: delRes.status, ok: delRes.status === 204 || delRes.status === 200 };

      const allOk = Object.values(steps).every((s) => s.ok);
      return { ok: allOk, region: 'europe-southwest1', steps };
    } catch (error) {
      return {
        ok: false,
        region: 'europe-southwest1',
        steps,
        error: error?.message || String(error)
      };
    }
  }
);
