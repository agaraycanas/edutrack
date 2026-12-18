import {
  DEFAULT_SURVEY_TEMPLATE,
  getAllClosedQuestions,
  getProfessorQuestionIds,
  getQuestionWeight
} from '../config/surveysConfig';
import { normalizePersonName } from './nameUtils';

export const DEFAULT_METRIC_ADJUSTMENTS = {
  adjustParticipation: false,
  weightItems: false,
  weightCampaigns: false
};

/**
 * Media Bayesiana (shrinkage) hacia priorMean (5,0) según participación:
 * con muestras pequeñas tira de la nota hacia 5,0; con alta participación converge a la nota real.
 */
export const applyParticipationShrinkage = (
  score,
  participants,
  totalAlumnos,
  priorMean = 5.0
) => {
  if (score === null || score === undefined || Number.isNaN(score)) return null;
  const n = Number(participants) || 0;
  if (n <= 0) return null;
  const m = totalAlumnos > 0 ? Math.max(3, 0.25 * totalAlumnos) : 5;
  return (n * score + m * priorMean) / (n + m);
};

/**
 * Variante de la Media Bayesiana por tasa de participación p = n/N (usada en registros históricos
 * donde se dispone del porcentaje agregado de participación).
 */
export const applyParticipationShrinkageByRatio = (
  score,
  participationRatio,
  priorMean = 5.0,
  priorWeight = 0.25
) => {
  if (score === null || score === undefined || Number.isNaN(score)) return null;
  if (
    participationRatio === null ||
    participationRatio === undefined ||
    Number.isNaN(participationRatio) ||
    Number(participationRatio) <= 0
  ) {
    return Number(score);
  }
  const clampedP = Math.min(1, Number(participationRatio));
  return (clampedP * Number(score) + priorWeight * priorMean) / (clampedP + priorWeight);
};

const weightedAverage = (pairs = []) => {
  let num = 0;
  let den = 0;
  pairs.forEach(({ value, weight }) => {
    if (value !== null && value !== undefined && !Number.isNaN(value) && weight > 0) {
      num += value * weight;
      den += weight;
    }
  });
  return den > 0 ? num / den : null;
};

/**
 * Genera un hash SHA-256 hexadecimal del correo para registrar la participación
 * sin almacenar el correo en claro ni vincularlo a la respuesta anónima.
 */
export const hashStudentEmail = async (email) => {
  const normalized = (email || '').trim().toLowerCase();
  if (typeof window !== 'undefined' && window.crypto?.subtle) {
    const data = new TextEncoder().encode(`edutrack_encuesta_v1:${normalized}`);
    const hashBuffer = await window.crypto.subtle.digest('SHA-256', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  // Fallback determinista si no hay subtle crypto disponible
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  return (
    (h1 >>> 0).toString(16).padStart(8, '0') +
    (h2 >>> 0).toString(16).padStart(8, '0')
  );
};

/**
 * ID determinista para documento de alumno en grupo.
 * Evita duplicados en ediciones o importaciones concurrentes.
 */
export const buildGroupStudentDocId = (grupoId, email) => {
  const safeEmail = (email || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '_');
  return `${grupoId}__${safeEmail}`;
};

/**
 * Convierte una media en escala [min..max] (por defecto 1..6) a escala [0..10].
 * Fórmula exacta del departamento: (media - 1) * (10 / 5) = (media - 1) * 2
 */
export const scaleToTen = (meanRaw, scaleMin = 1, scaleMax = 6) => {
  if (meanRaw === null || meanRaw === undefined || Number.isNaN(meanRaw)) return null;
  const span = scaleMax - scaleMin;
  if (span <= 0) return null;
  return ((meanRaw - scaleMin) * 10) / span;
};

export const formatScore = (val, decimals = 1) => {
  if (val === null || val === undefined || Number.isNaN(val)) return '-';
  return Number(val).toFixed(decimals).replace('.', ',');
};

export const formatDelta = (delta) => {
  if (delta === null || delta === undefined || Number.isNaN(delta)) return null;
  const rounded = Math.round(delta * 10) / 10;
  if (Math.abs(rounded) < 0.05) return { text: '0,0', dir: 'flat', value: 0 };
  return {
    text: `${rounded > 0 ? '+' : ''}${rounded.toFixed(1).replace('.', ',')}`,
    dir: rounded > 0 ? 'up' : 'down',
    value: rounded
  };
};

export const formatPercent = (ratio) => {
  if (ratio === null || ratio === undefined || Number.isNaN(ratio)) return '-';
  return `${Math.round(ratio * 100)}%`;
};

export const formatParticipationRatio = (participantes, totalAlumnos) => {
  const p = Number(participantes) || 0;
  const t = Number(totalAlumnos) || 0;
  if (t > 0) return `${p}/${t}`;
  if (p > 0) return `${p}/-`;
  return '-';
};

/**
 * Parsea el nombre de grupo (DAM1d, DAM1v, DAW2, SMR1A, IFC2) para agrupar y ordenar.
 */
export const parseGrupoInfo = (grupoNombre = '') => {
  const raw = String(grupoNombre || '').trim();
  const match = raw.match(/^([A-Za-z]+)([0-9])(.*)$/);
  if (match) {
    const ciclo = match[1].toUpperCase();
    const nivel = parseInt(match[2], 10);
    const sufijo = match[3] || '';
    return {
      ciclo,
      nivel,
      sufijo,
      cursoKey: `${ciclo}${nivel}`,
      sortKey: `${ciclo}_${nivel}_${sufijo.toLowerCase()}`
    };
  }
  return {
    ciclo: raw.toUpperCase() || 'OTROS',
    nivel: 99,
    sufijo: '',
    cursoKey: raw.toUpperCase() || 'OTROS',
    sortKey: `ZZZ_${raw.toLowerCase()}`
  };
};

/**
 * Extrae siglas del profesor a partir de nombre completo o datos del perfil.
 */
export const getProfessorSiglas = (nombreCompleto = '', profObj = null) => {
  if (profObj?.nombre && profObj?.apellidos) {
    const n = profObj.nombre.trim().charAt(0).toUpperCase();
    const a = profObj.apellidos.trim().charAt(0).toUpperCase();
    return `${n}${a}`;
  }
  const parts = String(nombreCompleto || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '??';
  if (parts.length === 1) return parts[0].substring(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length >= 3 ? parts.length - 2 : 1][0]}`.toUpperCase();
};

/**
 * Calcula métricas de una lista de respuestas (0-10) para una instancia o conjunto de respuestas.
 */
export const computeResponsesMetrics = (
  responses = [],
  template = DEFAULT_SURVEY_TEMPLATE,
  totalAlumnos = 0,
  options = {}
) => {
  const { adjustParticipation = false, weightItems = false } = options;
  const closedQuestions = getAllClosedQuestions(template);
  const profIds = new Set(getProfessorQuestionIds(template));
  const scaleMin = template.scaleMin ?? 1;
  const scaleMax = template.scaleMax ?? 6;
  const count = responses.length;

  const itemScores = {};
  const itemCounts = {};
  const itemDistributions = {};

  closedQuestions.forEach((q) => {
    let sum = 0;
    let valid = 0;
    const dist = {};
    for (let s = scaleMin; s <= scaleMax; s++) {
      dist[s] = 0;
    }
    responses.forEach((r) => {
      const v = Number(r.ratings?.[q.id]);
      if (!Number.isNaN(v) && v >= scaleMin && v <= scaleMax) {
        sum += v;
        valid++;
        const rounded = Math.round(v);
        if (dist[rounded] !== undefined) {
          dist[rounded] += 1;
        }
      }
    });
    itemCounts[q.id] = valid;
    const rawScore = valid > 0 ? scaleToTen(sum / valid, scaleMin, scaleMax) : null;
    itemScores[q.id] =
      adjustParticipation && rawScore !== null
        ? applyParticipationShrinkage(rawScore, valid, totalAlumnos, 5.0)
        : rawScore;
    itemDistributions[q.id] = dist;
  });

  const nota = weightedAverage(
    closedQuestions.map((q) => ({
      value: itemScores[q.id],
      weight: weightItems ? getQuestionWeight(q) : 1
    }))
  );

  const notaPr = weightedAverage(
    closedQuestions
      .filter((q) => profIds.has(q.id))
      .map((q) => ({
        value: itemScores[q.id],
        weight: weightItems ? getQuestionWeight(q) : 1
      }))
  );

  const participacion = totalAlumnos > 0 ? Math.min(1, count / totalAlumnos) : null;

  return {
    participantes: count,
    totalAlumnos,
    participacion,
    itemScores,
    itemCounts,
    itemDistributions,
    nota,
    notaPr
  };
};

/**
 * Construye el modelo analítico completo para el Jefe de Departamento:
 * - Matriz por campaña individual
 * - Matriz FINAL acumulada (media de evaluaciones con datos)
 * - Indicadores de tendencia (comparativa respecto a evaluación anterior)
 * - Cuadro resumen de profesores y cuadro resumen por curso/ciclo
 */
export const buildDepartmentAnalytics = ({
  campaigns = [],
  instances = [],
  responses = [],
  template = DEFAULT_SURVEY_TEMPLATE,
  enrolledCountByImparticion = {},
  options = {}
}) => {
  const {
    adjustParticipation = false,
    weightItems = false,
    weightCampaigns = false
  } = options;
  const closedQuestions = getAllClosedQuestions(template);
  const profIds = new Set(getProfessorQuestionIds(template));

  // Ordenar campañas cronológicamente (orden asc, luego createdAt asc)
  const orderedCampaigns = [...campaigns].sort((a, b) => {
    const ordA = Number(a.orden ?? 999);
    const ordB = Number(b.orden ?? 999);
    if (ordA !== ordB) return ordA - ordB;
    const tA = a.createdAt?.toMillis?.() || 0;
    const tB = b.createdAt?.toMillis?.() || 0;
    return tA - tB;
  });

  // Agrupar respuestas por instanciaId
  const responsesByInst = {};
  responses.forEach((r) => {
    if (!responsesByInst[r.instanciaId]) responsesByInst[r.instanciaId] = [];
    responsesByInst[r.instanciaId].push(r);
  });

  // Catálogo único de columnas (imparticiones) presentes en las instancias
  const columnsMap = {};
  instances.forEach((inst) => {
    if (!columnsMap[inst.imparticionId]) {
      const parsed = parseGrupoInfo(inst.grupoNombre);
      columnsMap[inst.imparticionId] = {
        imparticionId: inst.imparticionId,
        grupoId: inst.grupoId,
        grupoNombre: inst.grupoNombre || 'Sin grupo',
        asignaturaId: inst.asignaturaId,
        asignaturaNombre: inst.asignaturaNombre || inst.asignaturaSigla || 'Módulo',
        asignaturaSigla: inst.asignaturaSigla || 'MOD',
        profesorId: inst.profesorId,
        profesorNombre: normalizePersonName(inst.profesorNombre || '') || 'Profesor',
        profesorSiglas: inst.profesorSiglas || getProfessorSiglas(inst.profesorNombre),
        parsed
      };
    }
  });

  const columns = Object.values(columnsMap).sort((a, b) => {
    if (a.parsed.sortKey !== b.parsed.sortKey) {
      return a.parsed.sortKey.localeCompare(b.parsed.sortKey, 'es', { numeric: true });
    }
    return (a.asignaturaSigla || '').localeCompare(b.asignaturaSigla || '', 'es');
  });

  // Agrupar columnas por grupo y por curso (ciclo+nivel)
  const groupOrder = [];
  const groupsMap = {};
  columns.forEach((col) => {
    if (!groupsMap[col.grupoNombre]) {
      groupsMap[col.grupoNombre] = {
        grupoId: col.grupoId,
        grupoNombre: col.grupoNombre,
        parsed: col.parsed,
        columns: []
      };
      groupOrder.push(col.grupoNombre);
    }
    groupsMap[col.grupoNombre].columns.push(col);
  });
  const groupedColumns = groupOrder.map((gn) => groupsMap[gn]);

  // Agrupar grupos por cursoKey (ej. DAM1 -> [DAM1d, DAM1v])
  const courseOrder = [];
  const coursesMap = {};
  groupedColumns.forEach((grp) => {
    const ck = grp.parsed.cursoKey;
    if (!coursesMap[ck]) {
      coursesMap[ck] = {
        cursoKey: ck,
        ciclo: grp.parsed.ciclo,
        nivel: grp.parsed.nivel,
        groups: []
      };
      courseOrder.push(ck);
    }
    coursesMap[ck].groups.push(grp);
  });
  const courseGroups = courseOrder.map((ck) => coursesMap[ck]);

  // Helper para calcular métricas de una vista a partir de un mapa { imparticionId -> metrics }
  const buildMatrixView = (metricsByImp, prevMetricsByImp = null) => {
    const enrichedByImp = {};
    columns.forEach((col) => {
      const m = metricsByImp[col.imparticionId] || {
        participantes: 0,
        totalAlumnos: enrolledCountByImparticion[col.imparticionId] || 0,
        participacion: null,
        itemScores: {},
        nota: null,
        notaPr: null
      };
      const prev = prevMetricsByImp?.[col.imparticionId] || null;
      const itemTrends = {};
      closedQuestions.forEach((q) => {
        const curV = m.itemScores?.[q.id];
        const prevV = prev?.itemScores?.[q.id];
        itemTrends[q.id] =
          curV !== null && curV !== undefined && prevV !== null && prevV !== undefined
            ? curV - prevV
            : null;
      });
      enrichedByImp[col.imparticionId] = {
        ...m,
        notaTrend:
          m.nota !== null && prev?.nota !== null && prev?.nota !== undefined
            ? m.nota - prev.nota
            : null,
        notaPrTrend:
          m.notaPr !== null && prev?.notaPr !== null && prev?.notaPr !== undefined
            ? m.notaPr - prev.notaPr
            : null,
        itemTrends
      };
    });

    // Media por grupo
    const mediaGrupo = {};
    groupedColumns.forEach((grp) => {
      const notas = grp.columns
        .map((c) => enrichedByImp[c.imparticionId]?.nota)
        .filter((v) => v !== null && v !== undefined);
      mediaGrupo[grp.grupoNombre] =
        notas.length > 0 ? notas.reduce((a, b) => a + b, 0) / notas.length : null;
    });

    // Media por curso (media de las medias de grupo que tengan datos)
    const mediaCurso = {};
    courseGroups.forEach((cg) => {
      const gMeans = cg.groups
        .map((g) => mediaGrupo[g.grupoNombre])
        .filter((v) => v !== null && v !== undefined);
      mediaCurso[cg.cursoKey] =
        gMeans.length > 0 ? gMeans.reduce((a, b) => a + b, 0) / gMeans.length : null;
    });

    // Media global (media de todas las columnas con nota, igual que celda B22 del Excel)
    const allNotas = columns
      .map((c) => enrichedByImp[c.imparticionId]?.nota)
      .filter((v) => v !== null && v !== undefined);
    const mediaGlobal =
      allNotas.length > 0 ? allNotas.reduce((a, b) => a + b, 0) / allNotas.length : null;

    // Participación global (media de % participación de columnas con datos)
    const allParts = columns
      .map((c) => enrichedByImp[c.imparticionId]?.participacion)
      .filter((v) => v !== null && v !== undefined);
    const participacionGlobal =
      allParts.length > 0 ? allParts.reduce((a, b) => a + b, 0) / allParts.length : null;

    const totalRespuestas = columns.reduce(
      (acc, c) => acc + (enrichedByImp[c.imparticionId]?.participantes || 0),
      0
    );

    const totalAlumnosGlobal = columns.reduce(
      (acc, c) => acc + (enrichedByImp[c.imparticionId]?.totalAlumnos || 0),
      0
    );

    return {
      metricsByImp: enrichedByImp,
      mediaGrupo,
      mediaCurso,
      mediaGlobal,
      participacionGlobal,
      totalRespuestas,
      totalAlumnosGlobal
    };
  };

  // 1. Calcular vista por cada campaña individual
  const campaignViews = {};
  const rawMetricsByCampaign = {};

  orderedCampaigns.forEach((camp, idx) => {
    const campInsts = instances.filter((i) => i.campanaId === camp.id);
    const metricsByImp = {};
    campInsts.forEach((inst) => {
      const resps = responsesByInst[inst.id] || [];
      const totalAlu =
        inst.estado === 'cerrada' && inst.totalAlumnosSnapshot > 0
          ? inst.totalAlumnosSnapshot
          : enrolledCountByImparticion[inst.imparticionId] ?? inst.totalAlumnosSnapshot ?? 0;
      metricsByImp[inst.imparticionId] = {
        ...computeResponsesMetrics(resps, template, totalAlu, {
          adjustParticipation,
          weightItems
        }),
        instanciaId: inst.id,
        estado: inst.estado
      };
    });
    rawMetricsByCampaign[camp.id] = metricsByImp;
    const prevCamp = idx > 0 ? orderedCampaigns[idx - 1] : null;
    const prevMetrics = prevCamp ? rawMetricsByCampaign[prevCamp.id] : null;
    campaignViews[camp.id] = buildMatrixView(metricsByImp, prevMetrics);
  });

  // 2. Calcular vista FINAL (media de las evaluaciones disponibles con respuestas para cada ítem)
  const finalRawMetrics = {};

  columns.forEach((col) => {
    const impId = col.imparticionId;
    const evalsWithData = orderedCampaigns
      .map((c) => rawMetricsByCampaign[c.id]?.[impId])
      .filter((m) => m && m.participantes > 0);

    if (evalsWithData.length === 0) {
      const evalsWithEnrolled = orderedCampaigns
        .map((c) => rawMetricsByCampaign[c.id]?.[impId])
        .filter((m) => m && m.totalAlumnos > 0);
      const totalAlumnosZero =
        evalsWithEnrolled.reduce((acc, m) => acc + (m.totalAlumnos || 0), 0) ||
        enrolledCountByImparticion[impId] ||
        0;
      finalRawMetrics[impId] = {
        participantes: 0,
        totalAlumnos: totalAlumnosZero,
        participacion: totalAlumnosZero > 0 ? 0 : null,
        itemScores: {},
        itemDistributions: {},
        nota: null,
        notaPr: null,
        evalsCount: 0
      };
      return;
    }

    const scaleMin = template.scaleMin ?? 1;
    const scaleMax = template.scaleMax ?? 6;
    const itemScores = {};
    const finalItemDistributions = {};
    closedQuestions.forEach((q) => {
      itemScores[q.id] = weightedAverage(
        evalsWithData.map((m, eIdx) => ({
          value: m.itemScores?.[q.id],
          weight: weightCampaigns ? eIdx + 1 : 1
        }))
      );

      const dist = {};
      for (let s = scaleMin; s <= scaleMax; s++) {
        dist[s] = evalsWithData.reduce(
          (acc, m) => acc + Number(m.itemDistributions?.[q.id]?.[s] || 0),
          0
        );
      }
      finalItemDistributions[q.id] = dist;
    });

    const nota = weightedAverage(
      closedQuestions.map((q) => ({
        value: itemScores[q.id],
        weight: weightItems ? getQuestionWeight(q) : 1
      }))
    );

    const notaPr = weightedAverage(
      closedQuestions
        .filter((q) => profIds.has(q.id))
        .map((q) => ({
          value: itemScores[q.id],
          weight: weightItems ? getQuestionWeight(q) : 1
        }))
    );

    const avgPartVals = evalsWithData
      .map((m) => m.participacion)
      .filter((v) => v !== null && v !== undefined);
    const participacion =
      avgPartVals.length > 0
        ? avgPartVals.reduce((a, b) => a + b, 0) / avgPartVals.length
        : null;

    finalRawMetrics[impId] = {
      participantes: evalsWithData.reduce((acc, m) => acc + (m.participantes || 0), 0),
      totalAlumnos: evalsWithData.reduce((acc, m) => acc + (m.totalAlumnos || 0), 0),
      participacion,
      itemScores,
      itemDistributions: finalItemDistributions,
      nota,
      notaPr,
      evalsCount: evalsWithData.length
    };

    // Si hay al menos 2 evaluaciones con datos, comparamos la última con la penúltima para tendencia
    if (evalsWithData.length >= 2) {
      const latest = evalsWithData[evalsWithData.length - 1];
      const previous = evalsWithData[evalsWithData.length - 2];
      finalRawMetrics[impId].latestVsPrev = {
        notaTrend:
          latest.nota !== null && previous.nota !== null ? latest.nota - previous.nota : null,
        notaPrTrend:
          latest.notaPr !== null && previous.notaPr !== null
            ? latest.notaPr - previous.notaPr
            : null,
        itemTrends: closedQuestions.reduce((acc, q) => {
          const a = latest.itemScores?.[q.id];
          const b = previous.itemScores?.[q.id];
          acc[q.id] = a !== null && a !== undefined && b !== null && b !== undefined ? a - b : null;
          return acc;
        }, {})
      };
    }
  });

  const finalView = buildMatrixView(finalRawMetrics, null);
  // Inyectar las tendencias última-vs-penúltima en la vista FINAL
  columns.forEach((col) => {
    const lvp = finalRawMetrics[col.imparticionId]?.latestVsPrev;
    if (lvp) {
      finalView.metricsByImp[col.imparticionId].notaTrend = lvp.notaTrend;
      finalView.metricsByImp[col.imparticionId].notaPrTrend = lvp.notaPrTrend;
      finalView.metricsByImp[col.imparticionId].itemTrends = lvp.itemTrends;
    }
  });

  // 3. Tabla resumen de Profesores (Nombre, Siglas, Media Final, por evaluación y dif)
  const teachersMap = {};
  columns.forEach((col) => {
    const key = col.profesorId || col.profesorNombre;
    if (!teachersMap[key]) {
      teachersMap[key] = {
        profesorId: col.profesorId,
        profesorNombre: col.profesorNombre,
        profesorSiglas: col.profesorSiglas,
        imparticionIds: []
      };
    }
    teachersMap[key].imparticionIds.push(col.imparticionId);
  });

  const teacherSummary = Object.values(teachersMap)
    .map((t) => {
      const perCampaign = {};
      let prevScore = null;
      orderedCampaigns.forEach((camp) => {
        const view = campaignViews[camp.id];
        const scores = t.imparticionIds
          .map((id) => view.metricsByImp[id]?.notaPr)
          .filter((v) => v !== null && v !== undefined);
        const avg = scores.length > 0 ? scores.reduce((a, b) => a + b, 0) / scores.length : null;
        const dif = avg !== null && prevScore !== null ? avg - prevScore : null;
        perCampaign[camp.id] = { notaPr: avg, dif, modulosEvaluados: scores.length };
        if (avg !== null) prevScore = avg;
      });

      const finalScores = t.imparticionIds
        .map((id) => finalView.metricsByImp[id]?.notaPr)
        .filter((v) => v !== null && v !== undefined);
      const mediaFinal =
        finalScores.length > 0
          ? finalScores.reduce((a, b) => a + b, 0) / finalScores.length
          : null;

      // Tendencia global del profesor (última eval con datos vs penúltima)
      const campScoresWithData = orderedCampaigns
        .map((c) => perCampaign[c.id]?.notaPr)
        .filter((v) => v !== null && v !== undefined);
      const trend =
        campScoresWithData.length >= 2
          ? campScoresWithData[campScoresWithData.length - 1] -
            campScoresWithData[campScoresWithData.length - 2]
          : null;

      return {
        ...t,
        mediaFinal,
        trend,
        perCampaign
      };
    })
    .sort((a, b) => (a.profesorNombre || '').localeCompare(b.profesorNombre || '', 'es'));

  // 4. Tabla resumen por Curso/Ciclo
  const courseSummary = courseGroups.map((cg) => {
    const perCampaign = {};
    let prevScore = null;
    orderedCampaigns.forEach((camp) => {
      const score = campaignViews[camp.id]?.mediaCurso?.[cg.cursoKey] ?? null;
      const dif = score !== null && prevScore !== null ? score - prevScore : null;
      perCampaign[camp.id] = { media: score, dif };
      if (score !== null) prevScore = score;
    });
    const mediaFinal = finalView.mediaCurso[cg.cursoKey] ?? null;
    return {
      cursoKey: cg.cursoKey,
      ciclo: cg.ciclo,
      nivel: cg.nivel,
      groupsCount: cg.groups.length,
      groupNames: cg.groups.map((g) => g.grupoNombre),
      mediaFinal,
      perCampaign
    };
  });

  return {
    orderedCampaigns,
    columns,
    groupedColumns,
    courseGroups,
    finalView,
    campaignViews,
    teacherSummary,
    courseSummary
  };
};

/**
 * Escala cromática para el mapa de calor (Dark Mode legible, fiel al Excel).
 */
export const getScoreHeatmapStyle = (score) => {
  if (score === null || score === undefined || Number.isNaN(score)) {
    return {
      background: 'rgba(255, 255, 255, 0.02)',
      color: 'rgba(148, 163, 184, 0.45)'
    };
  }
  if (score >= 8.5) {
    return {
      background: 'rgba(16, 185, 129, 0.28)',
      color: '#6ee7b7'
    };
  }
  if (score >= 7.0) {
    return {
      background: 'rgba(16, 185, 129, 0.14)',
      color: '#a7f3d0'
    };
  }
  if (score >= 5.5) {
    return {
      background: 'rgba(59, 130, 246, 0.16)',
      color: '#bfdbfe'
    };
  }
  if (score >= 4.0) {
    return {
      background: 'rgba(245, 158, 11, 0.22)',
      color: '#fde68a'
    };
  }
  return {
    background: 'rgba(239, 68, 68, 0.28)',
    color: '#fca5a5'
  };
};

/**
 * Escala cromática para porcentajes de participación (ratio en [0..1]).
 */
export const getParticipationHeatmapStyle = (ratio) => {
  if (ratio === null || ratio === undefined || Number.isNaN(ratio)) {
    return {
      background: 'rgba(255, 255, 255, 0.02)',
      color: 'rgba(148, 163, 184, 0.45)',
      fontWeight: '600'
    };
  }
  if (ratio < 0.20) {
    return {
      background: 'rgba(239, 68, 68, 0.38)',
      color: '#fecaca',
      fontWeight: '800'
    };
  }
  if (ratio < 0.35) {
    return {
      background: 'rgba(249, 115, 22, 0.28)',
      color: '#fed7aa',
      fontWeight: '700'
    };
  }
  if (ratio < 0.50) {
    return {
      background: 'rgba(245, 158, 11, 0.22)',
      color: '#fde68a',
      fontWeight: '700'
    };
  }
  if (ratio < 0.65) {
    return {
      background: 'rgba(132, 204, 22, 0.20)',
      color: '#d9f99d',
      fontWeight: '700'
    };
  }
  if (ratio < 0.80) {
    return {
      background: 'rgba(16, 185, 129, 0.22)',
      color: '#a7f3d0',
      fontWeight: '700'
    };
  }
  return {
    background: 'rgba(16, 185, 129, 0.36)',
    color: '#6ee7b7',
    fontWeight: '800'
  };
};
