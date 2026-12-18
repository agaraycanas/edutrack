import { useState, useEffect, useMemo, useCallback } from 'react';
import { db, auth } from '../../config/firebase';
import {
  collection,
  query,
  where,
  getDocs
} from 'firebase/firestore';
import {
  BarChart3,
  MessageSquareLock,
  TrendingUp,
  TrendingDown,
  Minus,
  Copy,
  Check,
  Users,
  Lock,
  Unlock,
  ExternalLink,
  QrCode,
  UserCheck,
  RotateCcw,
  SlidersHorizontal,
  RefreshCw
} from 'lucide-react';
import {
  DEFAULT_SURVEY_TEMPLATE,
  ensureDefaultTemplateInDb,
  getAllClosedQuestions,
  getQuestionWeight
} from '../../config/surveysConfig';
import {
  computeResponsesMetrics,
  DEFAULT_METRIC_ADJUSTMENTS,
  formatScore,
  formatDelta,
  formatPercent,
  getScoreHeatmapStyle
} from '../../utils/surveyMetrics';
import {
  canonicalizeModuleSigla,
  computeRecordScores,
  getAcademicYearOrder,
  getCanonicalCourseKey
} from '../../utils/surveyHistoryUtils';
import SurveyManageModal from '../../components/surveys/SurveyManageModal';
import GroupSurveyShareModal from '../../components/surveys/GroupSurveyShareModal';
import ItemDistributionModal from '../../components/surveys/ItemDistributionModal';
import SurveyAdjustmentsBar from '../../components/surveys/SurveyAdjustmentsBar';
import { HistoryLineChart } from '../../components/surveys/SurveyHistoryPanel';
import { PrivacyCryptoFooter } from '../../components/surveys/PrivacyCryptoModal';
import {
  PRIVACY_NOTICE_VERSION,
  TeacherPrivacyFirstVisitBanner
} from '../../components/surveys/TeacherPrivacyModal';
import TeacherVisibilityCard from '../../components/surveys/TeacherVisibilityCard';
import { getRosterSummary } from '../../services/rosterService';
import {
  getMySurveyPrivacySettings,
  updateMySurveyPrivacySettings,
  getMyHistoricalSurveys
} from '../../services/surveyService';

const formatCountValue = (val) => {
  if (val === null || val === undefined || Number.isNaN(val)) return '0';
  const rounded = Math.round(Number(val) * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1).replace('.', ',');
};

const buildProfessorStatsByImp = ({
  assignments,
  campaigns,
  instances,
  responses,
  template,
  closedQuestions,
  rosterCountsByImp,
  adjustments
}) => {
  const result = {};

  assignments.forEach((assign) => {
    const impInsts = instances.filter((i) => i.imparticionId === assign.id);
    const perCampaign = {};
    const rosterN = rosterCountsByImp[assign.id] || 0;

    campaigns.forEach((camp, idx) => {
      const inst = impInsts.find((i) => i.campanaId === camp.id);
      const campResps = inst ? responses.filter((r) => r.instanciaId === inst.id) : [];
      const totalAlu = inst?.totalAlumnosSnapshot > 0 ? inst.totalAlumnosSnapshot : rosterN;
      const m = computeResponsesMetrics(campResps, template, totalAlu, {
        adjustParticipation: adjustments.adjustParticipation,
        weightItems: adjustments.weightItems
      });

      let prevM = null;
      for (let j = idx - 1; j >= 0; j--) {
        const prevCand = perCampaign[campaigns[j].id];
        if (prevCand && prevCand.participantes > 0) {
          prevM = prevCand;
          break;
        }
      }

      const itemTrends = {};
      closedQuestions.forEach((q) => {
        const cur = m.itemScores[q.id];
        const prev = prevM?.itemScores?.[q.id];
        itemTrends[q.id] = cur !== null && prev !== null && prev !== undefined ? cur - prev : null;
      });

      perCampaign[camp.id] = {
        ...m,
        instancia: inst || null,
        notaTrend: m.nota !== null && prevM?.nota !== null && prevM?.nota !== undefined ? m.nota - prevM.nota : null,
        notaPrTrend:
          m.notaPr !== null && prevM?.notaPr !== null && prevM?.notaPr !== undefined
            ? m.notaPr - prevM.notaPr
            : null,
        itemTrends
      };
    });

    const withData = campaigns
      .map((c) => perCampaign[c.id])
      .filter((m) => m && m.participantes > 0);

    const scaleMin = template.scaleMin ?? 1;
    const scaleMax = template.scaleMax ?? 6;
    const finalItemScores = {};
    const finalItemDistributions = {};
    closedQuestions.forEach((q) => {
      let num = 0;
      let den = 0;
      withData.forEach((m, eIdx) => {
        const v = m.itemScores[q.id];
        if (v !== null && v !== undefined && !Number.isNaN(v)) {
          const w = adjustments.weightCampaigns ? eIdx + 1 : 1;
          num += v * w;
          den += w;
        }
      });
      finalItemScores[q.id] = den > 0 ? num / den : null;

      const dist = {};
      for (let s = scaleMin; s <= scaleMax; s++) {
        dist[s] = withData.reduce(
          (acc, m) => acc + Number(m.itemDistributions?.[q.id]?.[s] || 0),
          0
        );
      }
      finalItemDistributions[q.id] = dist;
    });

    let allNum = 0;
    let allDen = 0;
    closedQuestions.forEach((q) => {
      const v = finalItemScores[q.id];
      if (v !== null && v !== undefined) {
        const w = adjustments.weightItems ? getQuestionWeight(q) : 1;
        allNum += v * w;
        allDen += w;
      }
    });
    const finalNota = allDen > 0 ? allNum / allDen : null;

    const profIds = new Set(
      closedQuestions.filter((q) => q.isProfessorScore).map((q) => q.id)
    );
    let prNum = 0;
    let prDen = 0;
    closedQuestions
      .filter((q) => profIds.has(q.id))
      .forEach((q) => {
        const v = finalItemScores[q.id];
        if (v !== null && v !== undefined) {
          const w = adjustments.weightItems ? getQuestionWeight(q) : 1;
          prNum += v * w;
          prDen += w;
        }
      });
    const finalNotaPr = prDen > 0 ? prNum / prDen : null;

    const partSource =
      withData.length > 0
        ? withData
        : campaigns
            .map((c) => perCampaign[c.id])
            .filter((m) => m && m.totalAlumnos > 0);

    const avgParticipantes =
      partSource.length > 0
        ? partSource.reduce((acc, m) => acc + m.participantes, 0) / partSource.length
        : 0;
    const avgTotalAlumnos =
      partSource.length > 0
        ? partSource.reduce((acc, m) => acc + m.totalAlumnos, 0) / partSource.length
        : rosterN;

    const partVals = partSource
      .map((m) => m.participacion)
      .filter((v) => v !== null && v !== undefined);
    const finalPart =
      partVals.length > 0
        ? partVals.reduce((a, b) => a + b, 0) / partVals.length
        : avgTotalAlumnos > 0
        ? 0
        : null;

    let finalNotaTrend = null;
    let finalNotaPrTrend = null;
    const finalItemTrends = {};
    if (withData.length >= 2) {
      const latest = withData[withData.length - 1];
      const prev = withData[withData.length - 2];
      finalNotaTrend = latest.nota !== null && prev.nota !== null ? latest.nota - prev.nota : null;
      finalNotaPrTrend =
        latest.notaPr !== null && prev.notaPr !== null ? latest.notaPr - prev.notaPr : null;
      closedQuestions.forEach((q) => {
        const a = latest.itemScores[q.id];
        const b = prev.itemScores[q.id];
        finalItemTrends[q.id] = a !== null && b !== null ? a - b : null;
      });
    }

    result[assign.id] = {
      FINAL: {
        participantes: withData.reduce((acc, m) => acc + m.participantes, 0),
        avgParticipantes,
        avgTotalAlumnos,
        totalAlumnos: avgTotalAlumnos,
        participacion: finalPart,
        itemScores: finalItemScores,
        itemDistributions: finalItemDistributions,
        nota: finalNota,
        notaPr: finalNotaPr,
        notaTrend: finalNotaTrend,
        notaPrTrend: finalNotaPrTrend,
        itemTrends: finalItemTrends,
        evalsCount: withData.length
      },
      perCampaign
    };
  });

  return result;
};

const TrendBadge = ({ delta }) => {
  const info = formatDelta(delta);
  if (!info) return null;
  if (info.dir === 'up') {
    return (
      <span style={{ ...styles.trendPill, background: 'rgba(16, 185, 129, 0.16)', color: '#34d399' }} title="Mejora respecto a la evaluación anterior">
        <TrendingUp size={12} /> {info.text}
      </span>
    );
  }
  if (info.dir === 'down') {
    return (
      <span style={{ ...styles.trendPill, background: 'rgba(239, 68, 68, 0.16)', color: '#f87171' }} title="Descenso respecto a la evaluación anterior">
        <TrendingDown size={12} /> {info.text}
      </span>
    );
  }
  return (
    <span style={{ ...styles.trendPill, background: 'rgba(148, 163, 184, 0.14)', color: '#94a3b8' }} title="Sin variación respecto a la evaluación anterior">
      <Minus size={12} /> {info.text}
    </span>
  );
};

export default function ProfessorSurveys() {
  const activeIesId = localStorage.getItem('activeIesId');
  const [loading, setLoading] = useState(true);
  const [academicYears, setAcademicYears] = useState([]);
  const [selectedYearId, setSelectedYearId] = useState('');

  const [assignments, setAssignments] = useState([]);
  const [campaigns, setCampaigns] = useState([]);
  const [instances, setInstances] = useState([]);
  const [responses, setResponses] = useState([]);
  const [privateComments, setPrivateComments] = useState([]);
  const [historicalRecords, setHistoricalRecords] = useState([]);
  const [moduleHistoryBenchmarks, setModuleHistoryBenchmarks] = useState([]);
  const [staffEmailsSet, setStaffEmailsSet] = useState(new Set());
  const [rosterCountsByImp, setRosterCountsByImp] = useState({});
  const [visibilityLevel, setVisibilityLevel] = useState('private');
  const [privacySaving, setPrivacySaving] = useState(false);
  const [showPrivacyBanner, setShowPrivacyBanner] = useState(false);
  const [ackSaving, setAckSaving] = useState(false);
  const [historyStorageSource, setHistoryStorageSource] = useState(null);
  const [privacyToast, setPrivacyToast] = useState(null);

  const triggerPrivacyToast = useCallback((message, type = 'success') => {
    setPrivacyToast({ message, type });
    setTimeout(() => setPrivacyToast(null), 4000);
  }, []);

  const [selectedView, setSelectedView] = useState('FINAL'); // 'FINAL' | campanaId
  const [selectedImpId, setSelectedImpId] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);
  const [manageModal, setManageModal] = useState({
    isOpen: false,
    instance: null,
    initialMode: null
  });
  const [groupShareModal, setGroupShareModal] = useState({
    isOpen: false,
    campanaId: '',
    campanaTitulo: '',
    grupoId: '',
    grupoNombre: ''
  });
  const [adjustments, setAdjustments] = useState(DEFAULT_METRIC_ADJUSTMENTS);
  const [template, setTemplate] = useState(DEFAULT_SURVEY_TEMPLATE);
  const [distModal, setDistModal] = useState({
    isOpen: false,
    question: null,
    score: null,
    distribution: null,
    contextTitle: '',
    profesorNombre: ''
  });

  const closedQuestions = useMemo(() => getAllClosedQuestions(template), [template]);

  // Cargar plantilla activa con sus pesos personalizados
  useEffect(() => {
    let active = true;
    ensureDefaultTemplateInDb(db).then((tpl) => {
      if (active && tpl) setTemplate(tpl);
    });
    return () => {
      active = false;
    };
  }, []);

  // 1. Cargar cursos académicos
  useEffect(() => {
    const fetchYears = async () => {
      if (!activeIesId) return;
      try {
        const snap = await getDocs(
          query(collection(db, 'cursos_academicos'), where('iesId', '==', activeIesId))
        );
        const list = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .sort((a, b) => (Number(b.añoInicio) || 0) - (Number(a.añoInicio) || 0));
        setAcademicYears(list);

        const now = new Date();
        const curStart = now.getMonth() >= 8 ? now.getFullYear() : now.getFullYear() - 1;
        const curDoc = list.find((y) => Number(y.añoInicio) === curStart) || list[0];
        if (curDoc) setSelectedYearId(curDoc.id);
      } catch (err) {
        console.error('Error cargando años académicos:', err);
      }
    };
    fetchYears();
  }, [activeIesId]);

  // Cargar preferencias de privacidad docente y estado del banner de primera visita
  useEffect(() => {
    let active = true;
    const localKey = `edutrack_teacher_privacy_ack_${PRIVACY_NOTICE_VERSION}`;
    const localAck = localStorage.getItem(localKey) === '1';

    getMySurveyPrivacySettings()
      .then((res) => {
        if (!active || !res) return;
        setVisibilityLevel(res.visibilityLevel || 'private');
        const acknowledged = !!res.hasAcknowledgedNotice || localAck;
        setShowPrivacyBanner(!acknowledged);
        if (res.hasAcknowledgedNotice) {
          localStorage.setItem(localKey, '1');
        }
      })
      .catch(() => {
        if (!active) return;
        setShowPrivacyBanner(!localAck);
      });

    return () => {
      active = false;
    };
  }, []);

  const handleAcknowledgePrivacyBanner = async () => {
    const localKey = `edutrack_teacher_privacy_ack_${PRIVACY_NOTICE_VERSION}`;
    setAckSaving(true);
    try {
      await updateMySurveyPrivacySettings({ acknowledgeNotice: true });
    } catch {
      // Respaldo local si la Cloud Function aún no se ha desplegado
    } finally {
      localStorage.setItem(localKey, '1');
      setShowPrivacyBanner(false);
      setAckSaving(false);
    }
  };

  // 2. Cargar imparticiones, instancias, respuestas numéricas y comentarios privados del profesor
  const loadProfessorData = useCallback(async () => {
    if (!activeIesId || !selectedYearId || !auth.currentUser) return;
    const uid = auth.currentUser.uid;
    setLoading(true);
    try {
      const userEmail = (auth.currentUser.email || '').trim().toLowerCase();

      const [assignSnap, instSnap, respSnap, commSnap, staffSnap, modBenchSnap] = await Promise.all([
        getDocs(
          query(
            collection(db, 'ies_imparticiones'),
            where('iesId', '==', activeIesId),
            where('cursoAcademicoId', '==', selectedYearId),
            where('usuarioId', '==', uid)
          )
        ),
        getDocs(
          query(
            collection(db, 'encuesta_instancias'),
            where('iesId', '==', activeIesId),
            where('cursoAcademicoId', '==', selectedYearId),
            where('profesorId', '==', uid)
          )
        ),
        getDocs(
          query(
            collection(db, 'encuesta_respuestas'),
            where('iesId', '==', activeIesId),
            where('cursoAcademicoId', '==', selectedYearId),
            where('profesorId', '==', uid)
          )
        ),
        getDocs(
          query(
            collection(db, 'encuesta_comentarios_privados'),
            where('iesId', '==', activeIesId),
            where('cursoAcademicoId', '==', selectedYearId),
            where('profesorId', '==', uid)
          )
        ),
        getDocs(query(collection(db, 'usuarios'), where('iesIds', 'array-contains', activeIesId))),
        getDocs(query(collection(db, 'encuesta_historicos_modulos'), where('iesId', '==', activeIesId)))
      ]);

      setModuleHistoryBenchmarks(modBenchSnap.docs.map((d) => ({ id: d.id, ...d.data() })));

      // Cargar histórico personal desde Cloud EducaMadrid cifrado (con fallback a Firestore legacy)
      try {
        const myHistRes = await getMyHistoricalSurveys({ iesId: activeIesId });
        setHistoricalRecords(Array.isArray(myHistRes?.records) ? myHistRes.records : []);
        setHistoryStorageSource(myHistRes?.storageSource || null);
      } catch {
        const histPromises = [
          getDocs(query(collection(db, 'encuesta_historicos'), where('profesorUid', '==', uid))),
          ...(userEmail
            ? [getDocs(query(collection(db, 'encuesta_historicos'), where('profesorEmail', '==', userEmail)))]
            : [])
        ];
        const histSnaps = await Promise.all(histPromises);
        const histMap = new Map();
        histSnaps.forEach((snap) => {
          snap.docs.forEach((d) => {
            histMap.set(d.id, { id: d.id, ...d.data() });
          });
        });
        setHistoricalRecords(Array.from(histMap.values()));
        setHistoryStorageSource('firestore_legacy');
      }

      const staffSet = new Set();
      staffSnap.docs.forEach((d) => {
        const em = d.data()?.email;
        if (em) staffSet.add(em.trim().toLowerCase());
      });
      setStaffEmailsSet(staffSet);

      const assigns = assignSnap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => {
          const gCmp = (a.grupoNombre || '').localeCompare(b.grupoNombre || '', 'es', { numeric: true });
          if (gCmp !== 0) return gCmp;
          return (a.asignaturaSigla || '').localeCompare(b.asignaturaSigla || '', 'es');
        });
      setAssignments(assigns);
      setSelectedImpId((prev) =>
        prev && assigns.some((a) => a.id === prev) ? prev : assigns[0]?.id || ''
      );

      // Cargar en paralelo el total efectivo del censo anual (heredado o personalizado)
      if (assigns.length > 0) {
        getRosterSummary({
          iesId: activeIesId,
          cursoAcademicoId: selectedYearId,
          imparticionIds: assigns.map((a) => a.id)
        })
          .then((res) => {
            const counts = {};
            const impMap = res?.imparticiones || {};
            Object.entries(impMap).forEach(([impId, info]) => {
              counts[impId] = Number(info?.effectiveCount) || 0;
            });
            setRosterCountsByImp(counts);
          })
          .catch((err) => {
            console.warn('No se pudo cargar el conteo del censo anual:', err?.message || err);
          });
      } else {
        setRosterCountsByImp({});
      }

      const insts = instSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
      setInstances(insts);
      setResponses(respSnap.docs.map((d) => ({ id: d.id, ...d.data() })));
      setPrivateComments(commSnap.docs.map((d) => ({ id: d.id, ...d.data() })));

      // Reconstruir lista ordenada de campañas a partir de las instancias
      const campMap = {};
      insts.forEach((i) => {
        if (!campMap[i.campanaId]) {
          campMap[i.campanaId] = {
            id: i.campanaId,
            titulo: i.campanaTitulo || 'Evaluación',
            orden: Number(i.campanaOrden ?? 999),
            estado: i.estado
          };
        } else if (i.estado === 'abierta') {
          campMap[i.campanaId].estado = 'abierta';
        } else if (i.estado === 'pendiente' && campMap[i.campanaId].estado === 'cerrada') {
          campMap[i.campanaId].estado = 'pendiente';
        }
      });
      const orderedCamps = Object.values(campMap).sort((a, b) => a.orden - b.orden);
      setCampaigns(orderedCamps);
      setSelectedView((prev) =>
        prev === 'FINAL' || orderedCamps.some((c) => c.id === prev) ? prev : 'FINAL'
      );
    } catch (err) {
      console.error('Error cargando encuestas del profesor:', err);
    } finally {
      setLoading(false);
    }
  }, [activeIesId, selectedYearId]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadProfessorData();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadProfessorData]);

  const handleChangeVisibility = async ({ visibilityLevel: nextLevel, anonymizeClosedNow = false }) => {
    setPrivacySaving(true);
    try {
      const res = await updateMySurveyPrivacySettings({
        visibilityLevel: nextLevel,
        anonymizeClosedNow,
        cursoAcademicoId: selectedYearId || ''
      });
      setVisibilityLevel(res?.visibilityLevel || nextLevel);
      if (nextLevel === 'anon_close' && anonymizeClosedNow) {
        triggerPrivacyToast(
          res?.anonymizedInstances > 0
            ? `Privacidad actualizada. Se anonimizaron ${res.anonymizedInstances} encuestas cerradas.`
            : 'Privacidad actualizada: las próximas encuestas se anonimizarán al cerrarse.'
        );
        await loadProfessorData();
      } else {
        triggerPrivacyToast('Preferencia de visibilidad actualizada correctamente.');
      }
    } catch (err) {
      triggerPrivacyToast(err?.message || 'No se pudo actualizar la preferencia de privacidad.', 'error');
    } finally {
      setPrivacySaving(false);
    }
  };

  // Calcular métricas por impartición y campaña + FINAL + tendencias
  const moduleStatsByImp = useMemo(
    () =>
      buildProfessorStatsByImp({
        assignments,
        campaigns,
        instances,
        responses,
        template,
        closedQuestions,
        rosterCountsByImp,
        adjustments
      }),
    [assignments, campaigns, instances, responses, template, closedQuestions, rosterCountsByImp, adjustments]
  );

  // Versión homogénea para comparativa histórica (solo aplica Part.; Pond. y Camp. quedan con peso estándar)
  const liveHistoryStatsByImp = useMemo(() => {
    const raw = buildProfessorStatsByImp({
      assignments,
      campaigns,
      instances,
      responses,
      template,
      closedQuestions,
      rosterCountsByImp,
      adjustments: {
        adjustParticipation: adjustments.adjustParticipation,
        weightItems: false,
        weightCampaigns: false
      }
    });
    const out = {};
    Object.entries(raw).forEach(([impId, val]) => {
      const fin = val.FINAL;
      out[impId] = {
        participantes: fin.participantes,
        participacion: fin.participacion,
        nota: fin.nota,
        notaPr: fin.notaPr
      };
    });
    return out;
  }, [assignments, campaigns, instances, responses, template, closedQuestions, rosterCountsByImp, adjustments.adjustParticipation]);

  const selectedAssignment = useMemo(
    () => assignments.find((a) => a.id === selectedImpId) || null,
    [assignments, selectedImpId]
  );

  const selectedMetrics = useMemo(() => {
    if (!selectedAssignment) return null;
    const entry = moduleStatsByImp[selectedAssignment.id];
    if (!entry) return null;
    return selectedView === 'FINAL' ? entry.FINAL : entry.perCampaign[selectedView] || null;
  }, [selectedAssignment, moduleStatsByImp, selectedView]);

  const selectedModuleInstances = useMemo(() => {
    if (!selectedAssignment) return [];
    return instances
      .filter((i) => i.imparticionId === selectedAssignment.id)
      .sort((a, b) => (Number(a.campanaOrden) || 0) - (Number(b.campanaOrden) || 0));
  }, [selectedAssignment, instances]);

  const personalHistoryTimeline = useMemo(() => {
    const byYear = new Map();
    historicalRecords.forEach((rec) => {
      const curso = String(rec.cursoAcademicoLabel || '').trim();
      if (!curso) return;
      const { nota, notaPr } = computeRecordScores(rec, template, {
        adjustParticipation: adjustments.adjustParticipation
      });
      if (!byYear.has(curso)) {
        byYear.set(curso, { curso, modules: [], isLive: false });
      }
      byYear.get(curso).modules.push({
        grupoNombre: rec.grupoNombre || '',
        asignaturaSigla: rec.asignaturaSigla || '',
        nota,
        notaPr,
        participacion: rec.participacion ?? null
      });
    });

    const curYearLabel = academicYears.find((y) => y.id === selectedYearId)?.nombre || '';
    if (curYearLabel && !byYear.has(curYearLabel) && assignments.length > 0) {
      const liveMods = assignments
        .map((a) => {
          const fin = liveHistoryStatsByImp[a.id];
          if (!fin || !fin.participantes) return null;
          return {
            grupoNombre: a.grupoNombre || '',
            asignaturaSigla: a.asignaturaSigla || '',
            nota: fin.nota,
            notaPr: fin.notaPr,
            participacion: fin.participacion
          };
        })
        .filter(Boolean);
      if (liveMods.length > 0) {
        byYear.set(curYearLabel, { curso: curYearLabel, modules: liveMods, isLive: true });
      }
    }

    return Array.from(byYear.values())
      .map((y) => {
        const prs = y.modules.map((m) => m.notaPr).filter((v) => v !== null && v !== undefined);
        const notas = y.modules.map((m) => m.nota).filter((v) => v !== null && v !== undefined);
        return {
          ...y,
          mediaPr: prs.length > 0 ? prs.reduce((a, b) => a + b, 0) / prs.length : null,
          mediaNota: notas.length > 0 ? notas.reduce((a, b) => a + b, 0) / notas.length : null
        };
      })
      .sort((a, b) => getAcademicYearOrder(a.curso) - getAcademicYearOrder(b.curso));
  }, [
    historicalRecords,
    template,
    adjustments.adjustParticipation,
    academicYears,
    selectedYearId,
    assignments,
    liveHistoryStatsByImp
  ]);

  const personalHistoryByYear = useMemo(
    () => new Map(personalHistoryTimeline.map((y) => [y.curso, y])),
    [personalHistoryTimeline]
  );

  const ownHistoricalIds = useMemo(
    () => new Set(historicalRecords.map((r) => r.id)),
    [historicalRecords]
  );

  const selectedModuleHistory = useMemo(() => {
    if (!selectedAssignment) return { cursoKey: '', sigla: '', years: [] };
    const targetCursoKey = getCanonicalCourseKey(selectedAssignment.grupoNombre);
    const targetSigla = canonicalizeModuleSigla(
      selectedAssignment.asignaturaSigla,
      selectedAssignment.grupoNombre
    );
    if (!targetCursoKey || !targetSigla) return { cursoKey: targetCursoKey, sigla: targetSigla, years: [] };

    const byYear = new Map();
    moduleHistoryBenchmarks.forEach((rec) => {
      const recCursoKey = rec.cursoKey || getCanonicalCourseKey(rec.grupoNombre);
      const recSigla =
        rec.asignaturaSiglaCanonica || canonicalizeModuleSigla(rec.asignaturaSigla, rec.grupoNombre);
      if (recCursoKey !== targetCursoKey || recSigla !== targetSigla) return;

      const curso = String(rec.cursoAcademicoLabel || '').trim();
      if (!curso) return;
      const { nota, notaPr } = computeRecordScores(rec, template, {
        adjustParticipation: adjustments.adjustParticipation
      });
      if (!byYear.has(curso)) {
        byYear.set(curso, { curso, entries: [], isLive: false });
      }
      byYear.get(curso).entries.push({
        grupoNombre: rec.grupoNombre || targetCursoKey,
        nota,
        notaPr,
        isOwn: ownHistoricalIds.has(rec.id),
        isLive: false
      });
    });

    const curYearLabel = academicYears.find((y) => y.id === selectedYearId)?.nombre || '';
    const liveFin = liveHistoryStatsByImp[selectedAssignment.id];
    if (curYearLabel && !byYear.has(curYearLabel) && liveFin && liveFin.participantes > 0) {
      byYear.set(curYearLabel, {
        curso: curYearLabel,
        isLive: true,
        entries: [
          {
            grupoNombre: selectedAssignment.grupoNombre || targetCursoKey,
            nota: liveFin.nota,
            notaPr: liveFin.notaPr,
            isOwn: true,
            isLive: true
          }
        ]
      });
    }

    const years = Array.from(byYear.values())
      .map((y) => {
        const notas = y.entries.map((e) => e.nota).filter((v) => v !== null && v !== undefined);
        const ownPrs = y.entries
          .filter((e) => e.isOwn)
          .map((e) => e.notaPr)
          .filter((v) => v !== null && v !== undefined);
        return {
          ...y,
          entries: [...y.entries].sort((a, b) =>
            a.grupoNombre.localeCompare(b.grupoNombre, 'es', { numeric: true })
          ),
          mediaNota: notas.length > 0 ? notas.reduce((a, b) => a + b, 0) / notas.length : null,
          ownNotaPr: ownPrs.length > 0 ? ownPrs.reduce((a, b) => a + b, 0) / ownPrs.length : null,
          hasOwn: y.entries.some((e) => e.isOwn)
        };
      })
      .sort((a, b) => getAcademicYearOrder(a.curso) - getAcademicYearOrder(b.curso));

    return { cursoKey: targetCursoKey, sigla: targetSigla, years };
  }, [
    selectedAssignment,
    moduleHistoryBenchmarks,
    ownHistoricalIds,
    template,
    adjustments.adjustParticipation,
    academicYears,
    selectedYearId,
    liveHistoryStatsByImp
  ]);

  // Grupos en los que imparte el profesor para mostrar botones de "Enlace QR" por grupo (Opción B)
  const groupQrByCampaign = useMemo(() => {
    const targetCampaigns =
      selectedView === 'FINAL'
        ? campaigns.filter((c) => c.estado !== 'cerrada')
        : campaigns.filter((c) => c.id === selectedView && c.estado !== 'cerrada');

    return targetCampaigns
      .map((camp) => {
        const groupMap = new Map();
        instances
          .filter((inst) => inst.campanaId === camp.id && inst.grupoId)
          .forEach((inst) => {
            if (!groupMap.has(inst.grupoId)) {
              groupMap.set(inst.grupoId, {
                grupoId: inst.grupoId,
                grupoNombre: inst.grupoNombre || 'Grupo'
              });
            }
          });
        const groups = Array.from(groupMap.values()).sort((a, b) =>
          a.grupoNombre.localeCompare(b.grupoNombre, 'es', { numeric: true })
        );
        return { campaign: camp, groups };
      })
      .filter((entry) => entry.groups.length > 0);
  }, [campaigns, instances, selectedView]);

  // Comentarios abiertos privados del módulo seleccionado, ordenados alfabéticamente para NO revelar orden cronológico
  const selectedOpenCommentsByQuestion = useMemo(() => {
    if (!selectedAssignment) return {};
    const filtered = privateComments.filter((c) => {
      if (c.imparticionId !== selectedAssignment.id) return false;
      if (selectedView !== 'FINAL' && c.campanaId !== selectedView) return false;
      return true;
    });

    const map = {};
    (template.openQuestions || []).forEach((oq) => {
      const texts = filtered
        .map((c) => ({
          text: (c.openAnswers?.[oq.id] || '').trim(),
          campanaId: c.campanaId
        }))
        .filter((item) => item.text.length > 0)
        // Orden lexicográfico en lugar de temporal para blindar anonimato
        .sort((a, b) => a.text.localeCompare(b.text, 'es'));
      map[oq.id] = texts;
    });
    return map;
  }, [selectedAssignment, privateComments, selectedView, template]);

  const totalSelectedComments = useMemo(
    () =>
      Object.values(selectedOpenCommentsByQuestion).reduce((acc, arr) => acc + arr.length, 0),
    [selectedOpenCommentsByQuestion]
  );

  const handleCopyStudentLink = async () => {
    const url = `${window.location.origin}/encuestas`;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
      } else {
        const ta = document.createElement('textarea');
        ta.value = url;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      // Fallback silencioso sin diálogos nativos
    }
  };

  if (loading && assignments.length === 0) {
    return (
      <div style={{ padding: '4rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
        Cargando resultados de tus encuestas...
      </div>
    );
  }

  return (
    <div className="animate-fade-in" style={{ maxWidth: '1280px', margin: '0 auto', paddingBottom: '2.5rem' }}>
      {privacyToast && (
        <div className="toast-container">
          <div className={`toast toast-${privacyToast.type}`}>
            <span>{privacyToast.message}</span>
          </div>
        </div>
      )}

      {/* Header compacto y alineado */}
      <header style={styles.header}>
        <div>
          <h1 style={styles.title}>Mis Encuestas de Calidad</h1>
          <p style={styles.subtitle}>
            Métricas sobre 10, evolución y comentarios anónimos privados de tus módulos
          </p>
        </div>

        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
          <select
            className="input-field"
            value={selectedYearId}
            onChange={(e) => setSelectedYearId(e.target.value)}
            title="Curso académico"
            style={{ height: '36px', padding: '0 2.1rem 0 0.75rem', minWidth: '122px', width: 'auto', fontSize: '0.84rem', borderRadius: '9px' }}
          >
            {academicYears.map((y) => (
              <option key={y.id} value={y.id}>
                {y.nombre}
              </option>
            ))}
          </select>

          <button
            type="button"
            className="btn-icon"
            onClick={loadProfessorData}
            disabled={loading}
            style={{ width: '36px', height: '36px', minWidth: '36px', minHeight: '36px', borderRadius: '9px', background: 'rgba(255,255,255,0.04)', border: '1px solid var(--border-color)', color: 'var(--text-primary)' }}
            title="Actualizar participación y resultados"
          >
            <RefreshCw size={17} style={loading ? { animation: 'spin 1s linear infinite' } : undefined} />
          </button>

          <button
            type="button"
            className="btn-icon"
            onClick={handleCopyStudentLink}
            style={{ width: '36px', height: '36px', minWidth: '36px', minHeight: '36px', borderRadius: '9px', background: 'rgba(255,255,255,0.04)', border: '1px solid var(--border-color)', color: 'var(--text-primary)' }}
            title={copiedLink ? '¡Enlace copiado!' : 'Copiar enlace del portal para alumnos (/encuestas)'}
          >
            {copiedLink ? <Check size={17} color="#34d399" /> : <Copy size={17} />}
          </button>

          <a
            href="/encuestas"
            target="_blank"
            rel="noreferrer"
            className="btn-icon"
            style={{ width: '36px', height: '36px', minWidth: '36px', minHeight: '36px', borderRadius: '9px', background: 'rgba(255,255,255,0.04)', border: '1px solid var(--border-color)', color: 'var(--text-primary)' }}
            title="Abrir el portal del alumno en una nueva pestaña"
          >
            <ExternalLink size={17} />
          </a>
        </div>
      </header>

      <TeacherPrivacyFirstVisitBanner
        visible={showPrivacyBanner}
        onAcknowledge={handleAcknowledgePrivacyBanner}
        acknowledging={ackSaving}
        roleContext="profesor"
        storageSource={historyStorageSource}
      />

      <TeacherVisibilityCard
        visibilityLevel={visibilityLevel}
        saving={privacySaving}
        storageSource={historyStorageSource}
        onChangeVisibility={handleChangeVisibility}
      />

      {campaigns.length === 0 && historicalRecords.length === 0 && moduleHistoryBenchmarks.length === 0 ? (
        <div className="glass-panel" style={{ padding: '3rem 2rem', textAlign: 'center', borderRadius: '18px' }}>
          <BarChart3 size={44} style={{ opacity: 0.3, marginBottom: '0.75rem' }} />
          <h2 style={{ marginBottom: '0.5rem' }}>Aún no hay encuestas publicadas este curso</h2>
          <p style={{ maxWidth: '520px', margin: '0 auto', fontSize: '0.92rem' }}>
            Cuando el Jefe de Departamento publique una convocatoria (p. ej. "1ª Evaluación"), podrás seguir aquí la participación y consultar tus resultados y comentarios anónimos.
          </p>
        </div>
      ) : (
        <>
          {/* Selector de evaluación (FINAL, convocatorias e Histórico) */}
          <div style={styles.evalBar}>
            <button
              type="button"
              onClick={() => setSelectedView('FINAL')}
              style={{
                ...styles.evalPill,
                ...(selectedView === 'FINAL' ? styles.evalPillActive : {})
              }}
            >
              FINAL (Media)
            </button>
            {campaigns.map((camp) => (
              <button
                key={camp.id}
                type="button"
                onClick={() => setSelectedView(camp.id)}
                style={{
                  ...styles.evalPill,
                  ...(selectedView === camp.id ? styles.evalPillActive : {})
                }}
              >
                <span>{camp.titulo}</span>
                <span
                  style={{
                    fontSize: '0.68rem',
                    padding: '1px 6px',
                    borderRadius: '10px',
                    background:
                      camp.estado === 'abierta'
                        ? 'rgba(16, 185, 129, 0.2)'
                        : camp.estado === 'pendiente'
                        ? 'rgba(245, 158, 11, 0.2)'
                        : 'rgba(148, 163, 184, 0.2)',
                    color:
                      camp.estado === 'abierta'
                        ? '#34d399'
                        : camp.estado === 'pendiente'
                        ? '#fbbf24'
                        : '#cbd5e1'
                  }}
                >
                  {camp.estado === 'abierta'
                    ? 'Abierta'
                    : camp.estado === 'pendiente'
                    ? 'Sin abrir'
                    : 'Cerrada'}
                </span>
              </button>
            ))}

            <button
              type="button"
              onClick={() => setSelectedView('HISTORICO')}
              style={{
                ...styles.evalPill,
                ...(selectedView === 'HISTORICO'
                  ? {
                      borderColor: 'rgba(16, 185, 129, 0.5)',
                      background: 'rgba(16, 185, 129, 0.16)',
                      color: '#6ee7b7'
                    }
                  : {})
              }}
              title="Evolución histórica del módulo seleccionado y tu trayectoria global como docente"
            >
              <TrendingUp size={14} />
              <span>Histórico</span>
            </button>

            <div style={{ marginLeft: 'auto' }}>
              <SurveyAdjustmentsBar
                adjustments={adjustments}
                onChange={setAdjustments}
                campaignsCount={campaigns.length}
                disabledKeys={selectedView === 'HISTORICO' ? ['weightItems', 'weightCampaigns'] : []}
              />
            </div>
          </div>

          {campaigns.length === 0 && selectedView !== 'HISTORICO' ? (
            <div className="glass-panel" style={{ padding: '3rem 2rem', textAlign: 'center', borderRadius: '18px' }}>
              <BarChart3 size={44} style={{ opacity: 0.3, marginBottom: '0.75rem' }} />
              <h2 style={{ marginBottom: '0.5rem' }}>Aún no hay encuestas publicadas este curso</h2>
              <p style={{ maxWidth: '520px', margin: '0 auto', fontSize: '0.92rem' }}>
                Cuando el Jefe de Departamento publique una convocatoria (p. ej. "1ª Evaluación"), podrás seguir aquí la participación y consultar tus resultados y comentarios anónimos.
              </p>
            </div>
          ) : (
            <>
              {/* Botones de Enlace QR por grupo (Opción B: un solo enlace por grupo) */}
              {selectedView !== 'HISTORICO' && groupQrByCampaign.length > 0 && (
            <div
              className="glass-panel"
              style={{
                padding: '0.85rem 1.1rem',
                borderRadius: '14px',
                marginBottom: '1.15rem',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.6rem',
                borderColor: 'rgba(99, 102, 241, 0.25)'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.4rem' }}>
                <span style={{ fontSize: '0.82rem', fontWeight: '700', color: '#c7d2fe', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <Users size={14} /> Enlaces QR por grupo (todos los módulos abiertos del grupo)
                </span>
                <span style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>
                  Comparte 1 enlace para todo el grupo o usa «QR / Enlace» en cada módulo abajo
                </span>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                {groupQrByCampaign.map(({ campaign, groups }) => (
                  <div
                    key={campaign.id}
                    style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}
                  >
                    <span className="badge" style={{ fontSize: '0.72rem', background: 'rgba(99, 102, 241, 0.14)', color: '#c7d2fe', borderColor: 'rgba(99, 102, 241, 0.3)' }}>
                      {campaign.titulo}
                    </span>
                    {groups.map((grp) => (
                      <button
                        key={`${campaign.id}__${grp.grupoId}`}
                        type="button"
                        className="btn-secondary"
                        style={{
                          padding: '0.28rem 0.6rem',
                          fontSize: '0.78rem',
                          gap: '5px',
                          borderColor: 'rgba(99, 102, 241, 0.35)',
                          background: 'rgba(99, 102, 241, 0.1)',
                          color: '#e0e7ff'
                        }}
                        title={`Abrir enlace y código QR compartido para todos los módulos abiertos de ${grp.grupoNombre} (${campaign.titulo})`}
                        onClick={() =>
                          setGroupShareModal({
                            isOpen: true,
                            campanaId: campaign.id,
                            campanaTitulo: campaign.titulo,
                            grupoId: grp.grupoId,
                            grupoNombre: grp.grupoNombre
                          })
                        }
                      >
                        <QrCode size={13} />
                        {grp.grupoNombre}
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Tarjetas selector de módulos del profesor */}
          <div style={styles.modulesStrip}>
            {assignments.map((assign) => {
              const entry = moduleStatsByImp[assign.id];
              const m =
                selectedView === 'HISTORICO'
                  ? {
                      ...(entry?.FINAL || {}),
                      ...(liveHistoryStatsByImp[assign.id] || {})
                    }
                  : selectedView === 'FINAL'
                  ? entry?.FINAL
                  : entry?.perCampaign?.[selectedView];
              const isSel = assign.id === selectedImpId;

              return (
                <button
                  key={assign.id}
                  type="button"
                  onClick={() => setSelectedImpId(assign.id)}
                  className="glass-panel"
                  style={{
                    ...styles.moduleSelectorCard,
                    borderColor: isSel ? 'var(--accent-primary)' : 'var(--glass-border)',
                    boxShadow: isSel ? '0 0 0 2px rgba(99, 102, 241, 0.35)' : undefined
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
                    <span style={styles.siglaChip}>{assign.asignaturaSigla}</span>
                    <span style={{ fontWeight: '700', fontSize: '0.88rem', color: 'var(--text-secondary)' }}>
                      {assign.grupoNombre}
                    </span>
                  </div>

                  <div style={{ fontSize: '0.85rem', fontWeight: '600', color: 'var(--text-primary)', textAlign: 'left', marginTop: '0.45rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', width: '100%' }}>
                    {assign.asignaturaNombre}
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', width: '100%', marginTop: '0.75rem', paddingTop: '0.6rem', borderTop: '1px solid rgba(255,255,255,0.06)' }}>
                    <div>
                      <span style={{ fontSize: '0.68rem', color: 'var(--text-secondary)', display: 'block' }}>NOTA</span>
                      <strong style={{ fontSize: '1.2rem', color: '#fff' }}>
                        {formatScore(m?.nota)}
                      </strong>
                    </div>
                    <div>
                      <span style={{ fontSize: '0.68rem', color: 'var(--text-secondary)', display: 'block' }}>Nota PR</span>
                      <strong style={{ fontSize: '1.2rem', color: '#a5b4fc' }}>
                        {formatScore(m?.notaPr)}
                      </strong>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <span style={{ fontSize: '0.68rem', color: 'var(--text-secondary)', display: 'block' }}>Part.</span>
                      <strong style={{ fontSize: '0.92rem', color: '#34d399', whiteSpace: 'nowrap' }}>
                        {selectedView === 'FINAL' || selectedView === 'HISTORICO'
                          ? `${formatCountValue(m?.avgParticipantes ?? 0)}/${formatCountValue(m?.avgTotalAlumnos ?? 0)}`
                          : `${m?.participantes || 0}/${m?.totalAlumnos || 0}`}
                      </strong>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <span style={{ fontSize: '0.68rem', color: 'var(--text-secondary)', display: 'block' }}>%</span>
                      <strong style={{ fontSize: '0.92rem', color: m?.participacion !== null && m?.participacion !== undefined ? '#34d399' : 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                        {formatPercent(m?.participacion)}
                      </strong>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Detalle del módulo seleccionado (convocatorias / FINAL) */}
          {selectedView !== 'HISTORICO' && selectedAssignment && selectedMetrics && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem', marginTop: '1.5rem' }}>
              {/* Panel de control criptográfico por evaluación para este módulo */}
              {selectedModuleInstances.length > 0 && (
                <div className="glass-panel" style={{ padding: '1rem 1.25rem', borderRadius: '16px', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                    <span style={{ fontSize: '0.82rem', fontWeight: '700', color: 'var(--text-secondary)', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                      <SlidersHorizontal size={14} /> Gestión de encuestas de {selectedAssignment.asignaturaSigla} ({selectedAssignment.grupoNombre})
                    </span>
                    <span style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>
                      Censo cifrado en Cloud EducaMadrid · Purga automática al cerrar
                    </span>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
                    {selectedModuleInstances
                      .filter((inst) => selectedView === 'FINAL' || inst.campanaId === selectedView)
                      .map((inst) => {
                        const isOpenInst = inst.estado === 'abierta';
                        const isClosedInst = inst.estado === 'cerrada';
                        return (
                          <div
                            key={inst.id}
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              flexWrap: 'wrap',
                              gap: '0.75rem',
                              padding: '0.7rem 0.9rem',
                              borderRadius: '10px',
                              background: 'rgba(255,255,255,0.03)',
                              border: '1px solid rgba(255,255,255,0.07)'
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', flexWrap: 'wrap' }}>
                              <strong style={{ fontSize: '0.9rem' }}>{inst.campanaTitulo}</strong>
                              <span
                                className="badge"
                                style={{
                                  background: isOpenInst
                                    ? 'rgba(16, 185, 129, 0.16)'
                                    : isClosedInst
                                    ? 'rgba(148, 163, 184, 0.16)'
                                    : 'rgba(245, 158, 11, 0.16)',
                                  color: isOpenInst ? '#34d399' : isClosedInst ? '#cbd5e1' : '#fbbf24',
                                  borderColor: isOpenInst
                                    ? 'rgba(16, 185, 129, 0.35)'
                                    : isClosedInst
                                    ? 'rgba(148, 163, 184, 0.3)'
                                    : 'rgba(245, 158, 11, 0.35)',
                                  gap: '4px'
                                }}
                              >
                                {isOpenInst ? <Unlock size={11} /> : <Lock size={11} />}
                                {isOpenInst ? 'Abierta' : isClosedInst ? 'Cerrada y purgada' : 'Sin abrir (sin censo)'}
                              </span>
                              <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                                {inst.respuestasCount || 0}
                                {inst.totalAlumnosSnapshot > 0 ? `/${inst.totalAlumnosSnapshot}` : ''} votos
                              </span>
                              {isOpenInst && inst.publicCode && (
                                <code style={{ fontSize: '0.78rem', padding: '2px 7px', borderRadius: '6px', background: 'rgba(59,130,246,0.14)', color: '#93c5fd' }}>
                                  {inst.publicCode}
                                </code>
                              )}
                            </div>

                            <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                              {!isOpenInst && !isClosedInst && (
                                <button
                                  type="button"
                                  className="btn-primary"
                                  style={{ padding: '0.38rem 0.75rem', fontSize: '0.78rem', gap: '5px' }}
                                  onClick={() =>
                                    setManageModal({ isOpen: true, instance: inst, initialMode: 'open' })
                                  }
                                >
                                  <Unlock size={13} /> Abrir encuesta
                                </button>
                              )}
                              {isOpenInst && (
                                <>
                                  <button
                                    type="button"
                                    className="btn-secondary"
                                    style={{ padding: '0.35rem 0.7rem', fontSize: '0.78rem', gap: '5px' }}
                                    onClick={() =>
                                      setManageModal({ isOpen: true, instance: inst, initialMode: 'share' })
                                    }
                                  >
                                    <QrCode size={13} /> QR / Enlace
                                  </button>
                                  <button
                                    type="button"
                                    className="btn-secondary"
                                    style={{ padding: '0.35rem 0.7rem', fontSize: '0.78rem', gap: '5px' }}
                                    onClick={() =>
                                      setManageModal({ isOpen: true, instance: inst, initialMode: 'rehabilitate' })
                                    }
                                  >
                                    <UserCheck size={13} /> Rehabilitar
                                  </button>
                                  <button
                                    type="button"
                                    className="btn-secondary"
                                    style={{ padding: '0.35rem 0.7rem', fontSize: '0.78rem', gap: '5px', color: '#fbbf24' }}
                                    onClick={() =>
                                      setManageModal({ isOpen: true, instance: inst, initialMode: 'close' })
                                    }
                                  >
                                    <Lock size={13} /> Cerrar y purgar
                                  </button>
                                </>
                              )}
                              {(isOpenInst || isClosedInst) && (
                                <button
                                  type="button"
                                  className="btn-secondary"
                                  style={{ padding: '0.35rem 0.7rem', fontSize: '0.78rem', gap: '5px', color: '#fca5a5' }}
                                  onClick={() =>
                                    setManageModal({ isOpen: true, instance: inst, initialMode: 'reset' })
                                  }
                                >
                                  <RotateCcw size={13} /> Rehacer
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                  </div>
                </div>
              )}

              {/* KPIs del módulo */}
              <div style={styles.kpiRow}>
                <div className="glass-panel" style={styles.kpiCard}>
                  <span style={styles.smallLabel}>Nota Global del Módulo</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginTop: '0.35rem' }}>
                    <span style={{ fontSize: '2.2rem', fontWeight: '900' }}>
                      {formatScore(selectedMetrics.nota)}
                    </span>
                    <span style={{ fontSize: '0.9rem', color: 'var(--text-secondary)' }}>/ 10</span>
                    <TrendBadge delta={selectedMetrics.notaTrend} />
                  </div>
                </div>

                <div className="glass-panel" style={styles.kpiCard}>
                  <span style={styles.smallLabel}>Nota Profesor (4 ítems)</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginTop: '0.35rem' }}>
                    <span style={{ fontSize: '2.2rem', fontWeight: '900', color: '#a5b4fc' }}>
                      {formatScore(selectedMetrics.notaPr)}
                    </span>
                    <span style={{ fontSize: '0.9rem', color: 'var(--text-secondary)' }}>/ 10</span>
                    <TrendBadge delta={selectedMetrics.notaPrTrend} />
                  </div>
                </div>

                <div className="glass-panel" style={styles.kpiCard}>
                  <span style={styles.smallLabel}>Participación</span>
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.6rem', marginTop: '0.35rem' }}>
                    <span style={{ fontSize: '2.2rem', fontWeight: '900', color: '#34d399' }}>
                      {formatPercent(selectedMetrics.participacion)}
                    </span>
                    <span style={{ fontSize: '0.86rem', color: 'var(--text-secondary)', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                      <Users size={14} /> {selectedMetrics.participantes} respuestas
                      {selectedMetrics.totalAlumnos > 0 && selectedView !== 'FINAL'
                        ? ` de ${selectedMetrics.totalAlumnos}`
                        : ''}
                    </span>
                  </div>
                </div>
              </div>

              {/* Desglose de los 13 ítems cerrados */}
              <div className="glass-panel" style={{ padding: '1.5rem', borderRadius: '18px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '1.25rem' }}>
                  <div>
                    <h2 style={{ fontSize: '1.2rem', fontWeight: '800' }}>
                      Desglose de Ítems — {selectedAssignment.asignaturaNombre} ({selectedAssignment.grupoNombre})
                    </h2>
                    <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                      Puntuaciones escaladas de 0 a 10 a partir de las valoraciones de 1 a 6 del alumnado.
                    </p>
                  </div>
                </div>

                {selectedMetrics.participantes === 0 ? (
                  <div style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-secondary)' }}>
                    Todavía no se han recibido respuestas para este módulo en la vista seleccionada.
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                    {(template.sections || []).map((sec) => (
                      <div key={sec.id}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', marginBottom: '0.65rem' }}>
                          <span
                            style={{
                              width: '10px',
                              height: '10px',
                              borderRadius: '50%',
                              background: sec.accentColor || '#6366f1'
                            }}
                          />
                          <h3 style={{ fontSize: '0.88rem', fontWeight: '800', letterSpacing: '0.06em', color: 'var(--text-secondary)' }}>
                            {sec.title}
                          </h3>
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
                          {sec.questions.map((q) => {
                            const score = selectedMetrics.itemScores?.[q.id];
                            const trend = selectedMetrics.itemTrends?.[q.id];
                            const heat = getScoreHeatmapStyle(score);
                            const pct = score !== null && score !== undefined ? Math.min(100, Math.max(0, score * 10)) : 0;
                            const hasScore = score !== null && score !== undefined;
                            const viewLabel =
                              selectedView === 'FINAL'
                                ? 'FINAL (Media)'
                                : campaigns.find((c) => c.id === selectedView)?.titulo || 'Evaluación';
                            const openMainDistribution = () => {
                              if (!hasScore) return;
                              setDistModal({
                                isOpen: true,
                                question: q,
                                score,
                                distribution: selectedMetrics.itemDistributions?.[q.id] || {},
                                contextTitle: `${selectedAssignment.asignaturaNombre} (${selectedAssignment.grupoNombre}) — ${viewLabel}`,
                                profesorNombre: ''
                              });
                            };

                            return (
                              <div
                                key={q.id}
                                onClick={openMainDistribution}
                                title={hasScore ? 'Pulsa para ver la distribución exacta de votos (1-6)' : undefined}
                                style={{
                                  ...styles.itemRow,
                                  cursor: hasScore ? 'pointer' : 'default'
                                }}
                              >
                                <div style={{ flex: 1, minWidth: '220px' }}>
                                  <div style={{ fontSize: '0.88rem', fontWeight: '600', color: 'var(--text-primary)' }}>
                                    {q.shortLabel}
                                  </div>
                                  <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
                                    {q.label}
                                  </div>
                                </div>

                                {/* Historial compacto por campaña si estamos en FINAL y hay >1 campaña */}
                                {selectedView === 'FINAL' && campaigns.length > 1 && (
                                  <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                                    {campaigns.map((c) => {
                                      const cMetrics = moduleStatsByImp[selectedAssignment.id]?.perCampaign?.[c.id];
                                      const cScore = cMetrics?.itemScores?.[q.id];
                                      const hasCampScore = cScore !== null && cScore !== undefined;
                                      return (
                                        <span
                                          key={c.id}
                                          onClick={(e) => {
                                            if (!hasCampScore) return;
                                            e.stopPropagation();
                                            setDistModal({
                                              isOpen: true,
                                              question: q,
                                              score: cScore,
                                              distribution: cMetrics?.itemDistributions?.[q.id] || {},
                                              contextTitle: `${selectedAssignment.asignaturaNombre} (${selectedAssignment.grupoNombre}) — ${c.titulo}`,
                                              profesorNombre: ''
                                            });
                                          }}
                                          style={{
                                            fontSize: '0.72rem',
                                            padding: '2px 6px',
                                            borderRadius: '6px',
                                            background: 'rgba(255,255,255,0.04)',
                                            color: 'var(--text-secondary)',
                                            cursor: hasCampScore ? 'pointer' : 'default'
                                          }}
                                          title={`${c.titulo}: ${formatScore(cScore)}${hasCampScore ? ' · Pulsa para ver votos (1-6)' : ''}`}
                                        >
                                          {c.titulo.substring(0, 6)}: <strong>{formatScore(cScore)}</strong>
                                        </span>
                                      );
                                    })}
                                  </div>
                                )}

                                <div style={{ width: '140px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                                  <div style={styles.barTrack}>
                                    <div
                                      style={{
                                        height: '100%',
                                        width: `${pct}%`,
                                        borderRadius: '6px',
                                        background: heat.color
                                      }}
                                    />
                                  </div>
                                </div>

                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: '115px', justifyContent: 'flex-end' }}>
                                  <TrendBadge delta={trend} />
                                  <span
                                    style={{
                                      ...styles.scoreBox,
                                      background: heat.background,
                                      color: heat.color
                                    }}
                                  >
                                    {formatScore(score)}
                                  </span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Comentarios Abiertos Anónimos (Privados solo para el profesor) */}
              <div
                className="glass-panel"
                style={{
                  padding: '1.5rem',
                  borderRadius: '18px',
                  borderLeft: '4px solid #8b5cf6'
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '1.25rem' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <MessageSquareLock size={22} color="#c4b5fd" />
                    <div>
                      <h2 style={{ fontSize: '1.2rem', fontWeight: '800' }}>
                        Comentarios Abiertos Anónimos ({totalSelectedComments})
                      </h2>
                      <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                        Visibles de forma estrictamente privada para ti. Se muestran sin orden temporal ni datos identificativos.
                      </p>
                    </div>
                  </div>
                  <span className="badge" style={{ background: 'rgba(139, 92, 246, 0.14)', color: '#c4b5fd', borderColor: 'rgba(139, 92, 246, 0.35)', gap: '5px' }}>
                    <Lock size={12} /> Solo profesor
                  </span>
                </div>

                {totalSelectedComments === 0 ? (
                  <div style={{ textAlign: 'center', padding: '1.5rem', color: 'var(--text-secondary)', fontStyle: 'italic' }}>
                    No hay comentarios escritos para este módulo en la vista seleccionada.
                  </div>
                ) : (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '1rem' }}>
                    {(template.openQuestions || []).map((oq) => {
                      const list = selectedOpenCommentsByQuestion[oq.id] || [];
                      return (
                        <div key={oq.id} style={styles.commentGroupBox}>
                          <h3 style={{ fontSize: '0.9rem', fontWeight: '700', color: '#c4b5fd', marginBottom: '0.75rem', lineHeight: '1.35' }}>
                            {oq.label}
                          </h3>
                          {list.length === 0 ? (
                            <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', fontStyle: 'italic' }}>
                              Sin comentarios en este apartado.
                            </p>
                          ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
                              {list.map((c, idx) => {
                                const campName =
                                  selectedView === 'FINAL'
                                    ? campaigns.find((cp) => cp.id === c.campanaId)?.titulo
                                    : null;
                                return (
                                  <div key={idx} style={styles.commentBubble}>
                                    <p style={{ color: 'var(--text-primary)', fontSize: '0.88rem', lineHeight: '1.5', whiteSpace: 'pre-wrap' }}>
                                      "{c.text}"
                                    </p>
                                    {campName && (
                                      <span style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', display: 'block', marginTop: '4px' }}>
                                        {campName}
                                      </span>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ================= PESTAÑA DEDICADA: HISTÓRICO ================= */}
          {selectedView === 'HISTORICO' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1.35rem', marginTop: '1.35rem' }}>
              {/* Tarjeta 1: Histórico del módulo seleccionado + línea base global del profesor */}
              {selectedAssignment && selectedModuleHistory.years.length > 0 ? (() => {
                const modYears = selectedModuleHistory.years.map((y) => y.curso);
                const refPoints = selectedModuleHistory.years.map((y) => {
                  const own = personalHistoryByYear.get(y.curso);
                  return {
                    value: own?.mediaPr ?? null,
                    isLive: !!own?.isLive
                  };
                });
                const hasRefLine = refPoints.some((p) => p.value !== null && p.value !== undefined);
                const chartSeries = [];
                if (hasRefLine) {
                  chartSeries.push({
                    id: 'own_global_ref',
                    label: 'Tu evolución global (Nota PR)',
                    color: '#34d399',
                    strokeWidth: 2,
                    pointRadius: 3.2,
                    dashed: true,
                    opacity: 0.8,
                    showValues: false,
                    points: refPoints
                  });
                }
                chartSeries.push({
                  id: 'mod_bench',
                  label: `${selectedModuleHistory.cursoKey} ${selectedModuleHistory.sigla}`,
                  color: '#60a5fa',
                  strokeWidth: 2.8,
                  pointRadius: 4.5,
                  showValues: true,
                  points: selectedModuleHistory.years.map((y) => ({
                    value: y.mediaNota,
                    isLive: y.isLive
                  }))
                });

                return (
                  <div
                    className="glass-panel"
                    style={{
                      padding: '1.4rem 1.5rem',
                      borderRadius: '18px',
                      borderLeft: '4px solid #60a5fa'
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.6rem', marginBottom: '0.85rem' }}>
                      <div>
                        <h2 style={{ fontSize: '1.15rem', fontWeight: '800' }}>
                          Evolución Histórica de {selectedModuleHistory.cursoKey} · {selectedModuleHistory.sigla}
                        </h2>
                        <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                          Puntuaciones globales del módulo por curso (tus años se marcan; los impartidos por otros docentes permanecen anonimizados).
                        </p>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                        <span className="badge" style={{ color: '#93c5fd', borderColor: 'rgba(59, 130, 246, 0.35)', gap: '6px' }}>
                          <span style={{ width: '10px', height: '2.5px', background: '#60a5fa', display: 'inline-block', borderRadius: '2px' }} />
                          Media del módulo
                        </span>
                        {hasRefLine && (
                          <span className="badge" style={{ color: '#6ee7b7', borderColor: 'rgba(16, 185, 129, 0.35)', gap: '6px' }}>
                            <span style={{ width: '12px', height: '0px', borderTop: '2px dashed #34d399', display: 'inline-block' }} />
                            Tu evolución global (Nota PR)
                          </span>
                        )}
                        <span className="badge" style={{ color: '#93c5fd', borderColor: 'rgba(59, 130, 246, 0.35)' }}>
                          {selectedModuleHistory.years.length} cursos
                        </span>
                        {adjustments.adjustParticipation && (
                          <span className="badge" style={{ color: '#6ee7b7', borderColor: 'rgba(16, 185, 129, 0.35)' }}>
                            Ajuste Part. aplicado
                          </span>
                        )}
                      </div>
                    </div>

                    <HistoryLineChart
                      years={modYears}
                      height={190}
                      minY={2}
                      maxY={10}
                      series={chartSeries}
                    />

                    <div style={{ display: 'flex', gap: '0.55rem', flexWrap: 'wrap', marginTop: '0.85rem' }}>
                      {selectedModuleHistory.years.map((yr) => {
                        const heat = getScoreHeatmapStyle(yr.mediaNota);
                        return (
                          <div
                            key={yr.curso}
                            style={{
                              padding: '0.55rem 0.75rem',
                              borderRadius: '10px',
                              background: 'rgba(255,255,255,0.03)',
                              border: `1px solid ${yr.hasOwn ? 'rgba(52, 211, 153, 0.4)' : 'rgba(255,255,255,0.07)'}`,
                              fontSize: '0.75rem',
                              minWidth: '155px'
                            }}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', marginBottom: '0.3rem' }}>
                              <strong style={{ color: yr.isLive ? '#fbbf24' : '#e2e8f0' }}>
                                {yr.curso}{yr.isLive ? ' *' : ''}
                              </strong>
                              <span style={{ padding: '1px 6px', borderRadius: '5px', fontWeight: '800', background: heat.background, color: heat.color }}>
                                {formatScore(yr.mediaNota, 1)}
                              </span>
                            </div>
                            {yr.entries.map((e, idx) => (
                              <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px', color: 'var(--text-secondary)' }}>
                                <span>
                                  {e.grupoNombre}:{' '}
                                  <strong style={{ color: e.isOwn ? '#6ee7b7' : '#94a3b8' }}>
                                    {e.isOwn ? 'Impartido por ti' : 'Otro docente'}
                                  </strong>
                                </span>
                                <strong style={{ color: '#e2e8f0' }}>{formatScore(e.nota, 1)}</strong>
                              </div>
                            ))}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })() : (
                <div className="glass-panel" style={{ padding: '1.5rem', borderRadius: '18px', borderLeft: '4px solid #60a5fa' }}>
                  <h2 style={{ fontSize: '1.1rem', fontWeight: '800', marginBottom: '0.35rem' }}>
                    Evolución Histórica de {selectedModuleHistory.cursoKey ? `${selectedModuleHistory.cursoKey} · ${selectedModuleHistory.sigla}` : 'módulo'}
                  </h2>
                  <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
                    No hay registros históricos disponibles para el módulo seleccionado.
                  </p>
                </div>
              )}

              {/* Tarjeta 2: Histórico global del profesor */}
              {personalHistoryTimeline.length > 0 ? (
                <div
                  className="glass-panel"
                  style={{
                    padding: '1.4rem 1.5rem',
                    borderRadius: '18px',
                    borderLeft: '4px solid #34d399'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.9rem' }}>
                    <div>
                      <h2 style={{ fontSize: '1.15rem', fontWeight: '800' }}>
                        Tu Evolución Histórica como profesor en todos tus módulos (Nota PR)
                      </h2>
                      <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                        Histórico de cursos anteriores combinado con el curso actual.
                      </p>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                      <span className="badge" style={{ color: '#6ee7b7', borderColor: 'rgba(16, 185, 129, 0.35)' }}>
                        {personalHistoryTimeline.length} cursos
                      </span>
                      {adjustments.adjustParticipation && (
                        <span className="badge" style={{ color: '#6ee7b7', borderColor: 'rgba(16, 185, 129, 0.35)' }}>
                          Ajuste Part. aplicado
                        </span>
                      )}
                    </div>
                  </div>

                  <div style={{ marginBottom: '0.9rem' }}>
                    <HistoryLineChart
                      years={personalHistoryTimeline.map((y) => y.curso)}
                      height={180}
                      minY={2}
                      maxY={10}
                      series={[
                        {
                          id: 'own_pr',
                          label: 'Tu Nota PR',
                          color: '#34d399',
                          strokeWidth: 2.8,
                          pointRadius: 4.5,
                          showValues: true,
                          points: personalHistoryTimeline.map((y) => ({
                            value: y.mediaPr,
                            isLive: y.isLive
                          }))
                        }
                      ]}
                    />
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '0.65rem' }}>
                    {personalHistoryTimeline.map((yr) => {
                      const heat = getScoreHeatmapStyle(yr.mediaPr);
                      return (
                        <div
                          key={yr.curso}
                          style={{
                            padding: '0.75rem 0.9rem',
                            borderRadius: '12px',
                            background: 'rgba(255,255,255,0.03)',
                            border: `1px solid ${yr.isLive ? 'rgba(251, 191, 36, 0.4)' : 'rgba(255,255,255,0.07)'}`
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.45rem' }}>
                            <strong style={{ fontSize: '0.86rem', color: yr.isLive ? '#fbbf24' : '#e2e8f0' }}>
                              {yr.curso}{yr.isLive ? ' *' : ''}
                            </strong>
                            <span style={{ padding: '2px 7px', borderRadius: '6px', fontSize: '0.8rem', fontWeight: '800', background: heat.background, color: heat.color }}>
                              {formatScore(yr.mediaPr, 2)}
                            </span>
                          </div>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', fontSize: '0.74rem', color: 'var(--text-secondary)' }}>
                            {yr.modules.map((m, idx) => (
                              <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', gap: '6px' }}>
                                <span>{m.grupoNombre} · {m.asignaturaSigla}</span>
                                <strong style={{ color: '#cbd5e1' }}>{formatScore(m.notaPr, 1)}</strong>
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="glass-panel" style={{ padding: '1.5rem', borderRadius: '18px', borderLeft: '4px solid #34d399' }}>
                  <h2 style={{ fontSize: '1.1rem', fontWeight: '800', marginBottom: '0.35rem' }}>
                    Tu Evolución Histórica como profesor en todos tus módulos (Nota PR)
                  </h2>
                  <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
                    Aún no hay registros históricos vinculados a tu cuenta.
                  </p>
                </div>
              )}
            </div>
          )}
            </>
          )}
        </>
      )}

      <PrivacyCryptoFooter />

      <SurveyManageModal
        isOpen={manageModal.isOpen}
        onClose={() => setManageModal({ isOpen: false, instance: null, initialMode: null })}
        instance={manageModal.instance}
        initialMode={manageModal.initialMode}
        staffEmailsSet={staffEmailsSet}
        onUpdated={loadProfessorData}
      />

      <GroupSurveyShareModal
        isOpen={groupShareModal.isOpen}
        onClose={() =>
          setGroupShareModal({
            isOpen: false,
            campanaId: '',
            campanaTitulo: '',
            grupoId: '',
            grupoNombre: ''
          })
        }
        campanaId={groupShareModal.campanaId}
        campanaTitulo={groupShareModal.campanaTitulo}
        grupoId={groupShareModal.grupoId}
        grupoNombre={groupShareModal.grupoNombre}
      />

      <ItemDistributionModal
        isOpen={distModal.isOpen}
        onClose={() =>
          setDistModal({
            isOpen: false,
            question: null,
            score: null,
            distribution: null,
            contextTitle: '',
            profesorNombre: ''
          })
        }
        question={distModal.question}
        score={distModal.score}
        distribution={distModal.distribution}
        scaleMin={template.scaleMin ?? 1}
        scaleMax={template.scaleMax ?? 6}
        contextTitle={distModal.contextTitle}
        profesorNombre={distModal.profesorNombre}
      />
    </div>
  );
}

const styles = {
  header: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: '1rem',
    marginBottom: '1.5rem'
  },
  title: {
    fontSize: '2.1rem',
    fontWeight: '800',
    background: 'linear-gradient(135deg, #fff 0%, #a5b4fc 100%)',
    WebkitBackgroundClip: 'text',
    WebkitTextFillColor: 'transparent',
    marginBottom: '0.25rem'
  },
  subtitle: {
    color: 'var(--text-secondary)',
    fontSize: '0.95rem'
  },
  smallLabel: {
    fontSize: '0.72rem',
    fontWeight: '700',
    color: 'var(--text-secondary)',
    textTransform: 'uppercase',
    letterSpacing: '0.05em'
  },
  evalBar: {
    display: 'flex',
    gap: '0.6rem',
    flexWrap: 'wrap',
    marginBottom: '1.25rem'
  },
  evalPill: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '8px',
    padding: '0.55rem 1rem',
    borderRadius: '10px',
    background: 'rgba(255,255,255,0.04)',
    border: '1px solid var(--border-color)',
    color: 'var(--text-secondary)',
    cursor: 'pointer',
    fontWeight: '600',
    fontSize: '0.86rem',
    fontFamily: 'inherit'
  },
  evalPillActive: {
    background: 'rgba(99, 102, 241, 0.18)',
    border: '1px solid var(--accent-primary)',
    color: '#fff'
  },
  modulesStrip: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(255px, 1fr))',
    gap: '0.9rem'
  },
  moduleSelectorCard: {
    padding: '1rem',
    borderRadius: '14px',
    cursor: 'pointer',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-start',
    fontFamily: 'inherit',
    transition: 'all 0.2s'
  },
  siglaChip: {
    padding: '0.18rem 0.55rem',
    borderRadius: '6px',
    background: 'rgba(99, 102, 241, 0.16)',
    border: '1px solid rgba(99, 102, 241, 0.3)',
    color: '#a5b4fc',
    fontWeight: '800',
    fontSize: '0.8rem'
  },
  kpiRow: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
    gap: '1rem'
  },
  kpiCard: {
    padding: '1.25rem 1.4rem',
    borderRadius: '16px'
  },
  itemRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '1rem',
    flexWrap: 'wrap',
    padding: '0.65rem 0.85rem',
    borderRadius: '10px',
    background: 'rgba(255, 255, 255, 0.02)',
    border: '1px solid rgba(255, 255, 255, 0.05)'
  },
  barTrack: {
    width: '100%',
    height: '8px',
    borderRadius: '6px',
    background: 'rgba(255, 255, 255, 0.07)',
    overflow: 'hidden'
  },
  scoreBox: {
    minWidth: '48px',
    textAlign: 'center',
    padding: '0.28rem 0.5rem',
    borderRadius: '8px',
    fontWeight: '800',
    fontSize: '0.92rem'
  },
  trendPill: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '3px',
    padding: '2px 6px',
    borderRadius: '6px',
    fontSize: '0.72rem',
    fontWeight: '700',
    whiteSpace: 'nowrap'
  },
  commentGroupBox: {
    padding: '1rem',
    borderRadius: '12px',
    background: 'rgba(255, 255, 255, 0.02)',
    border: '1px solid rgba(255, 255, 255, 0.06)'
  },
  commentBubble: {
    padding: '0.7rem 0.85rem',
    borderRadius: '10px',
    background: 'rgba(139, 92, 246, 0.08)',
    border: '1px solid rgba(139, 92, 246, 0.18)'
  }
};
