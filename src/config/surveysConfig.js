import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';

export const ALLOWED_DOMAIN = '@educa.madrid.org';

/**
 * ⚠️ CUENTA TEMPORAL PARA PRUEBAS DE ALUMNO FAKE
 * RECORDATORIO: Eliminar 'alberto.garay.canas@gmail.com' de este array
 * antes de pasar a producción.
 */
export const TEMP_TEST_STUDENT_EMAILS = ['alberto.garay.canas@gmail.com'];

export const isTempTestEmail = (email) => {
  if (!email) return false;
  return TEMP_TEST_STUDENT_EMAILS.includes(email.trim().toLowerCase());
};

export const isAllowedStudentEmail = (email) => {
  if (!email) return false;
  const clean = email.trim().toLowerCase();
  if (clean.endsWith(ALLOWED_DOMAIN)) return true;
  if (isTempTestEmail(clean)) return true;
  return false;
};

/**
 * Normaliza un usuario o correo introducido por alumno o profesor.
 * Si no incluye '@', añade automáticamente @educa.madrid.org.
 */
export const formatStudentEmail = (rawInput) => {
  if (!rawInput || !String(rawInput).trim()) {
    return { email: null, error: 'Introduce tu usuario o correo de EducaMadrid.' };
  }

  let clean = String(rawInput).trim().toLowerCase();
  if (!clean.includes('@')) {
    clean = `${clean}${ALLOWED_DOMAIN}`;
  }

  // Validación básica de formato de correo
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
    return { email: null, error: 'El formato del correo electrónico no es válido.' };
  }

  if (!isAllowedStudentEmail(clean)) {
    return {
      email: null,
      error: `Solo se permiten cuentas oficiales ${ALLOWED_DOMAIN}.`
    };
  }

  return { email: clean, error: null };
};

export const DEFAULT_TEMPLATE_ID = 'estandar_calidad_docente';

export const DEFAULT_ITEM_WEIGHTS = {
  ex: 2,
  prof: 2,
  dur: 2,
  teo: 2,
  prac: 2,
  eva: 2,
  aula: 2,
  dom: 3,
  exp: 3,
  rdud: 3,
  mot: 2,
  est: 2,
  asis: 1
};

export const getQuestionWeight = (q) => {
  const w = Number(q?.weight);
  if (w === 1 || w === 2 || w === 3) return w;
  return DEFAULT_ITEM_WEIGHTS[q?.id] ?? 2;
};

/**
 * Plantilla estándar de evaluación de la calidad docente (13 ítems cerrados 1-6 + 3 abiertos privados).
 * La estructura en Firestore permite crear o editar plantillas personalizadas en fases futuras.
 */
export const DEFAULT_SURVEY_TEMPLATE = {
  id: DEFAULT_TEMPLATE_ID,
  nombre: 'Encuesta Estándar de Calidad Docente',
  descripcion:
    'Evaluación oficial del departamento: 13 ítems valorados de 1 a 6 (ponderados sobre 10) y 3 comentarios abiertos privados para el profesor.',
  version: 1,
  scaleMin: 1,
  scaleMax: 6,
  isDefault: true,
  sections: [
    {
      id: 'curso',
      title: 'SATISFACCIÓN GENERAL',
      shortTitle: 'CURSO',
      scaleHint: '1 - Poco satisfecho, 6 - Muy satisfecho',
      accentColor: '#f43f5e',
      isProfessorScore: false,
      questions: [
        {
          id: 'ex',
          shortLabel: 'Expectativas',
          label: '¿Se han cubierto las EXPECTATIVAS respecto a los contenidos programados?',
          weight: 2,
          required: true
        },
        {
          id: 'prof',
          shortLabel: 'Profundidad',
          label: '¿Se han desarrollado los contenidos con la PROFUNDIDAD esperada?',
          weight: 2,
          required: true
        }
      ]
    },
    {
      id: 'materia',
      title: 'METODOLOGÍA',
      shortTitle: 'MATERIA',
      scaleHint: '1 - Poco adecuada, 6 - Muy adecuada',
      accentColor: '#f59e0b',
      isProfessorScore: false,
      questions: [
        {
          id: 'dur',
          shortLabel: 'Duración tem.',
          label: 'DURACIÓN (horas de clase) de los temas',
          weight: 2,
          required: true
        },
        {
          id: 'teo',
          shortLabel: 'Mat.teórico',
          label: 'Material TEÓRICO proporcionado (libro, apuntes, enlaces...)',
          weight: 2,
          required: true
        },
        {
          id: 'prac',
          shortLabel: 'Mat.práctico',
          label: 'Material PRÁCTICO proporcionado (ejercicios, cuestiones, prácticas...)',
          weight: 2,
          required: true
        },
        {
          id: 'eva',
          shortLabel: 'Met.evaluac.',
          label: 'Sistema de EVALUACIÓN (exámenes, prácticas, trabajos...)',
          weight: 2,
          required: true
        },
        {
          id: 'aula',
          shortLabel: 'Mat.aula',
          label: 'Condiciones ambientales (aula, mobiliario, HW, SW, ...)',
          weight: 2,
          required: true
        }
      ]
    },
    {
      id: 'profes',
      title: 'PROFESOR',
      shortTitle: 'PROFES',
      scaleHint: '1 - Total desacuerdo, 6 - Completamente de acuerdo',
      accentColor: '#3b82f6',
      isProfessorScore: true,
      questions: [
        {
          id: 'dom',
          shortLabel: 'Domina',
          label: 'Domina la materia',
          weight: 3,
          required: true
        },
        {
          id: 'exp',
          shortLabel: 'Expone',
          label: 'Expone los contenidos con claridad',
          weight: 3,
          required: true
        },
        {
          id: 'rdud',
          shortLabel: 'Res.dudas',
          label: 'Resuelve dudas',
          weight: 3,
          required: true
        },
        {
          id: 'mot',
          shortLabel: 'Motiva',
          label: 'Motiva y despierta interés',
          weight: 2,
          required: true
        }
      ]
    },
    {
      id: 'alu',
      title: 'ALUMNO',
      shortTitle: 'ALU.',
      scaleHint: '1 - Total desacuerdo, 6 - Completamente de acuerdo',
      accentColor: '#10b981',
      isProfessorScore: false,
      questions: [
        {
          id: 'est',
          shortLabel: 'Estudia',
          label: 'Dedico un tiempo adecuado al estudio y realización de ejercicios',
          weight: 2,
          required: true
        },
        {
          id: 'asis',
          shortLabel: 'Asiste',
          label: 'Asisto regularmente a clase',
          weight: 1,
          required: true
        }
      ]
    }
  ],
  openQuestions: [
    {
      id: 'mejoras_materiales',
      shortLabel: 'Materiales',
      label: '¿Qué mejoras o cambios harías respecto a los MATERIALES (teóricos, prácticos, HW, etc.)?',
      required: false,
      privateToTeacher: true
    },
    {
      id: 'mejoras_profesor',
      shortLabel: 'Actividad docente',
      label: '¿Qué mejoras o cambios harías respecto a la actividad docente del PROFESOR?',
      required: false,
      privateToTeacher: true
    },
    {
      id: 'otras_mejoras',
      shortLabel: 'Otras áreas',
      label: 'Otras áreas de mejoras/cambios que consideres',
      required: false,
      privateToTeacher: true
    }
  ]
};

export const getAllClosedQuestions = (template = DEFAULT_SURVEY_TEMPLATE) => {
  const list = [];
  (template.sections || []).forEach((sec) => {
    (sec.questions || []).forEach((q) => {
      list.push({
        ...q,
        weight: getQuestionWeight(q),
        sectionId: sec.id,
        sectionTitle: sec.title,
        sectionShortTitle: sec.shortTitle,
        accentColor: sec.accentColor,
        isProfessorScore: !!sec.isProfessorScore
      });
    });
  });
  return list;
};

export const getProfessorQuestionIds = (template = DEFAULT_SURVEY_TEMPLATE) => {
  return getAllClosedQuestions(template)
    .filter((q) => q.isProfessorScore)
    .map((q) => q.id);
};

/**
 * Garantiza que la plantilla estándar exista en Firestore para su selección y futura edición.
 */
export const ensureDefaultTemplateInDb = async (db) => {
  try {
    const ref = doc(db, 'encuesta_plantillas', DEFAULT_TEMPLATE_ID);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ...DEFAULT_SURVEY_TEMPLATE,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    }
    return snap.exists() ? { id: snap.id, ...snap.data() } : DEFAULT_SURVEY_TEMPLATE;
  } catch (err) {
    console.warn('No se pudo verificar/crear plantilla por defecto en Firestore:', err);
    return DEFAULT_SURVEY_TEMPLATE;
  }
};
