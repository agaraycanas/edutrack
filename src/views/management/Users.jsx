import { useState, useEffect } from 'react';
import { db, auth } from '../../config/firebase';
import Modal from '../../components/common/Modal';
import OrlaModal from '../../components/management/OrlaModal';
import DepartmentPassphraseCard from '../../components/management/DepartmentPassphraseCard';
import { normalizePersonName, buildLocalInitialsAvatarDataUrl } from '../../utils/nameUtils';
import { resolveProfilePhotoUrl } from '../../utils/storagePhotoUtils';
import { 
  collection, 
  getDocs, 
  getDoc,
  doc, 
  updateDoc, 
  query, 
  where,
  arrayUnion
} from 'firebase/firestore';

const RANKS = {
  superadmin: 100,
  jefe_estudios: 80,
  jefe_departamento: 60,
  profesor: 40,
  // alumno: 20
};

const ROLE_LABELS = {
  superadmin: 'Súperadmin',
  jefe_estudios: 'Jefe de Estudios',
  jefe_departamento: 'Jefe de Depto.',
  profesor: 'Profesor',
  // alumno: 'Alumno' (removed to hide from UI)
};

const getUserDept = (user, iesId) => {
  if (!user || !user.roles) return '';
  const rolesInIes = user.roles.filter(r => r.iesId === iesId && r.estado === 'activo');
  const withDept = rolesInIes.find(r => r.departamento);
  if (withDept) return withDept.departamento;
  const anyRoleInIes = user.roles.filter(r => r.iesId === iesId);
  const anyDept = anyRoleInIes.find(r => r.departamento);
  return anyDept ? anyDept.departamento : '';
};

const isSameDept = (deptA, deptB) => {
  if (!deptA || !deptB) return false;
  return deptA.trim().toLowerCase() === deptB.trim().toLowerCase();
};

export default function Users() {
  const [users, setUsers] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [iesList, setIesList] = useState([]);
  const [selectedIesId, setSelectedIesId] = useState(() => localStorage.getItem('activeIesId') || '');
  const [currentIes, setCurrentIes] = useState(null);
  const [academicYears, setAcademicYears] = useState([]);
  const [currentAcademicYear, setCurrentAcademicYear] = useState(null);
  const [selectedYearId, setSelectedYearId] = useState('current'); // 'current' | 'all' | <id>
  const [assignedTeacherIds, setAssignedTeacherIds] = useState(new Set());
  const [myDeptName, setMyDeptName] = useState('');
  
  const [filterDept, setFilterDept] = useState('all');
  const [filterRole, setFilterRole] = useState('all');
  const [filterText, setFilterText] = useState('');
  const [loading, setLoading] = useState(true);
  
  const [modal, setModal] = useState({ isOpen: false, title: '', message: '' });
  const [currentUser, setCurrentUser] = useState(auth.currentUser);
  
  const [deptModal, setDeptModal] = useState({ isOpen: false, user: null, newDept: '' });
  const [emailModal, setEmailModal] = useState({ isOpen: false, user: null, newEmail: '' });
  const [orlaOpen, setOrlaOpen] = useState(false);
  
  const activeRole = localStorage.getItem('activeRole') || 'profesor';
  const myRank = RANKS[activeRole] || 0;

  useEffect(() => {
    const unsubscribe = auth.onAuthStateChanged(user => {
      setCurrentUser(user);
    });
    return () => unsubscribe();
  }, []);

  // Fetch all centers (IES) once
  useEffect(() => {
    const fetchIesList = async () => {
      try {
        const snap = await getDocs(collection(db, 'ies'));
        const list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        list.sort((a, b) => (a.nombre || '').localeCompare(b.nombre || ''));
        setIesList(list);

        const currentActive = localStorage.getItem('activeIesId');
        if (!selectedIesId && currentActive) {
          setSelectedIesId(currentActive);
        } else if (!selectedIesId && list.length > 0) {
          setSelectedIesId(list[0].id);
        }
      } catch (err) {
        console.error("Error fetching IES list:", err);
      }
    };

    fetchIesList();
  }, []);

  // Fetch center-specific data whenever selectedIesId or currentUser changes
  useEffect(() => {
    const fetchData = async () => {
      if (!selectedIesId) return;
      setLoading(true);
      try {
        // 1. Centro actual
        const iesSnap = await getDoc(doc(db, 'ies', selectedIesId));
        if (iesSnap.exists()) setCurrentIes(iesSnap.data());

        // 2. Departamentos del centro
        const deptsSnap = await getDocs(query(collection(db, 'departamentos'), where('iesId', '==', selectedIesId)));
        const deptsList = deptsSnap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        deptsList.sort((a, b) => (a.nombre || '').localeCompare(b.nombre || ''));
        setDepartments(deptsList);

        // 3. Cursos académicos del centro
        const qYears = query(collection(db, 'cursos_academicos'), where('iesId', '==', selectedIesId));
        const snapYears = await getDocs(qYears);
        const yearsData = snapYears.docs.map(d => ({ id: d.id, ...d.data() }));
        yearsData.sort((a, b) => (Number(b.añoInicio) || 0) - (Number(a.añoInicio) || 0));
        setAcademicYears(yearsData);

        const now = new Date();
        const currentYearStart = now.getMonth() >= 8 ? now.getFullYear() : now.getFullYear() - 1;
        const currentYearDoc = yearsData.find(y => Number(y.añoInicio) === currentYearStart) || yearsData[0] || null;
        setCurrentAcademicYear(currentYearDoc);

        // 4. Imparticiones activas para el curso seleccionado
        const targetYearId = selectedYearId === 'current' ? currentYearDoc?.id : (selectedYearId === 'all' ? null : selectedYearId);
        const assignedIds = new Set();

        if (targetYearId) {
          const qImparticiones = query(
            collection(db, 'ies_imparticiones'),
            where('iesId', '==', selectedIesId),
            where('cursoAcademicoId', '==', targetYearId)
          );
          const snapImparticiones = await getDocs(qImparticiones);
          snapImparticiones.docs.forEach(d => {
            const data = d.data();
            const uid = data.usuarioId || data.profesorId;
            if (uid) {
              assignedIds.add(uid);
            }
          });
        }
        setAssignedTeacherIds(assignedIds);

        // 5. Cargar usuarios del centro (o todos si superadmin)
        let q;
        if (activeRole === 'superadmin') {
          q = collection(db, 'usuarios');
        } else {
          q = query(collection(db, 'usuarios'), where('iesIds', 'array-contains', selectedIesId));
        }

        const querySnapshot = await getDocs(q);
        const allUsers = querySnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        
        // Auto-normalización de correos de prueba @example.com y nombres/apellidos en mayúsculas o con espacios sobrantes
        for (const u of allUsers) {
          const updates = {};
          if (u.email && u.email.endsWith('@example.com')) {
            updates.email = u.email.replace('@example.com', '@educa.madrid.org');
          }
          if (u.nombre) {
            const fixedNombre = normalizePersonName(u.nombre);
            if (fixedNombre && fixedNombre !== u.nombre) {
              updates.nombre = fixedNombre;
            }
          }
          if (u.apellidos) {
            const fixedApellidos = normalizePersonName(u.apellidos, { isSurname: true });
            if (fixedApellidos && fixedApellidos !== u.apellidos) {
              updates.apellidos = fixedApellidos;
            }
          }
          if (Object.keys(updates).length > 0) {
            try {
              await updateDoc(doc(db, 'usuarios', u.id), updates);
              Object.assign(u, updates);
            } catch (err) {
              console.warn("No se pudo auto-actualizar usuario en Firestore:", err);
            }
          }
        }

        // Obtener mi perfil y departamento en este centro
        const currentUid = currentUser?.uid || auth.currentUser?.uid;
        const currentEmail = currentUser?.email || auth.currentUser?.email;
        const isUserMe = (u) => {
          if (currentUid && u.id === currentUid) return true;
          if (currentEmail && u.email && u.email.toLowerCase() === currentEmail.toLowerCase()) return true;
          return false;
        };

        const myProfile = allUsers.find(isUserMe);
        const myDept = getUserDept(myProfile, selectedIesId);
        setMyDeptName(myDept);

        const myHasAssignments = myProfile ? assignedIds.has(myProfile.id) : false;

        const filtered = allUsers.filter(u => {
          if (activeRole === 'superadmin') return true;
          if (isUserMe(u)) return true;

          const userRolesInIes = u.roles?.filter(r => r.iesId === selectedIesId && r.estado === 'activo') || [];
          if (userRolesInIes.length === 0) return false;

          const userDept = getUserDept(u, selectedIesId);

          if (activeRole === 'profesor') {
            // Si el profesor logueado no imparte clase en este curso, solo se ve a sí mismo (isUserMe ya lo incluyó)
            if (!myHasAssignments) return false;
            // Si imparte clase, ve a los profesores de su mismo departamento que impartan clase en este curso
            return isSameDept(userDept, myDept) && assignedIds.has(u.id);
          }

          if (activeRole === 'jefe_departamento') {
            // Jefe de Departamento: Puede ver a los profesores de su departamento
            return isSameDept(userDept, myDept);
          }

          // Para otros roles (como Jefe de Estudios), simplemente ver si tiene algún rol inferior
          return userRolesInIes.some(r => (RANKS[r.rol] || 0) < myRank);
        });

        setUsers(filtered);
      } catch (error) {
        console.error("Error fetching data:", error);
      } finally {
        setLoading(false);
      }
    };

    fetchData();
  }, [selectedIesId, selectedYearId, activeRole, currentUser, myRank]);

  const toggleRole = async (user, roleKey) => {
    const targetRank = RANKS[roleKey];
    
    if (targetRank > myRank && activeRole !== 'superadmin') {
      setModal({
        isOpen: true,
        title: 'Acción no permitida',
        message: 'No puedes asignar roles con un nivel de autoridad superior al tuyo.'
      });
      return;
    }

    const isMe = user.email === currentUser?.email;
    if (isMe) {
      const myMaxRole = user.roles
        .filter(r => r.iesId === selectedIesId && r.estado === 'activo' && r.rol?.toLowerCase() !== 'alumno')
        .reduce((max, r) => (RANKS[r.rol] || 0) > (RANKS[max] || 0) ? r.rol : max, 'profesor');
      
      if (roleKey === myMaxRole && user.roles.some(r => r.rol === roleKey && r.iesId === selectedIesId)) {
        setModal({
          isOpen: true,
          title: 'Acción no permitida',
          message: 'No puedes eliminar tu rol de mayor autoridad.'
        });
        return;
      }
    }

    try {
      const userRef = doc(db, 'usuarios', user.id);
      let newRoles = [...(user.roles || [])];
      
      const existingRoleIndex = newRoles.findIndex(r => r.rol === roleKey && r.iesId === selectedIesId);
      
      if (existingRoleIndex > -1) {
        newRoles.splice(existingRoleIndex, 1);
      } else {
        const iesNombre = user.roles?.find(r => r.iesId === selectedIesId)?.iesNombre || currentIes?.nombre || 'IES';
        const currentDept = user.roles?.find(r => r.iesId === selectedIesId && r.departamento)?.departamento || null;

        newRoles.push({
          iesId: selectedIesId,
          iesNombre,
          rol: roleKey,
          departamento: currentDept,
          estado: 'activo'
        });
      }

      await updateDoc(userRef, { 
        roles: newRoles,
        iesIds: arrayUnion(selectedIesId)
      });
      
      setUsers(users.map(u => u.id === user.id ? { ...u, roles: newRoles } : u));
    } catch (error) {
      console.error("Error updating roles:", error);
      setModal({ isOpen: true, title: 'Error', message: 'No se pudieron actualizar los roles.' });
    }
  };

  const handleDeptEditRequest = async (user) => {
    const userDept = user.roles?.find(r => r.iesId === selectedIesId)?.departamento || '';
    setDeptModal({ isOpen: true, user, newDept: userDept });
  };

  const executeDeptChange = async () => {
    const { user, newDept } = deptModal;
    if (!user) return;

    try {
      const userRef = doc(db, 'usuarios', user.id);
      const newRoles = user.roles.map(r => {
        if (r.iesId === selectedIesId) {
          return { ...r, departamento: newDept };
        }
        return r;
      });

      await updateDoc(userRef, { roles: newRoles });
      setUsers(users.map(u => u.id === user.id ? { ...u, roles: newRoles } : u));
      setDeptModal({ isOpen: false, user: null, newDept: '' });
      setModal({ isOpen: true, title: 'Éxito', message: 'Departamento actualizado correctamente.' });
    } catch (error) {
      console.error("Error updating department:", error);
      setModal({ isOpen: true, title: 'Error', message: 'No se pudo actualizar el departamento.' });
    }
  };

  const handleEmailEditRequest = (user) => {
    setEmailModal({ isOpen: true, user, newEmail: user.email || '' });
  };

  const executeEmailChange = async () => {
    const { user, newEmail } = emailModal;
    if (!user || !newEmail.trim()) return;

    try {
      const userRef = doc(db, 'usuarios', user.id);
      await updateDoc(userRef, { email: newEmail.trim() });
      setUsers(users.map(u => u.id === user.id ? { ...u, email: newEmail.trim() } : u));
      setEmailModal({ isOpen: false, user: null, newEmail: '' });
      setModal({ isOpen: true, title: 'Éxito', message: 'Correo electrónico actualizado correctamente.' });
    } catch (error) {
      console.error("Error updating email:", error);
      setModal({ isOpen: true, title: 'Error', message: 'No se pudo actualizar el correo electrónico.' });
    }
  };

  if (loading && users.length === 0) return <div style={{ textAlign: 'center', padding: '2rem' }}>Cargando datos...</div>;

  // 1. Filtrado
  const filteredUsers = users.filter(u => {
    const isMe = (currentUser?.uid && u.id === currentUser.uid) || 
                 (currentUser?.email && u.email?.toLowerCase() === currentUser.email?.toLowerCase());

    // Filtro por Curso (Impartición en este centro y curso académico)
    // El propio usuario logueado siempre se ve a sí mismo aunque no tenga imparticiones en este curso
    if (selectedYearId !== 'all' && !isMe) {
      if (!assignedTeacherIds.has(u.id)) return false;
    }

    // Filtro por Departamento (solo para Jefe de Estudios / Superadmin)
    if ((activeRole === 'jefe_estudios' || activeRole === 'superadmin') && filterDept !== 'all') {
      const userDept = getUserDept(u, selectedIesId);
      if (userDept !== filterDept) return false;
    }

    // Filtro de Rol
    if (filterRole !== 'all') {
      const hasRole = u.roles?.some(r => r.rol === filterRole && r.iesId === selectedIesId);
      if (!hasRole) return false;
    }

    // Filtro de Texto (nombre, apellidos, email, departamento)
    if (filterText.trim()) {
      const search = filterText.toLowerCase();
      const userDept = getUserDept(u, selectedIesId).toLowerCase();
      const matchesText = 
        (u.nombre || '').toLowerCase().includes(search) ||
        (u.apellidos || '').toLowerCase().includes(search) ||
        (u.email || '').toLowerCase().includes(search) ||
        userDept.includes(search);
      
      if (!matchesText) return false;
    }

    return true;
  });

  // 2. Ordenación
  const sortedUsers = [...filteredUsers].sort((a, b) => {
    const isMeA = (currentUser?.uid && a.id === currentUser.uid) || 
                  (currentUser?.email && a.email?.toLowerCase() === currentUser.email?.toLowerCase());
    const isMeB = (currentUser?.uid && b.id === currentUser.uid) || 
                  (currentUser?.email && b.email?.toLowerCase() === currentUser.email?.toLowerCase());
    
    if (isMeA) return -1;
    if (isMeB) return 1;
    
    const apellidosA = (a.apellidos || '').toLowerCase();
    const apellidosB = (b.apellidos || '').toLowerCase();
    if (apellidosA !== apellidosB) return apellidosA.localeCompare(apellidosB, 'es', { sensitivity: 'base' });
    
    const nombreA = (a.nombre || '').toLowerCase();
    const nombreB = (b.nombre || '').toLowerCase();
    return nombreA.localeCompare(nombreB, 'es', { sensitivity: 'base' });
  });

  // Título según el rol
  const pageTitle = activeRole === 'jefe_departamento' 
    ? `Profesores de ${myDeptName || 'Departamento'}`
    : 'Profesores';

  // Profesores y curso para la Orla del Jefe de Departamento
  const orlaTeachers = users.filter(u => {
    const isMe = (currentUser?.uid && u.id === currentUser.uid) ||
                 (currentUser?.email && u.email?.toLowerCase() === currentUser.email?.toLowerCase());
    if (selectedYearId !== 'all' && !isMe) {
      if (!assignedTeacherIds.has(u.id)) return false;
    }
    return true;
  });

  const selectedYearObj = selectedYearId === 'current'
    ? currentAcademicYear
    : academicYears.find(y => y.id === selectedYearId);
  const orlaAcademicYearLabel = selectedYearId === 'all'
    ? (currentAcademicYear?.nombre || 'Todos los cursos')
    : (selectedYearObj?.nombre || currentAcademicYear?.nombre || '');

  return (
    <div className="animate-fade-in" style={{ width: '100%', minWidth: 0, maxWidth: '100%' }}>
      <style>{`
        .user-avatar-zoom {
          transition: transform 0.2s ease, border-color 0.2s ease, box-shadow 0.2s ease;
        }
        .user-avatar-zoom:hover {
          transform: scale(1.15);
          border-color: var(--accent-primary) !important;
          box-shadow: 0 4px 12px rgba(0,0,0,0.2);
          z-index: 10;
        }
      `}</style>
      
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1.5rem', flexWrap: 'wrap', gap: '1rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
          <h1 style={{ margin: 0 }}>{pageTitle}</h1>
          {activeRole === 'jefe_departamento' && (
            <button
              type="button"
              className="btn-primary"
              onClick={() => setOrlaOpen(true)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.5rem',
                padding: '0.5rem 1rem',
                fontSize: '0.9rem'
              }}
            >
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
                <circle cx="8.5" cy="8.5" r="1.5"></circle>
                <polyline points="21 15 16 10 5 21"></polyline>
              </svg>
              Ver Orla
            </button>
          )}
        </div>
      </div>

      {/* Gestión de palabra de paso de alta docente (exclusivo del Jefe de Departamento) */}
      {activeRole === 'jefe_departamento' && (
        <DepartmentPassphraseCard
          iesId={selectedIesId}
          myDeptName={myDeptName}
        />
      )}

      {/* Barra de Filtros */}
      <div style={styles.filterBar}>
        {/* Selector de Centro (IES) */}
        <div style={styles.filterGroup}>
          <label style={styles.filterLabel}>Centro:</label>
          <select 
            className="input-field" 
            style={styles.filterSelect}
            value={selectedIesId}
            onChange={(e) => setSelectedIesId(e.target.value)}
          >
            {iesList.map(ies => (
              <option key={ies.id} value={ies.id}>{ies.nombre}</option>
            ))}
          </select>
        </div>

        {/* Selector de Curso Académico */}
        <div style={styles.filterGroup}>
          <label style={styles.filterLabel}>Curso:</label>
          <select 
            className="input-field" 
            style={styles.filterSelect}
            value={selectedYearId}
            onChange={(e) => setSelectedYearId(e.target.value)}
          >
            <option value="current">
              {currentAcademicYear ? `Este curso (${currentAcademicYear.nombre})` : 'Este curso'}
            </option>
            {activeRole !== 'profesor' && <option value="all">Todos los cursos</option>}
            {academicYears
              .filter(y => y.id !== currentAcademicYear?.id)
              .map(y => (
                <option key={y.id} value={y.id}>{y.nombre}</option>
              ))}
          </select>
        </div>

        {/* Selector de Departamento (visible para Jefe de Estudios y Superadmin) */}
        {(activeRole === 'jefe_estudios' || activeRole === 'superadmin') && (
          <div style={styles.filterGroup}>
            <label style={styles.filterLabel}>Departamento:</label>
            <select 
              className="input-field" 
              style={styles.filterSelect}
              value={filterDept}
              onChange={(e) => setFilterDept(e.target.value)}
            >
              <option value="all">Todos los departamentos</option>
              {departments.map(d => (
                <option key={d.id} value={d.nombre}>{d.nombre}</option>
              ))}
            </select>
          </div>
        )}

        {/* Selector de Rol */}
        <div style={styles.filterGroup}>
          <label style={styles.filterLabel}>Rol:</label>
          <select 
            className="input-field" 
            style={styles.filterSelect}
            value={filterRole}
            onChange={(e) => setFilterRole(e.target.value)}
          >
            <option value="all">Todos los roles</option>
            {Object.entries(ROLE_LABELS).map(([key, label]) => (
              <option key={key} value={key}>{label}</option>
            ))}
          </select>
        </div>

        {/* Búsqueda por texto */}
        <div style={styles.filterGroup}>
          <label style={styles.filterLabel}>Buscar:</label>
          <div style={{ position: 'relative', flex: 1 }}>
            <input 
              type="text" 
              className="input-field" 
              placeholder="Nombre, email, depto..." 
              style={styles.filterInput}
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
            />
            {filterText && (
              <button 
                onClick={() => setFilterText('')}
                style={styles.clearBtn}
                title="Limpiar búsqueda"
              >
                ×
              </button>
            )}
          </div>
        </div>
        
        <div style={{ marginLeft: 'auto', alignSelf: 'center', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
          {sortedUsers.length} {sortedUsers.length === 1 ? 'profesor' : 'profesores'}
        </div>
      </div>
      
      <div className="glass-panel" style={{ width: '100%', overflow: 'auto', maxHeight: 'calc(100vh - 200px)' }}>
        <table style={styles.table}>
          <thead>
            <tr>
              <th style={{ ...styles.th, width: '45px', textAlign: 'center' }}></th>
              <th style={styles.th}>NOMBRE Y APELLIDOS</th>
              <th style={styles.th}>EMAIL</th>
              <th style={styles.th}>DEPARTAMENTO</th>
              {Object.keys(ROLE_LABELS).map(roleKey => (
                <th key={roleKey} style={{...styles.th, textAlign: 'center', width: '80px'}}>{ROLE_LABELS[roleKey]}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sortedUsers.length === 0 ? (
              <tr>
                <td colSpan={4 + Object.keys(ROLE_LABELS).length} style={{ textAlign: 'center', padding: '2.5rem', color: 'var(--text-secondary)' }}>
                  No se encontraron profesores para los filtros seleccionados.
                </td>
              </tr>
            ) : (
              sortedUsers.map(user => {
                const userDept = getUserDept(user, selectedIesId);
                const canEditDept = activeRole === 'superadmin' || activeRole === 'jefe_estudios';
                const canEditEmail = activeRole === 'superadmin' || activeRole === 'jefe_estudios';
                const isMe = (currentUser?.uid && user.id === currentUser.uid) || 
                             (currentUser?.email && user.email?.toLowerCase() === currentUser.email?.toLowerCase());
                
                return (
                  <tr key={user.id} style={{ ...styles.tr, backgroundColor: isMe ? 'rgba(99, 102, 241, 0.1)' : 'transparent' }}>
                    <td style={{ ...styles.td, textAlign: 'center' }}>
                      <img 
                        src={user.foto || user.avatar || buildLocalInitialsAvatarDataUrl(user.nombre, user.apellidos)} 
                        className="user-avatar-zoom"
                        style={styles.miniAvatar} 
                        alt="" 
                        onError={async (e) => {
                          const imgEl = e.currentTarget;
                          if (imgEl.dataset.retriedStorage !== '1') {
                            imgEl.dataset.retriedStorage = '1';
                            const freshUrl = await resolveProfilePhotoUrl(user.id, user.foto || user.avatar);
                            if (freshUrl && freshUrl !== (user.foto || user.avatar)) {
                              imgEl.src = freshUrl;
                              setUsers(prev => prev.map(item => item.id === user.id ? { ...item, foto: freshUrl } : item));
                              return;
                            }
                          }
                          imgEl.src = buildLocalInitialsAvatarDataUrl(user.nombre, user.apellidos);
                        }}
                        onClick={(e) => {
                          const displaySrc = e.currentTarget.src || user.foto || user.avatar || buildLocalInitialsAvatarDataUrl(user.nombre, user.apellidos);
                          setModal({
                            isOpen: true,
                            title: `Foto de ${user.nombre}`,
                            message: (
                              <div style={{ textAlign: 'center' }}>
                                <img
                                  src={displaySrc}
                                  onError={(ev) => { ev.currentTarget.src = buildLocalInitialsAvatarDataUrl(user.nombre, user.apellidos); }}
                                  style={{ width: '250px', height: '250px', borderRadius: '20px', objectFit: 'cover', border: '4px solid var(--border-color)' }}
                                />
                              </div>
                            )
                          });
                        }}
                      />
                    </td>
                    <td style={{ ...styles.td, fontWeight: isMe ? '700' : '400' }}>
                      {user.apellidos}, {user.nombre} {isMe && <span style={{ color: 'var(--accent-primary)', fontSize: '0.7rem' }}>(TÚ)</span>}
                    </td>
                    <td style={styles.td}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                        <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }} title={user.email}>
                          {user.email?.includes('@educa.madrid.org') ? (
                            <span style={{ fontWeight: '500', color: 'var(--text-primary)' }}>
                              {user.email.split('@')[0]}
                            </span>
                          ) : (
                            <span style={{ fontWeight: '500', color: 'var(--text-primary)' }}>
                              {user.email}
                            </span>
                          )}
                        </span>
                        {canEditEmail && (
                          <button 
                            onClick={() => handleEmailEditRequest(user)} 
                            className="btn-icon" 
                            title="Editar Email"
                            style={{ borderRadius: '8px' }}
                          >
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg>
                          </button>
                        )}
                      </div>
                    </td>
                    <td style={styles.td}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
                        <span style={{ fontSize: '0.85rem', color: userDept ? 'var(--text-primary)' : 'var(--text-secondary)' }}>
                          {userDept || 'Sin depto.'}
                        </span>
                        {canEditDept && (
                          <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end' }}>
                            <button 
                              onClick={() => handleDeptEditRequest(user)} 
                              className="btn-icon" 
                              title="Editar"
                              style={{ borderRadius: '8px' }}
                            >
                              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg>
                            </button>
                          </div>
                        )}
                      </div>
                    </td>
                    {Object.keys(ROLE_LABELS).map(roleKey => {
                      const hasRole = user.roles?.some(r => r.rol === roleKey && r.iesId === selectedIesId);
                      const canToggle = activeRole !== 'profesor' && (activeRole === 'superadmin' || RANKS[roleKey] < myRank);
                      
                      return (
                        <td key={roleKey} style={{...styles.td, textAlign: 'center'}}>
                          <input 
                            type="checkbox" 
                            checked={hasRole}
                            disabled={!canToggle}
                            onChange={() => toggleRole(user, roleKey)}
                            style={styles.checkbox}
                          />
                        </td>
                      );
                    })}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Modal General */}
      <Modal 
        isOpen={modal.isOpen} 
        onClose={() => setModal({ ...modal, isOpen: false })}
        title={modal.title}
      >
        {typeof modal.message === 'string' ? <p>{modal.message}</p> : modal.message}
      </Modal>

      {/* Modal de Cambio de Email */}
      <Modal
        isOpen={emailModal.isOpen}
        onClose={() => setEmailModal({ isOpen: false, user: null, newEmail: '' })}
        title="Modificar Correo Electrónico"
        footer={
          <div style={{ display: 'flex', gap: '1rem' }}>
            <button 
              className="btn-primary" 
              style={{ background: 'transparent', border: '1px solid var(--border-color)', color: 'var(--text-secondary)' }}
              onClick={() => setEmailModal({ isOpen: false, user: null, newEmail: '' })}
            >
              Cancelar
            </button>
            <button 
              className="btn-primary" 
              style={{ background: 'var(--accent-primary)' }}
              onClick={executeEmailChange}
            >
              Guardar Email
            </button>
          </div>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
          <div>
            <p style={{ marginBottom: '1rem', fontWeight: '600' }}>
              Usuario: <span style={{ color: 'var(--accent-primary)' }}>{emailModal.user?.nombre} {emailModal.user?.apellidos}</span>
            </p>
            
            <label style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
              Correo electrónico:
            </label>
            <input 
              type="email"
              className="input-field"
              value={emailModal.newEmail}
              onChange={(e) => setEmailModal({ ...emailModal, newEmail: e.target.value })}
              placeholder="ejemplo@educa.madrid.org"
            />
          </div>
        </div>
      </Modal>

      {/* Modal de Cambio de Departamento */}
      <Modal
        isOpen={deptModal.isOpen}
        onClose={() => setDeptModal({ ...deptModal, isOpen: false })}
        title="Cambiar Departamento"
        footer={
          <div style={{ display: 'flex', gap: '1rem' }}>
            <button 
              className="btn-primary" 
              style={{ background: 'transparent', border: '1px solid var(--border-color)', color: 'var(--text-secondary)' }}
              onClick={() => setDeptModal({ ...deptModal, isOpen: false })}
            >
              Cancelar
            </button>
            <button 
              className="btn-primary" 
              style={{ background: 'var(--accent-primary)' }}
              onClick={executeDeptChange}
            >
              Confirmar Cambio
            </button>
          </div>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
          <div style={{ padding: '1rem', background: 'rgba(239, 68, 68, 0.1)', border: '1px solid #ef4444', borderRadius: '8px' }}>
            <p style={{ color: '#ef4444', fontWeight: '700', marginBottom: '0.5rem' }}>⚠️ AVISO IMPORTANTE</p>
            <p style={{ fontSize: '0.9rem', lineHeight: '1.4' }}>
              Cambiar el departamento de un profesor es una acción crítica. Si el profesor ya tiene datos asociados (clases, horarios, faltas) en su departamento actual, estos podrían quedar huérfanos o causar inconsistencias.
            </p>
          </div>
          
          <div>
            <p style={{ marginBottom: '1rem', fontWeight: '600' }}>
              Usuario: <span style={{ color: 'var(--accent-primary)' }}>{deptModal.user?.nombre} {deptModal.user?.apellidos}</span>
            </p>
            
            <label style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
              Selecciona el nuevo departamento:
            </label>
            <select 
              className="input-field"
              value={deptModal.newDept}
              onChange={(e) => setDeptModal({ ...deptModal, newDept: e.target.value })}
            >
              <option value="">Sin departamento</option>
              {departments.map(d => (
                <option key={d.id} value={d.nombre}>{d.nombre}</option>
              ))}
            </select>
          </div>

          <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', fontStyle: 'italic' }}>
            * El sistema verificará automáticamente si el profesor tiene actividad antes de permitir cambios permanentes en futuras versiones.
          </p>
        </div>
      </Modal>

      {/* Modal de Orla del Departamento */}
      <OrlaModal
        isOpen={orlaOpen}
        onClose={() => setOrlaOpen(false)}
        departmentName={myDeptName}
        iesName={currentIes?.nombre}
        academicYearLabel={orlaAcademicYearLabel}
        teachers={orlaTeachers}
        selectedIesId={selectedIesId}
      />
    </div>
  );
}

const styles = {
  table: { width: '100%', borderCollapse: 'collapse', minWidth: '600px' },
  th: { padding: '0.6rem 0.5rem', textAlign: 'left', borderBottom: '1px solid var(--border-color)', color: 'var(--text-secondary)', fontSize: '0.75rem', textTransform: 'uppercase', letterSpacing: '0.5px', position: 'sticky', top: 0, backgroundColor: 'var(--surface-color)', zIndex: 10, boxShadow: '0 1px 0 var(--border-color)' },
  td: { padding: '0.3rem 0.5rem', borderBottom: '1px solid var(--border-color)', fontSize: '0.85rem' },
  tr: { transition: 'background 0.2s' },
  miniAvatar: { width: '32px', height: '32px', borderRadius: '8px', objectFit: 'cover', border: '1px solid var(--border-color)', transition: 'transform 0.2s ease, border-color 0.2s ease', cursor: 'pointer' },
  checkbox: { width: '16px', height: '16px', cursor: 'pointer', accentColor: 'var(--active-role-color)' },
  editBtn: {
    background: 'rgba(255,255,255,0.05)',
    border: '1px solid var(--border-color)',
    color: 'var(--text-secondary)',
    cursor: 'pointer',
    padding: '6px',
    borderRadius: '4px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    transition: 'all 0.2s'
  },
  filterBar: {
    display: 'flex',
    gap: '1rem',
    marginBottom: '1rem',
    padding: '0.7rem 1.2rem',
    background: 'rgba(255, 255, 255, 0.03)',
    borderRadius: '12px',
    border: '1px solid var(--border-color)',
    alignItems: 'center',
    flexWrap: 'wrap'
  },
  filterGroup: {
    display: 'flex',
    flexDirection: 'column',
    gap: '0.35rem',
    minWidth: '160px',
    flex: '1 1 160px'
  },
  filterLabel: {
    fontSize: '0.75rem',
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: '0.5px',
    color: 'var(--text-secondary)'
  },
  filterSelect: {
    padding: '6px 10px',
    fontSize: '0.85rem',
    background: 'var(--surface-color)',
    borderRadius: '8px',
    width: '100%'
  },
  filterInput: {
    padding: '6px 10px',
    paddingRight: '30px',
    fontSize: '0.85rem',
    background: 'var(--surface-color)',
    borderRadius: '8px',
    width: '100%'
  },
  clearBtn: {
    position: 'absolute',
    right: '8px',
    top: '50%',
    transform: 'translateY(-50%)',
    background: 'none',
    border: 'none',
    color: 'var(--text-secondary)',
    fontSize: '1.2rem',
    cursor: 'pointer',
    padding: '0 4px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    opacity: 0.6,
    transition: 'opacity 0.2s'
  }
};
