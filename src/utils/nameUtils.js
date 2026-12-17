const LOWERCASE_PARTICLES = new Set([
  'de', 'del', 'la', 'las', 'los', 'y', 'e', 'i',
  'da', 'do', 'dos', 'das', 'van', 'von'
]);

const SPANISH_ACCENT_MAP = {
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

const capitalizeToken = (token) => {
  if (!token) return '';
  // Preservar abreviatura Mª / M.ª
  if (/^m\.?ª$/i.test(token)) {
    return token.includes('.') ? 'M.ª' : 'Mª';
  }
  // Capitalizar respetando guiones y puntos (ej: García-López, M.José)
  return token
    .split(/([-.'’])/)
    .map((part) => {
      if (!part || /^[-.'’]$/.test(part)) return part;
      if (/^mª$/i.test(part)) return 'Mª';
      const lower = part.toLocaleLowerCase('es-ES');
      if (SPANISH_ACCENT_MAP[lower]) {
        return SPANISH_ACCENT_MAP[lower];
      }
      return (
        part.charAt(0).toLocaleUpperCase('es-ES') +
        lower.slice(1)
      );
    })
    .join('');
};

/**
 * Normaliza nombres y apellidos en español a formato Title Case,
 * limpiando espacios sobrantes y manteniendo partículas en minúscula.
 */
export const normalizePersonName = (raw, { isSurname = false } = {}) => {
  if (!raw || typeof raw !== 'string') return '';

  const cleaned = raw.trim().replace(/\s+/g, ' ');
  if (!cleaned) return '';

  return cleaned
    .split(' ')
    .map((word, index) => {
      const lower = word.toLocaleLowerCase('es-ES');
      if (LOWERCASE_PARTICLES.has(lower) && (isSurname || index > 0)) {
        return lower;
      }
      return capitalizeToken(word);
    })
    .join(' ');
};

/**
 * Devuelve "Nombre PrimerApellido" respetando partículas iniciales del apellido
 * (ej: "Elena de Vega", "Alberto Garay", "Gregorio Ferreras").
 */
export const formatShortName = (nombre, apellidos) => {
  const cleanNombre = normalizePersonName(nombre || '');
  const cleanApellidos = normalizePersonName(apellidos || '', { isSurname: true });
  const surnameList = cleanApellidos ? cleanApellidos.split(' ') : [];

  const firstSurnameParts = [];
  let i = 0;
  while (i < surnameList.length && LOWERCASE_PARTICLES.has(surnameList[i].toLocaleLowerCase('es-ES'))) {
    firstSurnameParts.push(surnameList[i]);
    i++;
  }
  if (i < surnameList.length) {
    firstSurnameParts.push(surnameList[i]);
  }

  return `${cleanNombre} ${firstSurnameParts.join(' ')}`.trim();
};

/**
 * Ordena usuarios alfabéticamente por "apellido1 apellido2, nombre".
 */
export const compareUsersAlphabetically = (a, b) => {
  const keyA = `${(a.apellidos || '').trim()}, ${(a.nombre || '').trim()}`;
  const keyB = `${(b.apellidos || '').trim()}, ${(b.nombre || '').trim()}`;
  return keyA.localeCompare(keyB, 'es', { sensitivity: 'base' });
};

/**
 * Comprueba si una URL de foto corresponde a una foto real de usuario
 * (y no a un placeholder genérico o avatar autogenerado de iniciales).
 */
export const hasRealPhoto = (user) => {
  const url = user?.foto || user?.avatar || '';
  if (!url || typeof url !== 'string') return false;
  const lower = url.toLowerCase();
  if (lower.includes('via.placeholder.com')) return false;
  if (lower.includes('ui-avatars.com')) return false;
  return true;
};

export const getUserInitials = (nombre, apellidos) => {
  const n = (nombre || '').trim().charAt(0);
  const a = (apellidos || '').trim().charAt(0);
  return `${n}${a}`.toLocaleUpperCase('es-ES') || '?';
};

const AVATAR_PALETTE = [
  '#4f46e5', '#0284c7', '#0d9488', '#059669',
  '#d97706', '#dc2626', '#7c3aed', '#2563eb'
];

/**
 * Genera un avatar SVG local en data URI con las iniciales del usuario,
 * evitando enviar nombres a servicios externos de terceros.
 */
export const buildLocalInitialsAvatarDataUrl = (nombre = '', apellidos = '') => {
  const initials = getUserInitials(nombre, apellidos);
  const seed = `${nombre} ${apellidos}`.trim() || 'U';
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = seed.charCodeAt(i) + ((hash << 5) - hash);
  }
  const bg = AVATAR_PALETTE[Math.abs(hash) % AVATAR_PALETTE.length];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128"><rect width="128" height="128" fill="${bg}"/><text x="50%" y="52%" dominant-baseline="middle" text-anchor="middle" fill="#ffffff" font-family="Inter,Segoe UI,Arial,sans-serif" font-size="50" font-weight="700">${initials}</text></svg>`;
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
};
