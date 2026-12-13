import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { db, auth } from '../../config/firebase';
import {
  collection,
  query,
  where,
  getDocs,
  getDoc,
  doc
} from 'firebase/firestore';
import {
  Users,
  Upload,
  UserPlus,
  UserMinus,
  BookOpen,
  ShieldCheck,
  RefreshCw,
  RotateCcw,
  Trash2,
  AlertTriangle,
  ListChecks,
  CheckCircle2,
  Info,
  HelpCircle
} from 'lucide-react';
import Modal from '../../components/common/Modal';
import { PrivacyCryptoFooter } from '../../components/surveys/PrivacyCryptoModal';
import { isTempTestEmail } from '../../config/surveysConfig';
import {
  extractStudentEmailsFromText,
  extractStudentEmailsFromFile
} from '../../services/surveyService';
import {
  getRosterSummary,
  replaceGroupRosterList,
  addStudentToGroupRoster,
  removeStudentFromGroupRoster,
  addStudentToImparticionRoster,
  removeStudentFromImparticionRoster,
  mergeImparticionRosterList,
  replaceImparticionRosterList,
  resetImparticionRosterInherit,
  purgeAcademicYearRoster
} from '../../services/rosterService';

function formatShortDate(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString('es-ES', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return '';
  }
}

/**
 * Gestión del Censo Anual Ciego de Alumnado.
 * - Almacenado cifrado (AES-256-GCM) y hasheado (HMAC-SHA256) en Cloud EducaMadrid.
 * - 0 correos y 0 nombres en Firestore y 0 correos devueltos al navegador.
 * - Caso de Uso 1 (Jefe de Dpto.): sustituir lista, añadir 1, quitar 1 por grupo.
 * - Caso de Uso 2 (Profesor): herencia viva del grupo por impartición + añadir 1,
 *   quitar 1, pasar lista propia (añadir faltantes con aviso de diferencias o sustituir) y restaurar herencia.
 */
export default function StudentsRoster() {
  const activeIesId = localStorage.getItem('activeIesId');
  const activeRole = localStorage.getItem('activeRole') || 'profesor';
  const isManager =
    activeRole === 'jefe_departamento' ||
    activeRole === 'jefe_estudios' ||
    activeRole === 'superadmin';

  const [loading, setLoading] = useState(true);
  const [refreshingSummary, setRefreshingSummary] = useState(false);
  const [activeTab, setActiveTab] = useState(isManager ? 'grupos' : 'modulos');
  const [userDept, setUserDept] = useState('');
  const [academicYears, setAcademicYears] = useState([]);
  const [selectedYearId, setSelectedYearId] = useState('');

  const [groups, setGroups] = useState([]);
  const [assignments, setAssignments] = useState([]);
  const [staffEmails, setStaffEmails] = useState(new Set());

  // Solo contadores y metadatos desde Cloud EducaMadrid (nunca correos ni hashes)
  const [groupsSummary, setGroupsSummary] = useState({});
  const [imparticionesSummary, setImparticionesSummary] = useState({});
  const [summaryError, setSummaryError] = useState(null);

  // Modal unificado de operaciones (grupo o impartición)
  const [actionModal, setActionModal] = useState({
    isOpen: false,
    scope: 'group', // 'group' | 'imparticion'
    action: 'replace_list', // 'replace_list' | 'merge_list' | 'add_one' | 'remove_one'
    target: null,
    rawEmailsText: '',
    singleEmail: '',
    listMode: 'merge', // para impartición: 'merge' | 'replace'
    confirmReplace: false,
    showFormatHelp: false,
    busy: false,
    feedback: null
  });
  const fileInputRef = useRef(null);

  // Modal purga anual del curso (solo responsables)
  const [purgeModal, setPurgeModal] = useState({
    isOpen: false,
    confirmChecked: false,
    busy: false
  });

  // Modal confirmación restaurar herencia del grupo en una impartición
  const [resetInheritModal, setResetInheritModal] = useState({
    isOpen: false,
    target: null,
    busy: false
  });

  const [toast, setToast] = useState(null);
  const showToast = (message, type = 'success') => {
    setToast({ message, type });
    setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 5000);
  };

  // 1. Cargar perfil, años académicos y correos del profesorado (para excluirlos al importar)
  useEffect(() => {
    const fetchInitial = async () => {
      if (!activeIesId || !auth.currentUser) return;
      setLoading(true);
      try {
        const [uSnap, yearsSnap, staffSnap] = await Promise.all([
          getDoc(doc(db, 'usuarios', auth.currentUser.uid)),
          getDocs(query(collection(db, 'cursos_academicos'), where('iesId', '==', activeIesId))),
          getDocs(query(collection(db, 'usuarios'), where('iesIds', 'array-contains', activeIesId)))
        ]);

        const prof = uSnap.exists() ? uSnap.data() : null;
        const myRole = prof?.roles?.find(
          (r) => r.rol === activeRole && r.iesId === activeIesId
        );
        setUserDept(myRole?.departamento || '');

        const years = yearsSnap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .sort((a, b) => (Number(b.añoInicio) || 0) - (Number(a.añoInicio) || 0));
        setAcademicYears(years);

        const now = new Date();
        const curStart = now.getMonth() >= 8 ? now.getFullYear() : now.getFullYear() - 1;
        const currentYear = years.find((y) => Number(y.añoInicio) === curStart) || years[0];
        if (currentYear) setSelectedYearId(currentYear.id);

        const emailsSet = new Set();
        staffSnap.docs.forEach((d) => {
          const e = d.data()?.email?.trim().toLowerCase();
          if (e && !isTempTestEmail(e)) emailsSet.add(e);
        });
        setStaffEmails(emailsSet);
      } catch (err) {
        console.error('Error cargando configuración inicial del censo:', err);
      } finally {
        setLoading(false);
      }
    };
    fetchInitial();
  }, [activeIesId, activeRole]);

  const loadCloudSummary = useCallback(
    async (yearId, visibleGroups, visibleAssignments) => {
      if (!activeIesId || !yearId) return;
      if (visibleGroups.length === 0 && visibleAssignments.length === 0) {
        setGroupsSummary({});
        setImparticionesSummary({});
        return;
      }

      setRefreshingSummary(true);
      setSummaryError(null);
      try {
        const res = await getRosterSummary({
          iesId: activeIesId,
          cursoAcademicoId: yearId,
          groupIds: visibleGroups.map((g) => g.id),
          imparticionIds: visibleAssignments.map((a) => a.id)
        });
        setGroupsSummary(res.groups || {});
        setImparticionesSummary(res.imparticiones || {});
      } catch (err) {
        console.error('Error consultando resumen de censo en Cloud EducaMadrid:', err);
        setSummaryError(
          err.message || 'No se pudo consultar el censo cifrado en Cloud EducaMadrid.'
        );
      } finally {
        setRefreshingSummary(false);
      }
    },
    [activeIesId]
  );

  // 2. Cargar estructura de grupos e imparticiones y luego su resumen ciego en Cloud EducaMadrid
  const loadYearStructure = useCallback(async () => {
    if (!activeIesId || !selectedYearId || !auth.currentUser) return;
    if (activeRole === 'jefe_departamento' && !userDept) return;

    setLoading(true);
    try {
      let qAssign;
      if (activeRole === 'profesor') {
        qAssign = query(
          collection(db, 'ies_imparticiones'),
          where('iesId', '==', activeIesId),
          where('cursoAcademicoId', '==', selectedYearId),
          where('usuarioId', '==', auth.currentUser.uid)
        );
      } else if (activeRole === 'jefe_departamento') {
        qAssign = query(
          collection(db, 'ies_imparticiones'),
          where('iesId', '==', activeIesId),
          where('cursoAcademicoId', '==', selectedYearId),
          where('departamento', '==', userDept)
        );
      } else {
        qAssign = query(
          collection(db, 'ies_imparticiones'),
          where('iesId', '==', activeIesId),
          where('cursoAcademicoId', '==', selectedYearId)
        );
      }

      const [assignSnap, groupsSnap] = await Promise.all([
        getDocs(qAssign),
        getDocs(
          query(
            collection(db, 'ies_grupos'),
            where('iesId', '==', activeIesId),
            where('cursoAcademicoId', '==', selectedYearId)
          )
        )
      ]);

      const assignsData = assignSnap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => {
          const gCmp = (a.grupoNombre || '').localeCompare(b.grupoNombre || '', 'es', {
            numeric: true
          });
          if (gCmp !== 0) return gCmp;
          return (a.asignaturaSigla || '').localeCompare(b.asignaturaSigla || '', 'es');
        });
      setAssignments(assignsData);

      const allGroups = groupsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
      const allowedGroupIds = new Set(assignsData.map((a) => a.grupoId).filter(Boolean));
      const visibleGroups = (
        activeRole === 'jefe_estudios' || activeRole === 'superadmin'
          ? allGroups
          : allGroups.filter((g) => allowedGroupIds.has(g.id))
      ).sort((a, b) => (a.nombre || '').localeCompare(b.nombre || '', 'es', { numeric: true }));

      setGroups(visibleGroups);
      await loadCloudSummary(selectedYearId, visibleGroups, assignsData);
    } catch (err) {
      console.error('Error cargando grupos e imparticiones:', err);
    } finally {
      setLoading(false);
    }
  }, [activeIesId, selectedYearId, activeRole, userDept, loadCloudSummary]);

  useEffect(() => {
    loadYearStructure();
  }, [loadYearStructure]);

  const parsedEmails = useMemo(
    () => extractStudentEmailsFromText(actionModal.rawEmailsText, staffEmails),
    [actionModal.rawEmailsText, staffEmails]
  );

  const selectedYearObj = useMemo(
    () => academicYears.find((y) => y.id === selectedYearId) || null,
    [academicYears, selectedYearId]
  );

  // --- APERTURA DE MODALES ---

  const openGroupAction = (group, action) => {
    setActionModal({
      isOpen: true,
      scope: 'group',
      action,
      target: group,
      rawEmailsText: '',
      singleEmail: '',
      listMode: 'replace',
      confirmReplace: false,
      showFormatHelp: false,
      busy: false,
      feedback: null
    });
  };

  const openImparticionAction = (assign, action) => {
    setActionModal({
      isOpen: true,
      scope: 'imparticion',
      action,
      target: assign,
      rawEmailsText: '',
      singleEmail: '',
      listMode: action === 'replace_list' ? 'replace' : 'merge',
      confirmReplace: false,
      showFormatHelp: false,
      busy: false,
      feedback: null
    });
  };

  const handleFileImport = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const res = await extractStudentEmailsFromFile(file, staffEmails);
      if (res.validEmails.length === 0) {
        setActionModal((prev) => ({
          ...prev,
          feedback: {
            type: 'error',
            text: 'No se encontraron correos @educa.madrid.org válidos en el archivo.'
          }
        }));
      } else {
        setActionModal((prev) => {
          const prefix = prev.rawEmailsText.trim() ? `${prev.rawEmailsText.trim()}\n` : '';
          return {
            ...prev,
            rawEmailsText: `${prefix}${res.validEmails.join('\n')}`,
            feedback: {
              type: 'info',
              text: `Extraídos ${res.validEmails.length} correos válidos en memoria desde "${file.name}" (el archivo nunca se sube al servidor).`
            }
          };
        });
      }
    } catch (err) {
      setActionModal((prev) => ({
        ...prev,
        feedback: { type: 'error', text: err.message || 'No se pudo leer el archivo.' }
      }));
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const openResetInheritModal = (assign) => {
    setResetInheritModal({ isOpen: true, target: assign, busy: false });
  };

  const handleConfirmResetInherit = async () => {
    const assign = resetInheritModal.target;
    if (!assign) return;
    setResetInheritModal((prev) => ({ ...prev, busy: true }));
    setRefreshingSummary(true);
    try {
      const res = await resetImparticionRosterInherit({ imparticionId: assign.id });
      setResetInheritModal({ isOpen: false, target: null, busy: false });
      showToast(res.message || 'Herencia del grupo restaurada.');
      await loadCloudSummary(selectedYearId, groups, assignments);
    } catch (err) {
      showToast(err.message || 'No se pudo restaurar la herencia.', 'error');
      setResetInheritModal((prev) => ({ ...prev, busy: false }));
    } finally {
      setRefreshingSummary(false);
    }
  };

  const handleSubmitAction = async (e) => {
    e.preventDefault();
    const { scope, action, target, singleEmail, listMode } = actionModal;
    if (!target) return;

    setActionModal((prev) => ({ ...prev, busy: true, feedback: null }));

    try {
      if (scope === 'group') {
        if (action === 'replace_list') {
          if (parsedEmails.validEmails.length === 0 && actionModal.rawEmailsText.trim().length > 0) {
            throw new Error('No se encontró ningún correo @educa.madrid.org válido en el texto pegado.');
          }
          const res = await replaceGroupRosterList({
            grupoId: target.id,
            emails: parsedEmails.validEmails
          });
          const msg = `Lista de ${target.nombre} actualizada: ${res.totalCount} alumnos en total (${res.keptCount} ya estaban, +${res.addedCount} nuevos, -${res.removedCount} retirados). Los correos ya se descartaron de memoria.`;
          setActionModal((prev) => ({
            ...prev,
            rawEmailsText: '',
            confirmReplace: false,
            feedback: { type: 'success', text: msg }
          }));
          showToast(`Censo de ${target.nombre} actualizado (${res.totalCount} alumnos).`);
        } else if (action === 'add_one') {
          const res = await addStudentToGroupRoster({
            grupoId: target.id,
            email: singleEmail.trim()
          });
          setActionModal((prev) => ({
            ...prev,
            singleEmail: res.status === 'added' ? '' : prev.singleEmail,
            feedback: {
              type: res.status === 'added' ? 'success' : 'info',
              text: `${res.message} Total actual en ${target.nombre}: ${res.totalCount}.`
            }
          }));
          if (res.status === 'added') {
            showToast(`Alumno añadido a ${target.nombre} (${res.totalCount} en total).`);
          }
        } else if (action === 'remove_one') {
          const res = await removeStudentFromGroupRoster({
            grupoId: target.id,
            email: singleEmail.trim()
          });
          setActionModal((prev) => ({
            ...prev,
            singleEmail: res.ok ? '' : prev.singleEmail,
            feedback: {
              type: res.ok ? 'success' : 'error',
              text: `${res.message} Total actual en ${target.nombre}: ${res.totalCount}.`
            }
          }));
          if (res.ok) {
            showToast(`Alumno retirado de ${target.nombre} (${res.totalCount} en total).`);
          }
        }
      } else {
        // scope === 'imparticion'
        if (action === 'add_one') {
          const res = await addStudentToImparticionRoster({
            imparticionId: target.id,
            email: singleEmail.trim()
          });
          setActionModal((prev) => ({
            ...prev,
            singleEmail: res.status === 'already_exists' ? prev.singleEmail : '',
            feedback: {
              type: res.status === 'already_exists' ? 'info' : 'success',
              text: `${res.message} Total efectivo en ${target.asignaturaSigla}: ${res.effectiveCount}.`
            }
          }));
          if (res.status !== 'already_exists') {
            showToast(`Censo de ${target.asignaturaSigla} actualizado (${res.effectiveCount} alumnos).`);
          }
        } else if (action === 'remove_one') {
          const res = await removeStudentFromImparticionRoster({
            imparticionId: target.id,
            email: singleEmail.trim()
          });
          setActionModal((prev) => ({
            ...prev,
            singleEmail: res.ok ? '' : prev.singleEmail,
            feedback: {
              type: res.ok ? 'success' : 'error',
              text: `${res.message} Total efectivo en ${target.asignaturaSigla}: ${res.effectiveCount}.`
            }
          }));
          if (res.ok) {
            showToast(`Alumno retirado de ${target.asignaturaSigla} (${res.effectiveCount} alumnos).`);
          }
        } else if (action === 'merge_list' || action === 'replace_list') {
          const allowEmptyReplace = listMode === 'replace' && actionModal.rawEmailsText.trim().length === 0;
          if (parsedEmails.validEmails.length === 0 && !allowEmptyReplace) {
            throw new Error('Pega o importa al menos un correo @educa.madrid.org válido.');
          }
          const res =
            listMode === 'replace'
              ? await replaceImparticionRosterList({
                  imparticionId: target.id,
                  emails: parsedEmails.validEmails
                })
              : await mergeImparticionRosterList({
                  imparticionId: target.id,
                  emails: parsedEmails.validEmails
                });

          const msg =
            listMode === 'replace'
              ? `Lista de ${target.asignaturaSigla} sustituida: ${res.effectiveCount} alumnos efectivos (${res.alreadyPresentCount} ya estaban, +${res.addedCount} añadidos, -${res.existingNotInListCount} retirados).`
              : `Lista procesada en ${target.asignaturaSigla}: ${res.alreadyPresentCount} ya estaban, +${res.addedCount} nuevos añadidos. Además, hay ${res.existingNotInListCount} ${
                  res.existingNotInListCount === 1 ? 'alumno ya registrado' : 'alumnos ya registrados'
                } en el módulo que NO venían en la lista pegada. Total efectivo: ${res.effectiveCount}.`;

          setActionModal((prev) => ({
            ...prev,
            rawEmailsText: '',
            confirmReplace: false,
            feedback: { type: 'success', text: msg }
          }));
          showToast(`Censo de ${target.asignaturaSigla} actualizado (${res.effectiveCount} alumnos).`);
        }
      }

      await loadCloudSummary(selectedYearId, groups, assignments);
    } catch (err) {
      setActionModal((prev) => ({
        ...prev,
        feedback: { type: 'error', text: err.message || 'No se pudo completar la operación.' }
      }));
    } finally {
      setActionModal((prev) => ({ ...prev, busy: false }));
    }
  };

  const handlePurgeYear = async () => {
    if (!selectedYearId || !purgeModal.confirmChecked) return;
    setPurgeModal((prev) => ({ ...prev, busy: true }));
    try {
      await purgeAcademicYearRoster({ iesId: activeIesId, cursoAcademicoId: selectedYearId });
      setPurgeModal({ isOpen: false, confirmChecked: false, busy: false });
      showToast(`Censo anual del curso ${selectedYearObj?.nombre || ''} purgado en Cloud EducaMadrid.`);
      await loadCloudSummary(selectedYearId, groups, assignments);
    } catch (err) {
      showToast(err.message || 'No se pudo purgar el censo del curso.', 'error');
      setPurgeModal((prev) => ({ ...prev, busy: false }));
    }
  };

  const isListAction =
    actionModal.action === 'replace_list' || actionModal.action === 'merge_list';
  const needsReplaceConfirm =
    (actionModal.scope === 'group' && actionModal.action === 'replace_list') ||
    (actionModal.scope === 'imparticion' && isListAction && actionModal.listMode === 'replace');

  const modalTitle = useMemo(() => {
    if (!actionModal.target) return '';
    if (actionModal.scope === 'group') {
      const name = actionModal.target.nombre;
      if (actionModal.action === 'replace_list') return `Cargar / sustituir lista · Grupo ${name}`;
      if (actionModal.action === 'add_one') return `Añadir alumno · Grupo ${name}`;
      return `Quitar alumno · Grupo ${name}`;
    }
    const label = `${actionModal.target.asignaturaSigla} · ${actionModal.target.grupoNombre}`;
    if (actionModal.action === 'add_one') return `Añadir alumno · ${label}`;
    if (actionModal.action === 'remove_one') return `Quitar alumno · ${label}`;
    return `Pasar listado de correos · ${label}`;
  }, [actionModal]);

  if (loading && groups.length === 0 && assignments.length === 0) {
    return (
      <div style={{ padding: '4rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
        Cargando censo cifrado desde Cloud EducaMadrid...
      </div>
    );
  }

  return (
    <div className="animate-fade-in" style={{ maxWidth: '1240px', margin: '0 auto', paddingBottom: '2.5rem' }}>
      {toast && (
        <div className="toast-container">
          <div className={`toast toast-${toast.type}`}>
            <span>{toast.message}</span>
          </div>
        </div>
      )}

      {/* Cabecera */}
      <header style={styles.header}>
        <div>
          <h1 style={styles.title}>Censo Anual de Alumnado</h1>
          <p style={styles.subtitle}>
            Censo ciego cifrado en <strong>Cloud EducaMadrid</strong> (AES-256-GCM + HMAC-SHA256) · 0 correos en Firestore
          </p>
        </div>

        <div style={styles.headerToolbar}>
          <select
            className="input-field"
            value={selectedYearId}
            onChange={(e) => setSelectedYearId(e.target.value)}
            style={styles.yearSelect}
            title="Curso académico"
          >
            {academicYears.map((y) => (
              <option key={y.id} value={y.id}>
                {y.nombre}
              </option>
            ))}
          </select>

          <button
            type="button"
            className="btn-secondary"
            onClick={() => loadCloudSummary(selectedYearId, groups, assignments)}
            disabled={refreshingSummary}
            style={{ height: '36px', padding: '0 0.8rem', fontSize: '0.82rem', gap: '6px' }}
            title="Actualizar contadores desde Cloud EducaMadrid"
          >
            <RefreshCw size={15} className={refreshingSummary ? 'spin' : ''} />
            Actualizar
          </button>

          {isManager && (
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setPurgeModal({ isOpen: true, confirmChecked: false, busy: false })}
              style={{
                height: '36px',
                padding: '0 0.85rem',
                fontSize: '0.82rem',
                gap: '6px',
                color: '#fca5a5',
                borderColor: 'rgba(239, 68, 68, 0.35)'
              }}
              title="Eliminar todos los hashes del curso académico actual en Cloud EducaMadrid (fin de curso)"
            >
              <Trash2 size={14} />
              Purgar curso
            </button>
          )}
        </div>
      </header>

      {/* Banner de privacidad */}
      <div style={styles.privacyBanner}>
        <ShieldCheck size={20} color="#34d399" style={{ flexShrink: 0, marginTop: '2px' }} />
        <div style={{ fontSize: '0.83rem', lineHeight: '1.5', color: '#cbd5e1' }}>
          <strong style={{ color: '#6ee7b7' }}>Censo ciego con herencia viva:</strong> los correos nunca se guardan en texto plano ni aparecen en pantalla; se transforman en memoria en hashes <code>HMAC-SHA256</code> con sal por grupo y se guardan cifrados en <strong>Cloud EducaMadrid</strong>. Cada módulo hereda automáticamente los alumnos de su grupo y permite ajustes individuales (altas, bajas o lista propia) para abrir encuestas en 1 clic.
        </div>
      </div>

      {summaryError && (
        <div style={styles.errorBanner}>
          <AlertTriangle size={18} style={{ flexShrink: 0 }} />
          <span>{summaryError}</span>
        </div>
      )}

      {/* Pestañas */}
      <div style={styles.tabsRow}>
        {isManager && (
          <button
            type="button"
            onClick={() => setActiveTab('grupos')}
            style={{ ...styles.tabBtn, ...(activeTab === 'grupos' ? styles.tabBtnActive : {}) }}
          >
            <Users size={15} />
            <span>Grupos del Departamento ({groups.length})</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => setActiveTab('modulos')}
          style={{ ...styles.tabBtn, ...(activeTab === 'modulos' ? styles.tabBtnActive : {}) }}
        >
          <BookOpen size={15} />
          <span>{isManager ? 'Imparticiones / Módulos' : 'Mis Módulos'} ({assignments.length})</span>
        </button>
      </div>

      {/* ================= TAB 1: GRUPOS (JEFE DE DPTO.) ================= */}
      {activeTab === 'grupos' && isManager && (
        <div style={styles.cardsGrid}>
          {groups.length === 0 ? (
            <div className="glass-panel" style={styles.emptyCard}>
              <Users size={40} style={{ opacity: 0.3, marginBottom: '0.6rem' }} />
              <p>No hay grupos asignados en este curso académico.</p>
            </div>
          ) : (
            groups.map((group) => {
              const info = groupsSummary[group.id] || { count: 0, initialized: false };
              return (
                <div key={group.id} className="glass-panel" style={styles.card}>
                  <div style={styles.cardTop}>
                    <div>
                      <h2 style={styles.cardTitle}>{group.nombre}</h2>
                      {group.titulacionNombre && (
                        <div style={styles.cardSub}>{group.titulacionNombre}</div>
                      )}
                    </div>
                    <div
                      style={{
                        ...styles.countPill,
                        background:
                          info.count > 0 ? 'rgba(16, 185, 129, 0.16)' : 'rgba(148, 163, 184, 0.14)',
                        color: info.count > 0 ? '#34d399' : '#94a3b8',
                        borderColor:
                          info.count > 0 ? 'rgba(16, 185, 129, 0.35)' : 'rgba(148, 163, 184, 0.25)'
                      }}
                    >
                      {info.count} {info.count === 1 ? 'alumno' : 'alumnos'}
                    </div>
                  </div>

                  <div style={styles.metaLine}>
                    {info.updatedAt
                      ? `Última actualización: ${formatShortDate(info.updatedAt)}${
                          info.updatedByName ? ` · ${info.updatedByName}` : ''
                        }`
                      : 'Sin censo cargado todavía en Cloud EducaMadrid'}
                  </div>

                  <div style={styles.actionsRow}>
                    <button
                      type="button"
                      className="btn-primary"
                      style={styles.actionBtn}
                      onClick={() => openGroupAction(group, 'replace_list')}
                    >
                      <Upload size={14} />
                      {info.count > 0 ? 'Sustituir lista' : 'Cargar lista'}
                    </button>
                    <button
                      type="button"
                      className="btn-secondary"
                      style={styles.actionBtn}
                      onClick={() => openGroupAction(group, 'add_one')}
                    >
                      <UserPlus size={14} />
                      Añadir 1
                    </button>
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ ...styles.actionBtn, color: '#fca5a5' }}
                      disabled={info.count === 0}
                      onClick={() => openGroupAction(group, 'remove_one')}
                    >
                      <UserMinus size={14} />
                      Quitar 1
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* ================= TAB 2: IMPARTICIONES / MÓDULOS (PROFESOR) ================= */}
      {activeTab === 'modulos' && (
        <div style={styles.cardsGrid}>
          {assignments.length === 0 ? (
            <div className="glass-panel" style={styles.emptyCard}>
              <BookOpen size={40} style={{ opacity: 0.3, marginBottom: '0.6rem' }} />
              <p>No tienes imparticiones asignadas en este curso académico.</p>
            </div>
          ) : (
            assignments.map((assign) => {
              const info = imparticionesSummary[assign.id] || {
                groupCount: groupsSummary[assign.grupoId]?.count || 0,
                excludedCount: 0,
                extraCount: 0,
                effectiveCount: groupsSummary[assign.grupoId]?.count || 0,
                isCustomized: false
              };

              return (
                <div key={assign.id} className="glass-panel" style={styles.card}>
                  <div style={styles.cardTop}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                        <span style={styles.siglaChip}>{assign.asignaturaSigla}</span>
                        <strong style={{ fontSize: '0.95rem' }}>{assign.grupoNombre}</strong>
                      </div>
                      <div style={styles.cardSub}>{assign.asignaturaNombre}</div>
                      {isManager && assign.profesorNombre && (
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '2px' }}>
                          Profesor/a: {assign.profesorNombre}
                        </div>
                      )}
                    </div>

                    <div
                      style={{
                        ...styles.countPill,
                        background:
                          info.effectiveCount > 0
                            ? 'rgba(99, 102, 241, 0.18)'
                            : 'rgba(148, 163, 184, 0.14)',
                        color: info.effectiveCount > 0 ? '#a5b4fc' : '#94a3b8',
                        borderColor:
                          info.effectiveCount > 0
                            ? 'rgba(99, 102, 241, 0.4)'
                            : 'rgba(148, 163, 184, 0.25)'
                      }}
                    >
                      {info.effectiveCount} {info.effectiveCount === 1 ? 'alumno' : 'alumnos'}
                    </div>
                  </div>

                  {/* Estado de herencia */}
                  <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap', alignItems: 'center' }}>
                    {info.isCustomized ? (
                      <span
                        className="badge"
                        style={{
                          background: 'rgba(245, 158, 11, 0.14)',
                          color: '#fbbf24',
                          borderColor: 'rgba(245, 158, 11, 0.35)'
                        }}
                      >
                        Personalizado (Grupo: {info.groupCount}
                        {info.excludedCount > 0 ? ` · -${info.excludedCount}` : ''}
                        {info.extraCount > 0 ? ` · +${info.extraCount}` : ''})
                      </span>
                    ) : (
                      <span
                        className="badge"
                        style={{
                          background: 'rgba(16, 185, 129, 0.12)',
                          color: '#6ee7b7',
                          borderColor: 'rgba(16, 185, 129, 0.3)'
                        }}
                      >
                        <CheckCircle2 size={12} /> Heredado del grupo ({info.groupCount})
                      </span>
                    )}
                  </div>

                  <div style={styles.actionsRow}>
                    <button
                      type="button"
                      className="btn-primary"
                      style={styles.actionBtn}
                      onClick={() => openImparticionAction(assign, 'merge_list')}
                    >
                      <ListChecks size={14} />
                      Pasar lista
                    </button>
                    <button
                      type="button"
                      className="btn-secondary"
                      style={styles.actionBtn}
                      onClick={() => openImparticionAction(assign, 'add_one')}
                    >
                      <UserPlus size={14} />
                      Añadir 1
                    </button>
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ ...styles.actionBtn, color: '#fca5a5' }}
                      disabled={info.effectiveCount === 0}
                      onClick={() => openImparticionAction(assign, 'remove_one')}
                    >
                      <UserMinus size={14} />
                      Quitar 1
                    </button>
                    {info.isCustomized && (
                      <button
                        type="button"
                        className="btn-secondary"
                        style={styles.actionBtn}
                        onClick={() => openResetInheritModal(assign)}
                        title="Descartar ajustes propios y volver a heredar exactamente el listado del grupo"
                      >
                        <RotateCcw size={13} />
                        Heredar grupo
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      <PrivacyCryptoFooter />

      {/* ================= MODAL DE OPERACIONES DEL CENSO ================= */}
      <Modal
        isOpen={actionModal.isOpen}
        onClose={() => !actionModal.busy && setActionModal((prev) => ({ ...prev, isOpen: false }))}
        title={modalTitle}
        maxWidth="660px"
        footer={
          <div
            style={{
              display: 'flex',
              justifyContent: needsReplaceConfirm ? 'space-between' : 'flex-end',
              alignItems: 'center',
              gap: '0.85rem',
              flexWrap: 'wrap',
              width: '100%'
            }}
          >
            {isListAction && needsReplaceConfirm && (
              <label
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.5rem',
                  fontSize: '0.82rem',
                  color:
                    parsedEmails.validEmails.length > 0 || actionModal.rawEmailsText.trim() === ''
                      ? '#fde68a'
                      : 'var(--text-secondary)',
                  cursor:
                    parsedEmails.validEmails.length > 0 || actionModal.rawEmailsText.trim() === ''
                      ? 'pointer'
                      : 'not-allowed',
                  opacity:
                    parsedEmails.validEmails.length > 0 || actionModal.rawEmailsText.trim() === ''
                      ? 1
                      : 0.6,
                  flex: '1 1 240px'
                }}
              >
                <input
                  type="checkbox"
                  disabled={
                    actionModal.busy ||
                    (parsedEmails.validEmails.length === 0 && actionModal.rawEmailsText.trim() !== '')
                  }
                  checked={
                    actionModal.confirmReplace &&
                    (parsedEmails.validEmails.length > 0 || actionModal.rawEmailsText.trim() === '')
                  }
                  onChange={(e) =>
                    setActionModal((prev) => ({ ...prev, confirmReplace: e.target.checked }))
                  }
                />
                <span>
                  {parsedEmails.validEmails.length === 0 && actionModal.rawEmailsText.trim() === '' ? (
                    actionModal.scope === 'imparticion' ? (
                      <>
                        Confirmo vaciar la lista <strong>solo en {actionModal.target?.asignaturaSigla}</strong> (<strong>0</strong> alumnos)
                      </>
                    ) : (
                      <>
                        Confirmo vaciar la lista base del grupo <strong>{actionModal.target?.nombre}</strong> (<strong>0</strong> alumnos)
                      </>
                    )
                  ) : actionModal.scope === 'imparticion' ? (
                    <>
                      Confirmo sustituir la lista <strong>solo en {actionModal.target?.asignaturaSigla}</strong> por estos{' '}
                      <strong>{parsedEmails.validEmails.length}</strong> alumnos
                    </>
                  ) : (
                    <>
                      Confirmo sustituir la lista base del grupo <strong>{actionModal.target?.nombre}</strong> por estos{' '}
                      <strong>{parsedEmails.validEmails.length}</strong> alumnos
                    </>
                  )}
                </span>
              </label>
            )}

            <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', marginLeft: 'auto' }}>
              <button
                type="button"
                className="btn-secondary"
                disabled={actionModal.busy}
                onClick={() => setActionModal((prev) => ({ ...prev, isOpen: false }))}
                style={{ padding: '0.6rem 1.1rem', fontSize: '0.86rem' }}
              >
                Cancelar
              </button>

              {isListAction ? (
                <button
                  type="submit"
                  form="roster-action-form"
                  className="btn-primary"
                  disabled={
                    actionModal.busy ||
                    (needsReplaceConfirm
                      ? (parsedEmails.validEmails.length === 0 && actionModal.rawEmailsText.trim() !== '') ||
                        !actionModal.confirmReplace
                      : parsedEmails.validEmails.length === 0)
                  }
                  style={{ padding: '0.6rem 1.15rem', fontSize: '0.86rem', gap: '6px' }}
                >
                  <ShieldCheck size={16} />
                  {actionModal.busy
                    ? 'Cifrando en Cloud EducaMadrid...'
                    : needsReplaceConfirm
                    ? parsedEmails.validEmails.length === 0 && actionModal.rawEmailsText.trim() === ''
                      ? 'Vaciar lista (0)'
                      : `Sustituir lista (${parsedEmails.validEmails.length})`
                    : `Procesar lista (${parsedEmails.validEmails.length})`}
                </button>
              ) : (
                <button
                  type="submit"
                  form="roster-action-form"
                  className="btn-primary"
                  disabled={actionModal.busy || !actionModal.singleEmail.trim()}
                  style={{
                    padding: '0.6rem 1.15rem',
                    fontSize: '0.86rem',
                    gap: '6px',
                    background: actionModal.action === 'remove_one' ? '#dc2626' : undefined
                  }}
                >
                  {actionModal.action === 'add_one' ? <UserPlus size={15} /> : <UserMinus size={15} />}
                  {actionModal.busy
                    ? 'Procesando en Madrid...'
                    : actionModal.action === 'add_one'
                    ? 'Comprobar y añadir'
                    : 'Quitar del censo'}
                </button>
              )}
            </div>
          </div>
        }
      >
        <form id="roster-action-form" onSubmit={handleSubmitAction} style={{ display: 'flex', flexDirection: 'column', gap: '0.95rem' }}>
          {actionModal.feedback && (
            <div
              style={{
                padding: '0.8rem 0.95rem',
                borderRadius: '10px',
                fontSize: '0.84rem',
                lineHeight: '1.45',
                background:
                  actionModal.feedback.type === 'success'
                    ? 'rgba(16, 185, 129, 0.12)'
                    : actionModal.feedback.type === 'error'
                    ? 'rgba(239, 68, 68, 0.12)'
                    : 'rgba(59, 130, 246, 0.12)',
                border: `1px solid ${
                  actionModal.feedback.type === 'success'
                    ? 'rgba(16, 185, 129, 0.35)'
                    : actionModal.feedback.type === 'error'
                    ? 'rgba(239, 68, 68, 0.35)'
                    : 'rgba(59, 130, 246, 0.35)'
                }`,
                color:
                  actionModal.feedback.type === 'success'
                    ? '#6ee7b7'
                    : actionModal.feedback.type === 'error'
                    ? '#fca5a5'
                    : '#bfdbfe'
              }}
            >
              {actionModal.feedback.text}
            </div>
          )}

          {/* --- AÑADIR / QUITAR 1 ALUMNO --- */}
          {!isListAction && (
            <>
              <div style={styles.infoNote}>
                <Info size={16} color="#93c5fd" style={{ flexShrink: 0, marginTop: '2px' }} />
                <span>
                  {actionModal.action === 'add_one'
                    ? actionModal.scope === 'imparticion'
                      ? `Introduce el usuario o correo @educa.madrid.org para añadirlo solo a ${actionModal.target?.asignaturaSigla} (sin modificar el grupo base ${actionModal.target?.grupoNombre} ni otros módulos).`
                      : 'Introduce el usuario o correo @educa.madrid.org. El servidor comprobará su hash sin duplicarlo si ya estaba registrado en el grupo.'
                    : actionModal.scope === 'imparticion'
                    ? `Introduce el usuario o correo @educa.madrid.org del alumno que no cursa ${actionModal.target?.asignaturaSigla} (baja o convalidación). Solo se retirará de tu módulo; el grupo ${actionModal.target?.grupoNombre} y el resto de asignaturas no se ven afectados.`
                    : 'Introduce el usuario o correo @educa.madrid.org del alumno que causa baja en el grupo. El servidor calculará su hash en memoria y lo retirará.'}
                </span>
              </div>

              <div>
                <label style={styles.label}>Usuario o correo de EducaMadrid</label>
                <input
                  type="text"
                  className="input-field"
                  placeholder="usuario o usuario@educa.madrid.org"
                  value={actionModal.singleEmail}
                  onChange={(e) =>
                    setActionModal((prev) => ({ ...prev, singleEmail: e.target.value }))
                  }
                  required
                  autoFocus
                />
              </div>
            </>
          )}

          {/* --- CARGAR / PASAR LISTA DE CORREOS --- */}
          {isListAction && (
            <>
              {actionModal.scope === 'imparticion' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                  <label style={styles.label}>Modo de aplicación sobre el módulo</label>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: '0.6rem' }}>
                    <button
                      type="button"
                      onClick={() =>
                        setActionModal((prev) => ({ ...prev, listMode: 'merge', confirmReplace: false }))
                      }
                      style={{
                        ...styles.modeBtn,
                        ...(actionModal.listMode === 'merge' ? styles.modeBtnActive : {})
                      }}
                    >
                      <strong>Añadir faltantes (sin borrar)</strong>
                      <span>
                        No duplica los ya existentes, añade los nuevos e informa de cuántos había que no venían en tu lista.
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setActionModal((prev) => ({ ...prev, listMode: 'replace', confirmReplace: false }))
                      }
                      style={{
                        ...styles.modeBtn,
                        ...(actionModal.listMode === 'replace' ? styles.modeBtnWarnActive : {})
                      }}
                    >
                      <strong>Sustituir lista de mi módulo</strong>
                      <span>
                        Deja únicamente esta lista en {actionModal.target?.asignaturaSigla}. <strong>No modifica el grupo {actionModal.target?.grupoNombre}</strong> ni afecta a otros profesores.
                      </span>
                    </button>
                  </div>
                </div>
              )}

              {needsReplaceConfirm && (
                <div style={styles.warnBanner}>
                  <AlertTriangle size={18} color="#fbbf24" style={{ flexShrink: 0, marginTop: '2px' }} />
                  <div style={{ fontSize: '0.82rem', lineHeight: '1.45', color: '#fde68a' }}>
                    {actionModal.scope === 'imparticion' ? (
                      <>
                        <strong>Ámbito exclusivo de tu módulo ({actionModal.target?.asignaturaSigla}):</strong>{' '}
                        esta acción ajustará quiénes cursan tu asignatura, pero{' '}
                        <strong>NO modifica ni destruye el listado del grupo {actionModal.target?.grupoNombre}</strong>{' '}
                        creado por Jefatura ni afecta a las demás asignaturas. Siempre podrás volver al listado del grupo con el botón <em>«Heredar grupo»</em>.
                      </>
                    ) : (
                      <>
                        <strong>Atención (listado base del grupo {actionModal.target?.nombre}):</strong>{' '}
                        esta operación <strong>sustituirá la lista base del grupo</strong> por la que pegues ahora (los módulos del grupo heredan de ella salvo sus ajustes propios). Los correos se convierten en hashes en memoria y nunca se guardan en claro.
                      </>
                    )}
                  </div>
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem' }}>
                  <label style={{ ...styles.label, marginBottom: 0 }}>
                    Correos del alumnado (@educa.madrid.org)
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setActionModal((prev) => ({ ...prev, showFormatHelp: !prev.showFormatHelp }))
                    }
                    title="Formas admitidas: CSV/Excel de Moodle, correos completos (@educa.madrid.org) o solo usuarios sin @ (uno por línea o separados por comas o punto y coma). Haz clic para ver ejemplos."
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      padding: '2px 7px',
                      borderRadius: '999px',
                      border: '1px solid rgba(147, 197, 253, 0.35)',
                      background: actionModal.showFormatHelp
                        ? 'rgba(59, 130, 246, 0.22)'
                        : 'rgba(59, 130, 246, 0.1)',
                      color: '#93c5fd',
                      fontSize: '0.73rem',
                      fontWeight: '600',
                      cursor: 'pointer'
                    }}
                  >
                    <HelpCircle size={13} />
                    Formatos admitidos
                  </button>
                </div>
                <div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".xlsx,.xls,.ods,.csv"
                    onChange={handleFileImport}
                    style={{ display: 'none' }}
                  />
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => fileInputRef.current?.click()}
                    style={{ padding: '0.35rem 0.75rem', fontSize: '0.78rem', gap: '6px' }}
                  >
                    <Upload size={14} /> Importar Moodle / Excel / CSV
                  </button>
                </div>
              </div>

              {actionModal.showFormatHelp && (
                <div
                  style={{
                    padding: '0.7rem 0.9rem',
                    borderRadius: '10px',
                    background: 'rgba(59, 130, 246, 0.09)',
                    border: '1px solid rgba(59, 130, 246, 0.28)',
                    fontSize: '0.78rem',
                    lineHeight: '1.45',
                    color: '#dbeafe'
                  }}
                >
                  <strong style={{ color: '#93c5fd', display: 'block', marginBottom: '0.25rem' }}>
                    Formatos que reconoce automáticamente:
                  </strong>
                  <ul style={{ margin: 0, paddingLeft: '1.15rem', display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                    <li>
                      <strong>Exportación de Moodle / Excel / CSV:</strong> archivo <code>.csv</code>, <code>.xlsx</code>, <code>.ods</code> o texto copiado tal cual con nombres, comillas y comas finales (extrae solo los correos y omite automáticamente a los profesores del centro).
                    </li>
                    <li>
                      <strong>Correos completos:</strong> <code>alumno1@educa.madrid.org</code> (uno por línea o separados por comas, <code>;</code> o espacios).
                    </li>
                    <li>
                      <strong>Solo usuarios (sin dominio):</strong> <code>t1, t2, t3</code> o uno por línea (añade <code>@educa.madrid.org</code> automáticamente; no mezclar con correos con <code>@</code> en el mismo pegado).
                    </li>
                  </ul>
                </div>
              )}

              <textarea
                className="input-field"
                rows={7}
                placeholder="Pega correos o usuarios (ej.: t1, t2, t3 · uno por línea · o texto/CSV copiado de Moodle o Excel)..."
                value={actionModal.rawEmailsText}
                onChange={(e) =>
                  setActionModal((prev) => ({
                    ...prev,
                    rawEmailsText: e.target.value,
                    confirmReplace: false
                  }))
                }
                style={{ fontFamily: 'monospace', fontSize: '0.82rem', resize: 'vertical' }}
              />

              <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                Correos válidos: <strong style={{ color: '#34d399' }}>{parsedEmails.validEmails.length}</strong>
                {parsedEmails.duplicateCount > 0 && ` · Duplicados ignorados: ${parsedEmails.duplicateCount}`}
                {parsedEmails.staffSkippedCount > 0 && ` · Profesores omitidos: ${parsedEmails.staffSkippedCount}`}
                {parsedEmails.invalidCount > 0 && (
                  <span style={{ color: '#fbbf24' }}>{` · No válidos: ${parsedEmails.invalidCount}`}</span>
                )}
              </div>
            </>
          )}
        </form>
      </Modal>

      {/* ================= MODAL RESTAURAR HERENCIA DE GRUPO ================= */}
      <Modal
        isOpen={resetInheritModal.isOpen}
        onClose={() =>
          !resetInheritModal.busy &&
          setResetInheritModal({ isOpen: false, target: null, busy: false })
        }
        title={`Heredar listado del grupo · ${resetInheritModal.target?.asignaturaSigla || ''} (${resetInheritModal.target?.grupoNombre || ''})`}
        maxWidth="520px"
        footer={
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem', width: '100%' }}>
            <button
              type="button"
              className="btn-secondary"
              disabled={resetInheritModal.busy}
              onClick={() => setResetInheritModal({ isOpen: false, target: null, busy: false })}
              style={{ padding: '0.6rem 1.1rem', fontSize: '0.86rem' }}
            >
              Cancelar
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={resetInheritModal.busy}
              onClick={handleConfirmResetInherit}
              style={{ padding: '0.6rem 1.15rem', fontSize: '0.86rem', gap: '6px' }}
            >
              <RotateCcw size={15} />
              {resetInheritModal.busy ? 'Restaurando...' : 'Restaurar herencia del grupo'}
            </button>
          </div>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
          <div style={styles.infoNote}>
            <Info size={18} color="#93c5fd" style={{ flexShrink: 0, marginTop: '2px' }} />
            <div style={{ fontSize: '0.84rem', lineHeight: '1.5', color: '#dbeafe' }}>
              Se descartarán las altas y bajas propias de{' '}
              <strong>{resetInheritModal.target?.asignaturaSigla}</strong> y el módulo volverá a{' '}
              <strong>heredar exactamente el listado oficial del grupo {resetInheritModal.target?.grupoNombre}</strong>{' '}
              ({imparticionesSummary[resetInheritModal.target?.id]?.groupCount ?? 0} alumnos). El listado del grupo y los demás módulos no se ven afectados.
            </div>
          </div>
        </div>
      </Modal>

      {/* ================= MODAL PURGA ANUAL ================= */}
      <Modal
        isOpen={purgeModal.isOpen}
        onClose={() => !purgeModal.busy && setPurgeModal({ isOpen: false, confirmChecked: false, busy: false })}
        title={`Purga anual del censo · Curso ${selectedYearObj?.nombre || ''}`}
        maxWidth="540px"
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <div style={styles.dangerBanner}>
            <AlertTriangle size={20} color="#f87171" style={{ flexShrink: 0, marginTop: '2px' }} />
            <div style={{ fontSize: '0.84rem', lineHeight: '1.5', color: '#fecaca' }}>
              Esta acción elimina <strong>definitivamente</strong> todos los ficheros cifrados de grupos, sales de grupo y ajustes de imparticiones del curso <strong>{selectedYearObj?.nombre}</strong> en Cloud EducaMadrid (cumplimiento Art. 5.1.e RGPD al cierre de curso). Las estadísticas anónimas de encuestas ya cerradas se conservan intactas.
            </div>
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.84rem', color: '#fca5a5', cursor: 'pointer', fontWeight: '600' }}>
            <input
              type="checkbox"
              checked={purgeModal.confirmChecked}
              onChange={(e) =>
                setPurgeModal((prev) => ({ ...prev, confirmChecked: e.target.checked }))
              }
            />
            Confirmo que deseo purgar todo el censo cifrado de este curso
          </label>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem' }}>
            <button
              type="button"
              className="btn-secondary"
              disabled={purgeModal.busy}
              onClick={() => setPurgeModal({ isOpen: false, confirmChecked: false, busy: false })}
            >
              Cancelar
            </button>
            <button
              type="button"
              className="btn-primary"
              style={{ background: '#dc2626', gap: '6px' }}
              disabled={purgeModal.busy || !purgeModal.confirmChecked}
              onClick={handlePurgeYear}
            >
              <Trash2 size={15} />
              {purgeModal.busy ? 'Purgando...' : 'Purgar curso completo'}
            </button>
          </div>
        </div>
      </Modal>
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
    marginBottom: '1.15rem'
  },
  title: {
    fontSize: '1.65rem',
    fontWeight: '800',
    letterSpacing: '-0.02em'
  },
  subtitle: {
    fontSize: '0.86rem',
    color: 'var(--text-secondary)',
    marginTop: '0.2rem'
  },
  headerToolbar: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.55rem',
    flexWrap: 'wrap'
  },
  yearSelect: {
    height: '36px',
    padding: '0 2rem 0 0.75rem',
    minWidth: '125px',
    width: 'auto',
    fontSize: '0.84rem',
    borderRadius: '9px'
  },
  privacyBanner: {
    display: 'flex',
    gap: '0.75rem',
    alignItems: 'flex-start',
    padding: '0.9rem 1.05rem',
    borderRadius: '12px',
    background: 'rgba(16, 185, 129, 0.08)',
    border: '1px solid rgba(16, 185, 129, 0.25)',
    marginBottom: '1.15rem'
  },
  errorBanner: {
    display: 'flex',
    gap: '0.6rem',
    alignItems: 'center',
    padding: '0.85rem 1rem',
    borderRadius: '10px',
    background: 'rgba(239, 68, 68, 0.12)',
    border: '1px solid rgba(239, 68, 68, 0.35)',
    color: '#fca5a5',
    fontSize: '0.84rem',
    marginBottom: '1rem'
  },
  tabsRow: {
    display: 'flex',
    gap: '0.5rem',
    flexWrap: 'wrap',
    marginBottom: '1.25rem'
  },
  tabBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '7px',
    padding: '0.55rem 1rem',
    borderRadius: '10px',
    background: 'rgba(255,255,255,0.04)',
    border: '1px solid var(--border-color)',
    color: 'var(--text-secondary)',
    fontSize: '0.85rem',
    fontWeight: '600',
    cursor: 'pointer'
  },
  tabBtnActive: {
    background: 'rgba(99, 102, 241, 0.2)',
    borderColor: 'rgba(99, 102, 241, 0.5)',
    color: '#fff'
  },
  cardsGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(330px, 1fr))',
    gap: '1rem'
  },
  card: {
    padding: '1.15rem 1.25rem',
    borderRadius: '16px',
    display: 'flex',
    flexDirection: 'column',
    gap: '0.85rem'
  },
  emptyCard: {
    gridColumn: '1 / -1',
    padding: '3rem 1.5rem',
    textAlign: 'center',
    borderRadius: '16px',
    color: 'var(--text-secondary)'
  },
  cardTop: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: '0.75rem'
  },
  cardTitle: {
    fontSize: '1.2rem',
    fontWeight: '800'
  },
  cardSub: {
    fontSize: '0.8rem',
    color: 'var(--text-secondary)',
    marginTop: '0.2rem'
  },
  countPill: {
    padding: '0.3rem 0.7rem',
    borderRadius: '999px',
    fontSize: '0.8rem',
    fontWeight: '800',
    border: '1px solid',
    whiteSpace: 'nowrap'
  },
  siglaChip: {
    fontSize: '0.76rem',
    fontWeight: '800',
    padding: '2px 8px',
    borderRadius: '6px',
    background: 'rgba(99, 102, 241, 0.22)',
    color: '#c7d2fe',
    border: '1px solid rgba(99, 102, 241, 0.35)'
  },
  metaLine: {
    fontSize: '0.76rem',
    color: 'var(--text-secondary)'
  },
  actionsRow: {
    display: 'flex',
    gap: '0.45rem',
    flexWrap: 'wrap',
    marginTop: 'auto',
    paddingTop: '0.35rem',
    borderTop: '1px solid rgba(255,255,255,0.06)'
  },
  actionBtn: {
    padding: '0.4rem 0.72rem',
    fontSize: '0.78rem',
    gap: '5px'
  },
  label: {
    display: 'block',
    fontSize: '0.82rem',
    fontWeight: '600',
    color: 'var(--text-primary)',
    marginBottom: '0.35rem'
  },
  infoNote: {
    display: 'flex',
    gap: '0.6rem',
    alignItems: 'flex-start',
    padding: '0.75rem 0.9rem',
    borderRadius: '10px',
    background: 'rgba(59, 130, 246, 0.1)',
    border: '1px solid rgba(59, 130, 246, 0.28)',
    color: '#bfdbfe',
    fontSize: '0.82rem',
    lineHeight: '1.45'
  },
  warnBanner: {
    display: 'flex',
    gap: '0.65rem',
    alignItems: 'flex-start',
    padding: '0.75rem 0.9rem',
    borderRadius: '10px',
    background: 'rgba(245, 158, 11, 0.1)',
    border: '1px solid rgba(245, 158, 11, 0.32)'
  },
  dangerBanner: {
    display: 'flex',
    gap: '0.7rem',
    alignItems: 'flex-start',
    padding: '0.85rem 0.95rem',
    borderRadius: '10px',
    background: 'rgba(239, 68, 68, 0.1)',
    border: '1px solid rgba(239, 68, 68, 0.35)'
  },
  modeBtn: {
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
    textAlign: 'left',
    padding: '0.75rem 0.85rem',
    borderRadius: '10px',
    background: 'rgba(255,255,255,0.03)',
    border: '1px solid var(--border-color)',
    color: 'var(--text-secondary)',
    fontSize: '0.78rem',
    lineHeight: '1.4',
    cursor: 'pointer'
  },
  modeBtnActive: {
    background: 'rgba(99, 102, 241, 0.16)',
    borderColor: 'rgba(99, 102, 241, 0.55)',
    color: '#e2e8f0'
  },
  modeBtnWarnActive: {
    background: 'rgba(245, 158, 11, 0.14)',
    borderColor: 'rgba(245, 158, 11, 0.5)',
    color: '#fef3c7'
  }
};
