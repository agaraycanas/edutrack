import {
  DEFAULT_SURVEY_TEMPLATE,
  getAllClosedQuestions,
  getProfessorQuestionIds
} from '../config/surveysConfig';
import { normalizePersonName } from './nameUtils';
import {
  applyParticipationShrinkageByRatio,
  getProfessorSiglas,
  parseGrupoInfo
} from './surveyMetrics';

const SIGLA_EQUIVALENTS = {
  PR: 'PROG',
  RED: 'RL',
  FPR: 'FPR',
  FBD: 'FBD',
  DMV: 'DIW'
};

/**
 * Normaliza siglas de módulo entre cursos históricos para poder comparar su evolución
 * (p. ej. PR -> PROG, RED -> RL, MM -> MMS en IFC1, OA -> OAD en IFC2).
 */
export const canonicalizeModuleSigla = (sigla = '', grupoNombre = '') => {
  const clean = String(sigla || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!clean) return '';
  if (SIGLA_EQUIVALENTS[clean]) return SIGLA_EQUIVALENTS[clean];
  const grpUpper = String(grupoNombre || '').trim().toUpperCase();
  if (clean === 'MM' && grpUpper.startsWith('IFC')) return 'MMS';
  if (clean === 'OA' && grpUpper.startsWith('IFC2')) return 'OAD';
  return clean;
};

/**
 * Normaliza la clave de curso para agrupar líneas paralelas (ej. DAM1d/DAM1v -> DAM1, SMR1a/b -> SMR1).
 */
export const getCanonicalCourseKey = (grupoNombre = '') => {
  const parsed = parseGrupoInfo(grupoNombre);
  return parsed.cursoKey;
};

/**
 * Extrae el año inicial numérico de un label tipo "2024-2025".
 */
export const getAcademicYearOrder = (cursoLabel = '') => {
  const m = String(cursoLabel || '').match(/^(\d{4})/);
  return m ? parseInt(m[1], 10) : 0;
};

const weightedMean = (pairs = []) => {
  let num = 0;
  let den = 0;
  pairs.forEach(({ value, weight }) => {
    if (value !== null && value !== undefined && !Number.isNaN(value) && weight > 0) {
      num += Number(value) * weight;
      den += weight;
    }
  });
  return den > 0 ? num / den : null;
};

/**
 * Calcula NOTA y Nota PR estándar (mismo peso en todos los ítems y media anual) de un registro
 * histórico, aplicando opcionalmente el sesgo de participación (Media Bayesiana hacia 5,0).
 */
export const computeRecordScores = (
  rec,
  template = DEFAULT_SURVEY_TEMPLATE,
  { adjustParticipation = false } = {}
) => {
  const closedQuestions = getAllClosedQuestions(template);
  const profIds = new Set(getProfessorQuestionIds(template));
  const itemScores = rec?.itemScores || {};

  const hasItems = closedQuestions.some(
    (q) => itemScores[q.id] !== null && itemScores[q.id] !== undefined && !Number.isNaN(itemScores[q.id])
  );

  let rawNota = rec?.nota ?? null;
  let rawNotaPr = rec?.notaPr ?? null;

  if (hasItems) {
    const computedNota = weightedMean(
      closedQuestions.map((q) => ({
        value: itemScores[q.id],
        weight: 1
      }))
    );

    const computedNotaPr = weightedMean(
      closedQuestions
        .filter((q) => profIds.has(q.id))
        .map((q) => ({
          value: itemScores[q.id],
          weight: 1
        }))
    );

    rawNota = computedNota !== null ? computedNota : rawNota;
    rawNotaPr = computedNotaPr !== null ? computedNotaPr : rawNotaPr;
  }

  if (!adjustParticipation) {
    return { nota: rawNota, notaPr: rawNotaPr };
  }

  return {
    nota: applyParticipationShrinkageByRatio(rawNota, rec?.participacion),
    notaPr: applyParticipationShrinkageByRatio(rawNotaPr, rec?.participacion)
  };
};

/**
 * Construye el modelo analítico completo histórico + curso actual en vivo.
 */
export const buildHistoricalAnalytics = ({
  historicalRecords = [],
  sharedTeacherRecords = null,
  teacherVisibilityByUid = null,
  liveYearLabel = '',
  liveAnalytics = null,
  usersByUid = {},
  usersByEmail = {},
  template = DEFAULT_SURVEY_TEMPLATE,
  adjustParticipation = false
}) => {
  const allRecords = [];
  const existingYears = new Set();

  historicalRecords.forEach((rec) => {
    const curso = String(rec.cursoAcademicoLabel || '').trim();
    if (!curso) return;
    existingYears.add(curso);
    const { nota, notaPr } = computeRecordScores(rec, template, { adjustParticipation });

    allRecords.push({
      ...rec,
      cursoAcademicoLabel: curso,
      cursoOrden: Number(rec.cursoOrden) || getAcademicYearOrder(curso),
      grupoNombre: rec.grupoNombre || '',
      asignaturaSigla: rec.asignaturaSigla || '',
      asignaturaSiglaCanonica:
        rec.asignaturaSiglaCanonica || canonicalizeModuleSigla(rec.asignaturaSigla, rec.grupoNombre),
      nota,
      notaPr,
      isLive: false
    });
  });

  // Incorporar datos vivos del curso actual en agregados de Dpto/Ciclo/Módulo (despersonalizados)
  if (liveYearLabel && liveAnalytics?.columns?.length > 0 && !existingYears.has(liveYearLabel)) {
    const finalMetrics = liveAnalytics.finalView?.metricsByImp || {};
    liveAnalytics.columns.forEach((col) => {
      const m = finalMetrics[col.imparticionId];
      if (!m || !m.participantes || m.participantes <= 0) return;

      allRecords.push({
        id: `live__${liveYearLabel}__${col.imparticionId}`,
        cursoAcademicoLabel: liveYearLabel,
        cursoOrden: getAcademicYearOrder(liveYearLabel),
        grupoNombre: col.grupoNombre || '',
        asignaturaSigla: col.asignaturaSigla || '',
        asignaturaSiglaCanonica: canonicalizeModuleSigla(col.asignaturaSigla, col.grupoNombre),
        asignaturaNombre: col.asignaturaNombre || col.asignaturaSigla,
        participacion: m.participacion ?? null,
        itemScores: m.itemScores || {},
        nota: m.nota ?? null,
        notaPr: m.notaPr ?? null,
        isLive: true
      });
    });
  }

  // Registros nominales para la sub-pestaña "Por Profesor" (estrictamente filtrados por consentimiento y docentes activos)
  const nominalSourceRecords = [];
  const existingTeacherYears = new Set();
  const baseNominalInput = Array.isArray(sharedTeacherRecords) ? sharedTeacherRecords : [];

  baseNominalInput.forEach((rec) => {
    const curso = String(rec.cursoAcademicoLabel || '').trim();
    if (!curso) return;
    existingTeacherYears.add(curso);
    const { nota, notaPr } = computeRecordScores(rec, template, { adjustParticipation });
    const cleanEmail = rec.profesorEmail ? String(rec.profesorEmail).trim().toLowerCase() : null;
    const matchedUser =
      (rec.profesorUid && usersByUid[rec.profesorUid]) ||
      (cleanEmail && usersByEmail[cleanEmail]) ||
      null;
    if (!matchedUser) return;

    const resolvedName = normalizePersonName(
      `${matchedUser.nombre || ''} ${matchedUser.apellidos || ''}`.trim()
    );

    nominalSourceRecords.push({
      ...rec,
      cursoAcademicoLabel: curso,
      cursoOrden: Number(rec.cursoOrden) || getAcademicYearOrder(curso),
      grupoNombre: rec.grupoNombre || '',
      asignaturaSigla: rec.asignaturaSigla || '',
      asignaturaSiglaCanonica:
        rec.asignaturaSiglaCanonica || canonicalizeModuleSigla(rec.asignaturaSigla, rec.grupoNombre),
      profesorUid: matchedUser.id,
      profesorEmail: matchedUser.email ? matchedUser.email.toLowerCase() : cleanEmail,
      profesorNombre: resolvedName || rec.profesorNombre || null,
      profesorSiglas:
        rec.profesorSiglas || (resolvedName ? getProfessorSiglas(resolvedName, matchedUser) : null),
      nota,
      notaPr,
      isLive: false
    });
  });

  // Incorporar datos vivos del curso actual SOLO para docentes que hayan autorizado compartir con el rol consultante
  if (liveYearLabel && liveAnalytics?.columns?.length > 0 && !existingTeacherYears.has(liveYearLabel)) {
    const finalMetrics = liveAnalytics.finalView?.metricsByImp || {};
    liveAnalytics.columns.forEach((col) => {
      if (!col.profesorId) return;
      if (!teacherVisibilityByUid || !teacherVisibilityByUid[col.profesorId]?.allowed) return;
      const m = finalMetrics[col.imparticionId];
      if (!m || !m.participantes || m.participantes <= 0) return;

      const userObj = usersByUid[col.profesorId];
      if (!userObj) return;
      const email = userObj.email ? userObj.email.trim().toLowerCase() : null;
      const cleanName = normalizePersonName(`${userObj.nombre || ''} ${userObj.apellidos || ''}`.trim());

      nominalSourceRecords.push({
        id: `live__${liveYearLabel}__${col.imparticionId}`,
        cursoAcademicoLabel: liveYearLabel,
        cursoOrden: getAcademicYearOrder(liveYearLabel),
        grupoNombre: col.grupoNombre || '',
        asignaturaSigla: col.asignaturaSigla || '',
        asignaturaSiglaCanonica: canonicalizeModuleSigla(col.asignaturaSigla, col.grupoNombre),
        asignaturaNombre: col.asignaturaNombre || col.asignaturaSigla,
        profesorUid: col.profesorId,
        profesorEmail: email,
        profesorNombre: cleanName || null,
        profesorSiglas: col.profesorSiglas || getProfessorSiglas(cleanName, userObj),
        participacion: m.participacion ?? null,
        itemScores: m.itemScores || {},
        nota: m.nota ?? null,
        notaPr: m.notaPr ?? null,
        isLive: true
      });
    });
  }

  // Ordenar años cronológicamente
  const years = Array.from(new Set(allRecords.map((r) => r.cursoAcademicoLabel))).sort(
    (a, b) => getAcademicYearOrder(a) - getAcademicYearOrder(b)
  );

  // 1. Línea temporal del Departamento, por Ciclo y por Curso
  const departmentTimeline = years.map((curso) => {
    const recs = allRecords.filter((r) => r.cursoAcademicoLabel === curso);
    const notas = recs.map((r) => r.nota).filter((v) => v !== null && v !== undefined);
    const notasPr = recs.map((r) => r.notaPr).filter((v) => v !== null && v !== undefined);
    const parts = recs.map((r) => r.participacion).filter((v) => v !== null && v !== undefined);

    const byCycle = {};
    const byCourse = {};

    recs.forEach((r) => {
      if (r.nota === null || r.nota === undefined) return;
      const parsed = parseGrupoInfo(r.grupoNombre);
      if (!byCycle[parsed.ciclo]) byCycle[parsed.ciclo] = [];
      byCycle[parsed.ciclo].push(r.nota);

      if (!byCourse[parsed.cursoKey]) byCourse[parsed.cursoKey] = [];
      byCourse[parsed.cursoKey].push(r.nota);
    });

    const avgMap = (mapObj) => {
      const out = {};
      Object.entries(mapObj).forEach(([k, vals]) => {
        out[k] = vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
      });
      return out;
    };

    return {
      curso,
      isLive: recs.some((r) => r.isLive),
      modulesCount: recs.length,
      mediaGlobal: notas.length > 0 ? notas.reduce((a, b) => a + b, 0) / notas.length : null,
      mediaPr: notasPr.length > 0 ? notasPr.reduce((a, b) => a + b, 0) / notasPr.length : null,
      participacion: parts.length > 0 ? parts.reduce((a, b) => a + b, 0) / parts.length : null,
      byCycle: avgMap(byCycle),
      byCourse: avgMap(byCourse)
    };
  });

  // 2. Línea temporal por Profesor (solo docentes activos que han autorizado compartir)
  const teacherMap = new Map();
  nominalSourceRecords.forEach((r) => {
    if (!r.profesorNombre && !r.profesorEmail) return;
    const key = r.profesorEmail
      ? `email:${r.profesorEmail}`
      : `name:${String(r.profesorNombre || '').toLowerCase()}`;

    if (!teacherMap.has(key)) {
      teacherMap.set(key, {
        key,
        profesorNombre: r.profesorNombre || r.profesorEmail,
        profesorEmail: r.profesorEmail || null,
        profesorUid: r.profesorUid || null,
        profesorSiglas: r.profesorSiglas || '',
        isLinkedToActiveUser: !!(
          (r.profesorUid && usersByUid[r.profesorUid]) ||
          (r.profesorEmail && usersByEmail[r.profesorEmail])
        ),
        records: []
      });
    }
    const entry = teacherMap.get(key);
    if (!entry.profesorUid && r.profesorUid) entry.profesorUid = r.profesorUid;
    if (!entry.profesorEmail && r.profesorEmail) entry.profesorEmail = r.profesorEmail;
    if (!entry.isLinkedToActiveUser) {
      entry.isLinkedToActiveUser = !!(
        (r.profesorUid && usersByUid[r.profesorUid]) ||
        (r.profesorEmail && usersByEmail[r.profesorEmail])
      );
    }
    entry.records.push(r);
  });

  const teacherTimeline = Array.from(teacherMap.values())
    .map((t) => {
      const yearsData = {};
      years.forEach((curso) => {
        const recs = t.records.filter((r) => r.cursoAcademicoLabel === curso);
        if (recs.length === 0) return;
        const prs = recs.map((r) => r.notaPr).filter((v) => v !== null && v !== undefined);
        const notas = recs.map((r) => r.nota).filter((v) => v !== null && v !== undefined);
        const parts = recs.map((r) => r.participacion).filter((v) => v !== null && v !== undefined);
        yearsData[curso] = {
          notaPr: prs.length > 0 ? prs.reduce((a, b) => a + b, 0) / prs.length : null,
          nota: notas.length > 0 ? notas.reduce((a, b) => a + b, 0) / notas.length : null,
          participacion: parts.length > 0 ? parts.reduce((a, b) => a + b, 0) / parts.length : null,
          isLive: recs.some((r) => r.isLive),
          modules: recs
            .map((r) => ({
              id: r.id,
              grupoNombre: r.grupoNombre,
              asignaturaSigla: r.asignaturaSigla,
              nota: r.nota,
              notaPr: r.notaPr,
              participacion: r.participacion,
              isLive: r.isLive
            }))
            .sort((a, b) =>
              `${a.grupoNombre}_${a.asignaturaSigla}`.localeCompare(
                `${b.grupoNombre}_${b.asignaturaSigla}`,
                'es',
                { numeric: true }
              )
            )
        };
      });

      const activeYears = years.filter((y) => yearsData[y]);
      const prVals = activeYears
        .map((y) => yearsData[y].notaPr)
        .filter((v) => v !== null && v !== undefined);
      const notaVals = activeYears
        .map((y) => yearsData[y].nota)
        .filter((v) => v !== null && v !== undefined);

      let trend = null;
      if (prVals.length >= 2) {
        trend = prVals[prVals.length - 1] - prVals[prVals.length - 2];
      }

      const historicalDocIds = t.records.filter((r) => !r.isLive).map((r) => r.id);

      return {
        key: t.key,
        profesorNombre: t.profesorNombre,
        profesorEmail: t.profesorEmail,
        profesorUid: t.profesorUid,
        profesorSiglas: t.profesorSiglas,
        isLinkedToActiveUser: t.isLinkedToActiveUser,
        historicalDocIds,
        years: yearsData,
        yearsCount: activeYears.length,
        lastYear: activeYears[activeYears.length - 1] || null,
        overallNotaPr: prVals.length > 0 ? prVals.reduce((a, b) => a + b, 0) / prVals.length : null,
        overallNota: notaVals.length > 0 ? notaVals.reduce((a, b) => a + b, 0) / notaVals.length : null,
        trend
      };
    })
    .sort((a, b) => (a.profesorNombre || '').localeCompare(b.profesorNombre || '', 'es', { sensitivity: 'base' }));

  // 3. Línea temporal por Módulo (agrupado por cursoKey + sigla canónica, ej. DAW2__DWES)
  const moduleMap = new Map();
  allRecords.forEach((r) => {
    const parsed = parseGrupoInfo(r.grupoNombre);
    const sigla = r.asignaturaSiglaCanonica || canonicalizeModuleSigla(r.asignaturaSigla, r.grupoNombre);
    if (!sigla) return;
    const key = `${parsed.cursoKey}__${sigla}`;

    if (!moduleMap.has(key)) {
      moduleMap.set(key, {
        key,
        ciclo: parsed.ciclo,
        nivel: parsed.nivel,
        cursoKey: parsed.cursoKey,
        sortKey: `${parsed.ciclo}_${parsed.nivel}_${sigla}`,
        sigla,
        records: []
      });
    }
    moduleMap.get(key).records.push(r);
  });

  const moduleTimeline = Array.from(moduleMap.values())
    .map((mod) => {
      const yearsData = {};
      const parallelSet = new Set();
      years.forEach((curso) => {
        const recs = mod.records.filter((r) => r.cursoAcademicoLabel === curso);
        if (recs.length === 0) return;
        const notas = recs.map((r) => r.nota).filter((v) => v !== null && v !== undefined);
        const prs = recs.map((r) => r.notaPr).filter((v) => v !== null && v !== undefined);
        const parts = recs.map((r) => r.participacion).filter((v) => v !== null && v !== undefined);
        const byGroup = {};
        recs.forEach((r) => {
          const gName = r.grupoNombre || mod.cursoKey;
          parallelSet.add(gName);
          byGroup[gName] = {
            nota: r.nota,
            notaPr: r.notaPr,
            isLive: r.isLive
          };
        });
        yearsData[curso] = {
          nota: notas.length > 0 ? notas.reduce((a, b) => a + b, 0) / notas.length : null,
          notaPr: prs.length > 0 ? prs.reduce((a, b) => a + b, 0) / prs.length : null,
          participacion: parts.length > 0 ? parts.reduce((a, b) => a + b, 0) / parts.length : null,
          isLive: recs.some((r) => r.isLive),
          byGroup,
          entries: recs
            .map((r) => ({
              grupoNombre: r.grupoNombre,
              asignaturaSigla: r.asignaturaSigla,
              nota: r.nota,
              notaPr: r.notaPr,
              participacion: r.participacion,
              isLive: r.isLive
            }))
            .sort((a, b) => a.grupoNombre.localeCompare(b.grupoNombre, 'es', { numeric: true }))
        };
      });

      const activeYears = years.filter((y) => yearsData[y]);
      const notaVals = activeYears
        .map((y) => yearsData[y].nota)
        .filter((v) => v !== null && v !== undefined);
      const trend = notaVals.length >= 2 ? notaVals[notaVals.length - 1] - notaVals[notaVals.length - 2] : null;
      const parallelGroups = Array.from(parallelSet).sort((a, b) =>
        a.localeCompare(b, 'es', { numeric: true })
      );

      return {
        key: mod.key,
        ciclo: mod.ciclo,
        nivel: mod.nivel,
        cursoKey: mod.cursoKey,
        sigla: mod.sigla,
        sortKey: mod.sortKey,
        parallelGroups,
        years: yearsData,
        yearsCount: activeYears.length,
        overallNota: notaVals.length > 0 ? notaVals.reduce((a, b) => a + b, 0) / notaVals.length : null,
        trend
      };
    })
    .sort((a, b) => a.sortKey.localeCompare(b.sortKey, 'es', { numeric: true }));

  // 4. Línea temporal por Grupo+Módulo (sin agrupar paralelos, ej. SMR2A__AW, SMR2B__AW)
  const moduleGroupMap = new Map();
  allRecords.forEach((r) => {
    const parsed = parseGrupoInfo(r.grupoNombre);
    const sigla = r.asignaturaSiglaCanonica || canonicalizeModuleSigla(r.asignaturaSigla, r.grupoNombre);
    const grupoNorm = String(r.grupoNombre || parsed.cursoKey).trim();
    if (!sigla || !grupoNorm) return;
    const key = `${grupoNorm}__${sigla}`;

    if (!moduleGroupMap.has(key)) {
      moduleGroupMap.set(key, {
        key,
        ciclo: parsed.ciclo,
        nivel: parsed.nivel,
        cursoKey: grupoNorm,
        sortKey: `${parsed.sortKey}_${sigla}`,
        sigla,
        records: []
      });
    }
    moduleGroupMap.get(key).records.push(r);
  });

  const moduleGroupTimeline = Array.from(moduleGroupMap.values())
    .map((mod) => {
      const yearsData = {};
      years.forEach((curso) => {
        const recs = mod.records.filter((r) => r.cursoAcademicoLabel === curso);
        if (recs.length === 0) return;
        const notas = recs.map((r) => r.nota).filter((v) => v !== null && v !== undefined);
        const prs = recs.map((r) => r.notaPr).filter((v) => v !== null && v !== undefined);
        const parts = recs.map((r) => r.participacion).filter((v) => v !== null && v !== undefined);
        yearsData[curso] = {
          nota: notas.length > 0 ? notas.reduce((a, b) => a + b, 0) / notas.length : null,
          notaPr: prs.length > 0 ? prs.reduce((a, b) => a + b, 0) / prs.length : null,
          participacion: parts.length > 0 ? parts.reduce((a, b) => a + b, 0) / parts.length : null,
          isLive: recs.some((r) => r.isLive),
          entries: recs.map((r) => ({
            grupoNombre: r.grupoNombre,
            asignaturaSigla: r.asignaturaSigla,
            nota: r.nota,
            notaPr: r.notaPr,
            participacion: r.participacion,
            isLive: r.isLive
          }))
        };
      });

      const activeYears = years.filter((y) => yearsData[y]);
      const notaVals = activeYears
        .map((y) => yearsData[y].nota)
        .filter((v) => v !== null && v !== undefined);
      const trend = notaVals.length >= 2 ? notaVals[notaVals.length - 1] - notaVals[notaVals.length - 2] : null;

      return {
        key: mod.key,
        ciclo: mod.ciclo,
        nivel: mod.nivel,
        cursoKey: mod.cursoKey,
        sigla: mod.sigla,
        sortKey: mod.sortKey,
        parallelGroups: [mod.cursoKey],
        years: yearsData,
        yearsCount: activeYears.length,
        overallNota: notaVals.length > 0 ? notaVals.reduce((a, b) => a + b, 0) / notaVals.length : null,
        trend
      };
    })
    .sort((a, b) => a.sortKey.localeCompare(b.sortKey, 'es', { numeric: true }));

  return {
    years,
    totalRecords: allRecords.length,
    departmentTimeline,
    teacherTimeline,
    moduleTimeline,
    moduleGroupTimeline
  };
};
