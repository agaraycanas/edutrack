import { useState, useEffect, useRef } from 'react';
import { signOut } from 'firebase/auth';
import { auth, db } from '../config/firebase';
import { doc, getDoc, collection, query, where, onSnapshot, getDocs, updateDoc } from 'firebase/firestore';
import { useNavigate, Link, Outlet, useLocation } from 'react-router-dom';
import ProfileModal from '../components/common/ProfileModal';
import { buildLocalInitialsAvatarDataUrl } from '../utils/nameUtils';
import { resolveProfilePhotoUrl } from '../utils/storagePhotoUtils';

export default function DashboardLayout({ children }) {
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [userProfile, setUserProfile] = useState(null);
  const [activeRole, setActiveRole] = useState(localStorage.getItem('activeRole') || 'profesor');
  const navigate = useNavigate();

  const [pendingCount, setPendingCount] = useState(0);
  const [centerStaff, setCenterStaff] = useState([]);
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);
  const [isRoleMenuOpen, setIsRoleMenuOpen] = useState(false);
  const roleMenuRef = useRef(null);
  const RANKS = {
    alumno: 20,
    profesor: 40,
    jefe_departamento: 60,
    jefe_estudios: 80,
    superadmin: 100,
  };

  const fetchProfile = async () => {
    if (auth.currentUser) {
      try {
        const docSnap = await getDoc(doc(db, 'usuarios', auth.currentUser.uid));
        if (docSnap.exists()) {
          const data = docSnap.data();
          setUserProfile(data);

          if (data.roles && data.roles.length > 0) {
            const savedRole = localStorage.getItem('activeRole');
            const isRoleValid = data.roles.some(r => r.rol === savedRole);
            
            // Si no hay rol guardado, o el que hay no es válido, BUSCAMOS EL MÁS RESTRICTIVO
            if (!savedRole || !isRoleValid) {
              const sortedRoles = [...data.roles].sort((a, b) => {
                const rankA = RANKS[a.rol] || 999; // Si no existe, lo ponemos muy alto para que no sea el por defecto
                const rankB = RANKS[b.rol] || 999;
                return rankA - rankB;
              });
              
              const mostRestrictive = sortedRoles[0];
              console.log("Auto-seleccionando rol más restrictivo:", mostRestrictive.rol);
              
              setActiveRole(mostRestrictive.rol);
              localStorage.setItem('activeRole', mostRestrictive.rol);
              localStorage.setItem('activeIesId', mostRestrictive.iesId);
            } else {
              // Mantener el rol que ya tenía si es válido
              const currentRoleData = data.roles.find(r => r.rol === savedRole);
              if (currentRoleData) {
                localStorage.setItem('activeIesId', currentRoleData.iesId);
              }
            }

            // Asegurar que iesIds existe
            if (!data.iesIds) {
              const ids = [...new Set(data.roles.map(r => r.iesId))].filter(Boolean);
              await updateDoc(doc(db, 'usuarios', auth.currentUser.uid), { iesIds: ids });
            }
          }
        }
      } catch (err) {
        console.error("Error fetching profile:", err);
      }
    }
  };

  useEffect(() => {
    fetchProfile();
  }, [activeRole]);

  useEffect(() => {
    if (!isRoleMenuOpen) return;
    const handleClickOutside = (e) => {
      if (roleMenuRef.current && !roleMenuRef.current.contains(e.target)) {
        setIsRoleMenuOpen(false);
      }
    };
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') setIsRoleMenuOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isRoleMenuOpen]);

  // Listener para el staff del centro (necesario para la jerarquía de la badge)
  useEffect(() => {
    if (!auth.currentUser || activeRole === 'profesor' || activeRole === 'superadmin') {
      setCenterStaff([]);
      return;
    }

    const activeIesId = localStorage.getItem('activeIesId');
    const q = query(
      collection(db, 'usuarios'),
      where('iesIds', 'array-contains', activeIesId)
    );

    const unsubscribe = onSnapshot(q, (snapshot) => {
      const staff = snapshot.docs
        .map(doc => doc.data())
        .filter(u => u.roles?.some(r => r.iesId === activeIesId && r.estado === 'activo'));
      setCenterStaff(staff);
    });

    return () => unsubscribe();
  }, [activeRole]);

  // Listener para solicitudes
  useEffect(() => {
    if (!auth.currentUser || activeRole === 'profesor') {
      setPendingCount(0);
      return;
    }

    const activeIesId = localStorage.getItem('activeIesId');
    let q;
    if (activeRole === 'superadmin') {
      q = query(collection(db, 'solicitudes'), where('estado', '==', 'pendiente'));
    } else {
      q = query(
        collection(db, 'solicitudes'),
        where('estado', '==', 'pendiente'),
        where('iesId', '==', activeIesId)
      );
    }

    const unsubscribe = onSnapshot(q, (snapshot) => {
      const allSols = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      
      const filtered = allSols.filter(sol => {
        // Un superadmin (global) ve todo
        if (userProfile?.roles?.some(r => r.rol === 'superadmin')) return true;

        const activeIesId = localStorage.getItem('activeIesId');
        if (sol.iesId !== activeIesId) return false;

        // Verificar si alguno de los roles del usuario le permite aprobar esta solicitud
        return userProfile?.roles?.some(r => {
          if (r.iesId !== activeIesId || r.estado !== 'activo') return false;

          // Jefe de Departamento: Solo ve a sus profesores
          if (r.rol === 'jefe_departamento') {
            return sol.rol === 'profesor' && sol.departamento === r.departamento;
          }

          // Jefe de Estudios:
          if (r.rol === 'jefe_estudios') {
            if (sol.rol === 'jefe_departamento') return true;
            if (sol.rol === 'profesor') {
              const hasJefeDept = centerStaff.some(u => 
                u.roles?.some(ur => ur.rol === 'jefe_departamento' && ur.iesId === activeIesId && ur.departamento === sol.departamento && ur.estado === 'activo')
              );
              return !hasJefeDept;
            }
          }
          
          return false;
        });
      });

      setPendingCount(filtered.length);
    });

    return () => unsubscribe();
  }, [auth.currentUser, activeRole, userProfile, centerStaff]);

  const handleRoleChange = (newRole, newIesId) => {
    setIsRoleMenuOpen(false);
    setActiveRole(newRole);
    localStorage.setItem('activeRole', newRole);
    if (newIesId) {
      localStorage.setItem('activeIesId', newIesId);
    }
    navigate('/home');
  };

  const activeUserRoles = (userProfile?.roles || []).filter(
    r => r.estado === 'activo' && r.rol?.toLowerCase() !== 'alumno'
  );
  const canSwitchRole = activeUserRoles.length > 1;

  const handleLogout = async () => {
    try {
      await signOut(auth);
      localStorage.removeItem('activeRole');
      navigate('/login');
    } catch (error) {
      console.error('Error al cerrar sesión', error);
    }
  };

  const location = useLocation();

  const SidebarItem = ({ to, icon, label, badge, roles = ['all'] }) => {
    // Si el rol activo no está permitido para este ítem, no lo mostramos
    if (!roles.includes('all') && !roles.includes(activeRole)) return null;

    const isActive = location.pathname === to;
    
    return (
      <div className="nav-item-container" style={{ 
        width: '100%', 
        display: 'flex', 
        justifyContent: isSidebarOpen ? 'flex-start' : 'center',
        position: 'relative'
      }}>
        <Link 
          to={to} 
          className={`nav-item ${isActive ? 'nav-item-active' : ''}`}
          style={{
            ...styles.navItem,
            ...(isActive ? styles.navItemActive : {}),
            ...(isSidebarOpen ? {} : { 
              width: '42px',
              height: '42px',
              padding: 0,
              margin: '4px 0',
              justifyContent: 'center',
              borderRadius: '10px'
            })
          }}
        >
          <div style={{ 
            position: 'relative', 
            display: 'flex', 
            alignItems: 'center', 
            justifyContent: 'center',
            width: isSidebarOpen ? '18px' : '100%',
            height: isSidebarOpen ? '18px' : '100%'
          }}>
            {icon}
            {badge > 0 && <span style={styles.badge}>{badge}</span>}
          </div>
          {isSidebarOpen && <span>{label}</span>}
        </Link>
        {!isSidebarOpen && (
          <div className="sidebar-tooltip">
            {label}
            {badge > 0 ? ` (${badge})` : ''}
          </div>
        )}
      </div>
    );
  };

  const getRoleLabel = (role) => {
    const roleId = typeof role === 'string' ? role : role.rol;
    const labels = {
      superadmin: 'Súperadmin',
      jefe_estudios: 'Jefe de Estudios',
      jefe_departamento: 'Jefe de Dpto.',
      profesor: 'Profesor'
    };
    
    return labels[roleId] || roleId;
  };

  const styles = {
    layout: {
      display: 'flex',
      minHeight: '100vh',
      backgroundColor: 'var(--bg-color)'
    },
    sidebar: {
      backgroundColor: 'var(--surface-color)',
      borderRight: '1px solid var(--border-color)',
      display: 'flex',
      flexDirection: 'column',
      transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
      zIndex: 50,
      position: 'fixed',
      height: '100vh',
      left: 0,
      top: 0
    },
    sidebarHeader: {
      padding: '1.25rem 1rem',
      borderBottom: '1px solid var(--border-color)',
      height: '64px',
      display: 'flex',
      alignItems: 'center',
      justifyContent: isSidebarOpen ? 'flex-start' : 'center'
    },
    logoText: {
      fontSize: '1.25rem',
      fontWeight: '700',
      color: 'var(--text-primary)',
      whiteSpace: 'nowrap'
    },
    nav: {
      flex: 1,
      overflowY: 'auto',
      display: 'flex',
      flexDirection: 'column',
      gap: '0.25rem'
    },
    navItem: {
      display: 'flex',
      alignItems: 'center',
      gap: '0.75rem',
      padding: '0.625rem 0.75rem',
      color: 'var(--text-secondary)',
      textDecoration: 'none',
      fontSize: '0.875rem',
      fontWeight: '500',
      borderRadius: '8px',
      transition: 'all 0.2s ease',
      position: 'relative'
    },
    navItemActive: {
      backgroundColor: 'var(--active-role-bg)',
      color: 'var(--active-role-color)'
    },
    badge: {
      position: 'absolute',
      top: '-6px',
      right: '-6px',
      backgroundColor: '#ef4444',
      color: 'white',
      fontSize: '10px',
      fontWeight: '700',
      padding: '2px 5px',
      borderRadius: '10px',
      minWidth: '18px',
      textAlign: 'center',
      border: '2px solid var(--surface-color)',
      zIndex: 2
    },
    mainContent: {
      flex: 1,
      minWidth: 0,
      marginLeft: isSidebarOpen ? '14rem' : '4.5rem',
      transition: 'margin-left 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
      display: 'flex',
      flexDirection: 'column',
      height: '100vh'
    },
    navbar: {
      height: '64px',
      backgroundColor: 'var(--glass-bg)',
      backdropFilter: 'blur(8px)',
      borderBottom: '1px solid var(--border-color)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      padding: '0 1.5rem',
      position: 'sticky',
      top: 0,
      zIndex: 40
    },
    navbarRight: {
      display: 'flex',
      alignItems: 'center',
      gap: '1.25rem'
    },
    userProfile: {
      display: 'flex',
      alignItems: 'center',
      gap: '0.5rem',
      padding: '0.3rem 0.45rem',
      borderRadius: '12px',
      backgroundColor: 'rgba(255, 255, 255, 0.04)',
      border: '1px solid rgba(255, 255, 255, 0.08)',
      position: 'relative',
      transition: 'background-color 0.2s ease, border-color 0.2s ease'
    },
    avatarButton: {
      background: 'none',
      border: 'none',
      padding: 0,
      margin: 0,
      cursor: 'pointer',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: '10px',
      flexShrink: 0,
      transition: 'transform 0.15s ease, box-shadow 0.15s ease'
    },
    avatar: {
      width: '36px',
      height: '36px',
      borderRadius: '10px',
      objectFit: 'cover',
      border: '2px solid var(--active-role-bg)',
      display: 'block'
    },
    roleTrigger: {
      display: 'flex',
      alignItems: 'center',
      gap: '0.6rem',
      background: 'none',
      border: 'none',
      padding: '0.2rem 0.45rem',
      margin: 0,
      borderRadius: '8px',
      textAlign: 'left',
      color: 'inherit',
      transition: 'background-color 0.15s ease'
    },
    userInfo: {
      display: 'flex',
      flexDirection: 'column',
      lineHeight: 1.25
    },
    userName: {
      fontSize: '0.875rem',
      fontWeight: '600',
      color: 'var(--text-primary)'
    },
    roleLabel: {
      fontSize: '0.75rem',
      color: 'var(--text-secondary)',
      fontWeight: '500'
    },
    roleDropdown: {
      position: 'absolute',
      top: 'calc(100% + 8px)',
      right: 0,
      minWidth: '190px',
      backgroundColor: 'var(--surface-color)',
      border: '1px solid var(--border-color)',
      borderRadius: '12px',
      padding: '0.35rem',
      boxShadow: '0 12px 28px rgba(0, 0, 0, 0.45)',
      zIndex: 100,
      display: 'flex',
      flexDirection: 'column',
      gap: '2px'
    },
    roleDropdownItem: {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: '0.75rem',
      width: '100%',
      padding: '0.55rem 0.75rem',
      background: 'none',
      border: 'none',
      borderRadius: '8px',
      color: 'var(--text-primary)',
      fontSize: '0.84rem',
      fontWeight: '500',
      textAlign: 'left',
      cursor: 'pointer',
      transition: 'background-color 0.15s ease'
    },
    logoutButton: {
      padding: '0.5rem 1rem',
      fontSize: '0.875rem',
      height: '36px'
    },
    pageContent: {
      padding: '1.5rem 1.5rem 0.5rem 1.5rem',
      flex: 1,
      overflowX: 'auto',
      overflowY: 'auto',
      minWidth: 0
    },
    iconButton: {
      background: 'none',
      border: 'none',
      cursor: 'pointer',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: '8px',
      transition: 'background-color 0.2s ease'
    }
  };

  return (
    <div className={`role-theme-${activeRole}`} style={styles.layout}>
      {/* Sidebar */}
      <aside style={{
        ...styles.sidebar, 
        width: isSidebarOpen ? '14rem' : '4.5rem',
        overflow: isSidebarOpen ? 'hidden' : 'visible'
      }}>
        <div style={styles.sidebarHeader}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', overflow: 'hidden' }}>
            <button 
              style={{...styles.iconButton, padding: '4px', color: 'var(--text-primary)'}} 
              onClick={() => setIsSidebarOpen(!isSidebarOpen)}
              title={isSidebarOpen ? "Contraer menú" : "Expandir menú"}
            >
              <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="3" y1="12" x2="21" y2="12"></line><line x1="3" y1="6" x2="21" y2="6"></line><line x1="3" y1="18" x2="21" y2="18"></line></svg>
            </button>
            {isSidebarOpen && <span style={styles.logoText}>EduTrack</span>}
          </div>
        </div>
        
        <nav style={{
          ...styles.nav, 
          padding: isSidebarOpen ? '1.25rem 0.6rem' : '1.25rem 0',
          alignItems: isSidebarOpen ? 'stretch' : 'center',
          overflowY: isSidebarOpen ? 'auto' : 'visible',
          overflowX: isSidebarOpen ? 'hidden' : 'visible'
        }}>
          {/* GRUPO 1: Administración */}
          <div className="nav-group" style={{ 
            backgroundColor: 'rgba(99, 102, 241, 0.12)',
            border: '1px solid rgba(99, 102, 241, 0.2)',
            padding: isSidebarOpen ? '0.5rem' : '0.5rem 0'
          }}>
            {isSidebarOpen && <div className="nav-group-title">Gestión</div>}
            <SidebarItem 
              to="/home" 
              label="Inicio" 
              icon={<svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path><polyline points="9 22 9 12 15 12 15 22"></polyline></svg>} 
            />
            <SidebarItem 
              to="/users" 
              label="Profesores" 
              icon={<svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><path d="M23 21v-2a4 4 0 0 0-3-3.87"></path><path d="M16 3.13a4 4 0 0 1 0 7.75"></path></svg>} 
            />
            <SidebarItem 
              to="/approvals" 
              label="Solicitudes" 
              badge={pendingCount}
              roles={['superadmin', 'jefe_estudios', 'jefe_departamento']}
              icon={<svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="8.5" cy="7" r="4"></circle><line x1="20" y1="8" x2="20" y2="14"></line><line x1="23" y1="11" x2="17" y2="11"></line></svg>} 
            />
          </div>

          {/* GRUPO 2: Estructura Académica */}
          {(activeRole === 'jefe_estudios' || activeRole === 'jefe_departamento') && (
            <div className="nav-group" style={{ 
              backgroundColor: 'rgba(16, 185, 129, 0.12)',
              border: '1px solid rgba(16, 185, 129, 0.2)',
              padding: isSidebarOpen ? '0.5rem' : '0.5rem 0'
            }}>
              {isSidebarOpen && <div className="nav-group-title">Académico</div>}
              <SidebarItem 
                to="/departments" 
                label="Departamentos" 
                roles={['jefe_estudios']}
                icon={<svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><path d="M23 21v-2a4 4 0 0 0-3-3.87"></path><path d="M16 3.13a4 4 0 0 1 0 7.75"></path></svg>} 
              />
              <SidebarItem 
                to="/studies" 
                label="Estudios" 
                roles={['jefe_estudios']}
                icon={<svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 10v6M2 10l10-5 10 5-10 5z"></path><path d="M6 12v5c3 3 9 3 12 0v-5"></path></svg>} 
              />
              <SidebarItem 
                to="/subjects" 
                label="Asignaturas" 
                roles={['jefe_estudios', 'jefe_departamento']}
                icon={<svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"></path><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"></path></svg>} 
              />
              <SidebarItem 
                to="/teaching-assignments" 
                label="Imparticiones" 
                roles={['jefe_departamento']}
                icon={<svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2L2 7l10 5 10-5-10-5z"></path><path d="M2 17l10 5 10-5"></path><path d="M2 12l10 5 10-5"></path></svg>} 
              />
              <SidebarItem 
                to="/management/resumen" 
                label="Generar Resumen" 
                roles={['jefe_departamento']}
                icon={<svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line><polyline points="10 9 9 9 8 9"></polyline></svg>} 
              />
              <SidebarItem 
                to="/management/alumnado" 
                label="Alumnado" 
                roles={['jefe_departamento']}
                icon={<svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><path d="M23 21v-2a4 4 0 0 0-3-3.87"></path><path d="M16 3.13a4 4 0 0 1 0 7.75"></path></svg>} 
              />
              <SidebarItem 
                to="/management/encuestas" 
                label="Encuestas Calidad" 
                roles={['jefe_departamento']}
                icon={<svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 20V10"></path><path d="M12 20V4"></path><path d="M6 20v-6"></path></svg>} 
              />
            </div>
          )}

          {/* GRUPO 3: Organización */}
          {(activeRole === 'jefe_estudios' || activeRole === 'jefe_departamento') && (
            <div className="nav-group" style={{ 
              backgroundColor: 'rgba(245, 158, 11, 0.12)',
              border: '1px solid rgba(245, 158, 11, 0.2)',
              padding: isSidebarOpen ? '0.5rem' : '0.5rem 0'
            }}>
              {isSidebarOpen && <div className="nav-group-title">Organización</div>}
              <SidebarItem 
                to="/academic-years" 
                label="Curso Académico" 
                roles={['jefe_estudios']}
                icon={<svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"></path><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"></path></svg>} 
              />
              <SidebarItem 
                to="/groups" 
                label="Grupos" 
                roles={['jefe_estudios', 'jefe_departamento']}
                icon={<svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><path d="M23 21v-2a4 4 0 0 0-3-3.87"></path><path d="M16 3.13a4 4 0 0 1 0 7.75"></path></svg>} 
              />
              <SidebarItem 
                to="/holidays" 
                label="Festivos" 
                roles={['jefe_estudios']}
                icon={<svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line></svg>} 
              />
            </div>
          )}

          {/* GRUPO EXTRA: Docencia (Para profesores) */}
          {activeRole === 'profesor' && (
            <div className="nav-group" style={{ 
              backgroundColor: 'rgba(99, 102, 241, 0.12)',
              border: '1px solid rgba(99, 102, 241, 0.2)',
              padding: isSidebarOpen ? '0.5rem' : '0.5rem 0'
            }}>
              {isSidebarOpen && <div className="nav-group-title">Mi Docencia</div>}
              <SidebarItem 
                to="/profesor/horarios" 
                label="Horarios" 
                icon={<svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line></svg>} 
              />
              <SidebarItem 
                to="/profesor/programaciones" 
                label="Programaciones" 
                icon={<svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line><polyline points="10 9 9 9 8 9"></polyline></svg>} 
              />
              <SidebarItem 
                to="/profesor/ausencias" 
                label="Ausencias" 
                icon={<svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><path d="M23 21v-2a4 4 0 0 0-3-3.87"></path><path d="M16 3.13a4 4 0 0 1 0 7.75"></path></svg>} 
              />
              <SidebarItem 
                to="/profesor/alumnado" 
                label="Alumnado" 
                icon={<svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 10v6M2 10l10-5 10 5-10 5z"></path><path d="M6 12v5c3 3 9 3 12 0v-5"></path></svg>} 
              />
              <SidebarItem 
                to="/profesor/encuestas" 
                label="Encuestas" 
                icon={<svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 20V10"></path><path d="M12 20V4"></path><path d="M6 20v-6"></path></svg>} 
              />
            </div>
          )}
        </nav>

      </aside>

      {/* Main Content */}
      <div style={styles.mainContent}>
        {/* Navbar */}
        <header style={styles.navbar}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
            {!isSidebarOpen && (
              <div style={{ fontWeight: '700', fontSize: '1.25rem', color: 'var(--text-primary)', marginRight: '0.5rem' }}>EduTrack</div>
            )}
            <div style={{ borderLeft: '2px solid var(--active-role-color)', height: '24px' }}></div>
          </div>
          
          <div style={styles.navbarRight}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
              {activeRole === 'jefe_departamento' && userProfile?.roles?.find(r => r.rol === 'jefe_departamento' && r.iesId === localStorage.getItem('activeIesId'))?.departamento && (
                <div style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', fontWeight: '500', marginRight: '0.5rem' }}>
                  {userProfile.roles.find(r => r.rol === 'jefe_departamento' && r.iesId === localStorage.getItem('activeIesId')).departamento}
                </div>
              )}
              <div ref={roleMenuRef} style={styles.userProfile}>
                <button
                  type="button"
                  className="user-avatar-btn"
                  style={styles.avatarButton}
                  onClick={() => {
                    setIsRoleMenuOpen(false);
                    setIsProfileModalOpen(true);
                  }}
                  title="Gestionar perfil"
                  aria-label="Gestionar perfil"
                >
                  <img 
                    src={userProfile?.foto || buildLocalInitialsAvatarDataUrl(userProfile?.nombre, userProfile?.apellidos)} 
                    alt="Avatar" 
                    style={styles.avatar}
                    onError={async (e) => {
                      const imgEl = e.currentTarget;
                      if (imgEl.dataset.retriedStorage !== '1' && auth.currentUser?.uid) {
                        imgEl.dataset.retriedStorage = '1';
                        const freshUrl = await resolveProfilePhotoUrl(auth.currentUser.uid, userProfile?.foto);
                        if (freshUrl && freshUrl !== userProfile?.foto) {
                          imgEl.src = freshUrl;
                          setUserProfile(prev => (prev ? { ...prev, foto: freshUrl } : prev));
                          return;
                        }
                      }
                      imgEl.src = buildLocalInitialsAvatarDataUrl(userProfile?.nombre, userProfile?.apellidos);
                    }}
                  />
                </button>
                {canSwitchRole ? (
                  <button
                    type="button"
                    className="user-role-trigger"
                    style={{ ...styles.roleTrigger, cursor: 'pointer' }}
                    onClick={() => setIsRoleMenuOpen(prev => !prev)}
                    title="Cambiar de rol"
                    aria-haspopup="listbox"
                    aria-expanded={isRoleMenuOpen}
                  >
                    <div style={styles.userInfo}>
                      <span style={styles.userName}>{userProfile ? `${userProfile.nombre} ${userProfile.apellidos}` : 'Usuario'}</span>
                      <span style={styles.roleLabel}>{getRoleLabel(activeRole)}</span>
                    </div>
                    <svg
                      width="15"
                      height="15"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="var(--text-secondary)"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      style={{
                        flexShrink: 0,
                        transition: 'transform 0.2s ease',
                        transform: isRoleMenuOpen ? 'rotate(180deg)' : 'rotate(0deg)'
                      }}
                    >
                      <polyline points="6 9 12 15 18 9"></polyline>
                    </svg>
                  </button>
                ) : (
                  <div style={{ ...styles.roleTrigger, cursor: 'default' }}>
                    <div style={styles.userInfo}>
                      <span style={styles.userName}>{userProfile ? `${userProfile.nombre} ${userProfile.apellidos}` : 'Usuario'}</span>
                      <span style={styles.roleLabel}>{getRoleLabel(activeRole)}</span>
                    </div>
                  </div>
                )}

                {canSwitchRole && isRoleMenuOpen && (
                  <div style={styles.roleDropdown} role="listbox" aria-label="Seleccionar rol">
                    {activeUserRoles.map(r => {
                      const isCurrent = r.rol === activeRole && (!r.iesId || r.iesId === localStorage.getItem('activeIesId'));
                      return (
                        <button
                          key={(r.rol || 'rol') + (r.iesId || 'ies')}
                          type="button"
                          role="option"
                          aria-selected={isCurrent}
                          className="role-dropdown-item"
                          style={{
                            ...styles.roleDropdownItem,
                            ...(isCurrent ? {
                              backgroundColor: 'var(--active-role-bg)',
                              color: 'var(--active-role-color)',
                              fontWeight: '700'
                            } : {})
                          }}
                          onClick={() => handleRoleChange(r.rol, r.iesId)}
                        >
                          <span>{getRoleLabel(r)}</span>
                          {isCurrent && (
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                              <polyline points="20 6 9 17 4 12"></polyline>
                            </svg>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
            <button className="btn-primary" style={styles.logoutButton} onClick={handleLogout}>
              Salir
            </button>
          </div>
        </header>

        {/* Page Content */}
        <main id="main-content" style={styles.pageContent}>
          {children || <Outlet />}
        </main>
      </div>

      <ProfileModal 
        isOpen={isProfileModalOpen} 
        onClose={() => setIsProfileModalOpen(false)} 
        userProfile={userProfile}
        onUpdate={fetchProfile}
      />
    </div>
  );
}

