import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { db, auth } from '../../config/firebase';
import {
  collection,
  query,
  where,
  getDocs,
  getDoc,
  doc,
  setDoc,
  addDoc,
  writeBatch,
  serverTimestamp
} from 'firebase/firestore';
import {
  BarChart3,
  Plus,
  Download,
  Lock,
  Unlock,
  ClipboardList,
  Copy,
  Check,
  FileSpreadsheet,
  FileText,
  Image,
  Printer,
  ExternalLink,
  Layers,
  Edit2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  GraduationCap,
  SlidersHorizontal,
  RefreshCw,
  QrCode,
  TrendingUp,
  LayoutDashboard
} from 'lucide-react';
import Modal from '../../components/common/Modal';
import SurveyManageModal from '../../components/surveys/SurveyManageModal';
import GroupSurveyShareModal from '../../components/surveys/GroupSurveyShareModal';
import ItemDistributionModal from '../../components/surveys/ItemDistributionModal';
import SurveyAdjustmentsBar from '../../components/surveys/SurveyAdjustmentsBar';
import SurveyHistoryPanel from '../../components/surveys/SurveyHistoryPanel';
import { PrivacyCryptoFooter } from '../../components/surveys/PrivacyCryptoModal';
import {
  PRIVACY_NOTICE_VERSION,
  TeacherPrivacyButton,
  TeacherPrivacyFirstVisitBanner
} from '../../components/surveys/TeacherPrivacyModal';
import {
  openCampaignInstancesFromRoster,
  closeAndPurgeCampaign,
  deleteCampaignSecure,
  getOrCreateGroupSurveyLink,
  buildGroupSurveyUrl,
  getMySurveyPrivacySettings,
  updateMySurveyPrivacySettings,
  getDepartmentTeacherVisibilityMap,
  getDepartmentHistoricalSurveys,
  migrateHistoricalSurveysToCloudEduca
} from '../../services/surveyService';
import {
  DEFAULT_SURVEY_TEMPLATE,
  DEFAULT_TEMPLATE_ID,
  DEFAULT_ITEM_WEIGHTS,
  ensureDefaultTemplateInDb,
  getAllClosedQuestions,
  getQuestionWeight
} from '../../config/surveysConfig';
import {
  buildDepartmentAnalytics,
  DEFAULT_METRIC_ADJUSTMENTS,
  formatScore,
  formatDelta,
  formatPercent,
  formatParticipationRatio,
  getScoreHeatmapStyle,
  getParticipationHeatmapStyle,
  getProfessorSiglas,
  parseGrupoInfo
} from '../../utils/surveyMetrics';
import { exportAnalyticsToExcel } from '../../utils/studentRosterUtils';
import { normalizePersonName } from '../../utils/nameUtils';
import {
  buildSurveyReportContent,
  copyRichHtmlToClipboard,
  renderReportToPngBlob,
  copyImageBlobToClipboard,
  downloadBlobFile,
  printSurveyReportLandscape
} from '../../utils/surveyReportHtml';

const CYCLE_HEADER_COLORS = {
  DAM: { bg: 'rgba(234, 88, 12, 0.35)', border: 'rgba(251, 146, 60, 0.5)', text: '#fed7aa' },
  DAW: { bg: 'rgba(37, 99, 235, 0.35)', border: 'rgba(96, 165, 250, 0.5)', text: '#bfdbfe' },
  IFC: { bg: 'rgba(202, 138, 4, 0.35)', border: 'rgba(250, 204, 21, 0.5)', text: '#fef08a' },
  SMR: { bg: 'rgba(5, 150, 105, 0.35)', border: 'rgba(52, 211, 153, 0.5)', text: '#a7f3d0' },
  DEFAULT: { bg: 'rgba(99, 102, 241, 0.3)', border: 'rgba(129, 140, 248, 0.5)', text: '#c7d2fe' }
};

const getCycleStyle = (ciclo = '') =>
  CYCLE_HEADER_COLORS[ciclo.toUpperCase()] || CYCLE_HEADER_COLORS.DEFAULT;

const CYCLE_FALLBACK_NAMES = {
  DAM: 'Desarrollo de Aplicaciones Multiplataforma',
  DAW: 'Desarrollo de Aplicaciones Web',
  ASIR: 'Administración de Sistemas Informáticos en Red',
  SMR: 'Sistemas Microinformáticos y Redes',
  IFC: 'Informática de Oficina / FP Básica'
};

const formatCourseOrdinalLabel = (nivel, ciclo, fallbackKey) => {
  const n = Number(nivel);
  if (Number.isFinite(n) && n > 0 && ciclo) {
    return `${n}º de ${ciclo}`;
  }
  return fallbackKey || ciclo || 'Curso';
};

const MiniTrend = ({ delta }) => {
  const info = formatDelta(delta);
  if (!info || info.dir === 'flat') return null;
  const isUp = info.dir === 'up';
  return (
    <span
      style={{
        display: 'inline-block',
        fontSize: '0.62rem',
        fontWeight: '800',
        marginLeft: '2px',
        color: isUp ? '#34d399' : '#f87171',
        lineHeight: 1
      }}
      title={`Tendencia vs eval. anterior: ${info.text}`}
    >
      {isUp ? '▲' : '▼'}
    </span>
  );
};

export default function DepartmentSurveys() {
  const activeIesId = localStorage.getItem('activeIesId');
  const activeRole = localStorage.getItem('activeRole') || 'jefe_departamento';

  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('inicio'); // 'inicio' | 'matriz' | 'ciclos' | 'resumen' | 'convocatorias' | 'historico' | 'plantillas'
  const [selectedOverviewCycle, setSelectedOverviewCycle] = useState(null);
  const [expandedCycles, setExpandedCycles] = useState({});
  const [expandedCycleCourses, setExpandedCycleCourses] = useState({});
  const [expandedCycleGroups, setExpandedCycleGroups] = useState({});
  const [userProfile, setUserProfile] = useState(null);
  const [userDept, setUserDept] = useState('');
  const [academicYears, setAcademicYears] = useState([]);
  const [selectedYearId, setSelectedYearId] = useState('');

  // Datos principales
  const [templates, setTemplates] = useState([DEFAULT_SURVEY_TEMPLATE]);
  const [assignments, setAssignments] = useState([]);
  const [professorsMap, setProfessorsMap] = useState({});
  const [campaigns, setCampaigns] = useState([]);
  const [instances, setInstances] = useState([]);
  const [responses, setResponses] = useState([]);
  const [historicalRecords, setHistoricalRecords] = useState([]);
  const [historicalSharedTeacherRecords, setHistoricalSharedTeacherRecords] = useState([]);
  const [historyPrivacySummary, setHistoryPrivacySummary] = useState(null);
  const [historyStorageSource, setHistoryStorageSource] = useState(null);
  const [teacherVisibilityByUid, setTeacherVisibilityByUid] = useState({});
  const [visibilitySummary, setVisibilitySummary] = useState(null);
  const [showPrivacyBanner, setShowPrivacyBanner] = useState(false);
  const [ackSaving, setAckSaving] = useState(false);
  const [staffEmailsSet, setStaffEmailsSet] = useState(new Set());
  const [expandedCampIds, setExpandedCampIds] = useState(new Set());
  const [expandedTreeKeys, setExpandedTreeKeys] = useState(new Set());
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

  // Controles de la matriz
  const [selectedMatrixView, setSelectedMatrixView] = useState('FINAL'); // 'FINAL' | campanaId
  const [showTrends, setShowTrends] = useState(true);
  const [drilldownCol, setDrilldownCol] = useState(null);
  const topScrollRef = useRef(null);
  const matrixScrollRef = useRef(null);
  const isSyncingScrollRef = useRef(null);
  const [matrixScrollWidth, setMatrixScrollWidth] = useState(0);

  // Modal Crear / Editar convocatoria y seleccionar módulos uno a uno
  const [publishModal, setPublishModal] = useState({
    isOpen: false,
    editingCampaign: null,
    titulo: '1ª Evaluación',
    plantillaId: DEFAULT_TEMPLATE_ID,
    expirationDays: 14,
    selectedImpIds: new Set(),
    lockedImpIds: new Set()
  });
  const [openingCampId, setOpeningCampId] = useState(null);

  // Modal confirmar cierre/reapertura/eliminación de convocatoria
  const [campaignActionModal, setCampaignActionModal] = useState({
    isOpen: false,
    type: null, // 'close' | 'reopen' | 'delete'
    campaign: null
  });

  // Modal de informe condensado para copiar a Google Docs / imprimir en apaisado
  const [reportModal, setReportModal] = useState({
    isOpen: false,
    mode: 'blocks', // 'blocks' | 'items' | 'groups'
    onlyWithData: false,
    copiedKind: null // null | 'image' | 'table'
  });

  const [isProcessing, setIsProcessing] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copyingAllLinksCampId, setCopyingAllLinksCampId] = useState(null);
  const [copiedAllLinksCampId, setCopiedAllLinksCampId] = useState(null);
  const [teacherSort, setTeacherSort] = useState({ key: 'profesor', dir: 'asc' });
  const [expandedModuleInsts, setExpandedModuleInsts] = useState({});
  const [adjustments, setAdjustments] = useState(DEFAULT_METRIC_ADJUSTMENTS);
  const [savingWeights, setSavingWeights] = useState(false);
  const [distModal, setDistModal] = useState({
    isOpen: false,
    question: null,
    score: null,
    distribution: null,
    contextTitle: '',
    profesorNombre: ''
  });
  const [toast, setToast] = useState(null);

  const toggleModuleInst = (instId) => {
    setExpandedModuleInsts((prev) => ({ ...prev, [instId]: !prev[instId] }));
  };

  const showToast = (message, type = 'success') => {
    setToast({ message, type });
    setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 4000);
  };

  // 1. Cargar perfil, departamento, años y plantillas
  useEffect(() => {
    const fetchInitial = async () => {
      if (!activeIesId || !auth.currentUser) return;
      setLoading(true);
      try {
        const [uSnap, yearsSnap, staffSnap, tplDefault] = await Promise.all([
          getDoc(doc(db, 'usuarios', auth.currentUser.uid)),
          getDocs(query(collection(db, 'cursos_academicos'), where('iesId', '==', activeIesId))),
          getDocs(query(collection(db, 'usuarios'), where('iesIds', 'array-contains', activeIesId))),
          ensureDefaultTemplateInDb(db)
        ]);

        const prof = uSnap.exists() ? uSnap.data() : null;
        setUserProfile(prof);
        const myRole = prof?.roles?.find(
          (r) => r.rol === activeRole && r.iesId === activeIesId
        );
        setUserDept(myRole?.departamento || '');

        const pMap = {};
        const staffSet = new Set();
        staffSnap.docs.forEach((d) => {
          const data = d.data();
          pMap[d.id] = { id: d.id, ...data };
          if (data.email) staffSet.add(data.email.trim().toLowerCase());
        });
        setProfessorsMap(pMap);
        setStaffEmailsSet(staffSet);

        const years = yearsSnap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .sort((a, b) => (Number(b.añoInicio) || 0) - (Number(a.añoInicio) || 0));
        setAcademicYears(years);

        const now = new Date();
        const curStart = now.getMonth() >= 8 ? now.getFullYear() : now.getFullYear() - 1;
        const curDoc = years.find((y) => Number(y.añoInicio) === curStart) || years[0];
        if (curDoc) setSelectedYearId(curDoc.id);

        // Cargar todas las plantillas disponibles en Firestore
        const tplSnap = await getDocs(collection(db, 'encuesta_plantillas'));
        const tpls = tplSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
        if (tpls.length > 0) {
          setTemplates(tpls);
        } else if (tplDefault) {
          setTemplates([tplDefault]);
        }
      } catch (err) {
        console.error('Error inicializando panel de encuestas:', err);
      } finally {
        setLoading(false);
      }
    };
    fetchInitial();
  }, [activeIesId, activeRole]);

  // 1b. Comprobar aviso de privacidad de primera visita en Encuestas
  useEffect(() => {
    let active = true;
    const localKey = `edutrack_teacher_privacy_ack_${PRIVACY_NOTICE_VERSION}`;
    const localAck = localStorage.getItem(localKey) === '1';

    getMySurveyPrivacySettings()
      .then((res) => {
        if (!active || !res) return;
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
      // Fallback local si la Cloud Function aún no se ha desplegado
    } finally {
      localStorage.setItem(localKey, '1');
      setShowPrivacyBanner(false);
      setAckSaving(false);
    }
  };

  // 2. Cargar datos del año y departamento seleccionado
  const loadDepartmentSurveyData = useCallback(async () => {
    if (!activeIesId || !selectedYearId) return;
    if (activeRole === 'jefe_departamento' && !userDept) return;

    setLoading(true);
    try {
      const assignQuery =
        activeRole === 'jefe_departamento'
          ? query(
              collection(db, 'ies_imparticiones'),
              where('iesId', '==', activeIesId),
              where('cursoAcademicoId', '==', selectedYearId),
              where('departamento', '==', userDept)
            )
          : query(
              collection(db, 'ies_imparticiones'),
              where('iesId', '==', activeIesId),
              where('cursoAcademicoId', '==', selectedYearId)
            );

      const campQuery =
        activeRole === 'jefe_departamento'
          ? query(
              collection(db, 'encuesta_campanas'),
              where('iesId', '==', activeIesId),
              where('cursoAcademicoId', '==', selectedYearId),
              where('departamento', '==', userDept)
            )
          : query(
              collection(db, 'encuesta_campanas'),
              where('iesId', '==', activeIesId),
              where('cursoAcademicoId', '==', selectedYearId)
            );

      const instQuery =
        activeRole === 'jefe_departamento'
          ? query(
              collection(db, 'encuesta_instancias'),
              where('iesId', '==', activeIesId),
              where('cursoAcademicoId', '==', selectedYearId),
              where('departamento', '==', userDept)
            )
          : query(
              collection(db, 'encuesta_instancias'),
              where('iesId', '==', activeIesId),
              where('cursoAcademicoId', '==', selectedYearId)
            );

      const respQuery =
        activeRole === 'jefe_departamento'
          ? query(
              collection(db, 'encuesta_respuestas'),
              where('iesId', '==', activeIesId),
              where('cursoAcademicoId', '==', selectedYearId),
              where('departamento', '==', userDept)
            )
          : query(
              collection(db, 'encuesta_respuestas'),
              where('iesId', '==', activeIesId),
              where('cursoAcademicoId', '==', selectedYearId)
            );

      const histQuery =
        activeRole === 'jefe_departamento'
          ? query(
              collection(db, 'encuesta_historicos'),
              where('iesId', '==', activeIesId),
              where('departamento', '==', userDept)
            )
          : query(
              collection(db, 'encuesta_historicos'),
              where('iesId', '==', activeIesId)
            );

      const [assignSnap, campSnap, instSnap, respSnap] = await Promise.all([
        getDocs(assignQuery),
        getDocs(campQuery),
        getDocs(instQuery),
        getDocs(respQuery)
      ]);

      const assigns = assignSnap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => {
          const gCmp = (a.grupoNombre || '').localeCompare(b.grupoNombre || '', 'es', { numeric: true });
          if (gCmp !== 0) return gCmp;
          return (a.asignaturaSigla || '').localeCompare(b.asignaturaSigla || '', 'es');
        });
      setAssignments(assigns);

      const camps = campSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
      setCampaigns(camps);
      setInstances(instSnap.docs.map((d) => ({ id: d.id, ...d.data() })));
      setResponses(respSnap.docs.map((d) => ({ id: d.id, ...d.data() })));

      // Cargar mapa de visibilidad docente del curso actual (en servidor)
      try {
        const visRes = await getDepartmentTeacherVisibilityMap({
          iesId: activeIesId,
          departamento: userDept,
          viewerRole: activeRole
        });
        setTeacherVisibilityByUid(visRes?.visibilityByUid || {});
        setVisibilitySummary(visRes?.summary || null);
      } catch {
        setTeacherVisibilityByUid({});
        setVisibilitySummary(null);
      }

      // Cargar histórico departamental filtrado en servidor (Cloud EducaMadrid cifrado + fallback)
      try {
        const histRes = await getDepartmentHistoricalSurveys({
          iesId: activeIesId,
          departamento: userDept,
          viewerRole: activeRole
        });
        setHistoricalRecords(Array.isArray(histRes?.aggregatedRecords) ? histRes.aggregatedRecords : []);
        setHistoricalSharedTeacherRecords(
          Array.isArray(histRes?.sharedTeacherRecords) ? histRes.sharedTeacherRecords : []
        );
        setHistoryPrivacySummary(histRes?.privacySummary || null);
        setHistoryStorageSource(histRes?.storageSource || null);
      } catch {
        // Fallback seguro si la Cloud Function aún no se ha desplegado: despersonaliza agregados y no expone nominales
        const histSnap = await getDocs(histQuery);
        const anonRecords = histSnap.docs.map((d) => {
          const copy = { id: d.id, ...d.data() };
          delete copy.profesorNombre;
          delete copy.profesorEmail;
          delete copy.profesorUid;
          delete copy.profesorSiglas;
          return copy;
        });
        setHistoricalRecords(anonRecords);
        setHistoricalSharedTeacherRecords([]);
        setHistoryPrivacySummary(null);
        setHistoryStorageSource('firestore_legacy');
      }

      // Si no hay convocatorias todavía, llevar directamente a la pestaña de convocatorias (salvo en histórico)
      if (camps.length === 0) {
        setActiveTab((prev) => (prev === 'historico' ? 'historico' : 'convocatorias'));
      }
    } catch (err) {
      console.error('Error cargando datos de encuestas del departamento:', err);
    } finally {
      setLoading(false);
    }
  }, [activeIesId, selectedYearId, userDept, activeRole]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadDepartmentSurveyData();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadDepartmentSurveyData]);

  const activeTemplate = useMemo(
    () => templates.find((t) => t.id === DEFAULT_TEMPLATE_ID) || templates[0] || DEFAULT_SURVEY_TEMPLATE,
    [templates]
  );

  const closedQuestions = useMemo(
    () => getAllClosedQuestions(activeTemplate),
    [activeTemplate]
  );

  const analytics = useMemo(
    () =>
      buildDepartmentAnalytics({
        campaigns,
        instances,
        responses,
        template: activeTemplate,
        enrolledCountByImparticion: {},
        options: adjustments
      }),
    [campaigns, instances, responses, activeTemplate, adjustments]
  );

  // En Histórico la comparativa entre cursos mantiene peso estándar y media anual (solo aplica Part.)
  const historyLiveAnalytics = useMemo(
    () =>
      buildDepartmentAnalytics({
        campaigns,
        instances,
        responses,
        template: activeTemplate,
        enrolledCountByImparticion: {},
        options: {
          adjustParticipation: adjustments.adjustParticipation,
          weightItems: false,
          weightCampaigns: false
        }
      }),
    [campaigns, instances, responses, activeTemplate, adjustments.adjustParticipation]
  );

  const persistTemplateSections = async (updatedSections, successMsg = null) => {
    if (!activeTemplate?.id) return;
    setTemplates((prev) =>
      prev.map((t) => (t.id === activeTemplate.id ? { ...t, sections: updatedSections } : t))
    );
    setSavingWeights(true);
    try {
      await setDoc(
        doc(db, 'encuesta_plantillas', activeTemplate.id),
        {
          ...activeTemplate,
          sections: updatedSections,
          updatedAt: serverTimestamp()
        },
        { merge: true }
      );
      if (successMsg) showToast(successMsg);
    } catch (err) {
      showToast(err.message || 'No se pudieron guardar los pesos de la plantilla.', 'error');
    } finally {
      setSavingWeights(false);
    }
  };

  const handleUpdateItemWeight = (questionId, newWeight) => {
    const updatedSections = (activeTemplate.sections || []).map((sec) => ({
      ...sec,
      questions: (sec.questions || []).map((q) =>
        q.id === questionId ? { ...q, weight: newWeight } : q
      )
    }));
    persistTemplateSections(updatedSections);
  };

  const handleResetDefaultWeights = () => {
    const updatedSections = (activeTemplate.sections || []).map((sec) => ({
      ...sec,
      questions: (sec.questions || []).map((q) => ({
        ...q,
        weight: DEFAULT_ITEM_WEIGHTS[q.id] ?? 2
      }))
    }));
    persistTemplateSections(updatedSections, 'Pesos de la plantilla restaurados por defecto.');
  };

  const handleToggleTeacherSort = (key) => {
    setTeacherSort((prev) => {
      if (prev.key === key) {
        return { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' };
      }
      const defaultDir = key === 'profesor' || key === 'siglas' ? 'asc' : 'desc';
      return { key, dir: defaultDir };
    });
  };

  const sortedTeacherSummary = useMemo(() => {
    const list = analytics.teacherSummary.filter(
      (t) => t.profesorId && teacherVisibilityByUid?.[t.profesorId]?.allowed === true
    );
    const { key, dir } = teacherSort;
    const mult = dir === 'asc' ? 1 : -1;

    const getNumericValue = (teacher) => {
      if (key === 'mediaFinal') return teacher.mediaFinal;
      if (key.startsWith('campaign:')) {
        const campId = key.slice('campaign:'.length);
        return teacher.perCampaign?.[campId]?.notaPr;
      }
      return null;
    };

    list.sort((a, b) => {
      if (key === 'profesor') {
        return (a.profesorNombre || '').localeCompare(b.profesorNombre || '', 'es', { sensitivity: 'base' }) * mult;
      }
      if (key === 'siglas') {
        const cmp = (a.profesorSiglas || '').localeCompare(b.profesorSiglas || '', 'es', { sensitivity: 'base' });
        if (cmp !== 0) return cmp * mult;
        return (a.profesorNombre || '').localeCompare(b.profesorNombre || '', 'es', { sensitivity: 'base' });
      }

      const valA = getNumericValue(a);
      const valB = getNumericValue(b);
      const hasA = typeof valA === 'number' && !Number.isNaN(valA);
      const hasB = typeof valB === 'number' && !Number.isNaN(valB);

      if (hasA && !hasB) return -1;
      if (!hasA && hasB) return 1;
      if (hasA && hasB && valA !== valB) {
        return (valA - valB) * mult;
      }
      return (a.profesorNombre || '').localeCompare(b.profesorNombre || '', 'es', { sensitivity: 'base' });
    });

    return list;
  }, [analytics.teacherSummary, teacherVisibilityByUid, teacherSort]);

  const handleMigrateHistoryToCloudEduca = async ({ purgeFirestoreAfterBackup = false } = {}) => {
    const res = await migrateHistoricalSurveysToCloudEduca({
      iesId: activeIesId,
      departamento: userDept,
      purgeFirestoreAfterBackup
    });
    await loadDepartmentSurveyData();
    return res;
  };

  const currentMatrixData = useMemo(() => {
    if (selectedMatrixView === 'FINAL') return analytics.finalView;
    return analytics.campaignViews[selectedMatrixView] || analytics.finalView;
  }, [analytics, selectedMatrixView]);

  const overviewCyclesData = useMemo(() => {
    if (!analytics.groupedColumns.length || !currentMatrixData) return [];

    // Mapa de sigla de ciclo -> nombre completo de titulación (desde instancias)
    const cycleTitleMap = {};
    instances.forEach((inst) => {
      const p = parseGrupoInfo(inst.grupoNombre);
      if (p.ciclo && inst.titulacionNombre && !cycleTitleMap[p.ciclo]) {
        const cleaned = String(inst.titulacionNombre).replace(
          new RegExp(`^${p.ciclo}\\s*[-–:]\\s*`, 'i'),
          ''
        );
        cycleTitleMap[p.ciclo] = cleaned || inst.titulacionNombre;
      }
    });

    const cyclesMap = new Map();
    analytics.groupedColumns.forEach((grp) => {
      const ciclo = grp.parsed.ciclo || 'OTROS';
      if (!cyclesMap.has(ciclo)) {
        cyclesMap.set(ciclo, {
          ciclo,
          titulo: cycleTitleMap[ciclo] || ciclo,
          groups: []
        });
      }

      const modItems = grp.columns.map((col) => {
        const m = currentMatrixData.metricsByImp[col.imparticionId] || {};
        return {
          col,
          sigla: col.asignaturaSigla,
          nombre: col.asignaturaNombre,
          nota: m.nota ?? null,
          participacion: m.participacion ?? null,
          participantes: m.participantes || 0,
          totalAlumnos: m.totalAlumnos || 0
        };
      });

      const grpResps = modItems.reduce((acc, x) => acc + x.participantes, 0);
      const grpTotal = modItems.reduce((acc, x) => acc + x.totalAlumnos, 0);
      const grpPartVals = modItems
        .map((x) => x.participacion)
        .filter((v) => v !== null && v !== undefined);
      const grpPartAvg =
        grpPartVals.length > 0
          ? grpPartVals.reduce((a, b) => a + b, 0) / grpPartVals.length
          : grpTotal > 0
            ? grpResps / grpTotal
            : null;

      const grpNota = currentMatrixData.mediaGrupo?.[grp.grupoNombre] ?? null;

      cyclesMap.get(ciclo).groups.push({
        grupoId: grp.grupoId,
        grupoNombre: grp.grupoNombre,
        nivel: grp.parsed.nivel,
        nota: grpNota,
        participacion: grpPartAvg,
        participantes: grpResps,
        totalAlumnos: grpTotal,
        modules: modItems
      });
    });

    return Array.from(cyclesMap.values())
      .sort((a, b) => a.ciclo.localeCompare(b.ciclo, 'es', { numeric: true }))
      .map((c) => {
        const allMods = c.groups.flatMap((g) => g.modules);
        const totalResps = allMods.reduce((acc, m) => acc + m.participantes, 0);
        const totalAlu = allMods.reduce((acc, m) => acc + m.totalAlumnos, 0);
        const partVals = allMods
          .map((m) => m.participacion)
          .filter((v) => v !== null && v !== undefined);
        const participacion =
          partVals.length > 0
            ? partVals.reduce((a, b) => a + b, 0) / partVals.length
            : totalAlu > 0
              ? totalResps / totalAlu
              : null;

        const grpNotas = c.groups
          .map((g) => g.nota)
          .filter((v) => v !== null && v !== undefined);
        const nota =
          grpNotas.length > 0
            ? grpNotas.reduce((a, b) => a + b, 0) / grpNotas.length
            : null;

        return {
          ...c,
          nota,
          participacion,
          participantes: totalResps,
          totalAlumnos: totalAlu,
          modulesCount: allMods.length
        };
      });
  }, [analytics.groupedColumns, currentMatrixData, instances]);

  const cyclesHierarchyData = useMemo(() => {
    if (!analytics.courseGroups.length || !currentMatrixData) return [];

    const overviewByCiclo = new Map(overviewCyclesData.map((c) => [c.ciclo, c]));
    const cyclesMap = new Map();

    analytics.courseGroups.forEach((cg) => {
      const ciclo = cg.ciclo || 'OTROS';
      if (!cyclesMap.has(ciclo)) {
        const ov = overviewByCiclo.get(ciclo);
        const rawTitle = ov?.titulo && ov.titulo !== ciclo
          ? ov.titulo
          : CYCLE_FALLBACK_NAMES[ciclo.toUpperCase()] || '';
        cyclesMap.set(ciclo, {
          ciclo,
          titulo: rawTitle,
          courses: []
        });
      }

      const courseCols = cg.groups.flatMap((g) => g.columns);
      const courseResps = courseCols.reduce(
        (acc, col) => acc + (currentMatrixData.metricsByImp[col.imparticionId]?.participantes || 0),
        0
      );
      const courseTotal = courseCols.reduce(
        (acc, col) => acc + (currentMatrixData.metricsByImp[col.imparticionId]?.totalAlumnos || 0),
        0
      );
      const coursePartVals = courseCols
        .map((col) => currentMatrixData.metricsByImp[col.imparticionId]?.participacion)
        .filter((v) => v !== null && v !== undefined);
      const coursePart =
        coursePartVals.length > 0
          ? coursePartVals.reduce((a, b) => a + b, 0) / coursePartVals.length
          : courseTotal > 0
            ? courseResps / courseTotal
            : null;

      cyclesMap.get(ciclo).courses.push({
        ...cg,
        label: formatCourseOrdinalLabel(cg.nivel, ciclo, cg.cursoKey),
        nota: currentMatrixData.mediaCurso?.[cg.cursoKey] ?? null,
        participacion: coursePart,
        modulesCount: courseCols.length
      });
    });

    return Array.from(cyclesMap.values())
      .sort((a, b) => a.ciclo.localeCompare(b.ciclo, 'es', { numeric: true }))
      .map((cycle) => {
        cycle.courses.sort((a, b) => {
          const na = Number(a.nivel) || 99;
          const nb = Number(b.nivel) || 99;
          if (na !== nb) return na - nb;
          return a.cursoKey.localeCompare(b.cursoKey, 'es', { numeric: true });
        });

        const ov = overviewByCiclo.get(cycle.ciclo);
        const allGroups = cycle.courses.flatMap((c) => c.groups);
        const allCols = allGroups.flatMap((g) => g.columns);

        let nota = ov?.nota ?? null;
        if (nota === null) {
          const grpNotas = allGroups
            .map((g) => currentMatrixData.mediaGrupo?.[g.grupoNombre])
            .filter((v) => v !== null && v !== undefined);
          if (grpNotas.length > 0) {
            nota = grpNotas.reduce((a, b) => a + b, 0) / grpNotas.length;
          }
        }

        let participacion = ov?.participacion ?? null;
        if (participacion === null) {
          const partVals = allCols
            .map((col) => currentMatrixData.metricsByImp[col.imparticionId]?.participacion)
            .filter((v) => v !== null && v !== undefined);
          if (partVals.length > 0) {
            participacion = partVals.reduce((a, b) => a + b, 0) / partVals.length;
          }
        }

        return {
          ...cycle,
          nota,
          participacion,
          groupsCount: allGroups.length,
          modulesCount: allCols.length
        };
      });
  }, [analytics.courseGroups, currentMatrixData, overviewCyclesData]);

  useEffect(() => {
    if (activeTab !== 'matriz') return;
    const el = matrixScrollRef.current;
    if (!el) return;

    const updateWidth = () => {
      setMatrixScrollWidth(el.scrollWidth);
    };
    updateWidth();

    const observer = new ResizeObserver(updateWidth);
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);

    return () => observer.disconnect();
  }, [activeTab, analytics.columns.length, selectedMatrixView]);

  const syncMatrixScroll = (source, target, tag) => {
    if (!source || !target) return;
    if (isSyncingScrollRef.current && isSyncingScrollRef.current !== tag) return;
    isSyncingScrollRef.current = tag;
    target.scrollLeft = source.scrollLeft;
    requestAnimationFrame(() => {
      if (isSyncingScrollRef.current === tag) {
        isSyncingScrollRef.current = null;
      }
    });
  };

  const selectedYearObj = useMemo(
    () => academicYears.find((y) => y.id === selectedYearId) || null,
    [academicYears, selectedYearId]
  );

  const currentMatrixTitle = useMemo(() => {
    if (selectedMatrixView === 'FINAL') return 'FINAL (Media)';
    return analytics.orderedCampaigns.find((c) => c.id === selectedMatrixView)?.titulo || 'FINAL';
  }, [selectedMatrixView, analytics.orderedCampaigns]);

  const reportContent = useMemo(() => {
    if (!reportModal.isOpen) return { html: '', plainText: '', rowCount: 0 };
    return buildSurveyReportContent({
      academicYearLabel: selectedYearObj?.nombre || '',
      department: userDept,
      viewTitle: currentMatrixTitle,
      template: activeTemplate,
      analytics,
      viewData: currentMatrixData,
      mode: reportModal.mode,
      onlyWithData: reportModal.onlyWithData
    });
  }, [
    reportModal.isOpen,
    reportModal.mode,
    reportModal.onlyWithData,
    selectedYearObj,
    userDept,
    currentMatrixTitle,
    activeTemplate,
    analytics,
    currentMatrixData
  ]);

  const handleCopyReportImageForDocs = async () => {
    if (!reportContent.model) return;
    try {
      const blob = await renderReportToPngBlob(reportContent.model);
      await copyImageBlobToClipboard(blob);
      setReportModal((prev) => ({ ...prev, copiedKind: 'image' }));
      showToast('Imagen en alta resolución copiada. Pega con Ctrl+V en Google Docs (cabe en 1 página apaisada).');
      setTimeout(() => {
        setReportModal((prev) => (prev.copiedKind === 'image' ? { ...prev, copiedKind: null } : prev));
      }, 3000);
    } catch (err) {
      console.error('Error copiando imagen para Google Docs:', err);
      // Fallback: descargar el PNG para que pueda insertarlo directamente
      try {
        const blob = await renderReportToPngBlob(reportContent.model);
        downloadBlobFile(blob, `Informe_Calidad_${selectedYearObj?.nombre || 'curso'}.png`);
        showToast('No se pudo copiar la imagen al portapapeles; se ha descargado como PNG para insertarla en Docs.');
      } catch {
        showToast('No se pudo generar la imagen del informe.', 'error');
      }
    }
  };

  const handleCopyReportForDocs = async () => {
    if (!reportContent.html) return;
    try {
      await copyRichHtmlToClipboard(reportContent.html, reportContent.plainText);
      setReportModal((prev) => ({ ...prev, copiedKind: 'table' }));
      showToast('Tabla editable copiada. Pega con Ctrl+V en Google Docs (orientación horizontal).');
      setTimeout(() => {
        setReportModal((prev) => (prev.copiedKind === 'table' ? { ...prev, copiedKind: null } : prev));
      }, 3000);
    } catch (err) {
      console.error('Error copiando informe para Google Docs:', err);
      showToast('No se pudo copiar al portapapeles. Prueba con Copiar imagen o Imprimir / PDF.', 'error');
    }
  };

  const handlePrintReport = () => {
    if (!reportContent.html) return;
    const ok = printSurveyReportLandscape(
      reportContent.html,
      `Métricas Calidad ${userDept || ''} ${selectedYearObj?.nombre || ''}`.trim()
    );
    if (!ok) {
      showToast('El navegador bloqueó la ventana de impresión. Permite ventanas emergentes e inténtalo de nuevo.', 'error');
    }
  };

  // --- CREAR / EDITAR CONVOCATORIA Y SELECCIÓN DE MÓDULOS ---

  const openPublishModal = () => {
    const nextNum = campaigns.length + 1;
    const defaultTitle =
      nextNum === 1
        ? '1ª Evaluación'
        : nextNum === 2
        ? '2ª Evaluación'
        : nextNum === 3
        ? '3ª Evaluación / Final'
        : `Evaluación ${nextNum}`;

    setPublishModal({
      isOpen: true,
      editingCampaign: null,
      titulo: defaultTitle,
      plantillaId: activeTemplate.id || DEFAULT_TEMPLATE_ID,
      expirationDays: 14,
      selectedImpIds: new Set(assignments.map((a) => a.id)),
      lockedImpIds: new Set()
    });
  };

  const openEditCampaignModal = (camp) => {
    const campInsts = instances.filter((i) => i.campanaId === camp.id);
    const selectedIds = new Set(campInsts.map((i) => i.imparticionId));
    const lockedIds = new Set(
      campInsts
        .filter((i) => (i.respuestasCount || 0) > 0)
        .map((i) => i.imparticionId)
    );

    setPublishModal({
      isOpen: true,
      editingCampaign: camp,
      titulo: camp.titulo || '',
      plantillaId: camp.plantillaId || activeTemplate.id || DEFAULT_TEMPLATE_ID,
      expirationDays: 14,
      selectedImpIds: selectedIds,
      lockedImpIds: lockedIds
    });
  };

  const togglePublishAssignment = (impId) => {
    setPublishModal((prev) => {
      if (prev.lockedImpIds.has(impId)) return prev;
      const next = new Set(prev.selectedImpIds);
      if (next.has(impId)) next.delete(impId);
      else next.add(impId);
      return { ...prev, selectedImpIds: next };
    });
  };

  const togglePublishGroup = (grupoNombre) => {
    const idsInGroup = assignments
      .filter((a) => a.grupoNombre === grupoNombre)
      .map((a) => a.id);
    setPublishModal((prev) => {
      const next = new Set(prev.selectedImpIds);
      const toggleable = idsInGroup.filter((id) => !prev.lockedImpIds.has(id));
      const allChecked = toggleable.length > 0 && toggleable.every((id) => next.has(id));
      toggleable.forEach((id) => {
        if (allChecked) next.delete(id);
        else next.add(id);
      });
      return { ...prev, selectedImpIds: next };
    });
  };

  const handlePublishCampaign = async (e) => {
    e.preventDefault();
    const titulo = publishModal.titulo.trim();
    if (!titulo || publishModal.selectedImpIds.size === 0) return;

    setIsProcessing(true);
    try {
      const editing = publishModal.editingCampaign;

      if (editing) {
        // MODO EDICIÓN: añadir módulos marcados nuevos, quitar desmarcados sin respuestas y actualizar título
        const campInsts = instances.filter((i) => i.campanaId === editing.id);
        const existingByImpId = new Map(campInsts.map((i) => [i.imparticionId, i]));

        const toAdd = assignments.filter(
          (a) => publishModal.selectedImpIds.has(a.id) && !existingByImpId.has(a.id)
        );
        const toRemove = campInsts.filter(
          (inst) =>
            !publishModal.selectedImpIds.has(inst.imparticionId) &&
            (inst.respuestasCount || 0) === 0
        );
        const toKeep = campInsts.filter(
          (inst) =>
            publishModal.selectedImpIds.has(inst.imparticionId) ||
            (inst.respuestasCount || 0) > 0
        );
        const titleChanged = titulo !== editing.titulo;

        const ops = [];
        ops.push({
          kind: 'update',
          ref: doc(db, 'encuesta_campanas', editing.id),
          data: {
            titulo,
            totalInstancias: toKeep.length + toAdd.length,
            updatedAt: serverTimestamp()
          }
        });

        const addedInstIds = [];
        toAdd.forEach((assign) => {
          const profObj = professorsMap[assign.usuarioId];
          const newInstRef = doc(collection(db, 'encuesta_instancias'));
          addedInstIds.push(newInstRef.id);
          ops.push({
            kind: 'set',
            ref: newInstRef,
            data: {
              iesId: activeIesId,
              cursoAcademicoId: selectedYearId,
              cursoAcademicoLabel: selectedYearObj?.nombre || assign.cursoAcademicoLabel || '',
              departamento: assign.departamento || userDept || '',
              campanaId: editing.id,
              campanaTitulo: titulo,
              campanaOrden: editing.orden,
              plantillaId: editing.plantillaId || DEFAULT_TEMPLATE_ID,
              imparticionId: assign.id,
              grupoId: assign.grupoId,
              grupoNombre: assign.grupoNombre || '',
              iesEstudioId: assign.iesEstudioId || '',
              titulacionNombre: assign.titulacionNombre || '',
              asignaturaId: assign.asignaturaId || '',
              asignaturaNombre: assign.asignaturaNombre || '',
              asignaturaSigla: assign.asignaturaSigla || '',
              profesorId: assign.usuarioId || '',
              profesorNombre: normalizePersonName(assign.profesorNombre || ''),
              profesorSiglas: getProfessorSiglas(assign.profesorNombre, profObj),
              estado: editing.estado === 'cerrada' ? 'cerrada' : 'pendiente',
              totalAlumnosSnapshot: 0,
              respuestasCount: 0,
              privacyPurged: false,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp()
            }
          });
        });

        toRemove.forEach((inst) => {
          ops.push({ kind: 'delete', ref: doc(db, 'encuesta_instancias', inst.id) });
        });

        if (titleChanged) {
          toKeep.forEach((inst) => {
            ops.push({
              kind: 'update',
              ref: doc(db, 'encuesta_instancias', inst.id),
              data: { campanaTitulo: titulo, updatedAt: serverTimestamp() }
            });
          });
        }

        for (let i = 0; i < ops.length; i += 400) {
          const batch = writeBatch(db);
          ops.slice(i, i + 400).forEach((op) => {
            if (op.kind === 'set') batch.set(op.ref, op.data);
            else if (op.kind === 'update') batch.update(op.ref, op.data);
            else if (op.kind === 'delete') batch.delete(op.ref);
          });
          await batch.commit();
        }

        let openSummary = '';
        if (addedInstIds.length > 0 && editing.estado !== 'cerrada') {
          try {
            const openRes = await openCampaignInstancesFromRoster({
              campanaId: editing.id,
              instanciaIds: addedInstIds,
              expirationDays: publishModal.expirationDays
            });
            if (openRes.skippedNoRosterCount > 0) {
              openSummary = ` · ${openRes.openedCount} abiertos y ${openRes.skippedNoRosterCount} sin censo`;
            } else if (openRes.openedCount > 0) {
              openSummary = ` · ${openRes.openedCount} abiertos automáticamente`;
            }
          } catch (openErr) {
            console.error('Error abriendo nuevos módulos añadidos:', openErr);
            openSummary = ' · revisa la apertura de los módulos añadidos';
          }
        }

        const changes = [];
        if (toAdd.length > 0) changes.push(`+${toAdd.length} añadidos`);
        if (toRemove.length > 0) changes.push(`-${toRemove.length} quitados`);
        setPublishModal((p) => ({ ...p, isOpen: false, editingCampaign: null }));
        showToast(
          changes.length > 0
            ? `Convocatoria "${titulo}" actualizada (${changes.join(', ')}${openSummary}).`
            : `Convocatoria "${titulo}" actualizada.`
        );
        await loadDepartmentSurveyData();
        return;
      }

      // MODO CREACIÓN
      const orden =
        campaigns.reduce((max, c) => Math.max(max, Number(c.orden) || 0), 0) + 1;
      const creatorName = userProfile
        ? `${userProfile.nombre || ''} ${userProfile.apellidos || ''}`.trim()
        : auth.currentUser?.email || '';

      const selectedAssigns = assignments.filter((a) =>
        publishModal.selectedImpIds.has(a.id)
      );

      // 1. Crear documento de campaña
      const campRef = await addDoc(collection(db, 'encuesta_campanas'), {
        iesId: activeIesId,
        cursoAcademicoId: selectedYearId,
        cursoAcademicoLabel: selectedYearObj?.nombre || '',
        departamento: userDept || selectedAssigns[0]?.departamento || '',
        titulo,
        orden,
        plantillaId: publishModal.plantillaId,
        estado: 'abierta',
        totalInstancias: selectedAssigns.length,
        createdBy: auth.currentUser.uid,
        createdByName: creatorName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });

      // 2. Crear instancias en lotes (batch)
      const chunks = [];
      for (let i = 0; i < selectedAssigns.length; i += 400) {
        chunks.push(selectedAssigns.slice(i, i + 400));
      }

      for (const chunk of chunks) {
        const batch = writeBatch(db);
        chunk.forEach((assign) => {
          const profObj = professorsMap[assign.usuarioId];
          const siglas = getProfessorSiglas(assign.profesorNombre, profObj);
          const instRef = doc(collection(db, 'encuesta_instancias'));
          batch.set(instRef, {
            iesId: activeIesId,
            cursoAcademicoId: selectedYearId,
            cursoAcademicoLabel: selectedYearObj?.nombre || assign.cursoAcademicoLabel || '',
            departamento: assign.departamento || userDept || '',
            campanaId: campRef.id,
            campanaTitulo: titulo,
            campanaOrden: orden,
            plantillaId: publishModal.plantillaId,
            imparticionId: assign.id,
            grupoId: assign.grupoId,
            grupoNombre: assign.grupoNombre || '',
            iesEstudioId: assign.iesEstudioId || '',
            titulacionNombre: assign.titulacionNombre || '',
            asignaturaId: assign.asignaturaId || '',
            asignaturaNombre: assign.asignaturaNombre || '',
            asignaturaSigla: assign.asignaturaSigla || '',
            profesorId: assign.usuarioId || '',
            profesorNombre: normalizePersonName(assign.profesorNombre || ''),
            profesorSiglas: siglas,
            estado: 'pendiente',
            totalAlumnosSnapshot: 0,
            respuestasCount: 0,
            privacyPurged: false,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          });
        });
        await batch.commit();
      }

      // 3. Abrir automáticamente todos los módulos desde el censo anual en Cloud EducaMadrid
      const openRes = await openCampaignInstancesFromRoster({
        campanaId: campRef.id,
        expirationDays: publishModal.expirationDays
      });

      setPublishModal((p) => ({ ...p, isOpen: false, editingCampaign: null }));
      if (openRes.skippedNoRosterCount > 0) {
        const missingGroups = [
          ...new Set((openRes.skippedNoRoster || []).map((s) => s.grupoNombre).filter(Boolean))
        ];
        showToast(
          `Convocatoria "${titulo}" publicada: ${openRes.openedCount} abiertos y ${openRes.skippedNoRosterCount} sin censo (${missingGroups.join(', ')}). Cárgalos en Alumnado y pulsa «Abrir sin abrir».`,
          'error'
        );
      } else {
        showToast(
          `Convocatoria "${titulo}" publicada y abierta automáticamente (${openRes.openedCount} ${
            openRes.openedCount === 1 ? 'módulo abierto' : 'módulos abiertos'
          } desde Cloud EducaMadrid).`
        );
      }
      setExpandedCampIds((prev) => new Set([...prev, campRef.id]));
      await loadDepartmentSurveyData();
      setActiveTab('convocatorias');
    } catch (err) {
      console.error('Error guardando convocatoria:', err);
      showToast(err.message || 'No se pudo guardar o abrir la convocatoria.', 'error');
    } finally {
      setIsProcessing(false);
    }
  };

  // --- ABRIR EN LOTE INSTANCIAS QUE QUEDARAN PENDIENTES / SIN CENSO ---

  const handleOpenPendingCampaignInstances = async (camp) => {
    if (!camp?.id) return;
    setOpeningCampId(camp.id);
    try {
      const res = await openCampaignInstancesFromRoster({
        campanaId: camp.id,
        expirationDays: 14
      });
      if (res.skippedNoRosterCount > 0) {
        const missingGroups = [
          ...new Set((res.skippedNoRoster || []).map((s) => s.grupoNombre).filter(Boolean))
        ];
        showToast(
          `${res.openedCount} módulos abiertos desde el censo; ${res.skippedNoRosterCount} siguen sin censo en Cloud EducaMadrid (${missingGroups.join(', ')}).`,
          res.openedCount > 0 ? 'success' : 'error'
        );
      } else {
        showToast(
          `¡Listo! Se han abierto automáticamente ${res.openedCount} ${
            res.openedCount === 1 ? 'módulo' : 'módulos'
          } de "${camp.titulo}" desde Cloud EducaMadrid.`
        );
      }
      await loadDepartmentSurveyData();
    } catch (err) {
      console.error('Error abriendo encuestas pendientes en lote:', err);
      showToast(err.message || 'No se pudieron abrir las encuestas pendientes.', 'error');
    } finally {
      setOpeningCampId(null);
    }
  };

  // --- CERRAR Y PURGAR / ELIMINAR CONVOCATORIA (VÍA CLOUD FUNCTIONS EN MADRID) ---

  const executeCampaignAction = async () => {
    const { type, campaign } = campaignActionModal;
    if (!campaign || !type) return;

    setIsProcessing(true);
    try {
      if (type === 'close') {
        const res = await closeAndPurgeCampaign({ campanaId: campaign.id });
        showToast(
          `Convocatoria "${campaign.titulo}" cerrada y purgada (${res.totalHashesDeleted} hashes y ${res.totalSecretsDeleted} claves eliminadas).`
        );
      } else if (type === 'delete') {
        await deleteCampaignSecure({ campanaId: campaign.id });
        showToast(`Convocatoria "${campaign.titulo}" eliminada por completo.`);
      }

      setCampaignActionModal({ isOpen: false, type: null, campaign: null });
      await loadDepartmentSurveyData();
    } catch (err) {
      console.error('Error ejecutando acción sobre convocatoria:', err);
      showToast(err.message || 'No se pudo completar la operación.', 'error');
    } finally {
      setIsProcessing(false);
    }
  };

  const toggleExpandCampaign = (campId) => {
    setExpandedCampIds((prev) => {
      const next = new Set(prev);
      if (next.has(campId)) next.delete(campId);
      else next.add(campId);
      return next;
    });
  };

  const toggleTreeKey = (key) => {
    setExpandedTreeKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const buildCampaignHierarchy = (campInsts, campView) => {
    const cyclesMap = new Map();

    const sortedInsts = [...campInsts].sort((a, b) => {
      const pa = parseGrupoInfo(a.grupoNombre);
      const pb = parseGrupoInfo(b.grupoNombre);
      if (pa.sortKey !== pb.sortKey) {
        return pa.sortKey.localeCompare(pb.sortKey, 'es', { numeric: true });
      }
      return (a.asignaturaSigla || '').localeCompare(b.asignaturaSigla || '', 'es');
    });

    sortedInsts.forEach((inst) => {
      const parsed = parseGrupoInfo(inst.grupoNombre);
      const ciclo = parsed.ciclo || 'OTROS';
      const cursoKey = parsed.cursoKey || ciclo;
      const grupoNombre = inst.grupoNombre || 'Sin grupo';

      if (!cyclesMap.has(ciclo)) {
        cyclesMap.set(ciclo, {
          ciclo,
          coursesMap: new Map()
        });
      }
      const cycleNode = cyclesMap.get(ciclo);

      if (!cycleNode.coursesMap.has(cursoKey)) {
        cycleNode.coursesMap.set(cursoKey, {
          cursoKey,
          ciclo,
          nivel: parsed.nivel,
          label: parsed.nivel !== 99 ? `${parsed.nivel}º ${ciclo}` : cursoKey,
          groupsMap: new Map()
        });
      }
      const courseNode = cycleNode.coursesMap.get(cursoKey);

      if (!courseNode.groupsMap.has(grupoNombre)) {
        courseNode.groupsMap.set(grupoNombre, {
          grupoId: inst.grupoId || '',
          grupoNombre,
          sortKey: parsed.sortKey,
          instances: []
        });
      }
      courseNode.groupsMap.get(grupoNombre).instances.push(inst);
    });

    const avg = (arr) =>
      arr.length > 0 ? arr.reduce((a, b) => a + b, 0) / arr.length : null;

    return Array.from(cyclesMap.values())
      .sort((a, b) => a.ciclo.localeCompare(b.ciclo, 'es', { numeric: true }))
      .map((cycleNode) => {
        const courses = Array.from(cycleNode.coursesMap.values())
          .sort((a, b) => (a.nivel !== b.nivel ? a.nivel - b.nivel : a.cursoKey.localeCompare(b.cursoKey, 'es', { numeric: true })))
          .map((courseNode) => {
            const groups = Array.from(courseNode.groupsMap.values())
              .sort((a, b) => a.sortKey.localeCompare(b.sortKey, 'es', { numeric: true }))
              .map((groupNode) => {
                const totalResps = groupNode.instances.reduce((acc, i) => acc + (i.respuestasCount || 0), 0);
                const totalEnrolled = groupNode.instances.reduce((acc, i) => acc + (i.totalAlumnosSnapshot || 0), 0);
                const pct = totalEnrolled > 0 ? Math.min(100, Math.round((totalResps / totalEnrolled) * 100)) : null;
                const instNotas = groupNode.instances
                  .map((i) => campView?.metricsByImp?.[i.imparticionId]?.nota)
                  .filter((v) => v !== null && v !== undefined);
                const media = campView?.mediaGrupo?.[groupNode.grupoNombre] ?? avg(instNotas);

                return {
                  ...groupNode,
                  totalResps,
                  totalEnrolled,
                  pct,
                  media
                };
              });

            const totalResps = groups.reduce((acc, g) => acc + g.totalResps, 0);
            const totalEnrolled = groups.reduce((acc, g) => acc + g.totalEnrolled, 0);
            const pct = totalEnrolled > 0 ? Math.min(100, Math.round((totalResps / totalEnrolled) * 100)) : null;
            const groupMedias = groups.map((g) => g.media).filter((v) => v !== null && v !== undefined);
            const media = campView?.mediaCurso?.[courseNode.cursoKey] ?? avg(groupMedias);
            const modulesCount = groups.reduce((acc, g) => acc + g.instances.length, 0);

            return {
              cursoKey: courseNode.cursoKey,
              ciclo: courseNode.ciclo,
              nivel: courseNode.nivel,
              label: courseNode.label,
              groups,
              modulesCount,
              totalResps,
              totalEnrolled,
              pct,
              media
            };
          });

        const totalResps = courses.reduce((acc, c) => acc + c.totalResps, 0);
        const totalEnrolled = courses.reduce((acc, c) => acc + c.totalEnrolled, 0);
        const pct = totalEnrolled > 0 ? Math.min(100, Math.round((totalResps / totalEnrolled) * 100)) : null;
        const courseMedias = courses.map((c) => c.media).filter((v) => v !== null && v !== undefined);
        const media = avg(courseMedias);
        const groupsCount = courses.reduce((acc, c) => acc + c.groups.length, 0);
        const modulesCount = courses.reduce((acc, c) => acc + c.modulesCount, 0);

        return {
          ciclo: cycleNode.ciclo,
          courses,
          groupsCount,
          modulesCount,
          totalResps,
          totalEnrolled,
          pct,
          media
        };
      });
  };

  const copyTextToClipboard = async (text) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Fallback para navegadores donde expira el gesto tras llamadas asíncronas
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  };

  const handleCopyAllGroupLinks = async (camp, campGroups) => {
    if (!camp?.id || !Array.isArray(campGroups) || campGroups.length === 0) return;
    if (copyingAllLinksCampId === camp.id) return;

    setCopyingAllLinksCampId(camp.id);
    try {
      const results = await Promise.allSettled(
        campGroups.map(async (grp) => {
          const res = await getOrCreateGroupSurveyLink({
            campanaId: camp.id,
            grupoId: grp.grupoId
          });
          if (!res?.groupCode) {
            throw new Error(`Sin enlace para ${grp.grupoNombre}`);
          }
          return {
            grupoNombre: res.grupoNombre || grp.grupoNombre,
            url: buildGroupSurveyUrl(res.groupCode)
          };
        })
      );

      const resolvedLinks = results
        .filter((r) => r.status === 'fulfilled' && r.value?.url)
        .map((r) => r.value);

      if (resolvedLinks.length === 0) {
        showToast('No se pudo obtener ningún enlace de grupo para esta convocatoria.', 'error');
        return;
      }

      const campaignLabel = camp.cursoAcademicoLabel
        ? `${camp.titulo} (Curso ${camp.cursoAcademicoLabel})`
        : camp.titulo;

      const linksBlock = resolvedLinks
        .map(({ grupoNombre, url }) => `${grupoNombre}\n${url}`)
        .join('\n\n');

      const emailText = [
        'Buenos días,',
        '',
        `Ya están disponibles las encuestas de evaluación docente para la ${campaignLabel}.`,
        '',
        'Cada tutor que publique en su aula virtual el enlace de su grupo o bien que lo envíe a sus alumnos a través de correo electrónico.',
        '',
        'Mediante ese enlace cada alumno podrá realizar TODAS las encuestas correspondientes a los módulos que cursa actualmente.',
        '',
        'LISTADO de ENLACES',
        '------------------------',
        linksBlock
      ].join('\n');

      const copied = await copyTextToClipboard(emailText);
      if (!copied) {
        showToast('No se pudo copiar automáticamente al portapapeles.', 'error');
        return;
      }

      setCopiedAllLinksCampId(camp.id);
      setTimeout(() => {
        setCopiedAllLinksCampId((prev) => (prev === camp.id ? null : prev));
      }, 2500);

      const failedCount = campGroups.length - resolvedLinks.length;
      if (failedCount > 0) {
        showToast(
          `Texto copiado con ${resolvedLinks.length} de ${campGroups.length} enlaces (${failedCount} grupo${failedCount === 1 ? '' : 's'} sin encuestas abiertas).`
        );
      } else {
        showToast(
          `Correo con los ${resolvedLinks.length} enlaces de ${camp.titulo} copiado al portapapeles.`
        );
      }
    } catch (err) {
      showToast(err.message || 'No se pudieron obtener los enlaces de los grupos.', 'error');
    } finally {
      setCopyingAllLinksCampId(null);
    }
  };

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
      showToast(`No se pudo copiar automáticamente: ${url}`, 'error');
    }
  };

  const handleExportExcel = () => {
    if (analytics.columns.length === 0) return;
    exportAnalyticsToExcel({
      academicYearLabel: selectedYearObj?.nombre || '',
      department: userDept,
      template: activeTemplate,
      analytics,
      visibleTeacherSummary: sortedTeacherSummary
    });
    showToast('Archivo Excel descargado correctamente.');
  };

  // Agrupación de imparticiones para el modal de publicación
  const assignmentsByGroup = useMemo(() => {
    const map = {};
    assignments.forEach((a) => {
      const gn = a.grupoNombre || 'Sin grupo';
      if (!map[gn]) map[gn] = [];
      map[gn].push(a);
    });
    return Object.entries(map).sort(([a], [b]) => a.localeCompare(b, 'es', { numeric: true }));
  }, [assignments]);

  if (loading && assignments.length === 0 && campaigns.length === 0) {
    return (
      <div style={{ padding: '4rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
        Cargando analítica de encuestas de calidad...
      </div>
    );
  }

  return (
    <div className="animate-fade-in" style={{ maxWidth: '100%', paddingBottom: '2.5rem' }}>
      {toast && (
        <div className="toast-container">
          <div className={`toast toast-${toast.type}`}>
            <span>{toast.message}</span>
          </div>
        </div>
      )}

      {/* Cabecera compacta y alineada */}
      <header style={styles.header}>
        <div style={{ minWidth: 0 }}>
          <h1 style={styles.title}>Encuestas de Calidad</h1>
          <p style={styles.subtitle}>
            Departamento de {userDept || 'Todos'}
          </p>
        </div>

        <div style={styles.headerToolbar}>
          <select
            className="input-field"
            value={selectedYearId}
            onChange={(e) => setSelectedYearId(e.target.value)}
            title="Curso académico"
            style={styles.yearSelect}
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
            onClick={loadDepartmentSurveyData}
            disabled={loading}
            style={styles.toolbarIconBtn}
            title="Actualizar participación y resultados"
          >
            <RefreshCw size={17} style={loading ? { animation: 'spin 1s linear infinite' } : undefined} />
          </button>

          <button
            type="button"
            className="btn-icon"
            onClick={handleCopyStudentLink}
            style={styles.toolbarIconBtn}
            title={copiedLink ? '¡Enlace copiado al portapapeles!' : 'Copiar enlace del portal para alumnos (/encuestas)'}
          >
            {copiedLink ? <Check size={17} color="#34d399" /> : <Copy size={17} />}
          </button>

          <a
            href="/encuestas"
            target="_blank"
            rel="noreferrer"
            className="btn-icon"
            style={styles.toolbarIconBtn}
            title="Abrir portal de encuestas de alumnos en nueva pestaña"
          >
            <ExternalLink size={17} />
          </a>

          <button
            type="button"
            className="btn-primary"
            onClick={openPublishModal}
            style={styles.publishBtn}
            title="Crear y publicar una nueva convocatoria de encuestas"
          >
            <Plus size={16} />
            Publicar
          </button>

          <TeacherPrivacyButton compact storageSource={historyStorageSource} />
        </div>
      </header>

      <TeacherPrivacyFirstVisitBanner
        visible={showPrivacyBanner}
        onAcknowledge={handleAcknowledgePrivacyBanner}
        acknowledging={ackSaving}
        roleContext="management"
        storageSource={historyStorageSource}
      />

      {/* Navegación por pestañas en barra segmentada de una sola línea */}
      <div style={styles.tabsWrapper}>
        <div style={styles.tabsBar}>
          <button
            type="button"
            onClick={() => setActiveTab('inicio')}
            title="Resumen visual del departamento y por ciclos"
            style={{ ...styles.tabBtn, ...(activeTab === 'inicio' ? styles.tabBtnActive : {}) }}
          >
            <LayoutDashboard size={15} />
            <span>Inicio</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('matriz')}
            title="Cuadro de Resultados (Matriz sobre 10)"
            style={{ ...styles.tabBtn, ...(activeTab === 'matriz' ? styles.tabBtnActive : {}) }}
          >
            <FileSpreadsheet size={15} />
            <span>Resultados</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('ciclos')}
            title="Medias por Ciclo, Curso, Grupo y Módulo"
            style={{ ...styles.tabBtn, ...(activeTab === 'ciclos' ? styles.tabBtnActive : {}) }}
          >
            <GraduationCap size={15} />
            <span>Ciclos y Cursos</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('resumen')}
            title="Evolución por Profesor (Nota PR)"
            style={{ ...styles.tabBtn, ...(activeTab === 'resumen' ? styles.tabBtnActive : {}) }}
          >
            <BarChart3 size={15} />
            <span>Profesores</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('convocatorias')}
            title="Gestionar convocatorias, seleccionar módulos y cerrar encuestas"
            style={{ ...styles.tabBtn, ...(activeTab === 'convocatorias' ? styles.tabBtnActive : {}) }}
          >
            <ClipboardList size={15} />
            <span>Convocatorias ({campaigns.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('historico')}
            title="Evolución histórica multi-curso por departamento, profesor y módulo"
            style={{ ...styles.tabBtn, ...(activeTab === 'historico' ? styles.tabBtnActive : {}) }}
          >
            <TrendingUp size={15} />
            <span>Histórico</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('plantillas')}
            title="Consultar y ajustar los pesos de la plantilla"
            style={{ ...styles.tabBtn, ...(activeTab === 'plantillas' ? styles.tabBtnActive : {}) }}
          >
            <Layers size={15} />
            <span>Plantilla</span>
          </button>
        </div>

        {activeTab !== 'plantillas' && (
          <SurveyAdjustmentsBar
            adjustments={adjustments}
            onChange={setAdjustments}
            campaignsCount={campaigns.length}
            disabledKeys={activeTab === 'historico' ? ['weightItems', 'weightCampaigns'] : []}
          />
        )}
      </div>

      {/* ================= TAB 0: INICIO / RESUMEN VISUAL ================= */}
      {activeTab === 'inicio' && (
        <>
          {analytics.columns.length === 0 ? (
            <div className="glass-panel" style={{ padding: '3rem', textAlign: 'center', borderRadius: '18px' }}>
              <LayoutDashboard size={44} style={{ opacity: 0.3, marginBottom: '0.75rem' }} />
              <h2 style={{ marginBottom: '0.5rem' }}>Sin convocatorias publicadas aún</h2>
              <p style={{ marginBottom: '1.25rem' }}>
                Pulsa en "Publicar" para lanzar una convocatoria (p. ej. 1ª Evaluación) para los módulos del departamento.
              </p>
              <button type="button" className="btn-primary" style={{ margin: '0 auto' }} onClick={openPublishModal}>
                <Plus size={16} /> Publicar Primera Convocatoria
              </button>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
              {/* Selector de evaluación */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
                  <button
                    type="button"
                    onClick={() => setSelectedMatrixView('FINAL')}
                    style={{
                      ...styles.evalPill,
                      ...(selectedMatrixView === 'FINAL' ? styles.evalPillActive : {})
                    }}
                  >
                    FINAL (Media)
                  </button>
                  {analytics.orderedCampaigns.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setSelectedMatrixView(c.id)}
                      style={{
                        ...styles.evalPill,
                        ...(selectedMatrixView === c.id ? styles.evalPillActive : {})
                      }}
                    >
                      {c.titulo}
                    </button>
                  ))}
                </div>
                <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                  Pulsa en cualquier ciclo para desplegar el detalle por grupos
                </span>
              </div>

              {/* Burbuja principal del Departamento */}
              {(() => {
                const deptScoreHeat = getScoreHeatmapStyle(currentMatrixData.mediaGlobal);
                const deptPartHeat = getParticipationHeatmapStyle(currentMatrixData.participacionGlobal);
                const deptPartPct =
                  currentMatrixData.participacionGlobal !== null && currentMatrixData.participacionGlobal !== undefined
                    ? Math.round(currentMatrixData.participacionGlobal * 100)
                    : 0;
                const activeViewLabel =
                  selectedMatrixView === 'FINAL'
                    ? 'Media acumulada'
                    : analytics.orderedCampaigns.find((c) => c.id === selectedMatrixView)?.titulo || '';

                return (
                  <div
                    className="glass-panel"
                    style={{
                      padding: '1.5rem 1.75rem',
                      borderRadius: '20px',
                      borderLeft: '5px solid var(--accent-primary)',
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '1.5rem',
                      background: 'linear-gradient(135deg, rgba(99, 102, 241, 0.1), rgba(15, 23, 42, 0.55))'
                    }}
                  >
                    <div style={{ minWidth: '220px', flex: '1 1 240px' }}>
                      <div style={{ fontSize: '0.72rem', textTransform: 'uppercase', letterSpacing: '1.2px', color: 'var(--text-secondary)', fontWeight: '700', marginBottom: '0.3rem' }}>
                        Resumen del Departamento · {activeViewLabel}
                      </div>
                      <h2 style={{ margin: 0, fontSize: '1.35rem', fontWeight: '800', color: 'var(--text-primary)' }}>
                        {userDept || 'Departamento'}
                      </h2>
                      <div style={{ display: 'flex', gap: '0.65rem', flexWrap: 'wrap', marginTop: '0.6rem', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                        <span style={{ background: 'rgba(255,255,255,0.06)', padding: '0.2rem 0.6rem', borderRadius: '999px' }}>
                          {overviewCyclesData.length} {overviewCyclesData.length === 1 ? 'ciclo' : 'ciclos'}
                        </span>
                        <span style={{ background: 'rgba(255,255,255,0.06)', padding: '0.2rem 0.6rem', borderRadius: '999px' }}>
                          {analytics.groupedColumns.length} grupos
                        </span>
                        <span style={{ background: 'rgba(255,255,255,0.06)', padding: '0.2rem 0.6rem', borderRadius: '999px' }}>
                          {analytics.columns.length} módulos
                        </span>
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '1.25rem', flexWrap: 'wrap' }}>
                      {/* Nota media del departamento */}
                      <div
                        style={{
                          padding: '0.9rem 1.35rem',
                          borderRadius: '16px',
                          background: deptScoreHeat.background,
                          border: '1px solid rgba(255,255,255,0.08)',
                          minWidth: '150px',
                          textAlign: 'center'
                        }}
                      >
                        <div style={{ fontSize: '0.7rem', textTransform: 'uppercase', letterSpacing: '0.8px', color: 'var(--text-secondary)', fontWeight: '700' }}>
                          Nota media Dpto.
                        </div>
                        <div style={{ fontSize: '2.2rem', fontWeight: '900', lineHeight: 1.15, color: deptScoreHeat.color, marginTop: '0.15rem' }}>
                          {formatScore(currentMatrixData.mediaGlobal)}
                        </div>
                        <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>sobre 10</div>
                      </div>

                      {/* Participación media del departamento */}
                      <div
                        style={{
                          padding: '0.9rem 1.35rem',
                          borderRadius: '16px',
                          background: deptPartHeat.background,
                          border: '1px solid rgba(255,255,255,0.08)',
                          minWidth: '185px'
                        }}
                      >
                        <div style={{ fontSize: '0.7rem', textTransform: 'uppercase', letterSpacing: '0.8px', color: 'var(--text-secondary)', fontWeight: '700' }}>
                          Participación media
                        </div>
                        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '0.6rem', marginTop: '0.15rem' }}>
                          <span style={{ fontSize: '2.1rem', fontWeight: '900', lineHeight: 1.15, color: deptPartHeat.color }}>
                            {formatPercent(currentMatrixData.participacionGlobal)}
                          </span>
                          <span style={{ fontSize: '0.82rem', fontWeight: '700', color: 'var(--text-secondary)' }}>
                            {formatParticipationRatio(currentMatrixData.totalRespuestas, currentMatrixData.totalAlumnosGlobal)}
                          </span>
                        </div>
                        <div style={{ width: '100%', height: '6px', background: 'rgba(255,255,255,0.08)', borderRadius: '999px', overflow: 'hidden', marginTop: '0.45rem' }}>
                          <div style={{ width: `${Math.min(100, Math.max(0, deptPartPct))}%`, height: '100%', background: deptPartHeat.color, borderRadius: '999px', transition: 'width 0.3s ease' }} />
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* Burbujas por Ciclo */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(235px, 1fr))',
                  gap: '1rem'
                }}
              >
                {overviewCyclesData.map((cycle) => {
                  const cs = getCycleStyle(cycle.ciclo);
                  const isSelected = selectedOverviewCycle === cycle.ciclo;
                  const scoreHeat = getScoreHeatmapStyle(cycle.nota);
                  const partHeat = getParticipationHeatmapStyle(cycle.participacion);
                  const partPct =
                    cycle.participacion !== null && cycle.participacion !== undefined
                      ? Math.round(cycle.participacion * 100)
                      : 0;

                  return (
                    <button
                      key={cycle.ciclo}
                      type="button"
                      className="glass-panel card-hover"
                      onClick={() =>
                        setSelectedOverviewCycle((prev) => (prev === cycle.ciclo ? null : cycle.ciclo))
                      }
                      style={{
                        textAlign: 'left',
                        padding: '1.25rem 1.35rem',
                        borderRadius: '18px',
                        cursor: 'pointer',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '0.9rem',
                        border: isSelected ? `2px solid ${cs.border}` : '1px solid rgba(255,255,255,0.08)',
                        borderTop: `4px solid ${cs.border}`,
                        background: isSelected ? cs.bg : 'rgba(255,255,255,0.03)',
                        boxShadow: isSelected ? `0 8px 24px rgba(0, 0, 0, 0.3)` : 'none',
                        transition: 'all 0.2s ease',
                        color: 'inherit'
                      }}
                    >
                      {/* Cabecera del ciclo */}
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.5rem' }}>
                        <div style={{ minWidth: 0 }}>
                          <span
                            style={{
                              display: 'inline-block',
                              padding: '0.22rem 0.65rem',
                              borderRadius: '8px',
                              background: cs.bg,
                              border: `1px solid ${cs.border}`,
                              color: cs.text,
                              fontWeight: '800',
                              fontSize: '0.92rem',
                              letterSpacing: '0.5px'
                            }}
                          >
                            {cycle.ciclo}
                          </span>
                          <div
                            style={{
                              fontSize: '0.78rem',
                              color: 'var(--text-secondary)',
                              marginTop: '0.4rem',
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis'
                            }}
                            title={cycle.titulo}
                          >
                            {cycle.titulo}
                          </div>
                        </div>
                        <span style={{ color: cs.text, flexShrink: 0, marginTop: '0.15rem' }}>
                          {isSelected ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
                        </span>
                      </div>

                      {/* Nota media y Participación media */}
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem', alignItems: 'stretch' }}>
                        <div
                          style={{
                            padding: '0.65rem 0.75rem',
                            borderRadius: '12px',
                            background: scoreHeat.background,
                            border: '1px solid rgba(255,255,255,0.06)'
                          }}
                        >
                          <div style={{ fontSize: '0.66rem', textTransform: 'uppercase', letterSpacing: '0.6px', color: 'var(--text-secondary)', fontWeight: '700' }}>
                            Nota media
                          </div>
                          <div style={{ fontSize: '1.65rem', fontWeight: '900', color: scoreHeat.color, lineHeight: 1.2, marginTop: '0.1rem' }}>
                            {formatScore(cycle.nota)}
                          </div>
                        </div>

                        <div
                          style={{
                            padding: '0.65rem 0.75rem',
                            borderRadius: '12px',
                            background: partHeat.background,
                            border: '1px solid rgba(255,255,255,0.06)'
                          }}
                        >
                          <div style={{ fontSize: '0.66rem', textTransform: 'uppercase', letterSpacing: '0.6px', color: 'var(--text-secondary)', fontWeight: '700' }}>
                            Part. media
                          </div>
                          <div style={{ fontSize: '1.5rem', fontWeight: '900', color: partHeat.color, lineHeight: 1.2, marginTop: '0.1rem' }}>
                            {formatPercent(cycle.participacion)}
                          </div>
                          <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', fontWeight: '600' }}>
                            {formatParticipationRatio(cycle.participantes, cycle.totalAlumnos)}
                          </div>
                        </div>
                      </div>

                      {/* Barra de participación y pie */}
                      <div>
                        <div style={{ width: '100%', height: '5px', background: 'rgba(255,255,255,0.08)', borderRadius: '999px', overflow: 'hidden', marginBottom: '0.5rem' }}>
                          <div style={{ width: `${Math.min(100, Math.max(0, partPct))}%`, height: '100%', background: partHeat.color, borderRadius: '999px' }} />
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                          <span>{cycle.groups.length} {cycle.groups.length === 1 ? 'grupo' : 'grupos'} · {cycle.modulesCount} mód.</span>
                          <span style={{ color: cs.text, fontWeight: '700' }}>
                            {isSelected ? 'Ocultar grupos' : 'Ver grupos'}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Detalle desplegado de grupos del ciclo seleccionado */}
              {selectedOverviewCycle && (() => {
                const cycleObj = overviewCyclesData.find((c) => c.ciclo === selectedOverviewCycle);
                if (!cycleObj) return null;
                const cs = getCycleStyle(cycleObj.ciclo);

                return (
                  <div
                    className="glass-panel animate-fade-in"
                    style={{
                      padding: '1.35rem 1.5rem',
                      borderRadius: '20px',
                      border: `1px solid ${cs.border}`,
                      background: 'rgba(15, 23, 42, 0.55)'
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '1.1rem' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                        <span
                          style={{
                            padding: '0.28rem 0.75rem',
                            borderRadius: '8px',
                            background: cs.bg,
                            border: `1px solid ${cs.border}`,
                            color: cs.text,
                            fontWeight: '800',
                            fontSize: '0.9rem'
                          }}
                        >
                          {cycleObj.ciclo}
                        </span>
                        <h3 style={{ margin: 0, fontSize: '1.08rem', fontWeight: '800', color: 'var(--text-primary)' }}>
                          Grupos de {cycleObj.titulo}
                        </h3>
                      </div>
                      <button
                        type="button"
                        className="btn-secondary"
                        onClick={() => setSelectedOverviewCycle(null)}
                        style={{ padding: '0.35rem 0.75rem', fontSize: '0.78rem' }}
                      >
                        Cerrar detalle
                      </button>
                    </div>

                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
                        gap: '1rem'
                      }}
                    >
                      {cycleObj.groups.map((grp) => {
                        const gScoreHeat = getScoreHeatmapStyle(grp.nota);
                        const gPartHeat = getParticipationHeatmapStyle(grp.participacion);
                        const gPartPct =
                          grp.participacion !== null && grp.participacion !== undefined
                            ? Math.round(grp.participacion * 100)
                            : 0;

                        return (
                          <div
                            key={grp.grupoNombre}
                            style={{
                              padding: '1.1rem 1.2rem',
                              borderRadius: '16px',
                              background: 'rgba(255,255,255,0.03)',
                              border: '1px solid rgba(255,255,255,0.08)',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: '0.8rem'
                            }}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
                              <div>
                                <div style={{ fontSize: '1.05rem', fontWeight: '800', color: cs.text }}>
                                  {grp.grupoNombre}
                                </div>
                                <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>
                                  {grp.modules.length} {grp.modules.length === 1 ? 'módulo' : 'módulos'}
                                </div>
                              </div>
                              <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                                <div
                                  style={{
                                    padding: '0.35rem 0.65rem',
                                    borderRadius: '10px',
                                    background: gScoreHeat.background,
                                    color: gScoreHeat.color,
                                    fontWeight: '900',
                                    fontSize: '1.1rem',
                                    textAlign: 'center',
                                    minWidth: '52px'
                                  }}
                                  title="Nota media del grupo"
                                >
                                  {formatScore(grp.nota)}
                                </div>
                                <div
                                  style={{
                                    padding: '0.35rem 0.65rem',
                                    borderRadius: '10px',
                                    background: gPartHeat.background,
                                    color: gPartHeat.color,
                                    fontWeight: '800',
                                    fontSize: '0.88rem',
                                    textAlign: 'center'
                                  }}
                                  title={`Participación media (${formatParticipationRatio(grp.participantes, grp.totalAlumnos)})`}
                                >
                                  {formatPercent(grp.participacion)}
                                </div>
                              </div>
                            </div>

                            <div>
                              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', color: 'var(--text-secondary)', marginBottom: '0.3rem' }}>
                                <span>Participación</span>
                                <span style={{ fontWeight: '700' }}>
                                  {formatParticipationRatio(grp.participantes, grp.totalAlumnos)} encuestas
                                </span>
                              </div>
                              <div style={{ width: '100%', height: '5px', background: 'rgba(255,255,255,0.08)', borderRadius: '999px', overflow: 'hidden' }}>
                                <div style={{ width: `${Math.min(100, Math.max(0, gPartPct))}%`, height: '100%', background: gPartHeat.color, borderRadius: '999px' }} />
                              </div>
                            </div>

                            {/* Desglose compacto por módulo (clicable para drilldown) */}
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem', borderTop: '1px solid rgba(255,255,255,0.06)', paddingTop: '0.65rem' }}>
                              {grp.modules.map((m) => {
                                const mHeat = getScoreHeatmapStyle(m.nota);
                                const mPartHeat = getParticipationHeatmapStyle(m.participacion);
                                return (
                                  <button
                                    key={m.col.imparticionId}
                                    type="button"
                                    onClick={() => setDrilldownCol(m.col)}
                                    title={`${m.nombre} — Pulsa para ver el detalle del módulo`}
                                    style={{
                                      display: 'flex',
                                      alignItems: 'center',
                                      justifyContent: 'space-between',
                                      gap: '0.5rem',
                                      padding: '0.3rem 0.45rem',
                                      borderRadius: '8px',
                                      background: 'rgba(255,255,255,0.02)',
                                      border: 'none',
                                      color: 'inherit',
                                      cursor: 'pointer',
                                      fontSize: '0.78rem',
                                      textAlign: 'left'
                                    }}
                                  >
                                    <span style={{ fontWeight: '700', color: 'var(--text-primary)', minWidth: '46px' }}>
                                      {m.sigla}
                                    </span>
                                    <span style={{ flex: 1, color: 'var(--text-secondary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontSize: '0.74rem' }}>
                                      {m.nombre}
                                    </span>
                                    <span style={{ color: mPartHeat.color, fontWeight: '600', fontSize: '0.72rem', flexShrink: 0 }}>
                                      {formatParticipationRatio(m.participantes, m.totalAlumnos)} ({formatPercent(m.participacion)})
                                    </span>
                                    <span
                                      style={{
                                        padding: '0.12rem 0.45rem',
                                        borderRadius: '6px',
                                        background: mHeat.background,
                                        color: mHeat.color,
                                        fontWeight: '800',
                                        minWidth: '38px',
                                        textAlign: 'center',
                                        flexShrink: 0
                                      }}
                                    >
                                      {formatScore(m.nota)}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}
            </div>
          )}
        </>
      )}

      {/* ================= TAB 1: CUADRO MATRIZ DE RESULTADOS ================= */}
      {activeTab === 'matriz' && (
        <>
          {analytics.columns.length === 0 ? (
            <div className="glass-panel" style={{ padding: '3rem', textAlign: 'center', borderRadius: '18px' }}>
              <FileSpreadsheet size={44} style={{ opacity: 0.3, marginBottom: '0.75rem' }} />
              <h2 style={{ marginBottom: '0.5rem' }}>Sin convocatorias publicadas aún</h2>
              <p style={{ marginBottom: '1.25rem' }}>
                Pulsa en "Publicar Encuestas" para lanzar una convocatoria (p. ej. 1ª Evaluación) para los módulos del departamento.
              </p>
              <button type="button" className="btn-primary" style={{ margin: '0 auto' }} onClick={openPublishModal}>
                <Plus size={16} /> Publicar Primera Convocatoria
              </button>
            </div>
          ) : (
            <div className="glass-panel" style={{ padding: '1.25rem', borderRadius: '18px' }}>
              {/* Barra de controles de la matriz */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '1rem' }}>
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
                  <button
                    type="button"
                    onClick={() => setSelectedMatrixView('FINAL')}
                    style={{
                      ...styles.evalPill,
                      ...(selectedMatrixView === 'FINAL' ? styles.evalPillActive : {})
                    }}
                  >
                    FINAL (Media)
                  </button>
                  {analytics.orderedCampaigns.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setSelectedMatrixView(c.id)}
                      style={{
                        ...styles.evalPill,
                        ...(selectedMatrixView === c.id ? styles.evalPillActive : {})
                      }}
                    >
                      {c.titulo}
                    </button>
                  ))}
                </div>

                <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap' }}>
                  {analytics.orderedCampaigns.length > 1 && (
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.82rem', color: 'var(--text-secondary)', cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={showTrends}
                        onChange={(e) => setShowTrends(e.target.checked)}
                      />
                      Mostrar tendencias (▲/▼)
                    </label>
                  )}
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={() => setReportModal((prev) => ({ ...prev, isOpen: true, copiedKind: null }))}
                    style={{ padding: '0.45rem 0.9rem', fontSize: '0.82rem', gap: '6px' }}
                    title="Generar informe condensado en una página apaisada para pegar en Google Docs"
                  >
                    <FileText size={15} />
                    Informe Docs
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={handleExportExcel}
                    style={{ padding: '0.45rem 0.9rem', fontSize: '0.82rem', gap: '6px' }}
                  >
                    <Download size={15} />
                    Exportar Excel (.xlsx)
                  </button>
                </div>
              </div>

              {/* Barra de scroll horizontal superior sincronizada */}
              <div
                ref={topScrollRef}
                onScroll={() => syncMatrixScroll(topScrollRef.current, matrixScrollRef.current, 'top')}
                style={styles.topScrollWrapper}
              >
                <div style={{ width: `${matrixScrollWidth}px`, height: '1px' }} />
              </div>

              {/* Tabla Matriz estilo Excel con columnas fijas a la izquierda */}
              <div
                ref={matrixScrollRef}
                onScroll={() => syncMatrixScroll(matrixScrollRef.current, topScrollRef.current, 'matrix')}
                style={styles.matrixScrollWrapper}
              >
                <table style={styles.matrixTable}>
                  <colgroup>
                    <col style={{ width: '64px', minWidth: '64px' }} />
                    <col style={{ width: '112px', minWidth: '112px' }} />
                  </colgroup>
                  <thead>
                    {/* Fila 1: Título vista + Grupos */}
                    <tr>
                      <th colSpan={2} style={{ ...styles.stickyCorner, height: '32px', background: '#1e1b4b', color: '#e0e7ff', fontSize: '0.9rem', fontWeight: '900' }}>
                        {selectedMatrixView === 'FINAL'
                          ? 'FINAL'
                          : analytics.orderedCampaigns.find((c) => c.id === selectedMatrixView)?.titulo || ''}
                      </th>
                      {analytics.groupedColumns.map((grp) => {
                        const cs = getCycleStyle(grp.parsed.ciclo);
                        return (
                          <th
                            key={grp.grupoNombre}
                            colSpan={grp.columns.length}
                            style={{
                              ...styles.matrixGroupTh,
                              background: `linear-gradient(${cs.bg}, ${cs.bg}), #13172a`,
                              color: cs.text,
                              borderLeft: `2px solid ${cs.border}`,
                              borderRight: `2px solid ${cs.border}`
                            }}
                          >
                            {grp.grupoNombre}
                          </th>
                        );
                      })}
                    </tr>

                    {/* Fila 2: Nota global + Siglas de módulos */}
                    <tr>
                      <th colSpan={2} style={{ ...styles.stickyCorner, top: '32px', height: '34px', background: '#13172a', fontSize: '1.25rem', lineHeight: 1, fontWeight: '900', color: '#60a5fa' }}>
                        {formatScore(currentMatrixData.mediaGlobal)}
                      </th>
                      {analytics.groupedColumns.map((grp) => {
                        const cs = getCycleStyle(grp.parsed.ciclo);
                        return grp.columns.map((col, cIdx) => (
                          <th
                            key={col.imparticionId}
                            onClick={() => setDrilldownCol(col)}
                            title={`${col.asignaturaNombre} (${col.grupoNombre}). Pulsa para ver detalle del módulo`}
                            style={{
                              ...styles.matrixModTh,
                              borderLeft: cIdx === 0 ? `2px solid ${cs.border}` : '1px solid rgba(255,255,255,0.06)',
                              cursor: 'pointer'
                            }}
                          >
                            {col.asignaturaSigla}
                          </th>
                        ));
                      })}
                    </tr>

                    {/* Fila NOTA (fija en scroll vertical) */}
                    <tr>
                      <td colSpan={2} style={{ ...styles.stickyCorner, top: '66px', height: '29px', textAlign: 'right', padding: '0.28rem 0.65rem', fontWeight: '800', color: '#fff', background: '#171c30' }}>
                        NOTA
                      </td>
                      {analytics.groupedColumns.map((grp) => {
                        const cs = getCycleStyle(grp.parsed.ciclo);
                        return grp.columns.map((col, cIdx) => {
                          const m = currentMatrixData.metricsByImp[col.imparticionId];
                          const heat = getScoreHeatmapStyle(m?.nota);
                          const opaqueBg =
                            heat.background && heat.background !== 'transparent'
                              ? `linear-gradient(${heat.background}, ${heat.background}), #13172a`
                              : '#13172a';
                          return (
                            <td
                              key={col.imparticionId}
                              onClick={() => setDrilldownCol(col)}
                              style={{
                                ...styles.matrixCell,
                                position: 'sticky',
                                top: '66px',
                                zIndex: 15,
                                height: '29px',
                                boxSizing: 'border-box',
                                padding: '0.28rem 0.3rem',
                                background: opaqueBg,
                                color: heat.color,
                                fontWeight: '800',
                                borderLeft: cIdx === 0 ? `2px solid ${cs.border}` : undefined,
                                cursor: 'pointer'
                              }}
                            >
                              {formatScore(m?.nota)}
                              {showTrends && <MiniTrend delta={m?.notaTrend} />}
                            </td>
                          );
                        });
                      })}
                    </tr>

                    {/* Fila Nota PR (fija en scroll vertical) */}
                    <tr>
                      <td colSpan={2} style={{ ...styles.stickyCorner, top: '95px', height: '29px', textAlign: 'right', padding: '0.28rem 0.65rem', fontWeight: '700', color: '#c7d2fe', background: '#171c30', borderBottom: '2px solid rgba(255,255,255,0.18)' }}>
                        Nota PR
                      </td>
                      {analytics.groupedColumns.map((grp) => {
                        const cs = getCycleStyle(grp.parsed.ciclo);
                        return grp.columns.map((col, cIdx) => {
                          const m = currentMatrixData.metricsByImp[col.imparticionId];
                          const heat = getScoreHeatmapStyle(m?.notaPr);
                          const opaqueBg =
                            heat.background && heat.background !== 'transparent'
                              ? `linear-gradient(${heat.background}, ${heat.background}), #13172a`
                              : '#13172a';
                          return (
                            <td
                              key={col.imparticionId}
                              onClick={() => setDrilldownCol(col)}
                              style={{
                                ...styles.matrixCell,
                                position: 'sticky',
                                top: '95px',
                                zIndex: 15,
                                height: '29px',
                                boxSizing: 'border-box',
                                padding: '0.28rem 0.3rem',
                                background: opaqueBg,
                                color: heat.color,
                                fontWeight: '700',
                                borderBottom: '2px solid rgba(255,255,255,0.18)',
                                borderLeft: cIdx === 0 ? `2px solid ${cs.border}` : undefined,
                                cursor: 'pointer'
                              }}
                            >
                              {formatScore(m?.notaPr)}
                              {showTrends && <MiniTrend delta={m?.notaPrTrend} />}
                            </td>
                          );
                        });
                      })}
                    </tr>
                  </thead>

                  <tbody>

                    {/* Fila Resp. (total real: contestadas / alumnos del grupo) */}
                    <tr>
                      <td
                        title="Encuestas contestadas / Alumnos en el grupo"
                        style={{ ...styles.stickySectionCol, background: '#13172a', color: '#94a3b8' }}
                      >
                        Resp.
                      </td>
                      <td
                        title={`${currentMatrixData.totalRespuestas || 0} encuestas contestadas / ${currentMatrixData.totalAlumnosGlobal || 0} alumnos`}
                        style={{ ...styles.stickyItemCol, background: '#13172a', color: '#93c5fd', fontWeight: '700', fontSize: '0.74rem' }}
                      >
                        {formatParticipationRatio(
                          currentMatrixData.totalRespuestas,
                          currentMatrixData.totalAlumnosGlobal
                        )}
                      </td>
                      {analytics.groupedColumns.map((grp) => {
                        const cs = getCycleStyle(grp.parsed.ciclo);
                        return grp.columns.map((col, cIdx) => {
                          const m = currentMatrixData.metricsByImp[col.imparticionId];
                          return (
                            <td
                              key={col.imparticionId}
                              title={`${m?.participantes || 0} encuestas contestadas / ${m?.totalAlumnos || 0} alumnos en el grupo`}
                              style={{
                                ...styles.matrixCell,
                                background: 'rgba(255,255,255,0.02)',
                                color: m?.totalAlumnos > 0 || m?.participantes > 0 ? '#cbd5e1' : 'rgba(148, 163, 184, 0.45)',
                                fontSize: '0.7rem',
                                borderLeft: cIdx === 0 ? `2px solid ${cs.border}` : undefined
                              }}
                            >
                              {formatParticipationRatio(m?.participantes, m?.totalAlumnos)}
                            </td>
                          );
                        });
                      })}
                    </tr>

                    {/* Fila Part. */}
                    {(() => {
                      const globalPartHeat = getParticipationHeatmapStyle(currentMatrixData.participacionGlobal);
                      return (
                        <tr style={{ borderBottom: '2px solid rgba(255,255,255,0.16)' }}>
                          <td style={{ ...styles.stickySectionCol, background: '#13172a', color: '#94a3b8' }}>
                            Part.
                          </td>
                          <td style={{ ...styles.stickyItemCol, background: '#13172a', color: globalPartHeat.color, fontWeight: '800' }}>
                            {formatPercent(currentMatrixData.participacionGlobal)}
                          </td>
                          {analytics.groupedColumns.map((grp) => {
                            const cs = getCycleStyle(grp.parsed.ciclo);
                            return grp.columns.map((col, cIdx) => {
                              const m = currentMatrixData.metricsByImp[col.imparticionId];
                              const partHeat = getParticipationHeatmapStyle(m?.participacion);
                              return (
                                <td
                                  key={col.imparticionId}
                                  title={`${m?.participantes || 0} respuestas / ${m?.totalAlumnos || 0} alumnos matriculados`}
                                  style={{
                                    ...styles.matrixCell,
                                    background: partHeat.background,
                                    color: partHeat.color,
                                    fontWeight: partHeat.fontWeight,
                                    fontSize: '0.72rem',
                                    borderLeft: cIdx === 0 ? `2px solid ${cs.border}` : undefined
                                  }}
                                >
                                  {formatPercent(m?.participacion)}
                                </td>
                              );
                            });
                          })}
                        </tr>
                      );
                    })()}

                    {/* Filas de los 13 ítems cerrados agrupados por sección */}
                    {(activeTemplate.sections || []).map((section) =>
                      section.questions.map((q, qIdx) => (
                        <tr
                          key={q.id}
                          style={{
                            borderTop:
                              qIdx === 0 ? '2px solid rgba(255,255,255,0.12)' : undefined
                          }}
                        >
                          {qIdx === 0 && (
                            <td
                              rowSpan={section.questions.length}
                              style={{
                                ...styles.stickySectionCol,
                                background: '#13172a',
                                borderLeft: `3px solid ${section.accentColor || '#6366f1'}`,
                                color: '#e2e8f0',
                                fontWeight: '800',
                                fontSize: '0.68rem',
                                textAlign: 'center'
                              }}
                            >
                              {section.shortTitle}
                            </td>
                          )}
                          <td
                            title={q.label}
                            style={{
                              ...styles.stickyItemCol,
                              background: '#171c30',
                              color: '#e2e8f0',
                              fontWeight: '600'
                            }}
                          >
                            {q.shortLabel}
                          </td>
                          {analytics.groupedColumns.map((grp) => {
                            const cs = getCycleStyle(grp.parsed.ciclo);
                            return grp.columns.map((col, cIdx) => {
                              const m = currentMatrixData.metricsByImp[col.imparticionId];
                              const val = m?.itemScores?.[q.id];
                              const trend = m?.itemTrends?.[q.id];
                              const heat = getScoreHeatmapStyle(val);
                              const trendInfo = formatDelta(trend);
                              const hasScore = val !== null && val !== undefined;
                              const viewLabel =
                                selectedMatrixView === 'FINAL'
                                  ? 'FINAL (Media)'
                                  : campaigns.find((c) => c.id === selectedMatrixView)?.titulo || 'Evaluación';

                              return (
                                <td
                                  key={col.imparticionId}
                                  title={`${col.grupoNombre} ${col.asignaturaSigla} · ${q.shortLabel}: ${formatScore(val)}${trendInfo ? ` (${trendInfo.text})` : ''}${hasScore ? ' · Pulsa para ver distribución de votos (1-6)' : ''}`}
                                  onClick={
                                    hasScore
                                      ? () =>
                                          setDistModal({
                                            isOpen: true,
                                            question: q,
                                            score: val,
                                            distribution: m?.itemDistributions?.[q.id] || {},
                                            contextTitle: `${col.grupoNombre} · ${col.asignaturaSigla} — ${viewLabel}`,
                                            profesorNombre: ''
                                          })
                                      : undefined
                                  }
                                  style={{
                                    ...styles.matrixCell,
                                    background: heat.background,
                                    color: heat.color,
                                    borderLeft: cIdx === 0 ? `2px solid ${cs.border}` : undefined,
                                    cursor: hasScore ? 'pointer' : 'default'
                                  }}
                                >
                                  {formatScore(val)}
                                  {showTrends && <MiniTrend delta={trend} />}
                                </td>
                              );
                            });
                          })}
                        </tr>
                      ))
                    )}

                    {/* Fila Media grupo */}
                    <tr style={{ borderTop: '2px solid rgba(255,255,255,0.16)' }}>
                      <td colSpan={2} style={{ ...styles.stickyLabel, fontWeight: '800', background: '#13172a', color: '#e2e8f0' }}>
                        Media grupo
                      </td>
                      {analytics.groupedColumns.map((grp) => {
                        const cs = getCycleStyle(grp.parsed.ciclo);
                        const val = currentMatrixData.mediaGrupo[grp.grupoNombre];
                        return (
                          <td
                            key={grp.grupoNombre}
                            colSpan={grp.columns.length}
                            style={{
                              ...styles.matrixSummaryCell,
                              borderLeft: `2px solid ${cs.border}`,
                              borderRight: `2px solid ${cs.border}`,
                              color: '#fff'
                            }}
                          >
                            {formatScore(val)}
                          </td>
                        );
                      })}
                    </tr>

                    {/* Fila Media curso */}
                    <tr>
                      <td colSpan={2} style={{ ...styles.stickyLabel, fontWeight: '800', background: '#13172a', color: '#a5b4fc' }}>
                        Media curso
                      </td>
                      {analytics.courseGroups.map((cg) => {
                        const totalCols = cg.groups.reduce((acc, g) => acc + g.columns.length, 0);
                        const cs = getCycleStyle(cg.ciclo);
                        const val = currentMatrixData.mediaCurso[cg.cursoKey];
                        return (
                          <td
                            key={cg.cursoKey}
                            colSpan={totalCols}
                            style={{
                              ...styles.matrixSummaryCell,
                              background: 'rgba(99, 102, 241, 0.08)',
                              borderLeft: `2px solid ${cs.border}`,
                              borderRight: `2px solid ${cs.border}`,
                              color: '#a5b4fc'
                            }}
                          >
                            {cg.cursoKey}: {formatScore(val)}
                          </td>
                        );
                      })}
                    </tr>
                  </tbody>
                </table>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.85rem' }}>
                <p style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', margin: 0 }}>
                  Cuadro de calidad por módulo (sin siglas ni identidades docentes). Pulsa en cualquier módulo para ver su comparativa entre evaluaciones. Los comentarios abiertos son estrictamente privados de cada profesor.
                </p>
                <TeacherPrivacyButton compact storageSource={historyStorageSource} />
              </div>
            </div>
          )}
        </>
      )}

      {/* ================= TAB 2: MEDIAS POR CICLO Y CURSO (DESPLEGABLE) ================= */}
      {activeTab === 'ciclos' && (
        <div className="glass-panel" style={{ padding: '1.25rem', borderRadius: '18px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.85rem', marginBottom: '1rem' }}>
            <div>
              <h2 style={{ fontSize: '1.2rem', fontWeight: '800', marginBottom: '0.25rem' }}>
                Medias por Ciclo y Curso
              </h2>
              <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', margin: 0 }}>
                Media global del departamento:{' '}
                <strong style={{ color: '#60a5fa', fontSize: '0.95rem' }}>
                  {formatScore(currentMatrixData.mediaGlobal, 2)}
                </strong>
                {' · '}Participación global:{' '}
                <strong style={{ color: '#e2e8f0' }}>
                  {formatPercent(currentMatrixData.participacionGlobal)}
                </strong>
                {' · '}Pulsa en un ciclo para ver sus cursos, en un curso para ver sus grupos y en un grupo para ver las notas de cada módulo.
              </p>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
              {/* Selector de evaluación */}
              <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={() => setSelectedMatrixView('FINAL')}
                  style={{
                    ...styles.evalPill,
                    ...(selectedMatrixView === 'FINAL' ? styles.evalPillActive : {})
                  }}
                >
                  FINAL (Media)
                </button>
                {analytics.orderedCampaigns.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setSelectedMatrixView(c.id)}
                    style={{
                      ...styles.evalPill,
                      ...(selectedMatrixView === c.id ? styles.evalPillActive : {})
                    }}
                  >
                    {c.titulo}
                  </button>
                ))}
              </div>

              {cyclesHierarchyData.length > 0 && (
                <div style={{ display: 'flex', gap: '0.35rem' }}>
                  <button
                    type="button"
                    onClick={() => {
                      const allCycles = {};
                      const allCourses = {};
                      const allGroups = {};
                      cyclesHierarchyData.forEach((cyc) => {
                        allCycles[cyc.ciclo] = true;
                        cyc.courses.forEach((cg) => {
                          allCourses[cg.cursoKey] = true;
                          cg.groups.forEach((g) => {
                            allGroups[g.grupoNombre] = true;
                          });
                        });
                      });
                      setExpandedCycles(allCycles);
                      setExpandedCycleCourses(allCourses);
                      setExpandedCycleGroups(allGroups);
                    }}
                    style={{
                      padding: '0.36rem 0.65rem',
                      borderRadius: '8px',
                      border: '1px solid rgba(255,255,255,0.12)',
                      background: 'rgba(255,255,255,0.04)',
                      color: '#cbd5e1',
                      fontSize: '0.76rem',
                      fontWeight: '600',
                      cursor: 'pointer'
                    }}
                  >
                    Expandir todo
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setExpandedCycles({});
                      setExpandedCycleCourses({});
                      setExpandedCycleGroups({});
                    }}
                    style={{
                      padding: '0.36rem 0.65rem',
                      borderRadius: '8px',
                      border: '1px solid rgba(255,255,255,0.12)',
                      background: 'rgba(255,255,255,0.04)',
                      color: '#cbd5e1',
                      fontSize: '0.76rem',
                      fontWeight: '600',
                      cursor: 'pointer'
                    }}
                  >
                    Contraer todo
                  </button>
                </div>
              )}
            </div>
          </div>

          {cyclesHierarchyData.length === 0 ? (
            <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
              Sin datos por ciclo o curso todavía.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
              {cyclesHierarchyData.map((cycle) => {
                const cycleHeat = getScoreHeatmapStyle(cycle.nota);
                const cyclePartHeat = getParticipationHeatmapStyle(cycle.participacion);
                const styleCycle = getCycleStyle(cycle.ciclo);
                const isCycleOpen = !!expandedCycles[cycle.ciclo];

                return (
                  <div
                    key={cycle.ciclo}
                    style={{
                      borderRadius: '14px',
                      background: 'rgba(255,255,255,0.025)',
                      border: '1px solid rgba(255,255,255,0.08)',
                      borderLeft: `4px solid ${styleCycle.border}`,
                      overflow: 'hidden'
                    }}
                  >
                    {/* Nivel 1: Cabecera del Ciclo */}
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedCycles((prev) => ({
                          ...prev,
                          [cycle.ciclo]: !prev[cycle.ciclo]
                        }))
                      }
                      style={{
                        width: '100%',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '1rem',
                        padding: '0.95rem 1.05rem',
                        background: isCycleOpen ? 'rgba(255,255,255,0.035)' : 'transparent',
                        border: 'none',
                        color: 'inherit',
                        cursor: 'pointer',
                        textAlign: 'left'
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.7rem', minWidth: 0 }}>
                        <span style={{ color: '#94a3b8', display: 'inline-flex', flexShrink: 0 }}>
                          {isCycleOpen ? <ChevronDown size={19} /> : <ChevronRight size={19} />}
                        </span>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', flexWrap: 'wrap' }}>
                            <span
                              style={{
                                fontWeight: '900',
                                fontSize: '0.95rem',
                                padding: '0.16rem 0.55rem',
                                borderRadius: '7px',
                                background: styleCycle.bg,
                                color: styleCycle.text,
                                letterSpacing: '0.02em'
                              }}
                            >
                              {cycle.ciclo}
                            </span>
                            {cycle.titulo && (
                              <span style={{ fontWeight: '800', fontSize: '1.02rem', color: '#f8fafc' }}>
                                {cycle.titulo}
                              </span>
                            )}
                          </div>
                          <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: '4px' }}>
                            {cycle.courses.length} {cycle.courses.length === 1 ? 'curso' : 'cursos'} · {cycle.groupsCount}{' '}
                            {cycle.groupsCount === 1 ? 'grupo' : 'grupos'} · {cycle.modulesCount} módulos
                          </div>
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem', flexShrink: 0 }}>
                        <div style={{ textAlign: 'right' }}>
                          <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>Part.</div>
                          <div style={{ fontSize: '0.84rem', fontWeight: '700', color: cyclePartHeat.color }}>
                            {formatPercent(cycle.participacion)}
                          </div>
                        </div>
                        <span
                          style={{
                            padding: '0.38rem 0.85rem',
                            borderRadius: '9px',
                            fontWeight: '900',
                            fontSize: '1.08rem',
                            minWidth: '58px',
                            textAlign: 'center',
                            background: cycleHeat.background,
                            color: cycleHeat.color,
                            fontVariantNumeric: 'tabular-nums'
                          }}
                        >
                          {formatScore(cycle.nota)}
                        </span>
                      </div>
                    </button>

                    {/* Nivel 2: Cursos dentro del Ciclo (Primero de DAM, Segundo de DAM...) */}
                    {isCycleOpen && (
                      <div
                        style={{
                          padding: '0.5rem 0.9rem 0.9rem 2rem',
                          borderTop: '1px solid rgba(255,255,255,0.07)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '0.6rem'
                        }}
                      >
                        {cycle.courses.map((cg) => {
                          const courseHeat = getScoreHeatmapStyle(cg.nota);
                          const coursePartHeat = getParticipationHeatmapStyle(cg.participacion);
                          const isCourseOpen = !!expandedCycleCourses[cg.cursoKey];

                          return (
                            <div
                              key={cg.cursoKey}
                              style={{
                                borderRadius: '11px',
                                background: 'rgba(15, 23, 42, 0.45)',
                                border: '1px solid rgba(255,255,255,0.08)',
                                borderLeft: `3px solid ${styleCycle.border}`,
                                overflow: 'hidden'
                              }}
                            >
                              {/* Cabecera del Curso */}
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedCycleCourses((prev) => ({
                                    ...prev,
                                    [cg.cursoKey]: !prev[cg.cursoKey]
                                  }))
                                }
                                style={{
                                  width: '100%',
                                  display: 'flex',
                                  justifyContent: 'space-between',
                                  alignItems: 'center',
                                  gap: '0.85rem',
                                  padding: '0.75rem 0.95rem',
                                  background: isCourseOpen ? 'rgba(255,255,255,0.03)' : 'transparent',
                                  border: 'none',
                                  color: 'inherit',
                                  cursor: 'pointer',
                                  textAlign: 'left'
                                }}
                              >
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', minWidth: 0 }}>
                                  <span style={{ color: '#94a3b8', display: 'inline-flex', flexShrink: 0 }}>
                                    {isCourseOpen ? <ChevronDown size={17} /> : <ChevronRight size={17} />}
                                  </span>
                                  <div style={{ minWidth: 0 }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                                      <span style={{ fontWeight: '800', fontSize: '0.95rem', color: '#f1f5f9' }}>
                                        {cg.label}
                                      </span>
                                      <span
                                        style={{
                                          fontSize: '0.72rem',
                                          fontWeight: '600',
                                          color: 'var(--text-secondary)'
                                        }}
                                      >
                                        ({cg.groups.map((g) => g.grupoNombre).join(', ')})
                                      </span>
                                    </div>
                                    <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '2px' }}>
                                      {cg.groups.length} {cg.groups.length === 1 ? 'grupo' : 'grupos'} · {cg.modulesCount} módulos
                                    </div>
                                  </div>
                                </div>

                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexShrink: 0 }}>
                                  <span style={{ fontSize: '0.8rem', fontWeight: '700', color: coursePartHeat.color }}>
                                    {formatPercent(cg.participacion)}
                                  </span>
                                  <span
                                    style={{
                                      padding: '0.28rem 0.7rem',
                                      borderRadius: '8px',
                                      fontWeight: '800',
                                      fontSize: '0.96rem',
                                      minWidth: '52px',
                                      textAlign: 'center',
                                      background: courseHeat.background,
                                      color: courseHeat.color,
                                      fontVariantNumeric: 'tabular-nums'
                                    }}
                                  >
                                    {formatScore(cg.nota)}
                                  </span>
                                </div>
                              </button>

                              {/* Nivel 3: Grupos dentro del Curso (DAM1, DAM2, DAM2V, SMR2A, SMR2B...) */}
                              {isCourseOpen && (
                                <div
                                  style={{
                                    padding: '0.4rem 0.8rem 0.8rem 1.85rem',
                                    borderTop: '1px solid rgba(255,255,255,0.06)',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: '0.5rem'
                                  }}
                                >
                                  {cg.groups.map((grp) => {
                                    const grpScore = currentMatrixData.mediaGrupo?.[grp.grupoNombre] ?? null;
                                    const grpHeat = getScoreHeatmapStyle(grpScore);
                                    const isGrpOpen = !!expandedCycleGroups[grp.grupoNombre];

                                    const grpResps = grp.columns.reduce(
                                      (acc, col) => acc + (currentMatrixData.metricsByImp[col.imparticionId]?.participantes || 0),
                                      0
                                    );
                                    const grpTotal = grp.columns.reduce(
                                      (acc, col) => acc + (currentMatrixData.metricsByImp[col.imparticionId]?.totalAlumnos || 0),
                                      0
                                    );
                                    const grpPartVals = grp.columns
                                      .map((col) => currentMatrixData.metricsByImp[col.imparticionId]?.participacion)
                                      .filter((v) => v !== null && v !== undefined);
                                    const grpPart =
                                      grpPartVals.length > 0
                                        ? grpPartVals.reduce((a, b) => a + b, 0) / grpPartVals.length
                                        : grpTotal > 0
                                          ? grpResps / grpTotal
                                          : null;
                                    const grpPartHeat = getParticipationHeatmapStyle(grpPart);

                                    return (
                                      <div
                                        key={grp.grupoNombre}
                                        style={{
                                          borderRadius: '10px',
                                          background: 'rgba(15, 23, 42, 0.72)',
                                          border: '1px solid rgba(255,255,255,0.08)',
                                          overflow: 'hidden'
                                        }}
                                      >
                                        {/* Cabecera del Grupo */}
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setExpandedCycleGroups((prev) => ({
                                              ...prev,
                                              [grp.grupoNombre]: !prev[grp.grupoNombre]
                                            }))
                                          }
                                          style={{
                                            width: '100%',
                                            display: 'flex',
                                            justifyContent: 'space-between',
                                            alignItems: 'center',
                                            gap: '0.75rem',
                                            padding: '0.6rem 0.85rem',
                                            background: isGrpOpen ? 'rgba(255,255,255,0.03)' : 'transparent',
                                            border: 'none',
                                            color: 'inherit',
                                            cursor: 'pointer',
                                            textAlign: 'left'
                                          }}
                                        >
                                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem' }}>
                                            <span style={{ color: '#94a3b8', display: 'inline-flex' }}>
                                              {isGrpOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                                            </span>
                                            <div>
                                              <div style={{ fontWeight: '800', fontSize: '0.9rem', color: '#e2e8f0' }}>
                                                {grp.grupoNombre}
                                              </div>
                                              <div style={{ fontSize: '0.73rem', color: 'var(--text-secondary)' }}>
                                                {grp.columns.length} módulos · {formatParticipationRatio(grpResps, grpTotal)} resp.
                                              </div>
                                            </div>
                                          </div>

                                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                                            <span style={{ fontSize: '0.76rem', fontWeight: '700', color: grpPartHeat.color }}>
                                              {formatPercent(grpPart)}
                                            </span>
                                            <span
                                              style={{
                                                padding: '0.24rem 0.62rem',
                                                borderRadius: '7px',
                                                fontWeight: '800',
                                                fontSize: '0.9rem',
                                                minWidth: '48px',
                                                textAlign: 'center',
                                                background: grpHeat.background,
                                                color: grpHeat.color,
                                                fontVariantNumeric: 'tabular-nums'
                                              }}
                                            >
                                              {formatScore(grpScore)}
                                            </span>
                                          </div>
                                        </button>

                                        {/* Nivel 4: Detalle de Módulos del Grupo */}
                                        {isGrpOpen && (
                                          <div
                                            style={{
                                              borderTop: '1px solid rgba(255,255,255,0.07)',
                                              padding: '0.5rem 0.75rem 0.75rem'
                                            }}
                                          >
                                            <div style={{ overflowX: 'auto' }}>
                                              <table className="data-table" style={{ width: '100%', minWidth: 0, fontSize: '0.82rem' }}>
                                                <thead>
                                                  <tr>
                                                    <th style={{ textAlign: 'left', padding: '0.45rem 0.6rem' }}>Módulo</th>
                                                    <th style={{ textAlign: 'center', padding: '0.45rem 0.5rem', width: '90px' }}>NOTA</th>
                                                    <th style={{ textAlign: 'center', padding: '0.45rem 0.5rem', width: '90px' }}>Nota PR</th>
                                                    <th style={{ textAlign: 'center', padding: '0.45rem 0.5rem', width: '85px' }}>Resp.</th>
                                                    <th style={{ textAlign: 'center', padding: '0.45rem 0.5rem', width: '80px' }}>Part.</th>
                                                  </tr>
                                                </thead>
                                                <tbody>
                                                  {grp.columns.map((col) => {
                                                    const m = currentMatrixData.metricsByImp[col.imparticionId];
                                                    const notaHeat = getScoreHeatmapStyle(m?.nota);
                                                    const prHeat = getScoreHeatmapStyle(m?.notaPr);
                                                    const partHeat = getParticipationHeatmapStyle(m?.participacion);
                                                    return (
                                                      <tr
                                                        key={col.imparticionId}
                                                        onClick={() => setDrilldownCol(col)}
                                                        title="Pulsa para ver comparativa y detalle del módulo"
                                                        style={{ cursor: 'pointer' }}
                                                      >
                                                        <td style={{ padding: '0.48rem 0.6rem' }}>
                                                          <span className="badge" style={{ marginRight: '0.5rem', fontWeight: '800' }}>
                                                            {col.asignaturaSigla}
                                                          </span>
                                                          <span style={{ color: '#e2e8f0', fontWeight: '500' }}>
                                                            {col.asignaturaNombre}
                                                          </span>
                                                        </td>
                                                        <td style={{ padding: '0.45rem 0.5rem', textAlign: 'center' }}>
                                                          <span
                                                            style={{
                                                              display: 'inline-block',
                                                              padding: '0.18rem 0.5rem',
                                                              borderRadius: '6px',
                                                              fontWeight: '800',
                                                              background: notaHeat.background,
                                                              color: notaHeat.color,
                                                              fontVariantNumeric: 'tabular-nums'
                                                            }}
                                                          >
                                                            {formatScore(m?.nota)}
                                                          </span>
                                                          {showTrends && <MiniTrend delta={m?.notaTrend} />}
                                                        </td>
                                                        <td style={{ padding: '0.45rem 0.5rem', textAlign: 'center' }}>
                                                          <span
                                                            style={{
                                                              display: 'inline-block',
                                                              padding: '0.18rem 0.5rem',
                                                              borderRadius: '6px',
                                                              fontWeight: '700',
                                                              background: prHeat.background,
                                                              color: prHeat.color,
                                                              fontVariantNumeric: 'tabular-nums'
                                                            }}
                                                          >
                                                            {formatScore(m?.notaPr)}
                                                          </span>
                                                          {showTrends && <MiniTrend delta={m?.notaPrTrend} />}
                                                        </td>
                                                        <td style={{ padding: '0.45rem 0.5rem', textAlign: 'center', color: '#cbd5e1', fontVariantNumeric: 'tabular-nums' }}>
                                                          {formatParticipationRatio(m?.participantes, m?.totalAlumnos)}
                                                        </td>
                                                        <td style={{ padding: '0.45rem 0.5rem', textAlign: 'center' }}>
                                                          <span
                                                            style={{
                                                              display: 'inline-block',
                                                              padding: '0.16rem 0.45rem',
                                                              borderRadius: '6px',
                                                              fontWeight: partHeat.fontWeight,
                                                              background: partHeat.background,
                                                              color: partHeat.color,
                                                              fontVariantNumeric: 'tabular-nums'
                                                            }}
                                                          >
                                                            {formatPercent(m?.participacion)}
                                                          </span>
                                                        </td>
                                                      </tr>
                                                    );
                                                  })}
                                                </tbody>
                                              </table>
                                            </div>
                                          </div>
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
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ================= TAB 3: EVOLUCIÓN POR PROFESOR ================= */}
      {activeTab === 'resumen' && (
        <div className="glass-panel" style={{ padding: '1.25rem', borderRadius: '18px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.6rem', marginBottom: '0.35rem' }}>
            <div>
              <h2 style={{ fontSize: '1.2rem', fontWeight: '800', marginBottom: '0.25rem' }}>
                Evolución por Profesor (Nota PR)
              </h2>
              <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', margin: 0 }}>
                Media de los 4 ítems docentes (Domina, Expone, Resuelve dudas, Motiva) sobre 10 · Solo docentes que han habilitado la compartición.
              </p>
            </div>
            <TeacherPrivacyButton compact storageSource={historyStorageSource} />
          </div>

          {visibilitySummary && (
            <div
              style={{
                marginTop: '0.65rem',
                marginBottom: '0.9rem',
                padding: '0.55rem 0.8rem',
                borderRadius: '10px',
                background: 'rgba(16, 185, 129, 0.08)',
                border: '1px solid rgba(16, 185, 129, 0.25)',
                fontSize: '0.77rem',
                color: '#cbd5e1'
              }}
            >
              Mostrando <strong>{sortedTeacherSummary.length}</strong> de <strong>{analytics.teacherSummary.length}</strong> docentes con encuestas en este curso ({Math.max(0, analytics.teacherSummary.length - sortedTeacherSummary.length)} en modo privado «Solo yo»). Sus módulos sí computan en la Matriz y en la pestaña «Ciclos y Cursos».
            </div>
          )}

          {sortedTeacherSummary.length === 0 ? (
            <div style={{ padding: '2rem 1.25rem', textAlign: 'center', color: 'var(--text-secondary)', fontSize: '0.86rem', lineHeight: '1.5' }}>
              Ningún docente ha habilitado todavía la compartición nominal con este rol (privacidad por defecto: <strong>«Solo yo»</strong>). Las medias por módulo, grupo y curso siguen disponibles en «Resultados» y en «Ciclos y Cursos».
            </div>
          ) : (
            <div className="table-scroll-wrapper" style={{ maxHeight: '62vh' }}>
              <table className="data-table" style={{ minWidth: '520px' }}>
                <thead>
                  <tr>
                    {[
                      { key: 'profesor', label: 'Profesor', align: 'left', padding: '0.6rem 0.75rem' },
                      { key: 'siglas', label: 'Siglas', align: 'center', padding: '0.6rem 0.5rem' },
                      { key: 'mediaFinal', label: 'Media Final', align: 'center', padding: '0.6rem 0.6rem' },
                      ...analytics.orderedCampaigns.map((c) => ({
                        key: `campaign:${c.id}`,
                        label: c.titulo,
                        align: 'center',
                        padding: '0.6rem 0.6rem'
                      }))
                    ].map((col) => {
                      const isActive = teacherSort.key === col.key;
                      return (
                        <th
                          key={col.key}
                          onClick={() => handleToggleTeacherSort(col.key)}
                          aria-sort={isActive ? (teacherSort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                          title={`Ordenar por ${col.label} (${isActive && teacherSort.dir === 'asc' ? 'descendente' : 'ascendente'})`}
                          style={{
                            padding: col.padding,
                            textAlign: col.align,
                            cursor: 'pointer',
                            userSelect: 'none',
                            color: isActive ? '#e2e8f0' : undefined,
                            whiteSpace: 'nowrap'
                          }}
                        >
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: col.align === 'left' ? 'flex-start' : 'center',
                              gap: '4px'
                            }}
                          >
                            <span>{col.label}</span>
                            <span
                              style={{
                                fontSize: '0.68rem',
                                lineHeight: 1,
                                color: isActive ? '#34d399' : 'rgba(148, 163, 184, 0.45)'
                              }}
                            >
                              {isActive ? (teacherSort.dir === 'asc' ? '▲' : '▼') : '↕'}
                            </span>
                          </span>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {sortedTeacherSummary.map((t) => {
                    const heat = getScoreHeatmapStyle(t.mediaFinal);
                    const trendInfo = formatDelta(t.trend);
                    return (
                      <tr key={t.profesorId || t.profesorNombre}>
                        <td style={{ padding: '0.55rem 0.75rem', fontWeight: '600' }}>
                          {t.profesorNombre}
                        </td>
                        <td style={{ padding: '0.55rem 0.5rem', textAlign: 'center' }}>
                          <span className="badge">{t.profesorSiglas}</span>
                        </td>
                        <td style={{ padding: '0.55rem 0.6rem', textAlign: 'center' }}>
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                            <span
                              style={{
                                padding: '0.2rem 0.55rem',
                                borderRadius: '6px',
                                fontWeight: '800',
                                background: heat.background,
                                color: heat.color
                              }}
                            >
                              {formatScore(t.mediaFinal, 2)}
                            </span>
                            {trendInfo && trendInfo.dir !== 'flat' && (
                              <span
                                style={{
                                  fontSize: '0.72rem',
                                  fontWeight: '700',
                                  color: trendInfo.dir === 'up' ? '#34d399' : '#f87171'
                                }}
                              >
                                {trendInfo.dir === 'up' ? '▲' : '▼'} {trendInfo.text}
                              </span>
                            )}
                          </div>
                        </td>
                        {analytics.orderedCampaigns.map((c) => {
                          const info = t.perCampaign[c.id];
                          const dInfo = formatDelta(info?.dif);
                          return (
                            <td key={c.id} style={{ padding: '0.55rem 0.6rem', textAlign: 'center', fontSize: '0.86rem' }}>
                              <strong>{formatScore(info?.notaPr, 2)}</strong>
                              {dInfo && dInfo.dir !== 'flat' && (
                                <div
                                  style={{
                                    fontSize: '0.7rem',
                                    color: dInfo.dir === 'up' ? '#34d399' : '#f87171',
                                    fontWeight: '700'
                                  }}
                                >
                                  {dInfo.text}
                                </div>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ================= TAB 3: CONVOCATORIAS Y CIERRE ================= */}
      {activeTab === 'convocatorias' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          {analytics.orderedCampaigns.length === 0 ? (
            <div className="glass-panel" style={{ padding: '3rem', textAlign: 'center', borderRadius: '18px' }}>
              <ClipboardList size={44} style={{ opacity: 0.3, marginBottom: '0.75rem' }} />
              <h2 style={{ marginBottom: '0.5rem' }}>No hay convocatorias creadas para {selectedYearObj?.nombre}</h2>
              <p style={{ maxWidth: '520px', margin: '0 auto 1.25rem', fontSize: '0.92rem' }}>
                Publica todas las encuestas de los módulos de tu departamento en un solo paso bajo un título común (por ejemplo, "1ª Evaluación").
              </p>
              <button type="button" className="btn-primary" style={{ margin: '0 auto' }} onClick={openPublishModal}>
                <Plus size={16} /> Publicar Encuestas del Departamento
              </button>
            </div>
          ) : (
            analytics.orderedCampaigns.map((camp) => {
              const campInsts = instances.filter((i) => i.campanaId === camp.id);
              const totalResps = campInsts.reduce((acc, i) => acc + (i.respuestasCount || 0), 0);
              const totalEnrolled = campInsts.reduce((acc, i) => acc + (i.totalAlumnosSnapshot || 0), 0);
              const openCount = campInsts.filter((i) => i.estado === 'abierta').length;
              const pendingCount = campInsts.filter((i) => i.estado === 'pendiente').length;
              const pct = totalEnrolled > 0 ? Math.min(100, Math.round((totalResps / totalEnrolled) * 100)) : 0;
              const isOpen = camp.estado === 'abierta';
              const isExpanded = expandedCampIds.has(camp.id);
              const campView = analytics.campaignViews[camp.id];

              return (
                <div
                  key={camp.id}
                  className="glass-panel"
                  style={{
                    padding: '1.15rem 1.35rem',
                    borderRadius: '16px',
                    borderLeft: `4px solid ${isOpen ? '#10b981' : '#64748b'}`
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.85rem' }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', flexWrap: 'wrap' }}>
                        <h2 style={{ fontSize: '1.2rem', fontWeight: '800' }}>{camp.titulo}</h2>
                        <span
                          className="badge"
                          style={{
                            background: isOpen ? 'rgba(16, 185, 129, 0.16)' : 'rgba(148, 163, 184, 0.16)',
                            color: isOpen ? '#34d399' : '#cbd5e1',
                            borderColor: isOpen ? 'rgba(16, 185, 129, 0.35)' : 'rgba(148, 163, 184, 0.3)',
                            gap: '5px'
                          }}
                        >
                          {isOpen ? <Unlock size={12} /> : <Lock size={12} />}
                          {isOpen ? 'Abierta' : 'Cerrada'}
                        </span>
                        <span className="badge">
                          {campInsts.length} {campInsts.length === 1 ? 'módulo' : 'módulos'}
                        </span>
                        {openCount > 0 && (
                          <span className="badge" style={{ color: '#34d399', borderColor: 'rgba(16, 185, 129, 0.35)' }}>
                            {openCount} abierta{openCount === 1 ? '' : 's'}
                          </span>
                        )}
                        {pendingCount > 0 && (
                          <span className="badge" style={{ color: '#fbbf24', borderColor: 'rgba(245, 158, 11, 0.35)' }}>
                            {pendingCount} sin abrir
                          </span>
                        )}
                        {campView?.mediaGlobal !== null && (
                          <span className="badge" style={{ color: '#60a5fa', borderColor: 'rgba(59, 130, 246, 0.35)' }}>
                            Media: {formatScore(campView.mediaGlobal)}
                          </span>
                        )}
                      </div>
                      <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: '0.3rem' }}>
                        Curso {camp.cursoAcademicoLabel} · {totalResps} {totalResps === 1 ? 'respuesta' : 'respuestas'}
                        {totalEnrolled > 0 ? ` de ${totalEnrolled} posibles (${pct}%)` : ''}
                      </p>
                    </div>

                    <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', flexShrink: 0, flexWrap: 'wrap' }}>
                      {isOpen && pendingCount > 0 && (
                        <button
                          type="button"
                          className="btn-primary"
                          style={{
                            height: '34px',
                            padding: '0 0.75rem',
                            fontSize: '0.76rem',
                            gap: '5px',
                            borderRadius: '9px'
                          }}
                          disabled={openingCampId === camp.id}
                          title="Abrir en 1 clic todos los módulos sin abrir usando el censo anual de Cloud EducaMadrid"
                          onClick={() => handleOpenPendingCampaignInstances(camp)}
                        >
                          <Unlock size={13} />
                          {openingCampId === camp.id
                            ? 'Abriendo...'
                            : `Abrir ${pendingCount} sin abrir`}
                        </button>
                      )}

                      <button
                        type="button"
                        className="btn-icon"
                        style={{ ...styles.cardActionIcon, color: '#93c5fd', background: 'rgba(59, 130, 246, 0.1)' }}
                        title="Ver resultados de esta convocatoria en la matriz"
                        onClick={() => {
                          setSelectedMatrixView(camp.id);
                          setActiveTab('matriz');
                        }}
                      >
                        <FileSpreadsheet size={16} />
                      </button>

                      <button
                        type="button"
                        className="btn-icon"
                        style={{ ...styles.cardActionIcon, color: '#a5b4fc', background: 'rgba(99, 102, 241, 0.12)' }}
                        title="Editar convocatoria y seleccionar módulos uno a uno"
                        onClick={() => openEditCampaignModal(camp)}
                      >
                        <Edit2 size={16} />
                      </button>

                      {isOpen && (
                        <button
                          type="button"
                          className="btn-icon"
                          style={{ ...styles.cardActionIcon, color: '#fbbf24', background: 'rgba(245, 158, 11, 0.12)' }}
                          title="Cerrar y purgar convocatoria (destruye todas las sales y hashes)"
                          onClick={() =>
                            setCampaignActionModal({ isOpen: true, type: 'close', campaign: camp })
                          }
                        >
                          <Lock size={16} />
                        </button>
                      )}

                      <button
                        type="button"
                        className="btn-delete"
                        style={{ width: '34px', height: '34px', minWidth: '34px', minHeight: '34px' }}
                        title="Eliminar convocatoria"
                        onClick={() =>
                          setCampaignActionModal({ isOpen: true, type: 'delete', campaign: camp })
                        }
                      >
                        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <polyline points="3 6 5 6 21 6"></polyline>
                          <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                        </svg>
                      </button>

                      <button
                        type="button"
                        className="btn-icon"
                        style={{ ...styles.cardActionIcon, color: '#cbd5e1', background: 'rgba(255, 255, 255, 0.06)' }}
                        title={isExpanded ? 'Ocultar módulos' : 'Gestionar módulos (abrir, QR, rehabilitar, rehacer, cerrar)'}
                        onClick={() => toggleExpandCampaign(camp.id)}
                      >
                        {isExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                      </button>
                    </div>
                  </div>

                  {/* Barra de participación global de la convocatoria */}
                  <div style={{ marginTop: '1rem' }}>
                    <div style={{ width: '100%', height: '8px', borderRadius: '6px', background: 'rgba(255,255,255,0.06)', overflow: 'hidden' }}>
                      <div
                        style={{
                          height: '100%',
                          width: `${pct}%`,
                          background: isOpen
                            ? 'linear-gradient(90deg, #10b981, #34d399)'
                            : 'linear-gradient(90deg, #64748b, #94a3b8)',
                          transition: 'width 0.3s'
                        }}
                      />
                    </div>
                  </div>

                  {/* Desplegable de módulos de la convocatoria para abrir/QR/rehabilitar/rehacer/cerrar */}
                  {isExpanded && (
                    <div style={{ marginTop: '1rem', paddingTop: '0.9rem', borderTop: '1px solid rgba(255,255,255,0.08)', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                      {isOpen && (() => {
                        const grpMap = new Map();
                        campInsts.forEach((inst) => {
                          if (inst.grupoId && !grpMap.has(inst.grupoId)) {
                            grpMap.set(inst.grupoId, inst.grupoNombre || 'Grupo');
                          }
                        });
                        const campGroups = Array.from(grpMap.entries())
                          .map(([grupoId, grupoNombre]) => ({ grupoId, grupoNombre }))
                          .sort((a, b) => a.grupoNombre.localeCompare(b.grupoNombre, 'es', { numeric: true }));

                        if (campGroups.length === 0) return null;
                        const gridCols = campGroups.length > 2 ? Math.ceil(campGroups.length / 2) : campGroups.length;
                        const isCopyingAll = copyingAllLinksCampId === camp.id;
                        const isCopiedAll = copiedAllLinksCampId === camp.id;
                        return (
                          <div
                            style={{
                              display: 'flex',
                              flexDirection: 'column',
                              gap: '0.5rem',
                              padding: '0.6rem 0.75rem',
                              marginBottom: '0.35rem',
                              borderRadius: '9px',
                              background: 'rgba(99, 102, 241, 0.08)',
                              border: '1px solid rgba(99, 102, 241, 0.24)'
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', flexWrap: 'wrap' }}>
                              <span style={{ fontSize: '0.76rem', fontWeight: '700', color: '#c7d2fe' }}>
                                Enlaces QR por grupo:
                              </span>
                              <button
                                type="button"
                                className="btn-secondary"
                                disabled={isCopyingAll}
                                style={{
                                  padding: '0.2rem 0.58rem',
                                  fontSize: '0.73rem',
                                  gap: '5px',
                                  borderColor: isCopiedAll
                                    ? 'rgba(52, 211, 153, 0.55)'
                                    : 'rgba(129, 140, 248, 0.5)',
                                  background: isCopiedAll
                                    ? 'rgba(16, 185, 129, 0.16)'
                                    : 'rgba(99, 102, 241, 0.22)',
                                  color: isCopiedAll ? '#6ee7b7' : '#e0e7ff',
                                  fontWeight: '600'
                                }}
                                title={`Copiar correo con todos los enlaces de grupo para ${camp.titulo}`}
                                onClick={() => handleCopyAllGroupLinks(camp, campGroups)}
                              >
                                {isCopiedAll ? <Check size={12} /> : <Copy size={12} />}
                                {isCopyingAll ? 'Copiando...' : isCopiedAll ? 'Copiado' : 'Todos'}
                              </button>
                            </div>
                            <div
                              style={{
                                display: 'grid',
                                gridTemplateColumns: `repeat(${gridCols}, minmax(0, 1fr))`,
                                gap: '0.4rem'
                              }}
                            >
                              {campGroups.map((grp) => (
                                <button
                                  key={`${camp.id}__${grp.grupoId}`}
                                  type="button"
                                  className="btn-secondary"
                                  style={{
                                    width: '100%',
                                    justifyContent: 'center',
                                    padding: '0.26rem 0.5rem',
                                    fontSize: '0.74rem',
                                    gap: '5px',
                                    borderColor: 'rgba(99, 102, 241, 0.35)',
                                    color: '#e0e7ff'
                                  }}
                                  title={`Ver enlace y QR único para todos los módulos abiertos de ${grp.grupoNombre}`}
                                  onClick={() =>
                                    setGroupShareModal({
                                      isOpen: true,
                                      campanaId: camp.id,
                                      campanaTitulo: camp.titulo,
                                      grupoId: grp.grupoId,
                                      grupoNombre: grp.grupoNombre
                                    })
                                  }
                                >
                                  <QrCode size={12} /> {grp.grupoNombre}
                                </button>
                              ))}
                            </div>
                          </div>
                        );
                      })()}

                      {(() => {
                        const hierarchy = buildCampaignHierarchy(campInsts, campView);
                        const renderMetricsBadges = (resps, enrolled, pctVal, mediaVal) => {
                          const heat = getScoreHeatmapStyle(mediaVal);
                          return (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                              <div
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '0.45rem',
                                  padding: '0.2rem 0.55rem',
                                  borderRadius: '7px',
                                  background: 'rgba(255,255,255,0.04)',
                                  border: '1px solid rgba(255,255,255,0.08)',
                                  fontSize: '0.76rem',
                                  color: '#cbd5e1'
                                }}
                                title="Participación (encuestas realizadas / posibles)"
                              >
                                <span style={{ fontWeight: '600' }}>
                                  {enrolled > 0 ? `${resps}/${enrolled}` : `${resps}`}
                                </span>
                                {pctVal !== null && (
                                  <>
                                    <span style={{ color: '#34d399', fontWeight: '700' }}>({pctVal}%)</span>
                                    <span
                                      style={{
                                        display: 'inline-block',
                                        width: '44px',
                                        height: '5px',
                                        borderRadius: '4px',
                                        background: 'rgba(255,255,255,0.08)',
                                        overflow: 'hidden'
                                      }}
                                    >
                                      <span
                                        style={{
                                          display: 'block',
                                          height: '100%',
                                          width: `${pctVal}%`,
                                          background: isOpen
                                            ? 'linear-gradient(90deg, #10b981, #34d399)'
                                            : '#94a3b8'
                                        }}
                                      />
                                    </span>
                                  </>
                                )}
                              </div>

                              <span
                                className="badge"
                                style={{
                                  fontSize: '0.74rem',
                                  fontWeight: '700',
                                  background: mediaVal !== null ? heat.background : 'rgba(148, 163, 184, 0.1)',
                                  color: mediaVal !== null ? heat.color : '#94a3b8',
                                  borderColor: mediaVal !== null ? 'rgba(255,255,255,0.12)' : 'rgba(148, 163, 184, 0.2)'
                                }}
                                title="Nota media obtenida en este nivel"
                              >
                                Media: {formatScore(mediaVal)}
                              </span>
                            </div>
                          );
                        };

                        return hierarchy.map((cycleNode) => {
                          const cycleKey = `camp:${camp.id}|ciclo:${cycleNode.ciclo}`;
                          const cycleExpanded = expandedTreeKeys.has(cycleKey);
                          const cStyle = getCycleStyle(cycleNode.ciclo);

                          return (
                            <div
                              key={cycleKey}
                              style={{
                                borderRadius: '12px',
                                background: 'rgba(255,255,255,0.02)',
                                border: `1px solid ${cycleExpanded ? cStyle.border : 'rgba(255,255,255,0.08)'}`,
                                borderLeft: `4px solid ${cStyle.border}`,
                                overflow: 'hidden'
                              }}
                            >
                              {/* Nivel 1: Ciclo */}
                              <div
                                role="button"
                                tabIndex={0}
                                onClick={() => toggleTreeKey(cycleKey)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    toggleTreeKey(cycleKey);
                                  }
                                }}
                                style={{
                                  display: 'flex',
                                  justifyContent: 'space-between',
                                  alignItems: 'center',
                                  flexWrap: 'wrap',
                                  gap: '0.65rem',
                                  padding: '0.7rem 0.9rem',
                                  cursor: 'pointer',
                                  background: cycleExpanded ? 'rgba(255,255,255,0.03)' : 'transparent'
                                }}
                              >
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                                  <span
                                    className="badge"
                                    style={{
                                      fontSize: '0.84rem',
                                      fontWeight: '800',
                                      padding: '0.2rem 0.65rem',
                                      background: cStyle.bg,
                                      borderColor: cStyle.border,
                                      color: cStyle.text,
                                      letterSpacing: '0.03em'
                                    }}
                                  >
                                    {cycleNode.ciclo}
                                  </span>
                                  <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                                    {cycleNode.courses.length} {cycleNode.courses.length === 1 ? 'curso' : 'cursos'} · {cycleNode.groupsCount} {cycleNode.groupsCount === 1 ? 'grupo' : 'grupos'} · {cycleNode.modulesCount} {cycleNode.modulesCount === 1 ? 'módulo' : 'módulos'}
                                  </span>
                                </div>

                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                                  {renderMetricsBadges(cycleNode.totalResps, cycleNode.totalEnrolled, cycleNode.pct, cycleNode.media)}
                                  <span
                                    style={{
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                      width: '28px',
                                      height: '28px',
                                      borderRadius: '8px',
                                      background: 'rgba(255,255,255,0.06)',
                                      color: '#cbd5e1'
                                    }}
                                    title={cycleExpanded ? 'Colapsar ciclo' : 'Desplegar ciclo'}
                                  >
                                    {cycleExpanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                                  </span>
                                </div>
                              </div>

                              {/* Nivel 2: Cursos del ciclo */}
                              {cycleExpanded && (
                                <div
                                  style={{
                                    padding: '0.55rem 0.75rem 0.75rem 1.15rem',
                                    borderTop: '1px solid rgba(255,255,255,0.06)',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: '0.5rem'
                                  }}
                                >
                                  {cycleNode.courses.map((courseNode) => {
                                    const courseKey = `camp:${camp.id}|curso:${courseNode.cursoKey}`;
                                    const courseExpanded = expandedTreeKeys.has(courseKey);

                                    return (
                                      <div
                                        key={courseKey}
                                        style={{
                                          borderRadius: '10px',
                                          background: 'rgba(255,255,255,0.025)',
                                          border: '1px solid rgba(255,255,255,0.07)',
                                          borderLeft: `3px solid ${cStyle.border}`,
                                          overflow: 'hidden'
                                        }}
                                      >
                                        <div
                                          role="button"
                                          tabIndex={0}
                                          onClick={() => toggleTreeKey(courseKey)}
                                          onKeyDown={(e) => {
                                            if (e.key === 'Enter' || e.key === ' ') {
                                              e.preventDefault();
                                              toggleTreeKey(courseKey);
                                            }
                                          }}
                                          style={{
                                            display: 'flex',
                                            justifyContent: 'space-between',
                                            alignItems: 'center',
                                            flexWrap: 'wrap',
                                            gap: '0.6rem',
                                            padding: '0.58rem 0.8rem',
                                            cursor: 'pointer',
                                            background: courseExpanded ? 'rgba(255,255,255,0.025)' : 'transparent'
                                          }}
                                        >
                                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', flexWrap: 'wrap' }}>
                                            <strong style={{ fontSize: '0.9rem', color: cStyle.text }}>
                                              {courseNode.label}
                                            </strong>
                                            <span style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
                                              {courseNode.groups.length} {courseNode.groups.length === 1 ? 'grupo' : 'grupos'} · {courseNode.modulesCount} {courseNode.modulesCount === 1 ? 'módulo' : 'módulos'}
                                            </span>
                                          </div>

                                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', flexWrap: 'wrap' }}>
                                            {renderMetricsBadges(courseNode.totalResps, courseNode.totalEnrolled, courseNode.pct, courseNode.media)}
                                            <span
                                              style={{
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                width: '26px',
                                                height: '26px',
                                                borderRadius: '7px',
                                                background: 'rgba(255,255,255,0.05)',
                                                color: '#cbd5e1'
                                              }}
                                              title={courseExpanded ? 'Colapsar curso' : 'Desplegar curso'}
                                            >
                                              {courseExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                                            </span>
                                          </div>
                                        </div>

                                        {/* Nivel 3: Grupos del curso */}
                                        {courseExpanded && (
                                          <div
                                            style={{
                                              padding: '0.5rem 0.65rem 0.65rem 1.05rem',
                                              borderTop: '1px solid rgba(255,255,255,0.06)',
                                              display: 'flex',
                                              flexDirection: 'column',
                                              gap: '0.45rem'
                                            }}
                                          >
                                            {courseNode.groups.map((groupNode) => {
                                              const groupKey = `camp:${camp.id}|grupo:${groupNode.grupoNombre}`;
                                              const groupExpanded = expandedTreeKeys.has(groupKey);

                                              return (
                                                <div
                                                  key={groupKey}
                                                  style={{
                                                    borderRadius: '9px',
                                                    background: 'rgba(15, 23, 42, 0.35)',
                                                    border: '1px solid rgba(255,255,255,0.07)',
                                                    overflow: 'hidden'
                                                  }}
                                                >
                                                  <div
                                                    role="button"
                                                    tabIndex={0}
                                                    onClick={() => toggleTreeKey(groupKey)}
                                                    onKeyDown={(e) => {
                                                      if (e.key === 'Enter' || e.key === ' ') {
                                                        e.preventDefault();
                                                        toggleTreeKey(groupKey);
                                                      }
                                                    }}
                                                    style={{
                                                      display: 'flex',
                                                      justifyContent: 'space-between',
                                                      alignItems: 'center',
                                                      flexWrap: 'wrap',
                                                      gap: '0.55rem',
                                                      padding: '0.52rem 0.75rem',
                                                      cursor: 'pointer',
                                                      background: groupExpanded ? 'rgba(255,255,255,0.025)' : 'transparent'
                                                    }}
                                                  >
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', flexWrap: 'wrap' }}>
                                                      <strong style={{ fontSize: '0.86rem', color: '#e2e8f0' }}>
                                                        {groupNode.grupoNombre}
                                                      </strong>
                                                      <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                                                        {groupNode.instances.length} {groupNode.instances.length === 1 ? 'módulo' : 'módulos'}
                                                      </span>
                                                    </div>

                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                                                      {renderMetricsBadges(groupNode.totalResps, groupNode.totalEnrolled, groupNode.pct, groupNode.media)}
                                                      {isOpen && groupNode.grupoId && (
                                                        <button
                                                          type="button"
                                                          className="btn-secondary"
                                                          style={{
                                                            padding: '0.22rem 0.5rem',
                                                            fontSize: '0.72rem',
                                                            gap: '4px',
                                                            borderColor: 'rgba(99, 102, 241, 0.35)',
                                                            color: '#e0e7ff'
                                                          }}
                                                          title={`Ver enlace y QR único para todos los módulos abiertos de ${groupNode.grupoNombre}`}
                                                          onClick={(e) => {
                                                            e.stopPropagation();
                                                            setGroupShareModal({
                                                              isOpen: true,
                                                              campanaId: camp.id,
                                                              campanaTitulo: camp.titulo,
                                                              grupoId: groupNode.grupoId,
                                                              grupoNombre: groupNode.grupoNombre
                                                            });
                                                          }}
                                                        >
                                                          <QrCode size={12} /> QR
                                                        </button>
                                                      )}
                                                      <span
                                                        style={{
                                                          display: 'inline-flex',
                                                          alignItems: 'center',
                                                          justifyContent: 'center',
                                                          width: '24px',
                                                          height: '24px',
                                                          borderRadius: '6px',
                                                          background: 'rgba(255,255,255,0.05)',
                                                          color: '#cbd5e1'
                                                        }}
                                                        title={groupExpanded ? 'Colapsar grupo' : 'Desplegar grupo'}
                                                      >
                                                        {groupExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                                                      </span>
                                                    </div>
                                                  </div>

                                                  {/* Nivel 4: Módulos del grupo */}
                                                  {groupExpanded && (
                                                    <div
                                                      style={{
                                                        padding: '0.45rem 0.6rem 0.6rem 0.9rem',
                                                        borderTop: '1px solid rgba(255,255,255,0.06)',
                                                        display: 'flex',
                                                        flexDirection: 'column',
                                                        gap: '0.4rem'
                                                      }}
                                                    >
                                                      {groupNode.instances.map((inst) => {
                                                        const instOpen = inst.estado === 'abierta';
                                                        const instClosed = inst.estado === 'cerrada';
                                                        const instResps = inst.respuestasCount || 0;
                                                        const instEnrolled = inst.totalAlumnosSnapshot || 0;
                                                        const instPct =
                                                          instEnrolled > 0
                                                            ? Math.min(100, Math.round((instResps / instEnrolled) * 100))
                                                            : null;
                                                        const instMetrics = campView?.metricsByImp?.[inst.imparticionId];
                                                        const instNota = instMetrics?.nota ?? null;
                                                        const instHeat = getScoreHeatmapStyle(instNota);
                                                        const isModExpanded = !!expandedModuleInsts[inst.id];
                                                        const moduleItems = (activeTemplate.sections || []).flatMap((sec) =>
                                                          (sec.questions || []).map((q) => ({
                                                            ...q,
                                                            sectionColor: sec.accentColor || '#6366f1'
                                                          }))
                                                        );

                                                        return (
                                                          <div
                                                            key={inst.id}
                                                            style={{
                                                              display: 'flex',
                                                              flexDirection: 'column',
                                                              gap: '0.5rem',
                                                              padding: '0.5rem 0.75rem',
                                                              borderRadius: '8px',
                                                              background: 'rgba(255,255,255,0.025)',
                                                              border: '1px solid rgba(255,255,255,0.06)'
                                                            }}
                                                          >
                                                            <div
                                                              onClick={() => toggleModuleInst(inst.id)}
                                                              title={isModExpanded ? 'Ocultar notas de los ítems' : 'Pulsa para ver las notas individuales de este módulo'}
                                                              style={{
                                                                display: 'flex',
                                                                justifyContent: 'space-between',
                                                                alignItems: 'center',
                                                                flexWrap: 'wrap',
                                                                gap: '0.6rem',
                                                                cursor: 'pointer'
                                                              }}
                                                            >
                                                              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', fontSize: '0.84rem' }}>
                                                                {isModExpanded ? (
                                                                  <ChevronUp size={14} color="#94a3b8" />
                                                                ) : (
                                                                  <ChevronDown size={14} color="#94a3b8" />
                                                                )}
                                                                <strong style={{ color: '#a5b4fc' }}>{inst.asignaturaSigla}</strong>
                                                                <span style={{ color: 'var(--text-secondary)', fontSize: '0.78rem' }}>
                                                                  · {inst.profesorNombre}
                                                                </span>
                                                                <span
                                                                  className="badge"
                                                                  style={{
                                                                    fontSize: '0.7rem',
                                                                    background: instOpen
                                                                      ? 'rgba(16, 185, 129, 0.16)'
                                                                      : instClosed
                                                                      ? 'rgba(148, 163, 184, 0.16)'
                                                                      : 'rgba(245, 158, 11, 0.16)',
                                                                    color: instOpen ? '#34d399' : instClosed ? '#cbd5e1' : '#fbbf24'
                                                                  }}
                                                                >
                                                                  {instOpen ? 'Abierta' : instClosed ? 'Cerrada y purgada' : 'Sin abrir (sin censo)'}
                                                                </span>
                                                                <span style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
                                                                  {instResps}
                                                                  {instEnrolled > 0 ? `/${instEnrolled}` : ''} votos
                                                                  {instPct !== null ? ` (${instPct}%)` : ''}
                                                                </span>
                                                                <span
                                                                  className="badge"
                                                                  style={{
                                                                    fontSize: '0.71rem',
                                                                    fontWeight: '700',
                                                                    background: instNota !== null ? instHeat.background : 'rgba(148, 163, 184, 0.1)',
                                                                    color: instNota !== null ? instHeat.color : '#94a3b8'
                                                                  }}
                                                                >
                                                                  Media: {formatScore(instNota)}
                                                                </span>
                                                                {instOpen && inst.publicCode && (
                                                                  <code style={{ fontSize: '0.74rem', padding: '1px 6px', borderRadius: '5px', background: 'rgba(59,130,246,0.14)', color: '#93c5fd' }}>
                                                                    {inst.publicCode}
                                                                  </code>
                                                                )}
                                                              </div>

                                                              <div
                                                                onClick={(e) => e.stopPropagation()}
                                                                style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}
                                                              >
                                                                <button
                                                                  type="button"
                                                                  className="btn-secondary"
                                                                  style={{ padding: '0.32rem 0.68rem', fontSize: '0.76rem', gap: '5px' }}
                                                                  onClick={() =>
                                                                    setManageModal({ isOpen: true, instance: inst, initialMode: null })
                                                                  }
                                                                >
                                                                  <SlidersHorizontal size={13} />
                                                                  {instOpen ? 'Gestionar / QR' : instClosed ? 'Rehacer' : 'Abrir encuesta'}
                                                                </button>
                                                                {instOpen && (
                                                                  <button
                                                                    type="button"
                                                                    className="btn-secondary"
                                                                    style={{ padding: '0.32rem 0.62rem', fontSize: '0.76rem', gap: '4px', color: '#fbbf24' }}
                                                                    title="Cerrar y purgar este módulo ahora"
                                                                    onClick={() =>
                                                                      setManageModal({ isOpen: true, instance: inst, initialMode: 'close' })
                                                                    }
                                                                  >
                                                                    <Lock size={13} />
                                                                    Cerrar
                                                                  </button>
                                                                )}
                                                              </div>
                                                            </div>

                                                            {isModExpanded && (
                                                              <div
                                                                style={{
                                                                  overflowX: 'auto',
                                                                  paddingTop: '0.35rem',
                                                                  borderTop: '1px solid rgba(255,255,255,0.06)'
                                                                }}
                                                              >
                                                                <table
                                                                  style={{
                                                                    width: '100%',
                                                                    borderCollapse: 'separate',
                                                                    borderSpacing: 0,
                                                                    borderRadius: '8px',
                                                                    overflow: 'hidden',
                                                                    border: '1px solid rgba(255,255,255,0.08)',
                                                                    fontSize: '0.72rem'
                                                                  }}
                                                                >
                                                                  <thead>
                                                                    <tr>
                                                                      {moduleItems.map((q) => (
                                                                        <th
                                                                          key={q.id}
                                                                          title={q.label}
                                                                          style={{
                                                                            padding: '0.32rem 0.45rem',
                                                                            textAlign: 'center',
                                                                            whiteSpace: 'nowrap',
                                                                            background: 'rgba(19, 23, 42, 0.85)',
                                                                            color: '#cbd5e1',
                                                                            fontWeight: '700',
                                                                            fontSize: '0.68rem',
                                                                            borderTop: `2px solid ${q.sectionColor}`,
                                                                            borderRight: '1px solid rgba(255,255,255,0.06)',
                                                                            borderBottom: '1px solid rgba(255,255,255,0.08)'
                                                                          }}
                                                                        >
                                                                          {q.shortLabel}
                                                                        </th>
                                                                      ))}
                                                                    </tr>
                                                                  </thead>
                                                                  <tbody>
                                                                    <tr>
                                                                      {moduleItems.map((q) => {
                                                                        const val = instMetrics?.itemScores?.[q.id];
                                                                        const hasScore = val !== null && val !== undefined;
                                                                        const qHeat = getScoreHeatmapStyle(val);
                                                                        return (
                                                                          <td
                                                                            key={q.id}
                                                                            title={
                                                                              hasScore
                                                                                ? `${q.shortLabel}: ${formatScore(val)} · Pulsa para ver distribución de votos (1-6)`
                                                                                : `${q.shortLabel}: sin datos`
                                                                            }
                                                                            onClick={
                                                                              hasScore
                                                                                ? () =>
                                                                                    setDistModal({
                                                                                      isOpen: true,
                                                                                      question: q,
                                                                                      score: val,
                                                                                      distribution: instMetrics?.itemDistributions?.[q.id] || {},
                                                                                      contextTitle: `${inst.grupoNombre} · ${inst.asignaturaSigla} — ${camp.titulo}`,
                                                                                      profesorNombre: inst.profesorNombre
                                                                                    })
                                                                                : undefined
                                                                            }
                                                                            style={{
                                                                              padding: '0.34rem 0.45rem',
                                                                              textAlign: 'center',
                                                                              fontWeight: '800',
                                                                              fontVariantNumeric: 'tabular-nums',
                                                                              background: qHeat.background,
                                                                              color: qHeat.color,
                                                                              borderRight: '1px solid rgba(255,255,255,0.05)',
                                                                              cursor: hasScore ? 'pointer' : 'default'
                                                                            }}
                                                                          >
                                                                            {formatScore(val)}
                                                                          </td>
                                                                        );
                                                                      })}
                                                                    </tr>
                                                                  </tbody>
                                                                </table>
                                                              </div>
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
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        });
                      })()}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* ================= TAB 4: PLANTILLA DE ENCUESTA ================= */}
      {activeTab === 'plantillas' && (
        <div className="glass-panel" style={{ padding: '1.5rem', borderRadius: '18px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '1rem', marginBottom: '1.25rem' }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                <h2 style={{ fontSize: '1.3rem', fontWeight: '800' }}>{activeTemplate.nombre}</h2>
                <span className="badge" style={{ background: 'rgba(16, 185, 129, 0.15)', color: '#34d399', borderColor: 'rgba(16, 185, 129, 0.35)' }}>
                  Activa por defecto
                </span>
              </div>
              <p style={{ fontSize: '0.86rem', color: 'var(--text-secondary)', marginTop: '0.3rem' }}>
                {activeTemplate.descripcion}
              </p>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
              <span className="badge" style={{ color: '#93c5fd', borderColor: 'rgba(59, 130, 246, 0.3)' }}>
                Escala {activeTemplate.scaleMin}–{activeTemplate.scaleMax} → Ponderada 0–10
              </span>
              <span className="badge" style={{ color: '#c7d2fe', borderColor: 'rgba(99, 102, 241, 0.3)' }}>
                Pesos: 1 Baja · 2 Normal · 3 Alta
              </span>
              <button
                type="button"
                className="btn-secondary"
                disabled={savingWeights}
                onClick={handleResetDefaultWeights}
                style={{ padding: '0.28rem 0.65rem', fontSize: '0.75rem', gap: '5px' }}
                title="Restaurar los pesos iniciales de la plantilla (Domina/Expone/Res.dudas=3, Asiste=1, resto=2)"
              >
                <RefreshCw size={12} />
                Restaurar pesos
              </button>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(310px, 1fr))', gap: '1rem' }}>
            {(activeTemplate.sections || []).map((sec) => (
              <div
                key={sec.id}
                style={{
                  padding: '1rem',
                  borderRadius: '12px',
                  background: 'rgba(255,255,255,0.025)',
                  borderLeft: `3px solid ${sec.accentColor || '#6366f1'}`
                }}
              >
                <div style={{ fontWeight: '800', fontSize: '0.9rem', marginBottom: '0.2rem' }}>
                  {sec.title}
                </div>
                <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', marginBottom: '0.75rem' }}>
                  {sec.scaleHint}
                  {sec.isProfessorScore ? ' · Calcula Nota PR' : ''}
                </div>
                <ul style={{ margin: 0, paddingLeft: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: '0.5rem', fontSize: '0.83rem', color: '#e2e8f0' }}>
                  {sec.questions.map((q) => {
                    const currentW = getQuestionWeight(q);
                    return (
                      <li
                        key={q.id}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: '0.6rem',
                          paddingBottom: '0.4rem',
                          borderBottom: '1px solid rgba(255,255,255,0.05)'
                        }}
                      >
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <strong>{q.shortLabel}:</strong> {q.label}
                        </div>
                        <div
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            borderRadius: '7px',
                            padding: '2px',
                            background: 'rgba(15, 23, 42, 0.7)',
                            border: '1px solid rgba(255,255,255,0.1)',
                            flexShrink: 0,
                            gap: '2px'
                          }}
                          title="Importancia del ítem al activar 'Pond.' (1 = poca, 2 = normal, 3 = mucha)"
                        >
                          {[
                            { val: 1, label: '1', hint: 'Poca importancia (×1)', activeBg: 'rgba(245, 158, 11, 0.25)', activeColor: '#fde68a' },
                            { val: 2, label: '2', hint: 'Importancia normal (×2)', activeBg: 'rgba(59, 130, 246, 0.28)', activeColor: '#bfdbfe' },
                            { val: 3, label: '3', hint: 'Mucha importancia (×3)', activeBg: 'rgba(16, 185, 129, 0.3)', activeColor: '#6ee7b7' }
                          ].map((opt) => {
                            const isActive = currentW === opt.val;
                            return (
                              <button
                                key={opt.val}
                                type="button"
                                disabled={savingWeights}
                                onClick={() => handleUpdateItemWeight(q.id, opt.val)}
                                title={opt.hint}
                                style={{
                                  width: '24px',
                                  height: '22px',
                                  borderRadius: '5px',
                                  border: 'none',
                                  cursor: savingWeights ? 'wait' : 'pointer',
                                  fontSize: '0.74rem',
                                  fontWeight: isActive ? '800' : '600',
                                  background: isActive ? opt.activeBg : 'transparent',
                                  color: isActive ? opt.activeColor : 'rgba(148, 163, 184, 0.7)',
                                  fontFamily: 'inherit'
                                }}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>

          <div style={{ marginTop: '1.25rem', padding: '1rem', borderRadius: '12px', background: 'rgba(139, 92, 246, 0.08)', border: '1px solid rgba(139, 92, 246, 0.25)' }}>
            <h3 style={{ fontSize: '0.95rem', fontWeight: '800', color: '#c4b5fd', marginBottom: '0.5rem' }}>
              Preguntas Abiertas (Privadas y anónimas solo para el profesor)
            </h3>
            <ul style={{ margin: 0, paddingLeft: '1.1rem', display: 'flex', flexDirection: 'column', gap: '0.35rem', fontSize: '0.85rem', color: '#e2e8f0' }}>
              {(activeTemplate.openQuestions || []).map((oq) => (
                <li key={oq.id}>{oq.label}</li>
              ))}
            </ul>
          </div>

          <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: '1rem', fontStyle: 'italic' }}>
            La arquitectura de plantillas en Firestore (`encuesta_plantillas`) ya soporta múltiples encuestas distintas para añadir un editor visual de plantillas en la siguiente iteración.
          </p>
        </div>
      )}

      {/* ================= TAB 5: HISTÓRICO Y TENDENCIAS ================= */}
      {activeTab === 'historico' && (
        <SurveyHistoryPanel
          historicalRecords={historicalRecords}
          sharedTeacherRecords={historicalSharedTeacherRecords}
          teacherVisibilityByUid={teacherVisibilityByUid}
          privacySummary={historyPrivacySummary}
          historyStorageSource={historyStorageSource}
          onMigrateToCloudEduca={handleMigrateHistoryToCloudEduca}
          liveYearLabel={selectedYearObj?.nombre || ''}
          liveAnalytics={historyLiveAnalytics}
          usersList={Object.values(professorsMap)}
          template={activeTemplate}
          adjustParticipation={adjustments.adjustParticipation}
          departmentName={userDept}
          onLinkedUpdated={loadDepartmentSurveyData}
          showToast={showToast}
        />
      )}

      {/* ================= MODAL: CREAR / EDITAR CONVOCATORIA Y MÓDULOS ================= */}
      <Modal
        isOpen={publishModal.isOpen}
        onClose={() => setPublishModal((p) => ({ ...p, isOpen: false, editingCampaign: null }))}
        title={
          publishModal.editingCampaign
            ? `Editar Convocatoria: ${publishModal.editingCampaign.titulo}`
            : 'Publicar Nueva Convocatoria de Encuestas'
        }
        maxWidth="760px"
        footer={
          <div style={{ display: 'flex', gap: '0.75rem', width: '100%', alignItems: 'center' }}>
            <span style={{ flex: 1, fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
              <strong style={{ color: 'var(--accent-primary)' }}>{publishModal.selectedImpIds.size}</strong>{' '}
              {publishModal.selectedImpIds.size === 1 ? 'módulo seleccionado' : 'módulos seleccionados'}
            </span>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setPublishModal((p) => ({ ...p, isOpen: false, editingCampaign: null }))}
            >
              Cancelar
            </button>
            <button
              type="submit"
              form="publishCampaignForm"
              className="btn-primary"
              disabled={isProcessing || publishModal.selectedImpIds.size === 0 || !publishModal.titulo.trim()}
            >
              {isProcessing
                ? 'Publicando y abriendo desde censo...'
                : publishModal.editingCampaign
                ? `Guardar (${publishModal.selectedImpIds.size} ${publishModal.selectedImpIds.size === 1 ? 'módulo' : 'módulos'})`
                : `Publicar y abrir ${publishModal.selectedImpIds.size} ${publishModal.selectedImpIds.size === 1 ? 'encuesta' : 'encuestas'}`}
            </button>
          </div>
        }
      >
        <form id="publishCampaignForm" onSubmit={handlePublishCampaign} style={{ display: 'flex', flexDirection: 'column', gap: '1.1rem' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '0.9rem' }}>
            <div>
              <label style={styles.formLabel}>Título de la convocatoria</label>
              <input
                type="text"
                className="input-field"
                value={publishModal.titulo}
                onChange={(e) => setPublishModal((p) => ({ ...p, titulo: e.target.value }))}
                placeholder="Ej: 1ª Evaluación"
                required
                autoFocus
              />
              {!publishModal.editingCampaign && (
                <div style={{ display: 'flex', gap: '0.4rem', marginTop: '0.4rem', flexWrap: 'wrap' }}>
                  {['1ª Evaluación', '2ª Evaluación', '3ª Evaluación / Final'].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setPublishModal((p) => ({ ...p, titulo: preset }))}
                      style={styles.presetChip}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div>
              <label style={styles.formLabel}>Plantilla de encuesta</label>
              <select
                className="input-field"
                value={publishModal.plantillaId}
                disabled={!!publishModal.editingCampaign}
                onChange={(e) => setPublishModal((p) => ({ ...p, plantillaId: e.target.value }))}
              >
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.nombre}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label style={styles.formLabel}>Auto-cierre y purga</label>
              <select
                className="input-field"
                value={publishModal.expirationDays}
                onChange={(e) => setPublishModal((p) => ({ ...p, expirationDays: Number(e.target.value) }))}
              >
                <option value={7}>7 días</option>
                <option value={14}>14 días (recomendado)</option>
                <option value={21}>21 días</option>
                <option value={30}>30 días</option>
              </select>
            </div>
          </div>

          <div
            style={{
              padding: '0.65rem 0.85rem',
              borderRadius: '10px',
              background: 'rgba(16, 185, 129, 0.09)',
              border: '1px solid rgba(16, 185, 129, 0.28)',
              color: '#a7f3d0',
              fontSize: '0.8rem',
              lineHeight: '1.45'
            }}
          >
            <strong>Apertura directa desde Cloud EducaMadrid:</strong> todos los módulos seleccionados pasarán directamente a estado <strong>Abierta</strong> usando el censo anual del grupo (con los ajustes de cada profesor), quedando listos al instante tanto para QR individual como para QR por grupo.
          </div>

          {/* Selección individual o por grupo de módulos del departamento */}
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
              <label style={{ ...styles.formLabel, marginBottom: 0 }}>
                Módulos incluidos ({selectedYearObj?.nombre})
              </label>
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <button
                  type="button"
                  style={styles.linkBtn}
                  onClick={() =>
                    setPublishModal((p) => ({
                      ...p,
                      selectedImpIds: new Set(assignments.map((a) => a.id))
                    }))
                  }
                >
                  Seleccionar todos
                </button>
                <span style={{ color: 'var(--border-color)' }}>|</span>
                <button
                  type="button"
                  style={styles.linkBtn}
                  onClick={() =>
                    setPublishModal((p) => ({
                      ...p,
                      selectedImpIds: new Set(p.lockedImpIds)
                    }))
                  }
                >
                  Ninguno
                </button>
              </div>
            </div>

            {publishModal.editingCampaign && publishModal.lockedImpIds.size > 0 && (
              <p style={{ fontSize: '0.76rem', color: '#fbbf24', marginBottom: '0.5rem' }}>
                Los módulos con candado ya tienen respuestas de alumnos y no se pueden desmarcar.
              </p>
            )}

            {assignments.length === 0 ? (
              <div style={{ padding: '1rem', borderRadius: '10px', background: 'rgba(245, 158, 11, 0.1)', color: '#fbbf24', fontSize: '0.86rem' }}>
                No hay imparticiones registradas en tu departamento para el curso seleccionado.
              </div>
            ) : (
              <div style={{ maxHeight: '320px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '0.75rem', paddingRight: '4px' }}>
                {assignmentsByGroup.map(([grpName, mods]) => {
                  const allChecked = mods.every((m) => publishModal.selectedImpIds.has(m.id));
                  return (
                    <div
                      key={grpName}
                      style={{
                        padding: '0.75rem',
                        borderRadius: '10px',
                        background: 'rgba(255,255,255,0.025)',
                        border: '1px solid var(--border-color)'
                      }}
                    >
                      <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: '800', marginBottom: '0.5rem', cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={allChecked}
                          onChange={() => togglePublishGroup(grpName)}
                        />
                        <span>{grpName}</span>
                        <span style={{ fontSize: '0.76rem', fontWeight: '500', color: 'var(--text-secondary)' }}>
                          ({mods.length} {mods.length === 1 ? 'módulo' : 'módulos'})
                        </span>
                      </label>

                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: '0.4rem', paddingLeft: '1.25rem' }}>
                        {mods.map((m) => {
                          const isLockedMod = publishModal.lockedImpIds.has(m.id);
                          return (
                            <label
                              key={m.id}
                              title={isLockedMod ? 'Este módulo ya tiene respuestas y no se puede desmarcar' : `${m.asignaturaNombre} (${m.profesorNombre || ''})`}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '6px',
                                fontSize: '0.82rem',
                                cursor: isLockedMod ? 'not-allowed' : 'pointer',
                                padding: '0.25rem 0.4rem',
                                borderRadius: '6px',
                                opacity: isLockedMod ? 0.85 : 1,
                                background: publishModal.selectedImpIds.has(m.id)
                                  ? 'rgba(16, 185, 129, 0.08)'
                                  : 'transparent'
                              }}
                            >
                              <input
                                type="checkbox"
                                checked={publishModal.selectedImpIds.has(m.id)}
                                disabled={isLockedMod}
                                onChange={() => togglePublishAssignment(m.id)}
                              />
                              <strong style={{ color: '#a5b4fc' }}>{m.asignaturaSigla}</strong>
                              <span style={{ color: 'var(--text-secondary)', fontSize: '0.74rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {m.profesorNombre || ''}
                              </span>
                              {isLockedMod && (
                                <Lock size={11} color="#fbbf24" />
                              )}
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </form>
      </Modal>

      {/* ================= MODAL: DRILLDOWN DE UN MÓDULO (SOLO MÉTRICAS) ================= */}
      <Modal
        isOpen={!!drilldownCol}
        onClose={() => setDrilldownCol(null)}
        title={
          drilldownCol
            ? `${drilldownCol.asignaturaSigla} — ${drilldownCol.asignaturaNombre} (${drilldownCol.grupoNombre})`
            : ''
        }
        maxWidth="700px"
      >
        {drilldownCol && (
          <div>
            <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', marginBottom: '1rem' }}>
              Comparativa de métricas agregadas del módulo entre evaluaciones (vista despersonalizada sin datos nominales del docente).
            </p>

            <div style={{ overflowX: 'auto' }}>
              <table className="data-table" style={{ minWidth: '480px' }}>
                <thead>
                  <tr>
                    <th style={{ padding: '0.5rem' }}>Ítem</th>
                    <th style={{ padding: '0.5rem', textAlign: 'center' }}>FINAL</th>
                    {analytics.orderedCampaigns.map((c) => (
                      <th key={c.id} style={{ padding: '0.5rem', textAlign: 'center' }}>
                        {c.titulo}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr style={{ background: 'rgba(99, 102, 241, 0.08)' }}>
                    <td style={{ padding: '0.5rem', fontWeight: '800' }}>NOTA GLOBAL</td>
                    <td style={{ padding: '0.5rem', textAlign: 'center', fontWeight: '800' }}>
                      {formatScore(analytics.finalView.metricsByImp[drilldownCol.imparticionId]?.nota)}
                    </td>
                    {analytics.orderedCampaigns.map((c) => (
                      <td key={c.id} style={{ padding: '0.5rem', textAlign: 'center', fontWeight: '700' }}>
                        {formatScore(analytics.campaignViews[c.id]?.metricsByImp[drilldownCol.imparticionId]?.nota)}
                      </td>
                    ))}
                  </tr>
                  <tr style={{ background: 'rgba(59, 130, 246, 0.08)' }}>
                    <td style={{ padding: '0.5rem', fontWeight: '800', color: '#93c5fd' }}>Nota PR</td>
                    <td style={{ padding: '0.5rem', textAlign: 'center', fontWeight: '800', color: '#93c5fd' }}>
                      {formatScore(analytics.finalView.metricsByImp[drilldownCol.imparticionId]?.notaPr)}
                    </td>
                    {analytics.orderedCampaigns.map((c) => (
                      <td key={c.id} style={{ padding: '0.5rem', textAlign: 'center', fontWeight: '700', color: '#93c5fd' }}>
                        {formatScore(analytics.campaignViews[c.id]?.metricsByImp[drilldownCol.imparticionId]?.notaPr)}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td style={{ padding: '0.5rem', color: 'var(--text-secondary)' }}>Participación</td>
                    <td style={{ padding: '0.5rem', textAlign: 'center', fontSize: '0.82rem' }}>
                      {formatPercent(analytics.finalView.metricsByImp[drilldownCol.imparticionId]?.participacion)}
                    </td>
                    {analytics.orderedCampaigns.map((c) => {
                      const m = analytics.campaignViews[c.id]?.metricsByImp[drilldownCol.imparticionId];
                      return (
                        <td key={c.id} style={{ padding: '0.5rem', textAlign: 'center', fontSize: '0.82rem' }}>
                          {formatPercent(m?.participacion)} ({m?.participantes || 0}/{m?.totalAlumnos || 0})
                        </td>
                      );
                    })}
                  </tr>
                  {closedQuestions.map((q) => (
                    <tr key={q.id}>
                      <td style={{ padding: '0.4rem 0.5rem', fontSize: '0.84rem' }}>{q.shortLabel}</td>
                      <td style={{ padding: '0.4rem 0.5rem', textAlign: 'center', fontWeight: '700' }}>
                        {formatScore(
                          analytics.finalView.metricsByImp[drilldownCol.imparticionId]?.itemScores?.[q.id]
                        )}
                      </td>
                      {analytics.orderedCampaigns.map((c) => {
                        const val =
                          analytics.campaignViews[c.id]?.metricsByImp[drilldownCol.imparticionId]
                            ?.itemScores?.[q.id];
                        return (
                          <td key={c.id} style={{ padding: '0.4rem 0.5rem', textAlign: 'center', fontSize: '0.84rem' }}>
                            {formatScore(val)}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Modal>

      {/* ================= MODAL: INFORME CONDENSADO PARA GOOGLE DOCS ================= */}
      <Modal
        isOpen={reportModal.isOpen}
        onClose={() => setReportModal((prev) => ({ ...prev, isOpen: false }))}
        title={`Informe condensado — ${currentMatrixTitle}`}
        maxWidth="1120px"
        footer={
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%', gap: '0.75rem', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
              Recomendado para Google Docs: copia como imagen (1 página apaisada exacta) o como tabla editable.
            </span>
            <div style={{ display: 'flex', gap: '0.55rem', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn-secondary"
                onClick={handlePrintReport}
                style={{ gap: '6px' }}
              >
                <Printer size={15} />
                PDF
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={handleCopyReportForDocs}
                style={{ gap: '6px' }}
              >
                {reportModal.copiedKind === 'table' ? <Check size={15} /> : <Copy size={15} />}
                {reportModal.copiedKind === 'table' ? '¡Tabla copiada!' : 'Copiar tabla'}
              </button>
              <button
                type="button"
                className="btn-primary"
                onClick={handleCopyReportImageForDocs}
                style={{ gap: '6px' }}
              >
                {reportModal.copiedKind === 'image' ? <Check size={15} /> : <Image size={15} />}
                {reportModal.copiedKind === 'image' ? '¡Imagen copiada!' : 'Copiar imagen para Docs'}
              </button>
            </div>
          </div>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
            <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
              {[
                { id: 'blocks', label: 'Condensado (bloques)' },
                { id: 'items', label: 'Completo (13 ítems)' },
                { id: 'groups', label: 'Ultra-compacto (grupos)' }
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setReportModal((prev) => ({ ...prev, mode: opt.id, copiedKind: null }))}
                  style={{
                    ...styles.evalPill,
                    ...(reportModal.mode === opt.id ? styles.evalPillActive : {})
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.82rem', color: 'var(--text-secondary)', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={reportModal.onlyWithData}
                onChange={(e) =>
                  setReportModal((prev) => ({ ...prev, onlyWithData: e.target.checked, copiedKind: null }))
                }
              />
              Solo módulos con respuestas
            </label>
          </div>

          <div
            style={{
              background: '#ffffff',
              color: '#0f172a',
              borderRadius: '10px',
              padding: '1rem 1.15rem',
              border: '1px solid rgba(148, 163, 184, 0.35)',
              overflowX: 'auto',
              boxShadow: '0 4px 18px rgba(0, 0, 0, 0.25)'
            }}
            dangerouslySetInnerHTML={{ __html: reportContent.html }}
          />
        </div>
      </Modal>

      {/* ================= MODAL: CONFIRMAR ACCIÓN DE CONVOCATORIA ================= */}
      <Modal
        isOpen={campaignActionModal.isOpen}
        onClose={() => setCampaignActionModal({ isOpen: false, type: null, campaign: null })}
        title={
          campaignActionModal.type === 'close'
            ? 'Cerrar y Purgar Convocatoria'
            : 'Eliminar Convocatoria'
        }
        footer={
          <div style={{ display: 'flex', gap: '0.75rem', width: '100%' }}>
            <button
              type="button"
              className="btn-secondary"
              style={{ flex: 1 }}
              onClick={() => setCampaignActionModal({ isOpen: false, type: null, campaign: null })}
            >
              Cancelar
            </button>
            <button
              type="button"
              className="btn-primary"
              style={{
                flex: 1,
                background:
                  campaignActionModal.type === 'delete'
                    ? '#ef4444'
                    : campaignActionModal.type === 'close'
                    ? '#f59e0b'
                    : undefined
              }}
              disabled={isProcessing}
              onClick={executeCampaignAction}
            >
              {isProcessing ? 'Procesando...' : 'Confirmar'}
            </button>
          </div>
        }
      >
        {campaignActionModal.type === 'close' && (
          <p style={{ lineHeight: '1.5' }}>
            Al cerrar <strong>{campaignActionModal.campaign?.titulo}</strong>, se cerrarán todas sus encuestas y el servidor <strong>eliminará definitivamente todas las claves secretas (sales) y listas blancas de hashes</strong>, dejando únicamente las respuestas 100 % anónimas.
          </p>
        )}
        {campaignActionModal.type === 'delete' && (
          <p style={{ color: '#fca5a5', lineHeight: '1.5' }}>
            ¿Seguro que deseas eliminar permanentemente <strong>{campaignActionModal.campaign?.titulo}</strong> junto con todas sus respuestas, comentarios, claves y hashes? Esta acción no se puede deshacer.
          </p>
        )}
      </Modal>

      <PrivacyCryptoFooter />

      <SurveyManageModal
        isOpen={manageModal.isOpen}
        onClose={() => setManageModal({ isOpen: false, instance: null, initialMode: null })}
        instance={manageModal.instance}
        initialMode={manageModal.initialMode}
        staffEmailsSet={staffEmailsSet}
        onUpdated={loadDepartmentSurveyData}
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
        scaleMin={activeTemplate.scaleMin ?? 1}
        scaleMax={activeTemplate.scaleMax ?? 6}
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
    gap: '0.85rem',
    marginBottom: '1.15rem'
  },
  title: {
    fontSize: '1.85rem',
    fontWeight: '800',
    background: 'linear-gradient(135deg, #fff 0%, #6ee7b7 100%)',
    WebkitBackgroundClip: 'text',
    WebkitTextFillColor: 'transparent',
    marginBottom: '0.15rem',
    lineHeight: '1.15'
  },
  subtitle: {
    color: 'var(--text-secondary)',
    fontSize: '0.86rem'
  },
  headerToolbar: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.5rem',
    flexWrap: 'nowrap'
  },
  yearSelect: {
    height: '36px',
    padding: '0 2.1rem 0 0.75rem',
    minWidth: '122px',
    width: 'auto',
    fontSize: '0.84rem',
    borderRadius: '9px'
  },
  toolbarIconBtn: {
    width: '36px',
    height: '36px',
    minWidth: '36px',
    minHeight: '36px',
    borderRadius: '9px',
    background: 'rgba(255,255,255,0.04)',
    border: '1px solid var(--border-color)',
    color: 'var(--text-primary)'
  },
  publishBtn: {
    height: '36px',
    padding: '0 0.95rem',
    fontSize: '0.84rem',
    fontWeight: '600',
    gap: '5px',
    borderRadius: '9px',
    whiteSpace: 'nowrap'
  },
  cardActionIcon: {
    width: '34px',
    height: '34px',
    minWidth: '34px',
    minHeight: '34px',
    borderRadius: '9px',
    border: '1px solid rgba(255,255,255,0.08)'
  },
  formLabel: {
    display: 'block',
    fontSize: '0.84rem',
    fontWeight: '600',
    color: 'var(--text-secondary)',
    marginBottom: '0.35rem'
  },
  tabsWrapper: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: '0.65rem',
    marginBottom: '1.15rem',
    overflowX: 'auto',
    paddingBottom: '2px'
  },
  tabsBar: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    padding: '4px',
    borderRadius: '12px',
    background: 'rgba(255,255,255,0.03)',
    border: '1px solid var(--border-color)'
  },
  tabBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    padding: '0.45rem 0.85rem',
    borderRadius: '8px',
    background: 'transparent',
    border: '1px solid transparent',
    color: 'var(--text-secondary)',
    cursor: 'pointer',
    fontWeight: '600',
    fontSize: '0.82rem',
    fontFamily: 'inherit',
    whiteSpace: 'nowrap',
    transition: 'all 0.18s ease'
  },
  tabBtnActive: {
    background: 'rgba(16, 185, 129, 0.18)',
    border: '1px solid rgba(16, 185, 129, 0.45)',
    color: '#fff'
  },
  evalPill: {
    padding: '0.45rem 0.9rem',
    borderRadius: '8px',
    background: 'rgba(255,255,255,0.04)',
    border: '1px solid var(--border-color)',
    color: 'var(--text-secondary)',
    cursor: 'pointer',
    fontWeight: '600',
    fontSize: '0.82rem',
    fontFamily: 'inherit'
  },
  evalPillActive: {
    background: 'rgba(16, 185, 129, 0.2)',
    border: '1px solid #10b981',
    color: '#fff'
  },
  topScrollWrapper: {
    overflowX: 'auto',
    overflowY: 'hidden',
    marginBottom: '6px'
  },
  matrixScrollWrapper: {
    overflowX: 'auto',
    overflowY: 'auto',
    maxHeight: '68vh',
    borderRadius: '12px',
    border: '1px solid var(--border-color)'
  },
  matrixTable: {
    borderCollapse: 'separate',
    borderSpacing: 0,
    width: 'max-content',
    minWidth: '100%',
    fontSize: '0.78rem'
  },
  stickyCorner: {
    position: 'sticky',
    left: 0,
    top: 0,
    zIndex: 25,
    boxSizing: 'border-box',
    textAlign: 'center',
    padding: '0.35rem 0.6rem',
    borderBottom: '1px solid rgba(255,255,255,0.1)',
    borderRight: '2px solid rgba(255,255,255,0.15)',
    width: '176px',
    minWidth: '176px',
    maxWidth: '176px'
  },
  matrixGroupTh: {
    position: 'sticky',
    top: 0,
    zIndex: 15,
    height: '32px',
    boxSizing: 'border-box',
    padding: '0.35rem 0.5rem',
    textAlign: 'center',
    fontWeight: '800',
    fontSize: '0.78rem',
    borderBottom: '1px solid rgba(255,255,255,0.12)',
    whiteSpace: 'nowrap'
  },
  matrixModTh: {
    position: 'sticky',
    top: '32px',
    zIndex: 15,
    height: '34px',
    boxSizing: 'border-box',
    padding: '0.35rem 0.35rem',
    textAlign: 'center',
    background: '#13172a',
    color: '#f8fafc',
    fontWeight: '800',
    fontSize: '0.74rem',
    borderBottom: '1px solid rgba(255,255,255,0.12)',
    minWidth: '52px',
    whiteSpace: 'nowrap'
  },
  stickyLabel: {
    position: 'sticky',
    left: 0,
    zIndex: 12,
    boxSizing: 'border-box',
    width: '176px',
    minWidth: '176px',
    maxWidth: '176px',
    padding: '0.38rem 0.65rem',
    textAlign: 'right',
    borderBottom: '1px solid rgba(255,255,255,0.06)',
    borderRight: '2px solid rgba(255,255,255,0.15)',
    whiteSpace: 'nowrap'
  },
  stickySectionCol: {
    position: 'sticky',
    left: 0,
    zIndex: 12,
    boxSizing: 'border-box',
    width: '64px',
    minWidth: '64px',
    maxWidth: '64px',
    padding: '0.35rem 0.3rem',
    borderBottom: '1px solid rgba(255,255,255,0.08)',
    borderRight: '1px solid rgba(255,255,255,0.08)',
    whiteSpace: 'nowrap'
  },
  stickyItemCol: {
    position: 'sticky',
    left: '64px',
    zIndex: 12,
    boxSizing: 'border-box',
    width: '112px',
    minWidth: '112px',
    maxWidth: '112px',
    padding: '0.35rem 0.5rem',
    borderBottom: '1px solid rgba(255,255,255,0.06)',
    borderRight: '2px solid rgba(255,255,255,0.15)',
    whiteSpace: 'nowrap'
  },
  matrixCell: {
    padding: '0.35rem 0.3rem',
    textAlign: 'center',
    borderBottom: '1px solid rgba(255,255,255,0.05)',
    borderRight: '1px solid rgba(255,255,255,0.04)',
    whiteSpace: 'nowrap',
    fontVariantNumeric: 'tabular-nums'
  },
  matrixSummaryCell: {
    padding: '0.45rem 0.5rem',
    textAlign: 'center',
    fontWeight: '800',
    fontSize: '0.82rem',
    background: 'rgba(255,255,255,0.03)',
    borderBottom: '1px solid rgba(255,255,255,0.08)'
  },
  presetChip: {
    padding: '0.2rem 0.55rem',
    borderRadius: '6px',
    background: 'rgba(255,255,255,0.05)',
    border: '1px solid var(--border-color)',
    color: 'var(--text-secondary)',
    cursor: 'pointer',
    fontSize: '0.74rem',
    fontFamily: 'inherit'
  },
  linkBtn: {
    background: 'none',
    border: 'none',
    color: 'var(--accent-primary)',
    cursor: 'pointer',
    fontSize: '0.8rem',
    fontWeight: '600',
    padding: 0,
    fontFamily: 'inherit'
  }
};
