import { httpsCallable } from 'firebase/functions';
import * as XLSX from 'xlsx';
import { functions } from '../config/firebase';
import { formatStudentEmail } from '../config/surveysConfig';

/**
 * Capa de servicios desacoplada para Encuestas de Calidad.
 * Encapsula las llamadas al backend (actualmente Cloud Functions en europe-southwest1)
 * para facilitar la futura migración al servidor propio en EducaMadrid.
 */

const callFn = async (name, payload = {}) => {
  const fn = httpsCallable(functions, name);
  const res = await fn(payload);
  return res.data;
};

// --- Operaciones de gestión docente / departamento ---

export const openSurveyInstance = ({
  instanciaId,
  emails = null,
  useRoster = false,
  expirationDays = 14
}) => callFn('openSurveyInstance', { instanciaId, emails, useRoster, expirationDays });

export const openCampaignInstancesFromRoster = ({
  campanaId,
  instanciaIds = null,
  expirationDays = 14
}) => callFn('openCampaignInstancesFromRoster', { campanaId, instanciaIds, expirationDays });

export const rehabilitateSurveyEmail = ({ instanciaId, email, addIfMissing = false }) =>
  callFn('rehabilitateSurveyEmail', { instanciaId, email, addIfMissing });

export const resetSurveyInstance = ({
  instanciaId,
  emails = null,
  useRoster = false,
  expirationDays = 14
}) => callFn('resetSurveyInstance', { instanciaId, emails, useRoster, expirationDays });

export const closeAndPurgeSurveyInstance = ({ instanciaId }) =>
  callFn('closeAndPurgeSurveyInstance', { instanciaId });

export const closeAndPurgeCampaign = ({ campanaId }) =>
  callFn('closeAndPurgeCampaign', { campanaId });

export const deleteCampaignSecure = ({ campanaId }) =>
  callFn('deleteCampaignSecure', { campanaId });

export const getOrCreateGroupSurveyLink = ({ campanaId, grupoId }) =>
  callFn('getOrCreateGroupSurveyLink', { campanaId, grupoId });

// --- Privacidad docente, visibilidad granular e histórico soberano ---

export const getMySurveyPrivacySettings = () =>
  callFn('getMySurveyPrivacySettings');

export const updateMySurveyPrivacySettings = ({
  visibilityLevel,
  acknowledgeNotice = false,
  anonymizeClosedNow = false,
  cursoAcademicoId = ''
}) =>
  callFn('updateMySurveyPrivacySettings', {
    visibilityLevel,
    acknowledgeNotice,
    anonymizeClosedNow,
    cursoAcademicoId
  });

export const getDepartmentTeacherVisibilityMap = ({
  iesId,
  departamento = '',
  viewerRole = 'jefe_departamento'
}) =>
  callFn('getDepartmentTeacherVisibilityMap', { iesId, departamento, viewerRole });

export const getMyHistoricalSurveys = ({ iesId = '', departamento = '' } = {}) =>
  callFn('getMyHistoricalSurveys', { iesId, departamento });

export const getDepartmentHistoricalSurveys = ({
  iesId,
  departamento = '',
  viewerRole = 'jefe_departamento'
}) =>
  callFn('getDepartmentHistoricalSurveys', { iesId, departamento, viewerRole });

export const migrateHistoricalSurveysToCloudEduca = ({
  iesId,
  departamento = '',
  purgeFirestoreAfterBackup = false
}) =>
  callFn('migrateHistoricalSurveysToCloudEduca', {
    iesId,
    departamento,
    purgeFirestoreAfterBackup
  });

// --- Operaciones públicas anónimas del alumnado (sin Firebase Auth) ---

export const getPublicSurveyInfo = ({ instanciaId, publicCode }) =>
  callFn('getPublicSurveyInfo', { instanciaId, publicCode });

export const getPublicGroupInfo = ({ groupCode }) =>
  callFn('getPublicGroupInfo', { groupCode });

export const getGroupPendingSurveys = ({ groupCode, email }) =>
  callFn('getGroupPendingSurveys', { groupCode, email });

export const verifySurveyAccess = ({ instanciaId, email }) =>
  callFn('verifySurveyAccess', { instanciaId, email });

export const submitAnonymousSurvey = ({ instanciaId, email, ratings, openAnswers }) =>
  callFn('submitAnonymousSurvey', { instanciaId, email, ratings, openAnswers });

// --- Utilidades puras en cliente para extraer correos efímeros (Moodle / texto) ---

const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

/**
 * Extrae y valida correos @educa.madrid.org desde texto pegado (Moodle, listas, CSV, comas, saltos de línea).
 * También acepta usuarios sin '@' si vienen uno por línea (sin espacios).
 */
export const extractStudentEmailsFromText = (rawText = '', staffEmailsSet = new Set()) => {
  const text = String(rawText || '');
  const foundEmails = text.match(EMAIL_REGEX) || [];

  // Además detectar posibles usuarios sueltos por línea (ej. "alumno.prueba") si no contienen '@'
  const extraTokens = [];
  if (foundEmails.length === 0) {
    text
      .split(/[\r\n,;]+/)
      .map((t) => t.trim())
      .filter(Boolean)
      .forEach((t) => {
        if (!/\s/.test(t)) {
          extraTokens.push(t);
        }
      });
  }

  const candidates = foundEmails.length > 0 ? foundEmails : extraTokens;
  const seen = new Set();
  const validEmails = [];
  let invalidCount = 0;
  let duplicateCount = 0;
  let staffSkippedCount = 0;

  for (const raw of candidates) {
    const { email, error } = formatStudentEmail(raw);
    if (error || !email) {
      invalidCount += 1;
      continue;
    }
    if (staffEmailsSet.has(email)) {
      staffSkippedCount += 1;
      continue;
    }
    if (seen.has(email)) {
      duplicateCount += 1;
      continue;
    }
    seen.add(email);
    validEmails.push(email);
  }

  return {
    validEmails,
    invalidCount,
    duplicateCount,
    staffSkippedCount
  };
};

/**
 * Extrae correos directamente de un archivo exportado de Moodle (.xlsx, .xls, .ods, .csv)
 * únicamente en memoria del navegador (nunca se sube el archivo ni los nombres al servidor).
 */
export const extractStudentEmailsFromFile = async (file, staffEmailsSet = new Set()) => {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw new Error('El archivo no contiene hojas válidas.');
  }
  const sheet = workbook.Sheets[firstSheetName];
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });

  const allCellsText = rows
    .flatMap((row) => (Array.isArray(row) ? row : []))
    .map((cell) => String(cell ?? ''))
    .join('\n');

  return extractStudentEmailsFromText(allCellsText, staffEmailsSet);
};

export const buildStudentSurveyUrl = (instanciaId) => {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `${origin}/encuestas/${encodeURIComponent(instanciaId)}`;
};

export const buildGroupSurveyUrl = (groupCode) => {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `${origin}/encuestas/g/${encodeURIComponent(groupCode)}`;
};
