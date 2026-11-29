import { useState, useEffect, useMemo, useRef } from 'react';
import { db, auth } from '../../config/firebase';
import {
  collection,
  query,
  where,
  getDocs,
  getDoc,
  doc,
  setDoc,
  deleteDoc,
  onSnapshot,
  writeBatch,
  serverTimestamp
} from 'firebase/firestore';
import {
  Users,
  Upload,
  Plus,
  Lock,
  Unlock,
  Search,
  Edit2,
  CheckCircle2,
  AlertTriangle,
  UserPlus,
  BookOpen,
  ShieldAlert,
  FileSpreadsheet,
  X
} from 'lucide-react';
import Modal from '../../components/common/Modal';
import { normalizePersonName } from '../../utils/nameUtils';
import {
  formatStudentEmail,
  isTempTestEmail,
  TEMP_TEST_STUDENT_EMAILS
} from '../../config/surveysConfig';
import { buildGroupStudentDocId } from '../../utils/surveyMetrics';
import {
  parseMoodleStudentFile,
  computeEffectiveStudents
} from '../../utils/studentRosterUtils';

export default function StudentsRoster() {
  const activeIesId = localStorage.getItem('activeIesId');
  const activeRole = localStorage.getItem('activeRole') || 'profesor';
  const isDeptHead = activeRole === 'jefe_departamento' || activeRole === 'superadmin';

  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('grupos'); // 'grupos' | 'modulos'
  const [userProfile, setUserProfile] = useState(null);
  const [userDept, setUserDept] = useState('');
  const [academicYears, setAcademicYears] = useState([]);
  const [selectedYearId, setSelectedYearId] = useState('');

  // Datos del año seleccionado
  const [groups, setGroups] = useState([]);
  const [assignments, setAssignments] = useState([]);
  const [staffEmails, setStaffEmails] = useState(new Set());
  const [allYearStudents, setAllYearStudents] = useState([]); // para selector de repetidores y contadores
  const [groupLocksMap, setGroupLocksMap] = useState({});
  const [overridesMap, setOverridesMap] = useState({});

  // Selección actual en Tab 1 (Grupos)
  const [selectedGroupId, setSelectedGroupId] = useState('');
  const [groupStudents, setGroupStudents] = useState([]);
  const [groupCenso, setGroupCenso] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');

  // Modales CRUD Alumno
  const [studentModal, setStudentModal] = useState({
    isOpen: false,
    editing: null,
    nombre: '',
    apellidos: '',
    email: '',
    loadedUpdatedAt: null,
    error: null
  });
  const [deleteConfirm, setDeleteConfirm] = useState({ isOpen: false, student: null });
  const [lockConfirm, setLockConfirm] = useState({ isOpen: false, targetLocked: true });

  // Modal Importación Moodle Excel/CSV
  const [importModal, setImportModal] = useState({
    isOpen: false,
    fileName: '',
    rows: [],
    error: null,
    parsing: false
  });
  const fileInputRef = useRef(null);

  // Modal Ajuste por Módulo (Tab 2)
  const [moduleModal, setModuleModal] = useState({
    isOpen: false,
    assignment: null,
    excludedEmails: [],
    extraStudents: [],
    searchBase: '',
    searchOther: '',
    manualNombre: '',
    manualApellidos: '',
    manualEmail: '',
    manualError: null
  });

  // Feedback / Processing
  const [isProcessing, setIsProcessing] = useState(false);
  const [toast, setToast] = useState(null);
  const [infoModal, setInfoModal] = useState({ isOpen: false, title: '', message: '' });

  const showToast = (message, type = 'success') => {
    setToast({ message, type });
    setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 4000);
  };

  // 1. Cargar perfil, años académicos y correos de profesores del centro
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
        setUserProfile(prof);
        const myRole = prof?.roles?.find(
          (r) => r.rol === activeRole && r.iesId === activeIesId
        );
        setUserDept(myRole?.departamento || '');

        const years = yearsSnap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .sort((a, b) => (Number(b.añoInicio) || 0) - (Number(a.añoInicio) || 0));
        setAcademicYears(years);

        const now = new Date();
        const currentYearStart = now.getMonth() >= 8 ? now.getFullYear() : now.getFullYear() - 1;
        const currentYear = years.find((y) => Number(y.añoInicio) === currentYearStart) || years[0];
        if (currentYear) setSelectedYearId(currentYear.id);

        const emailsSet = new Set();
        staffSnap.docs.forEach((d) => {
          const e = d.data()?.email?.trim().toLowerCase();
          if (e && !isTempTestEmail(e)) emailsSet.add(e);
        });
        setStaffEmails(emailsSet);
      } catch (err) {
        console.error('Error cargando datos iniciales de alumnado:', err);
      } finally {
        setLoading(false);
      }
    };
    fetchInitial();
  }, [activeIesId, activeRole]);

  // 2. Cargar grupos e imparticiones del año seleccionado
  useEffect(() => {
    if (!activeIesId || !selectedYearId || !auth.currentUser) return;
    if (isDeptHead && activeRole === 'jefe_departamento' && !userDept) return;

    const loadYearData = async () => {
      setLoading(true);
      try {
        // Imparticiones según rol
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

        const [assignSnap, groupsSnap, censosSnap, overridesSnap, allStudentsSnap] = await Promise.all([
          getDocs(qAssign),
          getDocs(
            query(
              collection(db, 'ies_grupos'),
              where('iesId', '==', activeIesId),
              where('cursoAcademicoId', '==', selectedYearId)
            )
          ),
          getDocs(
            query(
              collection(db, 'ies_grupos_censo'),
              where('iesId', '==', activeIesId),
              where('cursoAcademicoId', '==', selectedYearId)
            )
          ),
          getDocs(
            query(
              collection(db, 'ies_imparticion_alumnos'),
              where('iesId', '==', activeIesId),
              where('cursoAcademicoId', '==', selectedYearId)
            )
          ),
          getDocs(
            query(
              collection(db, 'ies_grupos_alumnos'),
              where('iesId', '==', activeIesId),
              where('cursoAcademicoId', '==', selectedYearId)
            )
          )
        ]);

        const assignsData = assignSnap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .sort((a, b) => {
            const gCmp = (a.grupoNombre || '').localeCompare(b.grupoNombre || '', 'es', { numeric: true });
            if (gCmp !== 0) return gCmp;
            return (a.asignaturaSigla || '').localeCompare(b.asignaturaSigla || '', 'es');
          });
        setAssignments(assignsData);

        const allGroups = groupsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
        const allowedGroupIds = new Set(assignsData.map((a) => a.grupoId).filter(Boolean));

        // Grupos relevantes: los que tienen imparticiones visibles (y si es jefe dpto, también grupos del dpto)
        let visibleGroups = allGroups.filter((g) => allowedGroupIds.has(g.id));
        if (visibleGroups.length === 0 && assignsData.length > 0) {
          // Fallback por si alguna impartición tiene grupoId distinto pero grupoNombre válido
          const fallbackMap = {};
          assignsData.forEach((a) => {
            if (a.grupoId && !fallbackMap[a.grupoId]) {
              fallbackMap[a.grupoId] = {
                id: a.grupoId,
                nombre: a.grupoNombre || 'Grupo',
                titulacionNombre: a.titulacionNombre || '',
                cursoAcademicoId: selectedYearId
              };
            }
          });
          visibleGroups = Object.values(fallbackMap);
        }

        visibleGroups.sort((a, b) =>
          (a.nombre || '').localeCompare(b.nombre || '', 'es', { numeric: true })
        );
        setGroups(visibleGroups);

        // Mantener grupo seleccionado si sigue existiendo
        setSelectedGroupId((prev) => {
          if (prev && visibleGroups.some((g) => g.id === prev)) return prev;
          return visibleGroups[0]?.id || '';
        });

        const locks = {};
        censosSnap.docs.forEach((d) => {
          locks[d.id] = { id: d.id, ...d.data() };
        });
        setGroupLocksMap(locks);

        const ovMap = {};
        overridesSnap.docs.forEach((d) => {
          ovMap[d.id] = { id: d.id, ...d.data() };
        });
        setOverridesMap(ovMap);

        setAllYearStudents(allStudentsSnap.docs.map((d) => ({ id: d.id, ...d.data() })));
      } catch (err) {
        console.error('Error cargando alumnado del curso:', err);
      } finally {
        setLoading(false);
      }
    };

    loadYearData();
  }, [activeIesId, selectedYearId, activeRole, userDept, isDeptHead]);

  // 3. Suscripción en tiempo real (onSnapshot) al grupo seleccionado para soporte concurrente
  useEffect(() => {
    if (!selectedGroupId || !activeIesId) {
      return;
    }

    const qStudents = query(
      collection(db, 'ies_grupos_alumnos'),
      where('grupoId', '==', selectedGroupId)
    );

    const unsubStudents = onSnapshot(
      qStudents,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .sort((a, b) => {
            const kA = `${a.apellidos || ''}, ${a.nombre || ''}`;
            const kB = `${b.apellidos || ''}, ${b.nombre || ''}`;
            return kA.localeCompare(kB, 'es', { sensitivity: 'base' });
          });
        setGroupStudents(list);

        // Sincronizar también el cache global del año para los contadores
        setAllYearStudents((prev) => {
          const others = prev.filter((s) => s.grupoId !== selectedGroupId);
          return [...others, ...list];
        });
      },
      (err) => console.error('Error en snapshot de alumnos del grupo:', err)
    );

    const unsubCenso = onSnapshot(
      doc(db, 'ies_grupos_censo', selectedGroupId),
      (snap) => {
        const data = snap.exists() ? { id: snap.id, ...snap.data() } : null;
        setGroupCenso(data);
        setGroupLocksMap((prev) => ({ ...prev, [selectedGroupId]: data }));
      },
      (err) => console.error('Error en snapshot de bloqueo de grupo:', err)
    );

    return () => {
      unsubStudents();
      unsubCenso();
    };
  }, [selectedGroupId, activeIesId]);

  const currentUserName = useMemo(() => {
    if (userProfile) {
      return `${userProfile.nombre || ''} ${userProfile.apellidos || ''}`.trim();
    }
    return auth.currentUser?.email || 'Profesor';
  }, [userProfile]);

  const selectedGroup = useMemo(
    () => groups.find((g) => g.id === selectedGroupId) || null,
    [groups, selectedGroupId]
  );

  const isSelectedGroupLocked = !!groupCenso?.locked;
  const canEditSelectedGroup = !isSelectedGroupLocked;

  const studentCountByGroup = useMemo(() => {
    const map = {};
    allYearStudents.forEach((s) => {
      map[s.grupoId] = (map[s.grupoId] || 0) + 1;
    });
    return map;
  }, [allYearStudents]);

  const filteredGroupStudents = useMemo(() => {
    if (!searchTerm.trim()) return groupStudents;
    const t = searchTerm.trim().toLowerCase();
    return groupStudents.filter(
      (s) =>
        (s.nombre || '').toLowerCase().includes(t) ||
        (s.apellidos || '').toLowerCase().includes(t) ||
        (s.email || '').toLowerCase().includes(t)
    );
  }, [groupStudents, searchTerm]);

  // --- ACCIONES TAB 1: GESTIÓN DE ALUMNOS DEL GRUPO ---

  const openAddStudent = (prefill = null) => {
    if (!canEditSelectedGroup) return;
    setStudentModal({
      isOpen: true,
      editing: null,
      nombre: prefill?.nombre || '',
      apellidos: prefill?.apellidos || '',
      email: prefill?.email || '',
      loadedUpdatedAt: null,
      error: null
    });
  };

  const openEditStudent = (student) => {
    if (!canEditSelectedGroup) return;
    setStudentModal({
      isOpen: true,
      editing: student,
      nombre: student.nombre || '',
      apellidos: student.apellidos || '',
      email: student.email || '',
      loadedUpdatedAt: student.updatedAt?.toMillis?.() || null,
      error: null
    });
  };

  const handleSaveStudent = async (e) => {
    e.preventDefault();
    if (!selectedGroup || !canEditSelectedGroup) return;

    const { email: cleanEmail, error: emailErr } = formatStudentEmail(studentModal.email);
    if (emailErr) {
      setStudentModal((prev) => ({ ...prev, error: emailErr }));
      return;
    }

    const nombre = normalizePersonName(studentModal.nombre);
    const apellidos = normalizePersonName(studentModal.apellidos, { isSurname: true });
    if (!nombre || !apellidos) {
      setStudentModal((prev) => ({ ...prev, error: 'Nombre y apellidos son obligatorios.' }));
      return;
    }

    setIsProcessing(true);
    try {
      const newDocId = buildGroupStudentDocId(selectedGroup.id, cleanEmail);
      const editing = studentModal.editing;

      // Control de concurrencia optimista si se está editando un registro existente
      if (editing) {
        const liveSnap = await getDoc(doc(db, 'ies_grupos_alumnos', editing.id));
        if (liveSnap.exists()) {
          const liveMillis = liveSnap.data()?.updatedAt?.toMillis?.() || null;
          if (
            studentModal.loadedUpdatedAt &&
            liveMillis &&
            liveMillis !== studentModal.loadedUpdatedAt
          ) {
            const editor = liveSnap.data()?.updatedByName || 'otro compañero';
            const proceed = window.confirm(
              `Atención: ${editor} ha modificado este alumno mientras lo editabas. ¿Deseas guardar tus cambios igualmente?`
            );
            if (!proceed) {
              setIsProcessing(false);
              return;
            }
          }
        }
      } else {
        // Al crear nuevo, comprobar que no exista ya ese correo en el grupo
        const existingSnap = await getDoc(doc(db, 'ies_grupos_alumnos', newDocId));
        if (existingSnap.exists()) {
          setStudentModal((prev) => ({
            ...prev,
            error: `El correo ${cleanEmail} ya existe en este grupo.`
          }));
          setIsProcessing(false);
          return;
        }
      }

      const payload = {
        iesId: activeIesId,
        cursoAcademicoId: selectedYearId,
        grupoId: selectedGroup.id,
        grupoNombre: selectedGroup.nombre,
        nombre,
        apellidos,
        email: cleanEmail,
        activo: true,
        updatedBy: auth.currentUser.uid,
        updatedByName: currentUserName,
        updatedAt: serverTimestamp()
      };

      if (editing && editing.id !== newDocId) {
        // Cambio de email -> mover documento atómicamente con writeBatch
        const batch = writeBatch(db);
        batch.set(doc(db, 'ies_grupos_alumnos', newDocId), {
          ...payload,
          createdBy: editing.createdBy || auth.currentUser.uid,
          createdByName: editing.createdByName || currentUserName,
          createdAt: editing.createdAt || serverTimestamp()
        });
        batch.delete(doc(db, 'ies_grupos_alumnos', editing.id));
        await batch.commit();
      } else {
        await setDoc(
          doc(db, 'ies_grupos_alumnos', newDocId),
          editing
            ? payload
            : {
                ...payload,
                createdBy: auth.currentUser.uid,
                createdByName: currentUserName,
                createdAt: serverTimestamp()
              },
          { merge: true }
        );
      }

      setStudentModal({
        isOpen: false,
        editing: null,
        nombre: '',
        apellidos: '',
        email: '',
        loadedUpdatedAt: null,
        error: null
      });
      showToast(editing ? 'Datos del alumno actualizados.' : 'Alumno añadido al grupo.');
    } catch (err) {
      console.error('Error guardando alumno:', err);
      setStudentModal((prev) => ({ ...prev, error: 'No se pudo guardar el alumno.' }));
    } finally {
      setIsProcessing(false);
    }
  };

  const handleDeleteStudent = async () => {
    if (!deleteConfirm.student || !canEditSelectedGroup) return;
    setIsProcessing(true);
    try {
      await deleteDoc(doc(db, 'ies_grupos_alumnos', deleteConfirm.student.id));
      setDeleteConfirm({ isOpen: false, student: null });
      showToast('Alumno eliminado del grupo.');
    } catch (err) {
      console.error('Error eliminando alumno:', err);
      showToast('Error al eliminar el alumno.', 'error');
    } finally {
      setIsProcessing(false);
    }
  };

  // --- IMPORTACIÓN EXCEL / CSV DE MOODLE ---

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';

    setImportModal({
      isOpen: true,
      fileName: file.name,
      rows: [],
      error: null,
      parsing: true
    });

    try {
      const existingEmails = new Set(groupStudents.map((s) => s.email?.toLowerCase()));
      const parsedRows = await parseMoodleStudentFile(file, staffEmails, existingEmails);
      setImportModal({
        isOpen: true,
        fileName: file.name,
        rows: parsedRows,
        error: parsedRows.length === 0 ? 'No se encontraron filas de alumnos en el archivo.' : null,
        parsing: false
      });
    } catch (err) {
      setImportModal({
        isOpen: true,
        fileName: file.name,
        rows: [],
        error: err.message || 'No se pudo leer el archivo.',
        parsing: false
      });
    }
  };

  const toggleImportRow = (idx) => {
    setImportModal((prev) => {
      const next = [...prev.rows];
      if (next[idx].status === 'invalid' || next[idx].status === 'duplicate') return prev;
      next[idx] = { ...next[idx], selected: !next[idx].selected };
      return { ...prev, rows: next };
    });
  };

  const handleConfirmImport = async () => {
    if (!selectedGroup || !canEditSelectedGroup) return;
    const toImport = importModal.rows.filter((r) => r.selected);
    if (toImport.length === 0) return;

    setIsProcessing(true);
    try {
      // Firestore batch soporta hasta 500 operaciones
      const chunks = [];
      for (let i = 0; i < toImport.length; i += 400) {
        chunks.push(toImport.slice(i, i + 400));
      }

      for (const chunk of chunks) {
        const batch = writeBatch(db);
        chunk.forEach((row) => {
          const docId = buildGroupStudentDocId(selectedGroup.id, row.email);
          batch.set(
            doc(db, 'ies_grupos_alumnos', docId),
            {
              iesId: activeIesId,
              cursoAcademicoId: selectedYearId,
              grupoId: selectedGroup.id,
              grupoNombre: selectedGroup.nombre,
              nombre: row.nombre,
              apellidos: row.apellidos,
              email: row.email.toLowerCase(),
              activo: true,
              updatedBy: auth.currentUser.uid,
              updatedByName: currentUserName,
              updatedAt: serverTimestamp()
            },
            { merge: true }
          );
        });
        await batch.commit();
      }

      await setDoc(
        doc(db, 'ies_grupos_censo', selectedGroup.id),
        {
          iesId: activeIesId,
          cursoAcademicoId: selectedYearId,
          grupoId: selectedGroup.id,
          grupoNombre: selectedGroup.nombre,
          lastImportBy: auth.currentUser.uid,
          lastImportByName: currentUserName,
          lastImportAt: serverTimestamp()
        },
        { merge: true }
      );

      setImportModal({ isOpen: false, fileName: '', rows: [], error: null, parsing: false });
      showToast(`Se han importado/actualizado ${toImport.length} alumnos en ${selectedGroup.nombre}.`);
    } catch (err) {
      console.error('Error importando alumnos:', err);
      showToast('Error al importar el listado de alumnos.', 'error');
    } finally {
      setIsProcessing(false);
    }
  };

  // --- BLOQUEO / DESBLOQUEO DE GRUPO ---

  const handleConfirmLockToggle = async () => {
    if (!selectedGroup) return;
    const targetLocked = lockConfirm.targetLocked;
    if (!targetLocked && !isDeptHead) return;

    setIsProcessing(true);
    try {
      const updatePayload = targetLocked
        ? {
            iesId: activeIesId,
            cursoAcademicoId: selectedYearId,
            grupoId: selectedGroup.id,
            grupoNombre: selectedGroup.nombre,
            locked: true,
            lockedBy: auth.currentUser.uid,
            lockedByName: currentUserName,
            lockedAt: serverTimestamp()
          }
        : {
            locked: false,
            unlockedBy: auth.currentUser.uid,
            unlockedByName: currentUserName,
            unlockedAt: serverTimestamp()
          };

      await setDoc(doc(db, 'ies_grupos_censo', selectedGroup.id), updatePayload, { merge: true });
      setLockConfirm({ isOpen: false, targetLocked: true });
      showToast(
        targetLocked
          ? `Listado de ${selectedGroup.nombre} bloqueado.`
          : `Listado de ${selectedGroup.nombre} desbloqueado.`
      );
    } catch (err) {
      console.error('Error cambiando bloqueo del grupo:', err);
      showToast('No se pudo cambiar el estado del bloqueo.', 'error');
    } finally {
      setIsProcessing(false);
    }
  };

  // --- ACCIONES TAB 2: AJUSTE DE ALUMNADO POR MÓDULO ---

  const openModuleAdjustModal = (assignment) => {
    const ov = overridesMap[assignment.id] || {};
    setModuleModal({
      isOpen: true,
      assignment,
      excludedEmails: [...(ov.excludedEmails || [])],
      extraStudents: [...(ov.extraStudents || [])],
      searchBase: '',
      searchOther: '',
      manualNombre: '',
      manualApellidos: '',
      manualEmail: '',
      manualError: null
    });
  };

  const toggleBaseStudentInModule = (email) => {
    const clean = email.toLowerCase();
    setModuleModal((prev) => {
      const exists = prev.excludedEmails.includes(clean);
      return {
        ...prev,
        excludedEmails: exists
          ? prev.excludedEmails.filter((e) => e !== clean)
          : [...prev.excludedEmails, clean]
      };
    });
  };

  const addExtraStudentToModule = (st) => {
    const clean = (st.email || '').trim().toLowerCase();
    if (!clean) return;
    setModuleModal((prev) => {
      if (prev.extraStudents.some((e) => e.email.toLowerCase() === clean)) return prev;
      return {
        ...prev,
        extraStudents: [
          ...prev.extraStudents,
          {
            nombre: st.nombre,
            apellidos: st.apellidos,
            email: clean,
            originGroup: st.grupoNombre || st.originGroup || 'Manual'
          }
        ]
      };
    });
  };

  const handleAddManualExtraStudent = () => {
    const { email: cleanEmail, error } = formatStudentEmail(moduleModal.manualEmail);
    if (error) {
      setModuleModal((prev) => ({ ...prev, manualError: error }));
      return;
    }
    const nombre = normalizePersonName(moduleModal.manualNombre);
    const apellidos = normalizePersonName(moduleModal.manualApellidos, { isSurname: true });
    if (!nombre || !apellidos) {
      setModuleModal((prev) => ({ ...prev, manualError: 'Introduce nombre y apellidos.' }));
      return;
    }

    // Comprobar que no esté ya en el grupo base
    const baseStudents = allYearStudents.filter(
      (s) => s.grupoId === moduleModal.assignment?.grupoId
    );
    if (baseStudents.some((s) => s.email?.toLowerCase() === cleanEmail)) {
      // Si estaba excluido, lo reactivamos
      setModuleModal((prev) => ({
        ...prev,
        excludedEmails: prev.excludedEmails.filter((e) => e !== cleanEmail),
        manualNombre: '',
        manualApellidos: '',
        manualEmail: '',
        manualError: null
      }));
      return;
    }

    addExtraStudentToModule({ nombre, apellidos, email: cleanEmail, originGroup: 'Manual' });
    setModuleModal((prev) => ({
      ...prev,
      manualNombre: '',
      manualApellidos: '',
      manualEmail: '',
      manualError: null
    }));
  };

  const removeExtraStudentFromModule = (email) => {
    setModuleModal((prev) => ({
      ...prev,
      extraStudents: prev.extraStudents.filter((s) => s.email.toLowerCase() !== email.toLowerCase())
    }));
  };

  const handleSaveModuleAdjustments = async () => {
    const assign = moduleModal.assignment;
    if (!assign) return;

    setIsProcessing(true);
    try {
      const extraEmails = moduleModal.extraStudents.map((s) => s.email.toLowerCase());
      const payload = {
        iesId: activeIesId,
        cursoAcademicoId: selectedYearId,
        imparticionId: assign.id,
        grupoId: assign.grupoId,
        grupoNombre: assign.grupoNombre,
        asignaturaSigla: assign.asignaturaSigla,
        excludedEmails: moduleModal.excludedEmails,
        extraStudents: moduleModal.extraStudents,
        extraEmails,
        reviewed: true,
        reviewedBy: auth.currentUser.uid,
        reviewedByName: currentUserName,
        reviewedAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      };

      await setDoc(doc(db, 'ies_imparticion_alumnos', assign.id), payload, { merge: true });
      setOverridesMap((prev) => ({ ...prev, [assign.id]: payload }));
      setModuleModal((prev) => ({ ...prev, isOpen: false, assignment: null }));
      showToast(`Alumnado de ${assign.asignaturaSigla} (${assign.grupoNombre}) guardado y revisado.`);
    } catch (err) {
      console.error('Error guardando ajuste de módulo:', err);
      showToast('No se pudieron guardar los cambios del módulo.', 'error');
    } finally {
      setIsProcessing(false);
    }
  };

  // Datos auxiliares para el modal de ajuste por módulo
  const moduleBaseStudents = useMemo(() => {
    if (!moduleModal.assignment) return [];
    return allYearStudents
      .filter((s) => s.grupoId === moduleModal.assignment.grupoId)
      .sort((a, b) =>
        `${a.apellidos}, ${a.nombre}`.localeCompare(`${b.apellidos}, ${b.nombre}`, 'es')
      );
  }, [allYearStudents, moduleModal.assignment]);

  const otherGroupsStudents = useMemo(() => {
    if (!moduleModal.assignment) return [];
    const baseEmails = new Set(moduleBaseStudents.map((s) => s.email?.toLowerCase()));
    const extraSet = new Set(moduleModal.extraStudents.map((s) => s.email?.toLowerCase()));
    const term = moduleModal.searchOther.trim().toLowerCase();

    return allYearStudents
      .filter((s) => {
        const e = s.email?.toLowerCase();
        if (!e || baseEmails.has(e) || extraSet.has(e)) return false;
        if (!term) return true;
        return (
          (s.nombre || '').toLowerCase().includes(term) ||
          (s.apellidos || '').toLowerCase().includes(term) ||
          e.includes(term) ||
          (s.grupoNombre || '').toLowerCase().includes(term)
        );
      })
      .slice(0, 12);
  }, [allYearStudents, moduleModal.assignment, moduleBaseStudents, moduleModal.extraStudents, moduleModal.searchOther]);

  const importSummary = useMemo(() => {
    const rows = importModal.rows;
    return {
      total: rows.length,
      selected: rows.filter((r) => r.selected).length,
      newCount: rows.filter((r) => r.status === 'new').length,
      existingCount: rows.filter((r) => r.status === 'existing').length,
      staffCount: rows.filter((r) => r.status === 'staff').length,
      invalidCount: rows.filter((r) => r.status === 'invalid' || r.status === 'duplicate').length
    };
  }, [importModal.rows]);

  if (loading && groups.length === 0) {
    return (
      <div style={{ padding: '4rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
        Cargando gestión de alumnado...
      </div>
    );
  }

  return (
    <div className="animate-fade-in" style={{ maxWidth: '1280px', margin: '0 auto', paddingBottom: '2.5rem' }}>
      {/* Toast flotante */}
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
          <h1 style={styles.title}>Alumnado y Listados</h1>
          <p style={styles.subtitle}>
            {isDeptHead
              ? `Censo compartido de grupos del departamento de ${userDept || ''} y control de bloqueos`
              : 'Importa el censo desde Moodle, edita alumnos de tus grupos y ajusta los matriculados en tus módulos'}
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <label style={styles.smallLabel}>Curso Académico</label>
            <select
              className="input-field"
              value={selectedYearId}
              onChange={(e) => setSelectedYearId(e.target.value)}
              style={{ height: '38px', padding: '0 2.2rem 0 0.85rem', minWidth: '150px' }}
            >
              {academicYears.map((y) => (
                <option key={y.id} value={y.id}>
                  {y.nombre}
                </option>
              ))}
            </select>
          </div>
        </div>
      </header>

      {/* Tabs principales */}
      <div style={styles.tabsRow}>
        <button
          type="button"
          onClick={() => setActiveTab('grupos')}
          style={{
            ...styles.tabBtn,
            ...(activeTab === 'grupos' ? styles.tabBtnActive : {})
          }}
        >
          <Users size={16} />
          Listados por Grupo ({groups.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('modulos')}
          style={{
            ...styles.tabBtn,
            ...(activeTab === 'modulos' ? styles.tabBtnActive : {})
          }}
        >
          <BookOpen size={16} />
          Alumnado por Módulo ({assignments.length})
        </button>
      </div>

      {/* ================= TAB 1: LISTADOS POR GRUPO ================= */}
      {activeTab === 'grupos' && (
        <>
          {groups.length === 0 ? (
            <div className="glass-panel" style={{ padding: '3rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
              No tienes grupos asignados en este curso académico.
            </div>
          ) : (
            <>
              {/* Selector horizontal de grupos */}
              <div style={styles.groupPillsContainer}>
                {groups.map((grp) => {
                  const isSel = grp.id === selectedGroupId;
                  const count = studentCountByGroup[grp.id] || 0;
                  const locked = !!groupLocksMap[grp.id]?.locked;
                  return (
                    <button
                      key={grp.id}
                      type="button"
                      onClick={() => setSelectedGroupId(grp.id)}
                      style={{
                        ...styles.groupPill,
                        ...(isSel ? styles.groupPillActive : {})
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <span style={{ fontWeight: '700', fontSize: '0.95rem' }}>{grp.nombre}</span>
                        {locked && <Lock size={13} color="#f59e0b" title="Listado bloqueado" />}
                      </div>
                      <span
                        style={{
                          fontSize: '0.72rem',
                          color: count === 0 ? '#f87171' : isSel ? '#fff' : 'var(--text-secondary)',
                          opacity: isSel ? 0.9 : 0.85
                        }}
                      >
                        {count} {count === 1 ? 'alumno' : 'alumnos'}
                      </span>
                    </button>
                  );
                })}
              </div>

              {selectedGroup && (
                <div className="glass-panel" style={{ padding: '1.5rem', borderRadius: '18px' }}>
                  {/* Barra de estado de bloqueo y acciones */}
                  <div style={styles.rosterHeader}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                        <h2 style={{ fontSize: '1.35rem', fontWeight: '800' }}>
                          Grupo {selectedGroup.nombre}
                        </h2>
                        <span className="badge" style={{ background: 'rgba(99, 102, 241, 0.14)', color: '#a5b4fc', borderColor: 'rgba(99, 102, 241, 0.3)' }}>
                          {groupStudents.length} alumnos
                        </span>
                        {isSelectedGroupLocked ? (
                          <span className="badge" style={{ background: 'rgba(245, 158, 11, 0.16)', color: '#fbbf24', borderColor: 'rgba(245, 158, 11, 0.35)', gap: '5px' }}>
                            <Lock size={12} /> Edición bloqueada
                          </span>
                        ) : (
                          <span className="badge" style={{ background: 'rgba(16, 185, 129, 0.14)', color: '#34d399', borderColor: 'rgba(16, 185, 129, 0.3)', gap: '5px' }}>
                            <Unlock size={12} /> Edición colaborativa abierta
                          </span>
                        )}
                      </div>
                      <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginTop: '0.35rem' }}>
                        {isSelectedGroupLocked
                          ? `Bloqueado por ${groupCenso?.lockedByName || 'un profesor'}. Solo el Jefe de Departamento puede desbloquear la edición de este listado.`
                          : 'Sincronizado en tiempo real entre todos los profesores que imparten clase en este grupo.'}
                      </p>
                    </div>

                    <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap', alignItems: 'center' }}>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept=".xlsx,.xls,.ods,.csv"
                        style={{ display: 'none' }}
                        onChange={handleFileChange}
                      />

                      {canEditSelectedGroup && (
                        <>
                          <button
                            type="button"
                            className="btn-secondary"
                            onClick={() => fileInputRef.current?.click()}
                            style={styles.actionBtn}
                            title="Importar listado exportado desde Moodle (.xlsx, .xls, .ods o .csv)"
                          >
                            <Upload size={16} />
                            Importar Moodle (Excel/CSV)
                          </button>
                          <button
                            type="button"
                            className="btn-primary"
                            onClick={() => openAddStudent()}
                            style={styles.actionBtn}
                          >
                            <Plus size={16} />
                            Añadir Alumno
                          </button>
                          {groupStudents.length > 0 && (
                            <button
                              type="button"
                              className="btn-secondary"
                              onClick={() => setLockConfirm({ isOpen: true, targetLocked: true })}
                              style={{
                                ...styles.actionBtn,
                                borderColor: 'rgba(245, 158, 11, 0.4)',
                                color: '#fbbf24'
                              }}
                              title="Bloquear este listado una vez revisado para evitar cambios accidentales"
                            >
                              <Lock size={15} />
                              Bloquear listado
                            </button>
                          )}
                        </>
                      )}

                      {isSelectedGroupLocked && isDeptHead && (
                        <button
                          type="button"
                          className="btn-primary"
                          onClick={() => setLockConfirm({ isOpen: true, targetLocked: false })}
                          style={{
                            ...styles.actionBtn,
                            background: 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)'
                          }}
                        >
                          <Unlock size={16} />
                          Desbloquear listado
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Acceso rápido para añadir cuenta de prueba temporal */}
                  {canEditSelectedGroup &&
                    TEMP_TEST_STUDENT_EMAILS.length > 0 &&
                    !groupStudents.some((s) => isTempTestEmail(s.email)) && (
                      <div style={styles.testBanner}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.82rem' }}>
                          <AlertTriangle size={15} color="#fbbf24" />
                          <span>
                            <strong>Modo pruebas:</strong> Puedes añadir rápidamente la cuenta temporal{' '}
                            <code>{TEMP_TEST_STUDENT_EMAILS[0]}</code> a este grupo para probar la vista del alumno.
                          </span>
                        </div>
                        <button
                          type="button"
                          className="btn-secondary"
                          style={{ padding: '0.35rem 0.75rem', fontSize: '0.78rem', whiteSpace: 'nowrap' }}
                          onClick={() =>
                            openAddStudent({
                              nombre: 'Alberto (Prueba)',
                              apellidos: 'Alumno Test',
                              email: TEMP_TEST_STUDENT_EMAILS[0]
                            })
                          }
                        >
                          + Añadir alumno de prueba
                        </button>
                      </div>
                    )}

                  {/* Buscador */}
                  <div style={{ position: 'relative', margin: '1rem 0' }}>
                    <Search
                      size={16}
                      style={{
                        position: 'absolute',
                        left: '12px',
                        top: '50%',
                        transform: 'translateY(-50%)',
                        color: 'var(--text-secondary)'
                      }}
                    />
                    <input
                      type="text"
                      className="input-field"
                      placeholder="Buscar por nombre, apellidos o correo EducaMadrid..."
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      style={{ paddingLeft: '2.5rem', height: '38px' }}
                    />
                  </div>

                  {/* Tabla de alumnos */}
                  {filteredGroupStudents.length === 0 ? (
                    <div style={{ textAlign: 'center', padding: '3rem 1rem', color: 'var(--text-secondary)' }}>
                      <FileSpreadsheet size={40} style={{ opacity: 0.3, marginBottom: '0.75rem' }} />
                      <h3 style={{ marginBottom: '0.4rem' }}>
                        {groupStudents.length === 0
                          ? `Aún no hay alumnos registrados en ${selectedGroup.nombre}`
                          : 'No se encontraron alumnos con ese filtro'}
                      </h3>
                      {groupStudents.length === 0 && canEditSelectedGroup && (
                        <p style={{ fontSize: '0.88rem' }}>
                          Importa el Excel de participantes de Moodle (columnas Nombre, Apellido(s), Dirección de correo) o añádelos manualmente.
                        </p>
                      )}
                    </div>
                  ) : (
                    <div className="table-scroll-wrapper" style={{ maxHeight: '55vh' }}>
                      <table className="data-table" style={{ minWidth: '680px' }}>
                        <thead>
                          <tr>
                            <th style={{ width: '48px', padding: '0.65rem 0.75rem' }}>#</th>
                            <th style={{ padding: '0.65rem 0.75rem' }}>Apellidos</th>
                            <th style={{ padding: '0.65rem 0.75rem' }}>Nombre</th>
                            <th style={{ padding: '0.65rem 0.75rem' }}>Correo EducaMadrid</th>
                            <th style={{ padding: '0.65rem 0.75rem' }}>Última Edición</th>
                            <th style={{ padding: '0.65rem 0.75rem', textAlign: 'right' }}>Acciones</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredGroupStudents.map((st, idx) => (
                            <tr key={st.id}>
                              <td style={{ padding: '0.55rem 0.75rem', color: 'var(--text-secondary)', fontSize: '0.82rem' }}>
                                {idx + 1}
                              </td>
                              <td style={{ padding: '0.55rem 0.75rem', fontWeight: '600' }}>
                                {st.apellidos}
                              </td>
                              <td style={{ padding: '0.55rem 0.75rem' }}>{st.nombre}</td>
                              <td style={{ padding: '0.55rem 0.75rem', fontSize: '0.86rem' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                  <span style={{ color: '#93c5fd', fontFamily: 'monospace' }}>
                                    {st.email}
                                  </span>
                                  {isTempTestEmail(st.email) && (
                                    <span
                                      className="badge"
                                      style={{
                                        background: 'rgba(249, 115, 22, 0.2)',
                                        color: '#fb923c',
                                        borderColor: 'rgba(249, 115, 22, 0.4)',
                                        fontSize: '0.68rem'
                                      }}
                                    >
                                      CUENTA PRUEBA
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td style={{ padding: '0.55rem 0.75rem', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                                {st.updatedByName || st.createdByName || '-'}
                              </td>
                              <td style={{ padding: '0.55rem 0.75rem', textAlign: 'right' }}>
                                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.4rem' }}>
                                  <button
                                    type="button"
                                    className="btn-icon"
                                    disabled={!canEditSelectedGroup}
                                    style={{
                                      opacity: canEditSelectedGroup ? 1 : 0.35,
                                      cursor: canEditSelectedGroup ? 'pointer' : 'not-allowed'
                                    }}
                                    onClick={() => openEditStudent(st)}
                                    title={canEditSelectedGroup ? 'Editar alumno' : 'Listado bloqueado'}
                                  >
                                    <Edit2 size={16} />
                                  </button>
                                  <button
                                    type="button"
                                    className="btn-delete"
                                    disabled={!canEditSelectedGroup}
                                    style={{
                                      width: '32px',
                                      height: '32px',
                                      minWidth: '32px',
                                      minHeight: '32px',
                                      opacity: canEditSelectedGroup ? 1 : 0.35,
                                      cursor: canEditSelectedGroup ? 'pointer' : 'not-allowed'
                                    }}
                                    onClick={() => setDeleteConfirm({ isOpen: true, student: st })}
                                    title={canEditSelectedGroup ? 'Eliminar alumno' : 'Listado bloqueado'}
                                  >
                                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                      <polyline points="3 6 5 6 21 6"></polyline>
                                      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                                    </svg>
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </>
      )}

      {/* ================= TAB 2: ALUMNADO POR MÓDULO ================= */}
      {activeTab === 'modulos' && (
        <div className="glass-panel" style={{ padding: '1.5rem', borderRadius: '18px' }}>
          <div style={{ marginBottom: '1.25rem' }}>
            <h2 style={{ fontSize: '1.25rem', fontWeight: '700', marginBottom: '0.35rem' }}>
              Ajuste de Matrícula por Módulo
            </h2>
            <p style={{ fontSize: '0.86rem', color: 'var(--text-secondary)', lineHeight: '1.5' }}>
              Cada módulo hereda automáticamente el listado base de su grupo. Si hay alumnos exentos/convalidados o alumnos de otro grupo cursando este módulo, ajústalos aquí sin modificar el censo general del grupo.
            </p>
          </div>

          {assignments.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '2.5rem', color: 'var(--text-secondary)' }}>
              No hay imparticiones registradas para este curso.
            </div>
          ) : (
            <div style={styles.modulesGrid}>
              {assignments.map((assign) => {
                const grpStudents = allYearStudents.filter((s) => s.grupoId === assign.grupoId);
                const ov = overridesMap[assign.id];
                const effective = computeEffectiveStudents(grpStudents, ov);
                const excludedCount = (ov?.excludedEmails || []).length;
                const extraCount = (ov?.extraStudents || []).length;
                const isReviewed = !!ov?.reviewed;

                return (
                  <div key={assign.id} className="glass-panel" style={styles.moduleCard}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.5rem' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={styles.siglaChip}>{assign.asignaturaSigla}</span>
                        <span style={{ fontWeight: '700', fontSize: '0.95rem', color: 'var(--text-primary)' }}>
                          {assign.grupoNombre}
                        </span>
                      </div>
                      {isReviewed ? (
                        <span className="badge" style={{ background: 'rgba(16, 185, 129, 0.15)', color: '#34d399', borderColor: 'rgba(16, 185, 129, 0.3)', gap: '4px' }}>
                          <CheckCircle2 size={12} /> Revisado
                        </span>
                      ) : (
                        <span className="badge" style={{ background: 'rgba(245, 158, 11, 0.12)', color: '#fbbf24', borderColor: 'rgba(245, 158, 11, 0.25)' }}>
                          Pendiente revisar
                        </span>
                      )}
                    </div>

                    <div style={{ fontWeight: '600', fontSize: '0.95rem', marginTop: '0.5rem', color: 'var(--text-primary)' }}>
                      {assign.asignaturaNombre}
                    </div>
                    {isDeptHead && (
                      <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                        Profesor: {assign.profesorNombre}
                      </div>
                    )}

                    <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.75rem' }}>
                      <span className="badge">
                        <strong style={{ marginRight: '4px', color: 'var(--accent-primary)' }}>{effective.length}</strong> matriculados
                      </span>
                      {excludedCount > 0 && (
                        <span className="badge" style={{ color: '#f87171', borderColor: 'rgba(239, 68, 68, 0.25)' }}>
                          -{excludedCount} excl.
                        </span>
                      )}
                      {extraCount > 0 && (
                        <span className="badge" style={{ color: '#34d399', borderColor: 'rgba(16, 185, 129, 0.25)' }}>
                          +{extraCount} extra
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => openModuleAdjustModal(assign)}
                      style={{ marginTop: '1rem', width: '100%', padding: '0.55rem', fontSize: '0.86rem', gap: '6px' }}
                    >
                      <UserPlus size={15} />
                      Repasar / Ajustar alumnado
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ================= MODAL: AÑADIR / EDITAR ALUMNO ================= */}
      <Modal
        isOpen={studentModal.isOpen}
        onClose={() => setStudentModal((prev) => ({ ...prev, isOpen: false }))}
        title={studentModal.editing ? 'Editar Alumno' : `Nuevo Alumno en ${selectedGroup?.nombre || ''}`}
        footer={
          <div style={{ display: 'flex', gap: '0.75rem', width: '100%' }}>
            <button
              type="button"
              className="btn-secondary"
              style={{ flex: 1 }}
              onClick={() => setStudentModal((prev) => ({ ...prev, isOpen: false }))}
            >
              Cancelar
            </button>
            <button
              type="submit"
              form="studentForm"
              className="btn-primary"
              style={{ flex: 1 }}
              disabled={isProcessing}
            >
              {isProcessing ? 'Guardando...' : 'Guardar'}
            </button>
          </div>
        }
      >
        <form id="studentForm" onSubmit={handleSaveStudent} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          {studentModal.error && (
            <div style={styles.errorBox}>{studentModal.error}</div>
          )}
          <div>
            <label style={styles.formLabel}>Nombre</label>
            <input
              type="text"
              className="input-field"
              value={studentModal.nombre}
              onChange={(e) => setStudentModal((p) => ({ ...p, nombre: e.target.value }))}
              onBlur={(e) => setStudentModal((p) => ({ ...p, nombre: normalizePersonName(e.target.value) }))}
              placeholder="Ej: Lucía"
              required
              autoFocus
            />
          </div>
          <div>
            <label style={styles.formLabel}>Apellidos</label>
            <input
              type="text"
              className="input-field"
              value={studentModal.apellidos}
              onChange={(e) => setStudentModal((p) => ({ ...p, apellidos: e.target.value }))}
              onBlur={(e) =>
                setStudentModal((p) => ({
                  ...p,
                  apellidos: normalizePersonName(e.target.value, { isSurname: true })
                }))
              }
              placeholder="Ej: García López"
              required
            />
          </div>
          <div>
            <label style={styles.formLabel}>Usuario o Correo de EducaMadrid</label>
            <input
              type="text"
              className="input-field"
              value={studentModal.email}
              onChange={(e) => setStudentModal((p) => ({ ...p, email: e.target.value }))}
              placeholder="usuario o usuario@educa.madrid.org"
              required
            />
            <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '4px', display: 'block' }}>
              Si escribes solo el usuario sin @, se añadirá @educa.madrid.org automáticamente.
            </span>
          </div>
        </form>
      </Modal>

      {/* ================= MODAL: CONFIRMAR ELIMINACIÓN ================= */}
      <Modal
        isOpen={deleteConfirm.isOpen}
        onClose={() => setDeleteConfirm({ isOpen: false, student: null })}
        title="Eliminar Alumno del Grupo"
        footer={
          <div style={{ display: 'flex', gap: '0.75rem', width: '100%' }}>
            <button
              type="button"
              className="btn-secondary"
              style={{ flex: 1 }}
              onClick={() => setDeleteConfirm({ isOpen: false, student: null })}
            >
              Cancelar
            </button>
            <button
              type="button"
              className="btn-primary"
              style={{ flex: 1, background: '#ef4444' }}
              disabled={isProcessing}
              onClick={handleDeleteStudent}
            >
              {isProcessing ? 'Eliminando...' : 'Eliminar'}
            </button>
          </div>
        }
      >
        <p>
          ¿Seguro que deseas eliminar a{' '}
          <strong>
            {deleteConfirm.student?.nombre} {deleteConfirm.student?.apellidos}
          </strong>{' '}
          (<code>{deleteConfirm.student?.email}</code>) del grupo{' '}
          <strong>{selectedGroup?.nombre}</strong>?
        </p>
        <p style={{ marginTop: '0.75rem', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
          Si el alumno sí pertenece al grupo pero solo no cursa tu módulo, utiliza mejor la pestaña{' '}
          <strong>Alumnado por Módulo</strong> para excluirlo únicamente de tu asignatura.
        </p>
      </Modal>

      {/* ================= MODAL: CONFIRMAR BLOQUEO / DESBLOQUEO ================= */}
      <Modal
        isOpen={lockConfirm.isOpen}
        onClose={() => setLockConfirm({ isOpen: false, targetLocked: true })}
        title={lockConfirm.targetLocked ? 'Bloquear Listado del Grupo' : 'Desbloquear Listado del Grupo'}
        footer={
          <div style={{ display: 'flex', gap: '0.75rem', width: '100%' }}>
            <button
              type="button"
              className="btn-secondary"
              style={{ flex: 1 }}
              onClick={() => setLockConfirm({ isOpen: false, targetLocked: true })}
            >
              Cancelar
            </button>
            <button
              type="button"
              className="btn-primary"
              style={{
                flex: 1,
                background: lockConfirm.targetLocked ? '#f59e0b' : '#10b981'
              }}
              disabled={isProcessing}
              onClick={handleConfirmLockToggle}
            >
              {isProcessing
                ? 'Procesando...'
                : lockConfirm.targetLocked
                ? 'Sí, Bloquear'
                : 'Sí, Desbloquear'}
            </button>
          </div>
        }
      >
        {lockConfirm.targetLocked ? (
          <p>
            Al bloquear el listado de <strong>{selectedGroup?.nombre}</strong>, ningún profesor podrá volver a importar, añadir, editar ni borrar alumnos de este grupo hasta que el{' '}
            <strong>Jefe de Departamento</strong> lo desbloquee. (Cada profesor seguirá pudiendo ajustar qué alumnos cursan su módulo concreto).
          </p>
        ) : (
          <p>
            Al desbloquear <strong>{selectedGroup?.nombre}</strong>, los profesores que impartan clase en este grupo volverán a poder editar el listado de alumnos.
          </p>
        )}
      </Modal>

      {/* ================= MODAL: PREVISUALIZACIÓN IMPORTACIÓN MOODLE ================= */}
      <Modal
        isOpen={importModal.isOpen}
        onClose={() => setImportModal({ isOpen: false, fileName: '', rows: [], error: null, parsing: false })}
        title={`Importar Alumnos en ${selectedGroup?.nombre || ''}`}
        maxWidth="820px"
        footer={
          <div style={{ display: 'flex', gap: '0.75rem', width: '100%', alignItems: 'center' }}>
            <span style={{ flex: 1, fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
              {importSummary.selected} alumnos seleccionados para importar
            </span>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setImportModal({ isOpen: false, fileName: '', rows: [], error: null, parsing: false })}
            >
              Cancelar
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={isProcessing || importSummary.selected === 0}
              onClick={handleConfirmImport}
            >
              {isProcessing ? 'Importando...' : `Importar ${importSummary.selected} alumnos`}
            </button>
          </div>
        }
      >
        <div>
          <p style={{ fontSize: '0.86rem', color: 'var(--text-secondary)', marginBottom: '1rem' }}>
            Archivo: <strong>{importModal.fileName}</strong>
          </p>

          {importModal.parsing ? (
            <div style={{ textAlign: 'center', padding: '2rem' }}>Analizando archivo...</div>
          ) : importModal.error ? (
            <div style={styles.errorBox}>{importModal.error}</div>
          ) : (
            <>
              {/* Resumen de detección */}
              <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
                <span className="badge" style={{ color: '#34d399', borderColor: 'rgba(16, 185, 129, 0.3)' }}>
                  {importSummary.newCount} nuevos
                </span>
                {importSummary.existingCount > 0 && (
                  <span className="badge" style={{ color: '#93c5fd', borderColor: 'rgba(59, 130, 246, 0.3)' }}>
                    {importSummary.existingCount} ya en el grupo (merge seguro)
                  </span>
                )}
                {importSummary.staffCount > 0 && (
                  <span className="badge" style={{ color: '#fbbf24', borderColor: 'rgba(245, 158, 11, 0.4)', gap: '4px' }}>
                    <ShieldAlert size={13} /> {importSummary.staffCount} posible(s) profesor(es) desmarcados
                  </span>
                )}
                {importSummary.invalidCount > 0 && (
                  <span className="badge" style={{ color: '#f87171', borderColor: 'rgba(239, 68, 68, 0.35)' }}>
                    {importSummary.invalidCount} con error/duplicados
                  </span>
                )}
              </div>

              <div style={{ maxHeight: '42vh', overflowY: 'auto', border: '1px solid var(--border-color)', borderRadius: '10px' }}>
                <table className="data-table" style={{ minWidth: '600px' }}>
                  <thead>
                    <tr>
                      <th style={{ width: '40px', padding: '0.5rem' }}>Sel.</th>
                      <th style={{ padding: '0.5rem' }}>Apellidos</th>
                      <th style={{ padding: '0.5rem' }}>Nombre</th>
                      <th style={{ padding: '0.5rem' }}>Correo</th>
                      <th style={{ padding: '0.5rem' }}>Estado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {importModal.rows.map((row, idx) => {
                      const disabled = row.status === 'invalid' || row.status === 'duplicate';
                      return (
                        <tr
                          key={`${row.rowNumber}_${row.email}`}
                          style={{ opacity: disabled ? 0.5 : row.selected ? 1 : 0.65 }}
                        >
                          <td style={{ padding: '0.45rem 0.5rem' }}>
                            <input
                              type="checkbox"
                              checked={row.selected}
                              disabled={disabled}
                              onChange={() => toggleImportRow(idx)}
                            />
                          </td>
                          <td style={{ padding: '0.45rem 0.5rem', fontWeight: '600', fontSize: '0.84rem' }}>
                            {row.apellidos}
                          </td>
                          <td style={{ padding: '0.45rem 0.5rem', fontSize: '0.84rem' }}>{row.nombre}</td>
                          <td style={{ padding: '0.45rem 0.5rem', fontSize: '0.8rem', fontFamily: 'monospace' }}>
                            {row.email}
                          </td>
                          <td style={{ padding: '0.45rem 0.5rem', fontSize: '0.75rem' }}>
                            {row.status === 'new' && <span style={{ color: '#34d399' }}>Nuevo</span>}
                            {row.status === 'existing' && <span style={{ color: '#93c5fd' }}>Existente</span>}
                            {row.status === 'staff' && (
                              <span style={{ color: '#fbbf24' }} title={row.statusReason}>
                                Posible profesor
                              </span>
                            )}
                            {(row.status === 'invalid' || row.status === 'duplicate') && (
                              <span style={{ color: '#f87171' }}>{row.statusReason}</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </Modal>

      {/* ================= MODAL: AJUSTAR ALUMNADO DE UN MÓDULO ================= */}
      <Modal
        isOpen={moduleModal.isOpen}
        onClose={() => setModuleModal((p) => ({ ...p, isOpen: false, assignment: null }))}
        title={
          moduleModal.assignment
            ? `Alumnado de ${moduleModal.assignment.asignaturaSigla} — ${moduleModal.assignment.grupoNombre}`
            : 'Ajustar Alumnado'
        }
        maxWidth="820px"
        footer={
          <div style={{ display: 'flex', gap: '0.75rem', width: '100%', alignItems: 'center' }}>
            <span style={{ flex: 1, fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
              Total efectivo:{' '}
              <strong style={{ color: 'var(--accent-primary)' }}>
                {moduleBaseStudents.length -
                  moduleBaseStudents.filter((s) =>
                    moduleModal.excludedEmails.includes(s.email?.toLowerCase())
                  ).length +
                  moduleModal.extraStudents.length}{' '}
                alumnos
              </strong>
            </span>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setModuleModal((p) => ({ ...p, isOpen: false, assignment: null }))}
            >
              Cancelar
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={isProcessing}
              onClick={handleSaveModuleAdjustments}
            >
              {isProcessing ? 'Guardando...' : 'Guardar y marcar revisado'}
            </button>
          </div>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          {/* Sección 1: Grupo base */}
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
              <h3 style={{ fontSize: '1rem', fontWeight: '700' }}>
                1. Alumnos del grupo base ({moduleBaseStudents.length})
              </h3>
              <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                Desmarca quienes NO cursen este módulo (convalidados/exentos)
              </span>
            </div>

            {moduleBaseStudents.length === 0 ? (
              <div style={{ padding: '1rem', borderRadius: '10px', background: 'rgba(245, 158, 11, 0.1)', color: '#fbbf24', fontSize: '0.85rem' }}>
                El grupo {moduleModal.assignment?.grupoNombre} aún no tiene alumnos cargados. Impórtalos primero en la pestaña "Listados por Grupo".
              </div>
            ) : (
              <>
                <input
                  type="text"
                  className="input-field"
                  placeholder="Filtrar alumnos del grupo..."
                  value={moduleModal.searchBase}
                  onChange={(e) => setModuleModal((p) => ({ ...p, searchBase: e.target.value }))}
                  style={{ height: '34px', fontSize: '0.85rem', marginBottom: '0.5rem' }}
                />
                <div style={styles.checkList}>
                  {moduleBaseStudents
                    .filter((s) => {
                      const t = moduleModal.searchBase.trim().toLowerCase();
                      if (!t) return true;
                      return `${s.nombre} ${s.apellidos} ${s.email}`.toLowerCase().includes(t);
                    })
                    .map((st) => {
                      const isExcluded = moduleModal.excludedEmails.includes(
                        st.email?.toLowerCase()
                      );
                      return (
                        <label
                          key={st.id}
                          style={{
                            ...styles.checkRow,
                            opacity: isExcluded ? 0.55 : 1,
                            background: isExcluded
                              ? 'rgba(239, 68, 68, 0.06)'
                              : 'rgba(255, 255, 255, 0.02)'
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={!isExcluded}
                            onChange={() => toggleBaseStudentInModule(st.email)}
                          />
                          <div style={{ flex: 1 }}>
                            <span style={{ fontWeight: '600', textDecoration: isExcluded ? 'line-through' : 'none' }}>
                              {st.apellidos}, {st.nombre}
                            </span>
                            <span style={{ marginLeft: '8px', fontSize: '0.78rem', color: 'var(--text-secondary)', fontFamily: 'monospace' }}>
                              {st.email}
                            </span>
                          </div>
                          {isExcluded && (
                            <span style={{ fontSize: '0.72rem', color: '#f87171', fontWeight: '600' }}>
                              Excluido
                            </span>
                          )}
                        </label>
                      );
                    })}
                </div>
              </>
            )}
          </div>

          {/* Sección 2: Alumnos adicionales (otro grupo o manuales) */}
          <div style={{ borderTop: '1px solid var(--border-color)', paddingTop: '1rem' }}>
            <h3 style={{ fontSize: '1rem', fontWeight: '700', marginBottom: '0.5rem' }}>
              2. Alumnos adicionales en este módulo ({moduleModal.extraStudents.length})
            </h3>
            <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '0.75rem' }}>
              Añade alumnos de otros grupos (p. ej. repetidores o con módulos pendientes) o regístralos manualmente solo para este módulo.
            </p>

            {/* Lista de extras actuales */}
            {moduleModal.extraStudents.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', marginBottom: '0.85rem' }}>
                {moduleModal.extraStudents.map((st) => (
                  <div
                    key={st.email}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      padding: '0.45rem 0.75rem',
                      borderRadius: '8px',
                      background: 'rgba(16, 185, 129, 0.1)',
                      border: '1px solid rgba(16, 185, 129, 0.25)'
                    }}
                  >
                    <div style={{ fontSize: '0.84rem' }}>
                      <strong>
                        {st.apellidos}, {st.nombre}
                      </strong>{' '}
                      <span style={{ color: 'var(--text-secondary)', fontFamily: 'monospace', fontSize: '0.78rem' }}>
                        ({st.email})
                      </span>
                      {st.originGroup && (
                        <span className="badge" style={{ marginLeft: '8px', fontSize: '0.68rem' }}>
                          {st.originGroup}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      className="btn-icon btn-danger"
                      onClick={() => removeExtraStudentFromModule(st.email)}
                      title="Quitar alumno adicional"
                    >
                      <X size={15} />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Buscar alumno en otros grupos del mismo curso */}
            <div style={{ marginBottom: '0.85rem' }}>
              <label style={styles.smallLabel}>Buscar alumno ya registrado en otro grupo</label>
              <input
                type="text"
                className="input-field"
                placeholder="Escribe nombre, apellidos, correo o grupo..."
                value={moduleModal.searchOther}
                onChange={(e) => setModuleModal((p) => ({ ...p, searchOther: e.target.value }))}
                style={{ height: '34px', fontSize: '0.84rem', marginTop: '4px' }}
              />
              {moduleModal.searchOther.trim() && (
                <div style={{ marginTop: '0.4rem', display: 'flex', flexDirection: 'column', gap: '4px', maxHeight: '140px', overflowY: 'auto' }}>
                  {otherGroupsStudents.length === 0 ? (
                    <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                      No se encontraron coincidencias en otros grupos.
                    </span>
                  ) : (
                    otherGroupsStudents.map((st) => (
                      <div
                        key={st.id}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          padding: '0.35rem 0.6rem',
                          borderRadius: '6px',
                          background: 'rgba(255,255,255,0.03)'
                        }}
                      >
                        <span style={{ fontSize: '0.82rem' }}>
                          {st.apellidos}, {st.nombre}{' '}
                          <span style={{ color: 'var(--text-secondary)' }}>({st.grupoNombre})</span>
                        </span>
                        <button
                          type="button"
                          className="btn-secondary"
                          style={{ padding: '0.2rem 0.6rem', fontSize: '0.75rem' }}
                          onClick={() => addExtraStudentToModule(st)}
                        >
                          + Añadir
                        </button>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>

            {/* Añadir manualmente */}
            <div style={{ padding: '0.75rem', borderRadius: '10px', background: 'rgba(255,255,255,0.02)', border: '1px solid var(--border-color)' }}>
              <label style={styles.smallLabel}>O añadir alumno manualmente a este módulo</label>
              {moduleModal.manualError && (
                <div style={{ ...styles.errorBox, marginTop: '0.4rem', padding: '0.45rem 0.7rem', fontSize: '0.8rem' }}>
                  {moduleModal.manualError}
                </div>
              )}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1.3fr auto', gap: '0.5rem', marginTop: '0.5rem' }}>
                <input
                  type="text"
                  className="input-field"
                  placeholder="Nombre"
                  value={moduleModal.manualNombre}
                  onChange={(e) => setModuleModal((p) => ({ ...p, manualNombre: e.target.value }))}
                  style={{ height: '34px', fontSize: '0.82rem', padding: '0 0.6rem' }}
                />
                <input
                  type="text"
                  className="input-field"
                  placeholder="Apellidos"
                  value={moduleModal.manualApellidos}
                  onChange={(e) => setModuleModal((p) => ({ ...p, manualApellidos: e.target.value }))}
                  style={{ height: '34px', fontSize: '0.82rem', padding: '0 0.6rem' }}
                />
                <input
                  type="text"
                  className="input-field"
                  placeholder="usuario@educa.madrid.org"
                  value={moduleModal.manualEmail}
                  onChange={(e) => setModuleModal((p) => ({ ...p, manualEmail: e.target.value }))}
                  style={{ height: '34px', fontSize: '0.82rem', padding: '0 0.6rem' }}
                />
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={handleAddManualExtraStudent}
                  style={{ height: '34px', padding: '0 0.85rem', fontSize: '0.82rem' }}
                >
                  Añadir
                </button>
              </div>
            </div>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={infoModal.isOpen}
        onClose={() => setInfoModal({ isOpen: false, title: '', message: '' })}
        title={infoModal.title}
      >
        <p>{infoModal.message}</p>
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
  formLabel: {
    display: 'block',
    fontSize: '0.85rem',
    fontWeight: '600',
    color: 'var(--text-secondary)',
    marginBottom: '0.35rem'
  },
  tabsRow: {
    display: 'flex',
    gap: '0.75rem',
    marginBottom: '1.25rem',
    flexWrap: 'wrap'
  },
  tabBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '8px',
    padding: '0.65rem 1.2rem',
    borderRadius: '10px',
    background: 'rgba(255,255,255,0.04)',
    border: '1px solid var(--border-color)',
    color: 'var(--text-secondary)',
    cursor: 'pointer',
    fontWeight: '600',
    fontSize: '0.9rem',
    fontFamily: 'inherit',
    transition: 'all 0.2s'
  },
  tabBtnActive: {
    background: 'rgba(99, 102, 241, 0.16)',
    border: '1px solid var(--accent-primary)',
    color: 'var(--text-primary)'
  },
  groupPillsContainer: {
    display: 'flex',
    gap: '0.65rem',
    flexWrap: 'wrap',
    marginBottom: '1.25rem'
  },
  groupPill: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: '2px',
    padding: '0.55rem 1rem',
    borderRadius: '12px',
    background: 'rgba(255,255,255,0.03)',
    border: '1px solid var(--border-color)',
    color: 'var(--text-primary)',
    cursor: 'pointer',
    fontFamily: 'inherit',
    transition: 'all 0.2s',
    minWidth: '105px'
  },
  groupPillActive: {
    background: 'linear-gradient(135deg, var(--accent-primary) 0%, var(--accent-secondary) 100%)',
    border: '1px solid transparent',
    boxShadow: '0 6px 16px rgba(99, 102, 241, 0.35)'
  },
  rosterHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    flexWrap: 'wrap',
    gap: '1rem'
  },
  actionBtn: {
    padding: '0.55rem 0.95rem',
    fontSize: '0.84rem',
    gap: '6px',
    borderRadius: '10px'
  },
  testBanner: {
    marginTop: '1rem',
    padding: '0.75rem 1rem',
    borderRadius: '10px',
    background: 'rgba(245, 158, 11, 0.1)',
    border: '1px solid rgba(245, 158, 11, 0.3)',
    color: '#fde68a',
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: '1rem',
    flexWrap: 'wrap'
  },
  errorBox: {
    padding: '0.75rem 1rem',
    borderRadius: '10px',
    background: 'rgba(239, 68, 68, 0.12)',
    border: '1px solid rgba(239, 68, 68, 0.3)',
    color: '#fca5a5',
    fontSize: '0.86rem'
  },
  modulesGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))',
    gap: '1rem'
  },
  moduleCard: {
    padding: '1.25rem',
    borderRadius: '14px',
    display: 'flex',
    flexDirection: 'column'
  },
  siglaChip: {
    padding: '0.2rem 0.6rem',
    borderRadius: '6px',
    background: 'rgba(99, 102, 241, 0.16)',
    border: '1px solid rgba(99, 102, 241, 0.3)',
    color: '#a5b4fc',
    fontWeight: '800',
    fontSize: '0.82rem'
  },
  checkList: {
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
    maxHeight: '220px',
    overflowY: 'auto',
    padding: '4px',
    borderRadius: '10px',
    border: '1px solid var(--border-color)'
  },
  checkRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.65rem',
    padding: '0.45rem 0.7rem',
    borderRadius: '6px',
    cursor: 'pointer',
    fontSize: '0.85rem'
  }
};
