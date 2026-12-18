import * as XLSX from 'xlsx';
import { normalizePersonName } from './nameUtils';
import { formatStudentEmail, getAllClosedQuestions } from '../config/surveysConfig';

const stripAccents = (str = '') =>
  String(str)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();

/**
 * Parsea un archivo Excel (.xlsx, .xls, .ods) o CSV exportado desde Moodle
 * con columnas: Nombre, Apellido(s), Dirección de correo.
 */
export const parseMoodleStudentFile = async (file, staffEmailsSet = new Set(), existingEmailsSet = new Set()) => {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw new Error('El archivo no contiene hojas válidas.');
  }

  const sheet = workbook.Sheets[firstSheetName];
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });

  if (!rows || rows.length === 0) {
    throw new Error('El archivo está vacío.');
  }

  // Detectar fila de encabezados (en las primeras 5 filas)
  let headerRowIdx = -1;
  let colNombre = -1;
  let colApellidos = -1;
  let colEmail = -1;

  for (let i = 0; i < Math.min(5, rows.length); i++) {
    const row = rows[i];
    if (!Array.isArray(row)) continue;

    let nIdx = -1;
    let aIdx = -1;
    let eIdx = -1;

    row.forEach((cell, cIdx) => {
      const norm = stripAccents(cell);
      if (norm === 'nombre' || norm === 'first name' || norm === 'firstname') {
        nIdx = cIdx;
      } else if (
        norm.startsWith('apellido') ||
        norm === 'last name' ||
        norm === 'lastname' ||
        norm === 'surname'
      ) {
        aIdx = cIdx;
      } else if (
        norm.includes('correo') ||
        norm.includes('email') ||
        norm.includes('e-mail') ||
        norm === 'mail'
      ) {
        eIdx = cIdx;
      }
    });

    if (eIdx !== -1 && (nIdx !== -1 || aIdx !== -1)) {
      headerRowIdx = i;
      colNombre = nIdx;
      colApellidos = aIdx;
      colEmail = eIdx;
      break;
    }
  }

  // Fallback si no se encontraron cabeceras explícitas pero hay 3 columnas tipo Moodle
  if (headerRowIdx === -1) {
    const firstNonEmpty = rows.findIndex((r) => Array.isArray(r) && r.some((c) => String(c).includes('@')));
    if (firstNonEmpty !== -1) {
      const sample = rows[firstNonEmpty];
      colEmail = sample.findIndex((c) => String(c).includes('@'));
      if (colEmail >= 2) {
        colNombre = 0;
        colApellidos = 1;
        headerRowIdx = firstNonEmpty - 1;
      } else if (colEmail === 1) {
        colNombre = 0;
        colApellidos = -1;
        headerRowIdx = firstNonEmpty - 1;
      }
    }
  }

  if (colEmail === -1) {
    throw new Error(
      'No se pudieron detectar las columnas "Nombre", "Apellido(s)" y "Dirección de correo". Revisa el formato del archivo.'
    );
  }

  const seenInFile = new Set();
  const parsed = [];

  for (let r = headerRowIdx + 1; r < rows.length; r++) {
    const row = rows[r];
    if (!Array.isArray(row)) continue;

    const rawNombre = colNombre >= 0 ? String(row[colNombre] ?? '').trim() : '';
    const rawApellidos = colApellidos >= 0 ? String(row[colApellidos] ?? '').trim() : '';
    const rawEmail = String(row[colEmail] ?? '').trim();

    if (!rawNombre && !rawApellidos && !rawEmail) continue;

    const { email, error } = formatStudentEmail(rawEmail);
    const nombre = normalizePersonName(rawNombre);
    const apellidos = normalizePersonName(rawApellidos, { isSurname: true });

    const isDuplicateInFile = email ? seenInFile.has(email) : false;
    if (email) seenInFile.add(email);

    const isStaff = email ? staffEmailsSet.has(email) : false;
    const alreadyExists = email ? existingEmailsSet.has(email) : false;

    let status = 'new';
    let statusReason = '';

    if (error || !email) {
      status = 'invalid';
      statusReason = error || 'Correo no válido';
    } else if (isDuplicateInFile) {
      status = 'duplicate';
      statusReason = 'Duplicado en el archivo';
    } else if (isStaff) {
      status = 'staff';
      statusReason = 'Coincide con un profesor del centro';
    } else if (alreadyExists) {
      status = 'existing';
      statusReason = 'Ya está en el grupo (se actualizará si cambia el nombre)';
    }

    parsed.push({
      rowNumber: r + 1,
      nombre,
      apellidos,
      email: email || rawEmail,
      rawEmail,
      status,
      statusReason,
      // Por defecto marcamos nuevos y existentes, pero DESMARCAMOS profesores detectados, duplicados e inválidos
      selected: status === 'new' || status === 'existing'
    });
  }

  return parsed;
};

/**
 * Calcula la lista efectiva de alumnos matriculados en una impartición concreta
 * combinando el censo base del grupo + exclusiones + alumnos extra.
 */
export const computeEffectiveStudents = (groupStudents = [], overrideDoc = null) => {
  const excludedSet = new Set(
    (overrideDoc?.excludedEmails || []).map((e) => e.trim().toLowerCase())
  );

  const byEmail = new Map();

  groupStudents.forEach((st) => {
    const email = (st.email || '').trim().toLowerCase();
    if (!email || excludedSet.has(email)) return;
    byEmail.set(email, {
      nombre: st.nombre || '',
      apellidos: st.apellidos || '',
      email,
      source: 'group'
    });
  });

  (overrideDoc?.extraStudents || []).forEach((st) => {
    const email = (st.email || '').trim().toLowerCase();
    if (!email) return;
    byEmail.set(email, {
      nombre: st.nombre || '',
      apellidos: st.apellidos || '',
      email,
      source: 'extra',
      originGroup: st.originGroup || ''
    });
  });

  return Array.from(byEmail.values()).sort((a, b) => {
    const kA = `${a.apellidos}, ${a.nombre}`.toLowerCase();
    const kB = `${b.apellidos}, ${b.nombre}`.toLowerCase();
    return kA.localeCompare(kB, 'es', { sensitivity: 'base' });
  });
};

/**
 * Exporta el cuadro de encuestas (FINAL + Evaluaciones sin siglas docentes,
 * y hoja Profesores únicamente con docentes que hayan autorizado compartir) a Excel (.xlsx).
 */
export const exportAnalyticsToExcel = ({
  academicYearLabel = '',
  department = '',
  template,
  analytics,
  visibleTeacherSummary = []
}) => {
  const wb = XLSX.utils.book_new();
  const closedQuestions = getAllClosedQuestions(template);

  // Hoja 1 (solo si hay docentes que hayan habilitado la compartición): Resumen de Profesores
  if (Array.isArray(visibleTeacherSummary) && visibleTeacherSummary.length > 0) {
    const profHeader = ['Nombre', 'Siglas', 'Media Final'];
    analytics.orderedCampaigns.forEach((c) => {
      profHeader.push(c.titulo);
      profHeader.push('Dif.');
    });

    const profRows = [profHeader];
    visibleTeacherSummary.forEach((t) => {
      const row = [
        t.profesorNombre,
        t.profesorSiglas,
        t.mediaFinal !== null ? Number(t.mediaFinal.toFixed(2)) : ''
      ];
      analytics.orderedCampaigns.forEach((c) => {
        const info = t.perCampaign[c.id];
        row.push(info?.notaPr !== null && info?.notaPr !== undefined ? Number(info.notaPr.toFixed(2)) : '');
        row.push(info?.dif !== null && info?.dif !== undefined ? Number(info.dif.toFixed(2)) : '');
      });
      profRows.push(row);
    });

    const wsProf = XLSX.utils.aoa_to_sheet(profRows);
    XLSX.utils.book_append_sheet(wb, wsProf, 'Profesores');
  }

  // Helper para construir una hoja matriz despersonalizada por módulo (sin fila PROF ni iniciales)
  const buildMatrixSheet = (title, viewData) => {
    const rows = [];
    const rGroups = ['', title];
    const rMods = ['', viewData.mediaGlobal !== null ? Number(viewData.mediaGlobal.toFixed(2)) : ''];
    const rNota = ['', 'NOTA'];
    const rNotaPr = ['', 'Nota PR'];
    const rResp = [
      'Resp.',
      viewData.totalAlumnosGlobal > 0
        ? `${viewData.totalRespuestas || 0}/${viewData.totalAlumnosGlobal}`
        : ''
    ];
    const rPart = ['Part.', viewData.participacionGlobal !== null ? `${Math.round(viewData.participacionGlobal * 100)}%` : ''];

    analytics.groupedColumns.forEach((grp) => {
      grp.columns.forEach((col, cIdx) => {
        const m = viewData.metricsByImp[col.imparticionId];
        rGroups.push(cIdx === 0 ? grp.grupoNombre : '');
        rMods.push(col.asignaturaSigla);
        rNota.push(m?.nota !== null && m?.nota !== undefined ? Number(m.nota.toFixed(2)) : '');
        rNotaPr.push(m?.notaPr !== null && m?.notaPr !== undefined ? Number(m.notaPr.toFixed(2)) : '');
        rResp.push(
          m?.totalAlumnos > 0
            ? `${m.participantes || 0}/${m.totalAlumnos}`
            : m?.participantes > 0
            ? `${m.participantes}/-`
            : ''
        );
        rPart.push(m?.participacion !== null && m?.participacion !== undefined ? `${Math.round(m.participacion * 100)}%` : '');
      });
    });

    rows.push(rGroups, rMods, rNota, rNotaPr, rResp, rPart);

    let lastSection = '';
    closedQuestions.forEach((q) => {
      const secLabel = q.sectionShortTitle !== lastSection ? q.sectionShortTitle : '';
      lastSection = q.sectionShortTitle;
      const rItem = [secLabel, q.shortLabel];
      analytics.groupedColumns.forEach((grp) => {
        grp.columns.forEach((col) => {
          const val = viewData.metricsByImp[col.imparticionId]?.itemScores?.[q.id];
          rItem.push(val !== null && val !== undefined ? Number(val.toFixed(1)) : '');
        });
      });
      rows.push(rItem);
    });

    const rMediaGrupo = ['', 'Media grupo'];
    const rMediaCurso = ['', 'Media curso'];
    const seenCourse = new Set();

    analytics.groupedColumns.forEach((grp) => {
      const gVal = viewData.mediaGrupo[grp.grupoNombre];
      const cVal = viewData.mediaCurso[grp.parsed.cursoKey];
      const showCourse = !seenCourse.has(grp.parsed.cursoKey);
      seenCourse.add(grp.parsed.cursoKey);

      grp.columns.forEach((_, idx) => {
        rMediaGrupo.push(idx === 0 && gVal !== null && gVal !== undefined ? Number(gVal.toFixed(2)) : '');
        rMediaCurso.push(idx === 0 && showCourse && cVal !== null && cVal !== undefined ? Number(cVal.toFixed(2)) : '');
      });
    });

    rows.push(rMediaGrupo, rMediaCurso);
    return XLSX.utils.aoa_to_sheet(rows);
  };

  XLSX.utils.book_append_sheet(wb, buildMatrixSheet('FINAL', analytics.finalView), 'FINAL');

  analytics.orderedCampaigns.forEach((camp, idx) => {
    const safeName = (camp.titulo || `Eval_${idx + 1}`).replace(/[\\/?*[\]:]/g, '').substring(0, 28);
    XLSX.utils.book_append_sheet(
      wb,
      buildMatrixSheet(camp.titulo, analytics.campaignViews[camp.id]),
      safeName || `Eval_${idx + 1}`
    );
  });

  const safeDept = (department || 'Dpto').replace(/[^a-zA-Z0-9_-]/g, '_');
  const safeYear = (academicYearLabel || 'curso').replace(/[^a-zA-Z0-9_-]/g, '_');
  XLSX.writeFile(wb, `Encuestas_Calidad_${safeDept}_${safeYear}.xlsx`);
};
