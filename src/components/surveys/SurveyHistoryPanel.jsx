import { useState, useMemo } from 'react';
import {
  TrendingUp,
  Users,
  BookOpen,
  Link2,
  CheckCircle2,
  Clock,
  AlertCircle,
  Search,
  ChevronRight,
  Cloud,
  Lock
} from 'lucide-react';
import { db } from '../../config/firebase';
import { doc, writeBatch, serverTimestamp } from 'firebase/firestore';
import Modal from '../common/Modal';
import { TeacherPrivacyButton } from './TeacherPrivacyModal';
import { formatScore, formatDelta, formatPercent, getScoreHeatmapStyle } from '../../utils/surveyMetrics';
import { buildHistoricalAnalytics } from '../../utils/surveyHistoryUtils';
import { normalizePersonName } from '../../utils/nameUtils';

const CYCLE_COLORS = {
  DAM: '#fb923c',
  DAW: '#60a5fa',
  SMR: '#34d399',
  IFC: '#facc15'
};

const PARALLEL_GROUP_COLORS = ['#38bdf8', '#c084fc', '#fb923c', '#f472b6', '#a3e635'];

const shortYearLabel = (curso = '') => {
  const m = String(curso).match(/^(\d{4})-(\d{4})$/);
  if (!m) return curso;
  return `${m[1].slice(2)}-${m[2].slice(2)}`;
};

/**
 * Gráfico de líneas SVG ligero, sin dependencias externas, adaptado a tema oscuro.
 */
export function HistoryLineChart({
  years = [],
  series = [],
  height = 230,
  minY = 4,
  maxY = 10
}) {
  if (!years.length || !series.some((s) => s.points?.some((p) => p.value !== null && p.value !== undefined))) {
    return (
      <div
        style={{
          height: `${height}px`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'var(--text-secondary)',
          fontSize: '0.84rem',
          background: 'rgba(15, 23, 42, 0.45)',
          borderRadius: '12px',
          border: '1px solid rgba(255,255,255,0.06)'
        }}
      >
        {years.length > 0 && series.length === 0
          ? 'Selecciona al menos una serie para mostrar en la gráfica.'
          : 'Sin suficientes puntos numéricos para trazar la curva.'}
      </div>
    );
  }

  const width = Math.max(620, years.length * 64);
  const padL = 42;
  const padR = 24;
  const padT = 22;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const getX = (idx) => {
    if (years.length === 1) return padL + plotW / 2;
    return padL + (idx / (years.length - 1)) * plotW;
  };
  const getY = (val) => {
    const clamped = Math.min(maxY, Math.max(minY, val));
    return padT + plotH - ((clamped - minY) / (maxY - minY)) * plotH;
  };

  const gridTicks = [4, 5, 6, 7, 8, 9, 10].filter((t) => t >= minY && t <= maxY);

  return (
    <div style={{ width: '100%', overflowX: 'auto' }}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        style={{ width: '100%', minWidth: '520px', height: 'auto', display: 'block' }}
      >
        {/* Líneas guía horizontales */}
        {gridTicks.map((tick) => {
          const y = getY(tick);
          return (
            <g key={tick}>
              <line
                x1={padL}
                y1={y}
                x2={width - padR}
                y2={y}
                stroke={tick === 5 ? 'rgba(245, 158, 11, 0.28)' : 'rgba(255, 255, 255, 0.07)'}
                strokeDasharray={tick === 5 ? '4 4' : undefined}
                strokeWidth="1"
              />
              <text
                x={padL - 8}
                y={y + 3.5}
                textAnchor="end"
                fill="rgba(148, 163, 184, 0.75)"
                fontSize="10"
              >
                {tick}
              </text>
            </g>
          );
        })}

        {/* Etiquetas eje X */}
        {years.map((yr, idx) => (
          <text
            key={yr}
            x={getX(idx)}
            y={height - 10}
            textAnchor="middle"
            fill="rgba(203, 213, 225, 0.85)"
            fontSize="10.5"
            fontWeight="600"
          >
            {shortYearLabel(yr)}
          </text>
        ))}

        {/* Series */}
        {series.map((s) => {
          const validPts = [];
          s.points.forEach((pt, idx) => {
            if (pt.value !== null && pt.value !== undefined && !Number.isNaN(pt.value)) {
              validPts.push({ ...pt, idx, x: getX(idx), y: getY(pt.value) });
            }
          });
          if (validPts.length === 0) return null;

          // Segmentos continuos (o puente discontinuo si falta un año intermedio)
          const pathD = validPts
            .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
            .join(' ');

          return (
            <g key={s.id}>
              <path
                d={pathD}
                fill="none"
                stroke={s.color}
                strokeWidth={s.strokeWidth || 2.5}
                strokeDasharray={s.dashed ? '6 4' : undefined}
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity={s.opacity ?? 1}
              />
              {validPts.map((p) => (
                <g key={`${s.id}_${p.idx}`}>
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={s.pointRadius || 4.2}
                    fill={p.isLive ? '#fbbf24' : s.color}
                    stroke="#0f172a"
                    strokeWidth="1.5"
                  >
                    <title>
                      {`${s.label} (${years[p.idx]}${p.isLive ? ' · en curso' : ''}): ${formatScore(p.value, 2)}`}
                    </title>
                  </circle>
                  {s.showValues && (
                    <text
                      x={p.x}
                      y={p.y - 9}
                      textAnchor="middle"
                      fill={s.color}
                      fontSize="10"
                      fontWeight="800"
                    >
                      {formatScore(p.value, 1)}
                    </text>
                  )}
                </g>
              ))}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export default function SurveyHistoryPanel({
  historicalRecords = [],
  sharedTeacherRecords = null,
  teacherVisibilityByUid = null,
  privacySummary = null,
  historyStorageSource = null,
  onMigrateToCloudEduca = null,
  liveYearLabel = '',
  liveAnalytics = null,
  usersList = [],
  template,
  adjustParticipation = false,
  departmentName = '',
  onLinkedUpdated,
  showToast
}) {
  const [subTab, setSubTab] = useState('departamento'); // 'departamento' | 'profesores' | 'modulos'
  const [showDptoSeries, setShowDptoSeries] = useState(true);
  const [visibleCycles, setVisibleCycles] = useState({ DAM: true, DAW: true, SMR: true, IFC: false });
  const [migrateModal, setMigrateModal] = useState({
    isOpen: false,
    purgeFirestore: false,
    running: false
  });

  const resolvedDeptName = useMemo(() => {
    if (departmentName?.trim()) return departmentName.trim();
    const uniqueDepts = Array.from(
      new Set(
        (historicalRecords || [])
          .map((r) => (r.departamento || '').trim())
          .filter(Boolean)
      )
    );
    return uniqueDepts.length === 1 ? uniqueDepts[0] : '';
  }, [departmentName, historicalRecords]);

  const dptoTooltip = resolvedDeptName
    ? `Departamento de ${resolvedDeptName}`
    : 'Media del Departamento';

  // Filtros Profesores
  const [teacherSearch, setTeacherSearch] = useState('');
  const [teacherFilter, setTeacherFilter] = useState('all'); // 'all' | 'active' | 'unlinked'
  const [teacherSort, setTeacherSort] = useState({ key: 'nombre', dir: 'asc' });
  const [selectedTeacherKey, setSelectedTeacherKey] = useState(null);

  // Filtros Módulos
  const [moduleCycleFilter, setModuleCycleFilter] = useState('ALL');
  const [moduleSearch, setModuleSearch] = useState('');
  const [moduleViewMode, setModuleViewMode] = useState('grouped'); // 'grouped' | 'byGroup'
  const [selectedModuleKey, setSelectedModuleKey] = useState(null);

  // Modal de vinculación en 1 clic
  const [linkModal, setLinkModal] = useState({
    isOpen: false,
    teacher: null,
    selectedUid: '',
    customEmail: '',
    customName: '',
    saving: false
  });

  const usersByUid = useMemo(() => {
    const map = {};
    usersList.forEach((u) => {
      map[u.id] = u;
    });
    return map;
  }, [usersList]);

  const usersByEmail = useMemo(() => {
    const map = {};
    usersList.forEach((u) => {
      if (u.email) map[u.email.trim().toLowerCase()] = u;
    });
    return map;
  }, [usersList]);

  const hist = useMemo(
    () =>
      buildHistoricalAnalytics({
        historicalRecords,
        sharedTeacherRecords,
        teacherVisibilityByUid,
        liveYearLabel,
        liveAnalytics,
        usersByUid,
        usersByEmail,
        template,
        adjustParticipation
      }),
    [
      historicalRecords,
      sharedTeacherRecords,
      teacherVisibilityByUid,
      liveYearLabel,
      liveAnalytics,
      usersByUid,
      usersByEmail,
      template,
      adjustParticipation
    ]
  );

  const handleConfirmMigrate = async () => {
    if (!onMigrateToCloudEduca) return;
    setMigrateModal((p) => ({ ...p, running: true }));
    try {
      const res = await onMigrateToCloudEduca({
        purgeFirestoreAfterBackup: migrateModal.purgeFirestore
      });
      setMigrateModal({ isOpen: false, purgeFirestore: false, running: false });
      showToast?.(
        res?.firestoreDocsPurged > 0
          ? `Histórico custodiado en Cloud EducaMadrid (${res.totalInCloudEduca} reg.) y purgado de Firestore (${res.firestoreDocsPurged}).`
          : `Histórico copiado y cifrado en Cloud EducaMadrid (${res?.totalInCloudEduca || 0} registros).`
      );
    } catch (err) {
      showToast?.(err?.message || 'No se pudo migrar el histórico a Cloud EducaMadrid.', 'error');
      setMigrateModal((p) => ({ ...p, running: false }));
    }
  };

  // --- Lógica Profesores ---
  const filteredTeachers = useMemo(() => {
    const q = teacherSearch.trim().toLowerCase();
    const list = hist.teacherTimeline.filter((t) => {
      if (teacherFilter === 'active' && !t.isLinkedToActiveUser) return false;
      if (teacherFilter === 'unlinked' && t.isLinkedToActiveUser) return false;
      if (q) {
        const hay = `${t.profesorNombre || ''} ${t.profesorEmail || ''} ${t.profesorSiglas || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const mult = teacherSort.dir === 'asc' ? 1 : -1;
    list.sort((a, b) => {
      if (teacherSort.key === 'nombre') {
        return (a.profesorNombre || '').localeCompare(b.profesorNombre || '', 'es', { sensitivity: 'base' }) * mult;
      }
      if (teacherSort.key === 'yearsCount') {
        return (a.yearsCount - b.yearsCount) * mult;
      }
      if (teacherSort.key === 'overallNotaPr') {
        const va = a.overallNotaPr ?? -1;
        const vb = b.overallNotaPr ?? -1;
        return (va - vb) * mult;
      }
      if (teacherSort.key === 'trend') {
        const va = a.trend ?? -99;
        const vb = b.trend ?? -99;
        return (va - vb) * mult;
      }
      return 0;
    });
    return list;
  }, [hist.teacherTimeline, teacherSearch, teacherFilter, teacherSort]);

  const selectedTeacher = useMemo(
    () =>
      hist.teacherTimeline.find((t) => t.key === selectedTeacherKey) ||
      filteredTeachers[0] ||
      null,
    [hist.teacherTimeline, filteredTeachers, selectedTeacherKey]
  );

  // --- Lógica Módulos ---
  const activeModuleSource = useMemo(
    () => (moduleViewMode === 'byGroup' ? hist.moduleGroupTimeline || [] : hist.moduleTimeline || []),
    [moduleViewMode, hist.moduleGroupTimeline, hist.moduleTimeline]
  );

  const filteredModules = useMemo(() => {
    const q = moduleSearch.trim().toLowerCase();
    return activeModuleSource.filter((m) => {
      if (moduleCycleFilter !== 'ALL' && m.ciclo !== moduleCycleFilter) return false;
      if (q && !`${m.cursoKey} ${m.sigla}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [activeModuleSource, moduleCycleFilter, moduleSearch]);

  const selectedModule = useMemo(
    () =>
      activeModuleSource.find((m) => m.key === selectedModuleKey) ||
      filteredModules[0] ||
      null,
    [activeModuleSource, filteredModules, selectedModuleKey]
  );

  const toggleTeacherSort = (key) => {
    setTeacherSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
        : { key, dir: key === 'nombre' ? 'asc' : 'desc' }
    );
  };

  // --- Vincular profesor histórico en 1 clic ---
  const openLinkModal = (teacher) => {
    // Sugerir usuario activo con nombre parecido si existe
    const normTarget = normalizePersonName(teacher.profesorNombre || '').toLowerCase();
    const suggested = usersList.find((u) => {
      const full = normalizePersonName(`${u.nombre || ''} ${u.apellidos || ''}`).toLowerCase();
      return full === normTarget || (normTarget && full.includes(normTarget.split(' ')[0]));
    });

    setLinkModal({
      isOpen: true,
      teacher,
      selectedUid: suggested?.id || '',
      customEmail: teacher.profesorEmail || '',
      customName: teacher.profesorNombre || '',
      saving: false
    });
  };

  const handleSaveLink = async () => {
    const { teacher, selectedUid, customEmail, customName } = linkModal;
    if (!teacher || !teacher.historicalDocIds?.length) return;

    const pickedUser = selectedUid ? usersByUid[selectedUid] : null;
    const finalEmail = (pickedUser?.email || customEmail || '').trim().toLowerCase();
    if (!finalEmail || !finalEmail.endsWith('@educa.madrid.org')) {
      showToast?.('Introduce un correo oficial @educa.madrid.org o selecciona un usuario de EduTrack.', 'error');
      return;
    }
    const finalUid = pickedUser?.id || usersByEmail[finalEmail]?.id || null;
    const finalName = pickedUser
      ? normalizePersonName(`${pickedUser.nombre || ''} ${pickedUser.apellidos || ''}`.trim())
      : normalizePersonName(customName || teacher.profesorNombre || '');

    setLinkModal((p) => ({ ...p, saving: true }));
    try {
      const docIds = teacher.historicalDocIds;
      for (let i = 0; i < docIds.length; i += 400) {
        const batch = writeBatch(db);
        docIds.slice(i, i + 400).forEach((id) => {
          batch.update(doc(db, 'encuesta_historicos', id), {
            profesorEmail: finalEmail,
            profesorUid: finalUid,
            profesorNombre: finalName,
            updatedAt: serverTimestamp()
          });
        });
        await batch.commit();
      }

      setLinkModal({ isOpen: false, teacher: null, selectedUid: '', customEmail: '', customName: '', saving: false });
      showToast?.(`Vinculados ${docIds.length} registros históricos a ${finalName} (${finalEmail}).`);
      await onLinkedUpdated?.();
    } catch (err) {
      showToast?.(err.message || 'No se pudo guardar la vinculación.', 'error');
      setLinkModal((p) => ({ ...p, saving: false }));
    }
  };

  if (hist.years.length === 0) {
    return (
      <div className="glass-panel" style={{ padding: '2.5rem', textAlign: 'center', borderRadius: '18px' }}>
        <TrendingUp size={42} style={{ opacity: 0.35, marginBottom: '0.65rem' }} />
        <h2 style={{ marginBottom: '0.4rem' }}>Sin datos históricos cargados</h2>
        <p style={{ fontSize: '0.88rem', color: 'var(--text-secondary)' }}>
          Cuando se importen registros en <code>encuesta_historicos</code> o haya respuestas en el curso actual, verás aquí la evolución por curso, profesor y módulo.
        </p>
      </div>
    );
  }

  const courseRows = ['DAM1', 'DAM2', 'DAW1', 'DAW2', 'SMR1', 'SMR2', 'IFC1', 'IFC2'];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      {/* Cabecera y sub-navegación */}
      <div
        className="glass-panel"
        style={{
          padding: '0.9rem 1.2rem',
          borderRadius: '14px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '0.75rem'
        }}
      >
        <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
          {[
            { id: 'departamento', label: 'Departamento y Ciclos', icon: TrendingUp },
            { id: 'profesores', label: `Por Profesor (${hist.teacherTimeline.length})`, icon: Users },
            { id: 'modulos', label: `Por Módulo (${hist.moduleTimeline.length})`, icon: BookOpen }
          ].map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '0.42rem 0.85rem',
                  borderRadius: '8px',
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                  fontSize: '0.8rem',
                  fontWeight: '700',
                  border: `1px solid ${active ? 'rgba(16, 185, 129, 0.5)' : 'var(--border-color)'}`,
                  background: active ? 'rgba(16, 185, 129, 0.18)' : 'rgba(255,255,255,0.03)',
                  color: active ? '#6ee7b7' : 'var(--text-secondary)'
                }}
              >
                <Icon size={14} />
                {tab.label}
              </button>
            );
          })}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
          <span className="badge">{hist.years.length} cursos ({shortYearLabel(hist.years[0])} → {shortYearLabel(hist.years[hist.years.length - 1])})</span>
          <span className="badge">{hist.totalRecords} registros</span>
          {historyStorageSource === 'cloud_educamadrid' && (
            <span className="badge" style={{ color: '#38bdf8', borderColor: 'rgba(56, 189, 248, 0.35)' }} title="El histórico nominal se custodia cifrado con AES-256-GCM en Cloud EducaMadrid">
              <Cloud size={11} /> Cloud EducaMadrid
            </span>
          )}
          {historyStorageSource === 'firestore_legacy' && onMigrateToCloudEduca && (
            <button
              type="button"
              onClick={() => setMigrateModal({ isOpen: true, purgeFirestore: false, running: false })}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '0.24rem 0.62rem',
                borderRadius: '8px',
                border: '1px solid rgba(56, 189, 248, 0.4)',
                background: 'rgba(56, 189, 248, 0.14)',
                color: '#7dd3fc',
                fontSize: '0.73rem',
                fontWeight: '700',
                cursor: 'pointer',
                fontFamily: 'inherit'
              }}
              title="Cifrar y mover el histórico nominal a Cloud EducaMadrid (AES-256-GCM)"
            >
              <Cloud size={13} />
              Custodiar en Cloud EducaMadrid
            </button>
          )}
          {adjustParticipation && (
            <span className="badge" style={{ color: '#6ee7b7', borderColor: 'rgba(16, 185, 129, 0.35)' }}>
              Ajuste Part. aplicado
            </span>
          )}
          <TeacherPrivacyButton compact storageSource={historyStorageSource} />
        </div>
      </div>

      {/* ================= SUB-TAB 1: DEPARTAMENTO Y CICLOS ================= */}
      {subTab === 'departamento' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <div className="glass-panel" style={{ padding: '1.25rem', borderRadius: '16px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.6rem', marginBottom: '0.85rem' }}>
              <div>
                <h2 style={{ fontSize: '1.15rem', fontWeight: '800' }}>
                  Evolución Histórica del Departamento (Nota Global 0–10)
                </h2>
                <p style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                  Comparativa curso a curso desde 2015–2016 hasta la actualidad (punto amarillo = curso en vivo).
                </p>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  title={dptoTooltip}
                  aria-pressed={showDptoSeries}
                  onClick={() => setShowDptoSeries((v) => !v)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.35rem',
                    padding: '0.24rem 0.65rem',
                    borderRadius: '7px',
                    fontSize: '0.74rem',
                    fontWeight: '800',
                    letterSpacing: '0.03em',
                    cursor: 'pointer',
                    fontFamily: 'inherit',
                    border: showDptoSeries
                      ? '1.5px solid rgba(248, 250, 252, 0.85)'
                      : '1.5px dashed rgba(248, 250, 252, 0.22)',
                    background: showDptoSeries ? 'rgba(248, 250, 252, 0.14)' : 'rgba(255,255,255,0.02)',
                    color: showDptoSeries ? '#f8fafc' : 'var(--text-secondary)',
                    boxShadow: showDptoSeries ? '0 0 10px rgba(248, 250, 252, 0.12)' : 'none',
                    transition: 'all 0.15s ease'
                  }}
                >
                  <span
                    style={{
                      width: '7px',
                      height: '7px',
                      borderRadius: '50%',
                      background: showDptoSeries ? '#f8fafc' : 'rgba(148, 163, 184, 0.45)',
                      display: 'inline-block',
                      flexShrink: 0
                    }}
                  />
                  DPTO
                </button>
                <span
                  aria-hidden="true"
                  style={{
                    width: '1px',
                    height: '18px',
                    background: 'rgba(255, 255, 255, 0.14)',
                    margin: '0 0.35rem'
                  }}
                />
                {Object.entries(CYCLE_COLORS).map(([ciclo, color]) => {
                  const active = !!visibleCycles[ciclo];
                  return (
                    <button
                      key={ciclo}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setVisibleCycles((p) => ({ ...p, [ciclo]: !p[ciclo] }))}
                      style={{
                        padding: '0.22rem 0.58rem',
                        borderRadius: '7px',
                        fontSize: '0.74rem',
                        fontWeight: '700',
                        cursor: 'pointer',
                        fontFamily: 'inherit',
                        border: `1px solid ${active ? color : 'rgba(255,255,255,0.1)'}`,
                        background: active ? `${color}22` : 'rgba(255,255,255,0.02)',
                        color: active ? color : 'var(--text-secondary)'
                      }}
                    >
                      {ciclo}
                    </button>
                  );
                })}
              </div>
            </div>

            <HistoryLineChart
              years={hist.years}
              series={[
                ...(showDptoSeries
                  ? [
                      {
                        id: 'dpto',
                        label: resolvedDeptName ? `Departamento de ${resolvedDeptName}` : 'Media Dpto.',
                        color: '#f8fafc',
                        strokeWidth: 3.2,
                        pointRadius: 5,
                        showValues: true,
                        points: hist.departmentTimeline.map((d) => ({ value: d.mediaGlobal, isLive: d.isLive }))
                      }
                    ]
                  : []),
                ...Object.entries(CYCLE_COLORS)
                  .filter(([c]) => visibleCycles[c])
                  .map(([ciclo, color]) => ({
                    id: ciclo,
                    label: ciclo,
                    color,
                    strokeWidth: 1.8,
                    pointRadius: 3.2,
                    opacity: 0.82,
                    points: hist.departmentTimeline.map((d) => ({
                      value: d.byCycle?.[ciclo] ?? null,
                      isLive: d.isLive
                    }))
                  }))
              ]}
            />
          </div>

          <div className="glass-panel" style={{ padding: '1.25rem', borderRadius: '16px' }}>
            <h3 style={{ fontSize: '1.05rem', fontWeight: '800', marginBottom: '0.75rem' }}>
              Cuadro Comparativo por Curso y Ciclo
            </h3>
            <div className="table-scroll-wrapper">
              <table className="data-table" style={{ fontSize: '0.8rem' }}>
                <thead>
                  <tr>
                    <th style={{ padding: '0.55rem 0.7rem', minWidth: '125px' }}>Nivel / Media</th>
                    {hist.departmentTimeline.map((d) => (
                      <th
                        key={d.curso}
                        style={{
                          padding: '0.55rem 0.5rem',
                          textAlign: 'center',
                          whiteSpace: 'nowrap',
                          color: d.isLive ? '#fbbf24' : undefined
                        }}
                        title={`${d.curso}${d.isLive ? ' (En curso)' : ''} · ${d.modulesCount} módulos`}
                      >
                        {shortYearLabel(d.curso)}{d.isLive ? ' *' : ''}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr style={{ fontWeight: '800', background: 'rgba(255,255,255,0.03)' }}>
                    <td style={{ padding: '0.55rem 0.7rem' }}>Media Dpto.</td>
                    {hist.departmentTimeline.map((d) => {
                      const heat = getScoreHeatmapStyle(d.mediaGlobal);
                      return (
                        <td
                          key={d.curso}
                          style={{
                            padding: '0.5rem 0.45rem',
                            textAlign: 'center',
                            background: heat.background,
                            color: heat.color,
                            fontWeight: '800'
                          }}
                        >
                          {formatScore(d.mediaGlobal, 1)}
                        </td>
                      );
                    })}
                  </tr>
                  <tr>
                    <td style={{ padding: '0.5rem 0.7rem', color: '#a5b4fc', fontWeight: '700' }}>Nota PR Dpto.</td>
                    {hist.departmentTimeline.map((d) => {
                      const heat = getScoreHeatmapStyle(d.mediaPr);
                      return (
                        <td
                          key={d.curso}
                          style={{
                            padding: '0.48rem 0.45rem',
                            textAlign: 'center',
                            background: heat.background,
                            color: heat.color,
                            fontWeight: '700'
                          }}
                        >
                          {formatScore(d.mediaPr, 1)}
                        </td>
                      );
                    })}
                  </tr>
                  <tr>
                    <td style={{ padding: '0.48rem 0.7rem', color: 'var(--text-secondary)' }}>Participación</td>
                    {hist.departmentTimeline.map((d) => (
                      <td key={d.curso} style={{ padding: '0.48rem 0.45rem', textAlign: 'center', fontSize: '0.75rem', color: '#cbd5e1' }}>
                        {formatPercent(d.participacion)}
                      </td>
                    ))}
                  </tr>
                  {courseRows.map((ck) => (
                    <tr key={ck}>
                      <td style={{ padding: '0.48rem 0.7rem', fontWeight: '700' }}>{ck}</td>
                      {hist.departmentTimeline.map((d) => {
                        const val = d.byCourse?.[ck] ?? null;
                        const heat = getScoreHeatmapStyle(val);
                        return (
                          <td
                            key={d.curso}
                            style={{
                              padding: '0.48rem 0.45rem',
                              textAlign: 'center',
                              background: heat.background,
                              color: heat.color,
                              fontWeight: '700'
                            }}
                          >
                            {formatScore(val, 1)}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================= SUB-TAB 2: POR PROFESOR ================= */}
      {subTab === 'profesores' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
          <div
            style={{
              padding: '0.75rem 1rem',
              borderRadius: '12px',
              background: 'rgba(16, 185, 129, 0.08)',
              border: '1px solid rgba(16, 185, 129, 0.28)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '0.6rem',
              fontSize: '0.8rem',
              color: '#cbd5e1'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem' }}>
              <Lock size={16} color="#34d399" style={{ flexShrink: 0 }} />
              <span>
                <strong>Privacidad por defecto (RGPD):</strong> aquí solo aparecen los docentes en activo que han autorizado compartir sus medias con tu rol
                {privacySummary ? (
                  <>
                    {' '}({hist.teacherTimeline.length} visibles · {privacySummary.hiddenActiveTeachersCount || 0} en modo «Solo yo» · {privacySummary.anonymizedExTeachersCount || 0} ex-docentes anonimizados en agregados).
                  </>
                ) : (
                  '. Sus valoraciones siguen computando en Departamento, Ciclos y Módulos.'
                )}
              </span>
            </div>
            <TeacherPrivacyButton compact storageSource={historyStorageSource} />
          </div>

          {hist.teacherTimeline.length === 0 ? (
            <div className="glass-panel" style={{ padding: '2.2rem 1.5rem', textAlign: 'center', borderRadius: '16px' }}>
              <Lock size={34} color="#34d399" style={{ opacity: 0.7, marginBottom: '0.5rem' }} />
              <h3 style={{ marginBottom: '0.35rem', fontSize: '1.05rem' }}>
                Ningún docente ha compartido su histórico nominal con este rol todavía
              </h3>
              <p style={{ maxWidth: '560px', margin: '0 auto', fontSize: '0.84rem', color: 'var(--text-secondary)', lineHeight: '1.5' }}>
                Por privacidad desde el diseño (Art. 25 RGPD), el valor por defecto de cada profesor es <strong>«Solo yo»</strong>. Cada docente puede consultar el 100 % de su propio histórico desde <em>Mis Encuestas</em> y habilitar la compartición con Jefatura cuando lo desee. Las evoluciones de <strong>Departamento, Ciclos y Módulos</strong> permanecen completas.
              </p>
            </div>
          ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(320px, 1.05fr) minmax(340px, 1.25fr)', gap: '1rem', alignItems: 'start' }}>
          {/* Lista de profesores */}
          <div className="glass-panel" style={{ padding: '1rem', borderRadius: '16px' }}>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
              <div style={{ position: 'relative', flex: '1 1 180px' }}>
                <Search size={14} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-secondary)' }} />
                <input
                  type="text"
                  value={teacherSearch}
                  onChange={(e) => setTeacherSearch(e.target.value)}
                  placeholder="Buscar profesor o correo..."
                  style={{ width: '100%', paddingLeft: '30px', height: '34px', fontSize: '0.8rem' }}
                />
              </div>
              <select
                value={teacherFilter}
                onChange={(e) => setTeacherFilter(e.target.value)}
                style={{ height: '34px', fontSize: '0.78rem', width: 'auto' }}
              >
                <option value="all">Compartidos ({hist.teacherTimeline.length})</option>
                <option value="active">Activos en EduTrack</option>
              </select>
            </div>

            <div className="table-scroll-wrapper" style={{ maxHeight: '62vh' }}>
              <table className="data-table" style={{ fontSize: '0.8rem' }}>
                <thead>
                  <tr>
                    {[
                      { key: 'nombre', label: 'Profesor', align: 'left' },
                      { key: 'yearsCount', label: 'Cursos', align: 'center' },
                      { key: 'overallNotaPr', label: 'Media PR', align: 'center' },
                      { key: 'trend', label: 'Últ. dif', align: 'center' }
                    ].map((col) => (
                      <th
                        key={col.key}
                        onClick={() => toggleTeacherSort(col.key)}
                        style={{ padding: '0.5rem 0.55rem', textAlign: col.align, cursor: 'pointer', userSelect: 'none', whiteSpace: 'nowrap' }}
                      >
                        {col.label} {teacherSort.key === col.key ? (teacherSort.dir === 'asc' ? '▲' : '▼') : '↕'}
                      </th>
                    ))}
                    <th style={{ padding: '0.5rem 0.45rem', textAlign: 'right' }}>Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredTeachers.map((t) => {
                    const isSel = selectedTeacher?.key === t.key;
                    const heat = getScoreHeatmapStyle(t.overallNotaPr);
                    const tInfo = formatDelta(t.trend);
                    return (
                      <tr
                        key={t.key}
                        onClick={() => setSelectedTeacherKey(t.key)}
                        style={{
                          cursor: 'pointer',
                          background: isSel ? 'rgba(99, 102, 241, 0.14)' : undefined
                        }}
                      >
                        <td style={{ padding: '0.5rem 0.55rem', fontWeight: '700' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                            <ChevronRight size={13} style={{ opacity: isSel ? 1 : 0.3, flexShrink: 0 }} />
                            <span>{t.profesorNombre}</span>
                          </div>
                        </td>
                        <td style={{ padding: '0.5rem 0.45rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
                          {t.yearsCount}
                        </td>
                        <td style={{ padding: '0.5rem 0.45rem', textAlign: 'center' }}>
                          <span style={{ padding: '2px 7px', borderRadius: '6px', fontWeight: '800', background: heat.background, color: heat.color }}>
                            {formatScore(t.overallNotaPr, 2)}
                          </span>
                        </td>
                        <td style={{ padding: '0.5rem 0.45rem', textAlign: 'center', fontSize: '0.74rem', fontWeight: '700' }}>
                          {tInfo ? (
                            <span style={{ color: tInfo.dir === 'up' ? '#34d399' : tInfo.dir === 'down' ? '#f87171' : '#94a3b8' }}>
                              {tInfo.dir === 'up' ? '▲' : tInfo.dir === 'down' ? '▼' : ''} {tInfo.text}
                            </span>
                          ) : '-'}
                        </td>
                        <td
                          style={{ padding: '0.5rem 0.45rem', textAlign: 'right' }}
                          onClick={(e) => e.stopPropagation()}
                        >
                          {t.isLinkedToActiveUser ? (
                            <span className="badge" style={{ fontSize: '0.68rem', color: '#34d399', borderColor: 'rgba(16,185,129,0.35)' }} title={t.profesorEmail || 'Usuario activo'}>
                              <CheckCircle2 size={11} /> Activo
                            </span>
                          ) : t.profesorEmail ? (
                            <button
                              type="button"
                              className="btn-secondary"
                              onClick={() => openLinkModal(t)}
                              style={{ padding: '2px 7px', fontSize: '0.68rem', gap: '4px', color: '#93c5fd', borderColor: 'rgba(59,130,246,0.35)' }}
                              title={`Preregistrado con ${t.profesorEmail}. Pulsa para cambiar o vincular manualmente.`}
                            >
                              <Clock size={11} /> Prereg.
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="btn-secondary"
                              onClick={() => openLinkModal(t)}
                              style={{ padding: '2px 7px', fontSize: '0.68rem', gap: '4px', color: '#fde68a', borderColor: 'rgba(245,158,11,0.4)' }}
                              title="Sin correo asociado. Pulsa para vincular en 1 clic."
                            >
                              <Link2 size={11} /> Vincular
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Ficha evolución del profesor seleccionado */}
          <div className="glass-panel" style={{ padding: '1.15rem', borderRadius: '16px' }}>
            {!selectedTeacher ? (
              <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
                Selecciona un profesor para ver su evolución histórica.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.6rem' }}>
                  <div>
                    <h3 style={{ fontSize: '1.15rem', fontWeight: '800' }}>{selectedTeacher.profesorNombre}</h3>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                      {selectedTeacher.profesorEmail || 'Sin correo @educa.madrid.org asociado'}
                      {' · '}
                      Media PR histórica: <strong style={{ color: '#6ee7b7' }}>{formatScore(selectedTeacher.overallNotaPr, 2)}</strong>
                    </div>
                  </div>
                  {!selectedTeacher.isLinkedToActiveUser && selectedTeacher.historicalDocIds?.length > 0 && (
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => openLinkModal(selectedTeacher)}
                      style={{ padding: '0.35rem 0.7rem', fontSize: '0.76rem', gap: '5px', color: '#93c5fd' }}
                    >
                      <Link2 size={13} />
                      {selectedTeacher.profesorEmail ? 'Cambiar / Vincular cuenta' : 'Vincular cuenta'}
                    </button>
                  )}
                </div>

                <div>
                  <div style={{ display: 'flex', gap: '1rem', fontSize: '0.74rem', marginBottom: '0.4rem', color: 'var(--text-secondary)' }}>
                    <span style={{ color: '#34d399', fontWeight: '700' }}>● Nota PR del profesor</span>
                    <span style={{ color: '#94a3b8' }}>┈ Media PR del departamento</span>
                  </div>
                  <HistoryLineChart
                    years={hist.years}
                    height={200}
                    minY={2}
                    maxY={10}
                    series={[
                      {
                        id: 'dept_pr',
                        label: 'Media PR Dpto.',
                        color: 'rgba(148, 163, 184, 0.55)',
                        dashed: true,
                        strokeWidth: 1.8,
                        pointRadius: 2.5,
                        points: hist.departmentTimeline.map((d) => ({ value: d.mediaPr, isLive: d.isLive }))
                      },
                      {
                        id: 'teacher_pr',
                        label: selectedTeacher.profesorNombre,
                        color: '#34d399',
                        strokeWidth: 2.8,
                        pointRadius: 4.5,
                        showValues: true,
                        points: hist.years.map((yr) => ({
                          value: selectedTeacher.years[yr]?.notaPr ?? null,
                          isLive: !!selectedTeacher.years[yr]?.isLive
                        }))
                      }
                    ]}
                  />
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', maxHeight: '34vh', overflowY: 'auto' }}>
                  {[...hist.years]
                    .reverse()
                    .filter((yr) => selectedTeacher.years[yr])
                    .map((yr) => {
                      const yd = selectedTeacher.years[yr];
                      const heat = getScoreHeatmapStyle(yd.notaPr);
                      return (
                        <div
                          key={yr}
                          style={{
                            padding: '0.55rem 0.75rem',
                            borderRadius: '10px',
                            background: 'rgba(255,255,255,0.025)',
                            border: '1px solid rgba(255,255,255,0.06)'
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
                            <strong style={{ fontSize: '0.84rem', color: yd.isLive ? '#fbbf24' : '#e2e8f0' }}>
                              {yr}{yd.isLive ? ' (en curso)' : ''}
                            </strong>
                            <span style={{ padding: '1px 7px', borderRadius: '6px', fontSize: '0.76rem', fontWeight: '800', background: heat.background, color: heat.color }}>
                              PR: {formatScore(yd.notaPr, 2)} · Nota: {formatScore(yd.nota, 2)}
                            </span>
                          </div>
                          <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                            {yd.modules.map((m) => {
                              const mh = getScoreHeatmapStyle(m.notaPr);
                              return (
                                <span
                                  key={`${yr}_${m.grupoNombre}_${m.asignaturaSigla}`}
                                  style={{
                                    fontSize: '0.72rem',
                                    padding: '2px 7px',
                                    borderRadius: '6px',
                                    background: mh.background,
                                    color: mh.color,
                                    fontWeight: '600'
                                  }}
                                  title={`Nota global: ${formatScore(m.nota, 1)} | Nota PR: ${formatScore(m.notaPr, 1)} | Part: ${formatPercent(m.participacion)}`}
                                >
                                  {m.grupoNombre} · {m.asignaturaSigla}: <strong>{formatScore(m.notaPr, 1)}</strong>
                                </span>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                </div>
              </div>
            )}
          </div>
        </div>
          )}
        </div>
      )}

      {/* ================= SUB-TAB 3: POR MÓDULO ================= */}
      {subTab === 'modulos' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <div className="glass-panel" style={{ padding: '1rem', borderRadius: '16px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.6rem', marginBottom: '0.75rem' }}>
              <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', alignItems: 'center' }}>
                {['ALL', 'DAM', 'DAW', 'SMR', 'IFC'].map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setModuleCycleFilter(c)}
                    style={{
                      padding: '0.3rem 0.68rem',
                      borderRadius: '8px',
                      fontSize: '0.76rem',
                      fontWeight: '700',
                      cursor: 'pointer',
                      fontFamily: 'inherit',
                      border: `1px solid ${moduleCycleFilter === c ? (CYCLE_COLORS[c] || '#10b981') : 'var(--border-color)'}`,
                      background: moduleCycleFilter === c ? 'rgba(99, 102, 241, 0.16)' : 'rgba(255,255,255,0.03)',
                      color: moduleCycleFilter === c ? '#fff' : 'var(--text-secondary)'
                    }}
                  >
                    {c === 'ALL' ? 'Todos los ciclos' : c}
                  </button>
                ))}
                <div
                  style={{
                    display: 'inline-flex',
                    padding: '2px',
                    borderRadius: '8px',
                    background: 'rgba(15, 23, 42, 0.6)',
                    border: '1px solid var(--border-color)',
                    marginLeft: '0.25rem'
                  }}
                  title="Alternar entre media continua del módulo (agrupando grupos paralelos como SMR2A/SMR2B) o desglose grupo por grupo"
                >
                  {[
                    { id: 'grouped', label: 'Agrupado' },
                    { id: 'byGroup', label: 'Por grupo' }
                  ].map((mode) => (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => {
                        setModuleViewMode(mode.id);
                        setSelectedModuleKey(null);
                      }}
                      style={{
                        padding: '0.24rem 0.58rem',
                        borderRadius: '6px',
                        border: 'none',
                        fontSize: '0.74rem',
                        fontWeight: '700',
                        cursor: 'pointer',
                        fontFamily: 'inherit',
                        background: moduleViewMode === mode.id ? 'rgba(16, 185, 129, 0.22)' : 'transparent',
                        color: moduleViewMode === mode.id ? '#6ee7b7' : 'var(--text-secondary)'
                      }}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>
              </div>
              <div style={{ position: 'relative', minWidth: '210px' }}>
                <Search size={14} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-secondary)' }} />
                <input
                  type="text"
                  value={moduleSearch}
                  onChange={(e) => setModuleSearch(e.target.value)}
                  placeholder="Filtrar módulo (ej. DWES, PROG)..."
                  style={{ width: '100%', paddingLeft: '30px', height: '34px', fontSize: '0.8rem' }}
                />
              </div>
            </div>

            <div className="table-scroll-wrapper" style={{ maxHeight: '42vh' }}>
              <table className="data-table" style={{ fontSize: '0.78rem' }}>
                <thead>
                  <tr>
                    <th style={{ padding: '0.5rem 0.65rem', minWidth: '130px' }}>
                      {moduleViewMode === 'byGroup' ? 'Grupo · Módulo' : 'Curso · Módulo'}
                    </th>
                    <th style={{ padding: '0.5rem 0.45rem', textAlign: 'center' }}>Media</th>
                    {hist.years.map((yr) => (
                      <th key={yr} style={{ padding: '0.5rem 0.4rem', textAlign: 'center', whiteSpace: 'nowrap' }}>
                        {shortYearLabel(yr)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filteredModules.map((mod) => {
                    const isSel = selectedModule?.key === mod.key;
                    const ovHeat = getScoreHeatmapStyle(mod.overallNota);
                    return (
                      <tr
                        key={mod.key}
                        onClick={() => setSelectedModuleKey(mod.key)}
                        style={{
                          cursor: 'pointer',
                          background: isSel ? 'rgba(99, 102, 241, 0.14)' : undefined
                        }}
                      >
                        <td style={{ padding: '0.45rem 0.65rem', fontWeight: '700', whiteSpace: 'nowrap' }}>
                          <span style={{ color: CYCLE_COLORS[mod.ciclo] || '#a5b4fc', marginRight: '5px' }}>{mod.cursoKey}</span>
                          {mod.sigla}
                        </td>
                        <td style={{ padding: '0.45rem 0.45rem', textAlign: 'center', fontWeight: '800', background: ovHeat.background, color: ovHeat.color }}>
                          {formatScore(mod.overallNota, 1)}
                        </td>
                        {hist.years.map((yr) => {
                          const yInfo = mod.years[yr];
                          const heat = getScoreHeatmapStyle(yInfo?.nota);
                          return (
                            <td
                              key={yr}
                              style={{
                                padding: '0.45rem 0.4rem',
                                textAlign: 'center',
                                background: heat.background,
                                color: heat.color,
                                fontWeight: yInfo ? '700' : '400'
                              }}
                              title={yInfo ? yInfo.entries.map((e) => `${e.grupoNombre}: ${formatScore(e.nota, 1)}`).join('\n') : undefined}
                            >
                              {formatScore(yInfo?.nota, 1)}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {selectedModule && (() => {
            const hasParallelLines =
              moduleViewMode === 'grouped' && (selectedModule.parallelGroups?.length || 0) > 1;
            const parallelSeries = hasParallelLines
              ? selectedModule.parallelGroups.map((gName, idx) => ({
                  id: `grp_${gName}`,
                  label: gName,
                  color: PARALLEL_GROUP_COLORS[idx % PARALLEL_GROUP_COLORS.length],
                  strokeWidth: 1.7,
                  pointRadius: 3,
                  opacity: 0.85,
                  points: hist.years.map((yr) => ({
                    value: selectedModule.years[yr]?.byGroup?.[gName]?.nota ?? null,
                    isLive: !!selectedModule.years[yr]?.byGroup?.[gName]?.isLive
                  }))
                }))
              : [];

            return (
              <div className="glass-panel" style={{ padding: '1.15rem', borderRadius: '16px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.5rem' }}>
                  <div>
                    <h3 style={{ fontSize: '1.1rem', fontWeight: '800' }}>
                      Evolución de {selectedModule.cursoKey} · {selectedModule.sigla}
                    </h3>
                    <p style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                      Media histórica del módulo: <strong>{formatScore(selectedModule.overallNota, 2)}</strong> (comparada con la media global del departamento).
                    </p>
                  </div>
                  <div style={{ display: 'flex', gap: '0.7rem', flexWrap: 'wrap', fontSize: '0.72rem' }}>
                    <span style={{ color: CYCLE_COLORS[selectedModule.ciclo] || '#60a5fa', fontWeight: '700' }}>
                      ● Media módulo
                    </span>
                    {parallelSeries.map((ps) => (
                      <span key={ps.id} style={{ color: ps.color, fontWeight: '600' }}>
                        ● {ps.label}
                      </span>
                    ))}
                    <span style={{ color: 'rgba(148, 163, 184, 0.75)' }}>┈ Media Dpto.</span>
                  </div>
                </div>

                <HistoryLineChart
                  years={hist.years}
                  height={195}
                  minY={2}
                  maxY={10}
                  series={[
                    {
                      id: 'dept_global',
                      label: 'Media Dpto.',
                      color: 'rgba(148, 163, 184, 0.5)',
                      dashed: true,
                      strokeWidth: 1.6,
                      pointRadius: 2.2,
                      points: hist.departmentTimeline.map((d) => ({ value: d.mediaGlobal, isLive: d.isLive }))
                    },
                    ...parallelSeries,
                    {
                      id: 'mod_nota',
                      label: `${selectedModule.cursoKey} ${selectedModule.sigla}`,
                      color: CYCLE_COLORS[selectedModule.ciclo] || '#60a5fa',
                      strokeWidth: 2.9,
                      pointRadius: 4.5,
                      showValues: true,
                      points: hist.years.map((yr) => ({
                        value: selectedModule.years[yr]?.nota ?? null,
                        isLive: !!selectedModule.years[yr]?.isLive
                      }))
                    }
                  ]}
                />

                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.75rem' }}>
                  {hist.years
                    .filter((yr) => selectedModule.years[yr])
                    .map((yr) => {
                      const yInfo = selectedModule.years[yr];
                      return (
                        <div
                          key={yr}
                          style={{
                            padding: '0.45rem 0.7rem',
                            borderRadius: '8px',
                            background: 'rgba(255,255,255,0.03)',
                            border: '1px solid rgba(255,255,255,0.07)',
                            fontSize: '0.75rem'
                          }}
                        >
                          <div style={{ fontWeight: '800', color: yInfo.isLive ? '#fbbf24' : '#e2e8f0', marginBottom: '2px' }}>
                            {yr} · {formatScore(yInfo.nota, 1)}
                          </div>
                          {yInfo.entries.map((e, idx) => (
                            <div key={idx} style={{ color: 'var(--text-secondary)' }}>
                              {e.grupoNombre}: <strong>{formatScore(e.nota, 1)}</strong>
                            </div>
                          ))}
                        </div>
                      );
                    })}
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* Modal de vinculación en 1 clic */}
      <Modal
        isOpen={linkModal.isOpen}
        onClose={() => setLinkModal((p) => ({ ...p, isOpen: false }))}
        title={`Vincular histórico · ${linkModal.teacher?.profesorNombre || ''}`}
        maxWidth="500px"
        footer={
          <div style={{ display: 'flex', gap: '0.6rem', justifyContent: 'flex-end', width: '100%' }}>
            <button
              type="button"
              className="btn-secondary"
              disabled={linkModal.saving}
              onClick={() => setLinkModal((p) => ({ ...p, isOpen: false }))}
            >
              Cancelar
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={linkModal.saving}
              onClick={handleSaveLink}
            >
              {linkModal.saving ? 'Vinculando...' : 'Guardar vinculación'}
            </button>
          </div>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem', fontSize: '0.86rem' }}>
          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'flex-start', padding: '0.65rem 0.8rem', borderRadius: '9px', background: 'rgba(59,130,246,0.1)', border: '1px solid rgba(59,130,246,0.28)', color: '#bfdbfe' }}>
            <AlertCircle size={16} style={{ flexShrink: 0, marginTop: '2px' }} />
            <span>
              Se actualizarán <strong>{linkModal.teacher?.historicalDocIds?.length || 0}</strong> registros históricos para asociarlos a su cuenta oficial <code>@educa.madrid.org</code>.
            </span>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: '700', color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>
              Opción 1: Elegir profesor ya registrado en EduTrack
            </label>
            <select
              value={linkModal.selectedUid}
              onChange={(e) => {
                const uid = e.target.value;
                const u = usersByUid[uid];
                setLinkModal((p) => ({
                  ...p,
                  selectedUid: uid,
                  customEmail: u?.email ? u.email.toLowerCase() : p.customEmail,
                  customName: u ? normalizePersonName(`${u.nombre || ''} ${u.apellidos || ''}`.trim()) : p.customName
                }));
              }}
              style={{ width: '100%' }}
            >
              <option value="">— Seleccionar profesor activo (opcional) —</option>
              {[...usersList]
                .sort((a, b) => `${a.nombre} ${a.apellidos}`.localeCompare(`${b.nombre} ${b.apellidos}`, 'es'))
                .map((u) => (
                  <option key={u.id} value={u.id}>
                    {normalizePersonName(`${u.nombre || ''} ${u.apellidos || ''}`.trim())} ({u.email})
                  </option>
                ))}
            </select>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: '700', color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>
              Opción 2: Preregistrar por correo @educa.madrid.org
            </label>
            <input
              type="email"
              value={linkModal.customEmail}
              onChange={(e) => setLinkModal((p) => ({ ...p, selectedUid: '', customEmail: e.target.value }))}
              placeholder="nombre.apellido@educa.madrid.org"
              style={{ width: '100%' }}
            />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: '700', color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>
              Nombre normalizado a mostrar
            </label>
            <input
              type="text"
              value={linkModal.customName}
              onChange={(e) => setLinkModal((p) => ({ ...p, customName: e.target.value }))}
              style={{ width: '100%' }}
            />
          </div>
        </div>
      </Modal>

      {/* Modal de migración del histórico nominal a Cloud EducaMadrid (cifrado AES-256-GCM) */}
      <Modal
        isOpen={migrateModal.isOpen}
        onClose={() => !migrateModal.running && setMigrateModal({ isOpen: false, purgeFirestore: false, running: false })}
        title="Custodiar histórico nominal en Cloud EducaMadrid (AES-256-GCM)"
        maxWidth="560px"
        footer={
          <div style={{ display: 'flex', gap: '0.6rem', justifyContent: 'flex-end', width: '100%' }}>
            <button
              type="button"
              className="btn-secondary"
              disabled={migrateModal.running}
              onClick={() => setMigrateModal({ isOpen: false, purgeFirestore: false, running: false })}
            >
              Cancelar
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={migrateModal.running}
              onClick={handleConfirmMigrate}
            >
              {migrateModal.running ? 'Cifrando y verificando...' : 'Migrar a Cloud EducaMadrid'}
            </button>
          </div>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem', fontSize: '0.85rem', color: '#e2e8f0', lineHeight: '1.5' }}>
          <p style={{ margin: 0 }}>
            Esta acción copia todos los registros históricos del departamento en un archivo cifrado <code>AES-256-GCM</code> dentro de tu carpeta de <strong>Cloud EducaMadrid</strong>, verifica su lectura y descifrado íntegro, y sincroniza los agregados anónimos por módulo.
          </p>
          <p style={{ margin: 0, fontSize: '0.8rem', color: '#94a3b8' }}>
            Asegúrate de tener guardada tu copia offline de <code>CENSO_AES_KEY</code> (ver <code>docs/GUIA_RECUPERACION.md</code>) antes de purgar Firestore.
          </p>
          <label
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: '0.55rem',
              padding: '0.7rem 0.85rem',
              borderRadius: '9px',
              background: 'rgba(56, 189, 248, 0.08)',
              border: '1px solid rgba(56, 189, 248, 0.25)',
              cursor: 'pointer',
              fontSize: '0.8rem'
            }}
          >
            <input
              type="checkbox"
              checked={migrateModal.purgeFirestore}
              onChange={(e) => setMigrateModal((p) => ({ ...p, purgeFirestore: e.target.checked }))}
              style={{ marginTop: '3px', width: 'auto' }}
            />
            <span>
              Tras verificar la copia cifrada en Cloud EducaMadrid, <strong>vaciar los documentos nominales de <code>encuesta_historicos</code> en Firestore</strong> (recomendado para dejar 0 datos nominales históricos en Firebase).
            </span>
          </label>
        </div>
      </Modal>
    </div>
  );
}
