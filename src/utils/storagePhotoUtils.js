import { ref, getBlob } from 'firebase/storage';
import { storage } from '../config/firebase';

const resolvedPhotoCache = new Map();

export const isFirebaseStorageProfileUrl = (url) => {
  if (!url || typeof url !== 'string') return false;
  return (
    (url.includes('firebasestorage.googleapis.com') || url.includes('storage.googleapis.com')) &&
    (url.includes('profiles%2F') || url.includes('/profiles/'))
  );
};

export const extractProfileUserIdFromUrl = (url) => {
  if (!url || typeof url !== 'string') return null;
  const encodedMatch = url.match(/profiles%2F([^?&/]+)/i);
  if (encodedMatch) return decodeURIComponent(encodedMatch[1]);
  const plainMatch = url.match(/\/profiles\/([^?&/]+)/i);
  if (plainMatch) return decodeURIComponent(plainMatch[1]);
  return null;
};

/**
 * Descarga `profiles/{userId}` mediante el SDK autenticado de Firebase Storage (`getBlob`),
 * enviando el token de sesión del usuario (cumple `storage.rules` sin lectura pública)
 * y devuelve un Object URL local (`blob:...`) reutilizable en `<img>` y `<canvas>`.
 */
export const resolveProfilePhotoUrl = async (userId, fallbackUrl = '') => {
  const uid = userId || extractProfileUserIdFromUrl(fallbackUrl);
  if (!uid) return null;

  if (resolvedPhotoCache.has(uid)) {
    return resolvedPhotoCache.get(uid);
  }

  try {
    const blob = await getBlob(ref(storage, `profiles/${uid}`));
    const objectUrl = URL.createObjectURL(blob);
    resolvedPhotoCache.set(uid, objectUrl);
    return objectUrl;
  } catch (err) {
    console.warn(`[StoragePhoto] No se pudo cargar profiles/${uid}:`, err?.code || err?.message || err);
    resolvedPhotoCache.set(uid, null);
    return null;
  }
};

export const invalidateResolvedPhotoCache = (userId) => {
  if (userId) {
    const prev = resolvedPhotoCache.get(userId);
    if (prev && typeof prev === 'string' && prev.startsWith('blob:')) {
      URL.revokeObjectURL(prev);
    }
    resolvedPhotoCache.delete(userId);
  }
};
