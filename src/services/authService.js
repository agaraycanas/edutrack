import { httpsCallable } from 'firebase/functions';
import { functions } from '../config/firebase';

/**
 * Capa de servicios desacoplada para acceso docente y palabra de paso de departamento.
 * Preparada para migrar fácilmente desde Firebase Cloud Functions a un backend propio en EducaMadrid.
 */

const callFn = async (name, payload = {}) => {
  const fn = httpsCallable(functions, name);
  const res = await fn(payload);
  return res.data;
};

export const checkTeacherLoginAccess = (email) =>
  callFn('checkTeacherLoginAccess', { email });

export const getDepartmentPassphraseStatus = ({ iesId, departamento }) =>
  callFn('getDepartmentPassphraseStatus', { iesId, departamento });

export const manageDepartmentPassphrase = ({ iesId, departamento, action, passphrase, active }) =>
  callFn('manageDepartmentPassphrase', { iesId, departamento, action, passphrase, active });

export const verifyDepartmentPassphraseForLogin = ({ email, passphrase }) =>
  callFn('verifyDepartmentPassphraseForLogin', { email, passphrase });

export const completeTeacherRegistrationWithPassphrase = ({ nombre, apellidos, passphrase }) =>
  callFn('completeTeacherRegistrationWithPassphrase', { nombre, apellidos, passphrase });
