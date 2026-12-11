import { httpsCallable } from 'firebase/functions';
import { functions } from '../config/firebase';

/**
 * Capa de servicios desacoplada para el Censo Anual Ciego.
 * Toda la persistencia reside cifrada (AES-256-GCM) y hasheada (HMAC-SHA256)
 * en Cloud EducaMadrid; el navegador solo recibe contadores y metadatos.
 */

const callFn = async (name, payload = {}) => {
  const fn = httpsCallable(functions, name);
  const res = await fn(payload);
  return res.data;
};

export const getRosterSummary = ({ iesId, cursoAcademicoId, groupIds = [], imparticionIds = [] }) =>
  callFn('getRosterSummary', { iesId, cursoAcademicoId, groupIds, imparticionIds });

export const replaceGroupRosterList = ({ grupoId, emails }) =>
  callFn('manageGroupRoster', { grupoId, action: 'replace_list', emails });

export const addStudentToGroupRoster = ({ grupoId, email }) =>
  callFn('manageGroupRoster', { grupoId, action: 'add_one', email });

export const removeStudentFromGroupRoster = ({ grupoId, email }) =>
  callFn('manageGroupRoster', { grupoId, action: 'remove_one', email });

export const addStudentToImparticionRoster = ({ imparticionId, email }) =>
  callFn('manageImparticionRoster', { imparticionId, action: 'add_one', email });

export const removeStudentFromImparticionRoster = ({ imparticionId, email }) =>
  callFn('manageImparticionRoster', { imparticionId, action: 'remove_one', email });

export const mergeImparticionRosterList = ({ imparticionId, emails }) =>
  callFn('manageImparticionRoster', { imparticionId, action: 'merge_list', emails });

export const replaceImparticionRosterList = ({ imparticionId, emails }) =>
  callFn('manageImparticionRoster', { imparticionId, action: 'replace_list', emails });

export const resetImparticionRosterInherit = ({ imparticionId }) =>
  callFn('manageImparticionRoster', { imparticionId, action: 'reset_inherit' });

export const purgeAcademicYearRoster = ({ iesId, cursoAcademicoId }) =>
  callFn('purgeAcademicYearRoster', { iesId, cursoAcademicoId });
