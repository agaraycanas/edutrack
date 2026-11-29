import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { auth, db } from '../../config/firebase';
import {
  sendSignInLinkToEmail,
  isSignInWithEmailLink,
  signInWithEmailLink,
  onAuthStateChanged,
  signOut
} from 'firebase/auth';
import {
  collection,
  query,
  where,
  getDocs,
  getDoc,
  doc,
  runTransaction,
  increment,
  serverTimestamp
} from 'firebase/firestore';
import {
  ShieldCheck,
  Mail,
  CheckCircle2,
  ClipboardList,
  ArrowLeft,
  Send,
  LogOut,
  Lock,
  AlertTriangle,
  Sparkles
} from 'lucide-react';
import {
  DEFAULT_SURVEY_TEMPLATE,
  formatStudentEmail,
  isAllowedStudentEmail,
  isTempTestEmail,
  getAllClosedQuestions
} from '../../config/surveysConfig';
import { hashStudentEmail } from '../../utils/surveyMetrics';

export default function StudentSurveys() {
  // Estado de autenticación del alumno
  const [authReady, setAuthReady] = useState(false);
  const [currentUser, setCurrentUser] = useState(null);
  const [verifyingLink, setVerifyingLink] = useState(false);
  const [needsEmailConfirmation, setNeedsEmailConfirmation] = useState(
    () =>
      isSignInWithEmailLink(auth, window.location.href) &&
      !window.localStorage.getItem('studentEmailForSignIn')
  );
  const [userInput, setUserInput] = useState('');
  const [confirmInput, setConfirmInput] = useState('');
  const [emailSent, setEmailSent] = useState(false);
  const [sentToEmail, setSentToEmail] = useState('');
  const [authError, setAuthError] = useState(null);
  const [sendingLink, setSendingLink] = useState(false);

  const authAttemptedRef = useRef(false);
  const magicLinkUrlRef = useRef(window.location.href);

  // Estado de encuestas del alumno
  const [loadingSurveys, setLoadingSurveys] = useState(false);
  const [studentInfo, setStudentInfo] = useState(null);
  const [studentGroups, setStudentGroups] = useState([]);
  const [pendingSurveys, setPendingSurveys] = useState([]);
  const [completedSurveys, setCompletedSurveys] = useState([]);
  const [loadError, setLoadError] = useState(null);

  // Estado de encuesta activa (formulario)
  const [activeSurvey, setActiveSurvey] = useState(null);
  const [activeTemplate, setActiveTemplate] = useState(DEFAULT_SURVEY_TEMPLATE);
  const [ratings, setRatings] = useState({});
  const [openAnswers, setOpenAnswers] = useState({});
  const [formError, setFormError] = useState(null);
  const [missingIds, setMissingIds] = useState(new Set());
  const [submitting, setSubmitting] = useState(false);
  const [justCompletedTitle, setJustCompletedTitle] = useState('');

  const completeEmailLinkSignIn = useCallback(async (rawEmail, targetUrl) => {
    setVerifyingLink(true);
    setAuthError(null);
    try {
      const { email: cleanEmail, error } = formatStudentEmail(rawEmail);
      if (error) {
        setAuthError(error);
        setVerifyingLink(false);
        setNeedsEmailConfirmation(true);
        return;
      }

      const urlToUse = targetUrl || magicLinkUrlRef.current || window.location.href;
      await signInWithEmailLink(auth, cleanEmail, urlToUse);
      window.localStorage.removeItem('studentEmailForSignIn');
      window.history.replaceState({}, document.title, window.location.pathname);
      setNeedsEmailConfirmation(false);
    } catch (err) {
      console.error('Error validando enlace de alumno:', err);
      setAuthError(
        err.code === 'auth/invalid-action-code'
          ? 'Este enlace ya fue utilizado o ha caducado. Solicita uno nuevo.'
          : 'No se pudo verificar el enlace. Comprueba tu correo e inténtalo de nuevo.'
      );
      setNeedsEmailConfirmation(false);
    } finally {
      setVerifyingLink(false);
    }
  }, []);

  const loadStudentSurveys = useCallback(async (emailRaw) => {
    const studentEmail = emailRaw.trim().toLowerCase();
    setLoadingSurveys(true);
    setLoadError(null);

    try {
      const emailHash = await hashStudentEmail(studentEmail);

      // A. Buscar grupos donde figura este alumno + módulos extra + participaciones ya realizadas
      const [groupMembershipsSnap, extraModulesSnap, participationsSnap] = await Promise.all([
        getDocs(query(collection(db, 'ies_grupos_alumnos'), where('email', '==', studentEmail))),
        getDocs(
          query(
            collection(db, 'ies_imparticion_alumnos'),
            where('extraEmails', 'array-contains', studentEmail)
          )
        ),
        getDocs(
          query(collection(db, 'encuesta_participaciones'), where('emailHash', '==', emailHash))
        )
      ]);

      const memberships = groupMembershipsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
      const extraDocs = extraModulesSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
      const completedSet = new Set(
        participationsSnap.docs.map((d) => d.data().instanciaId).filter(Boolean)
      );

      // Nombre para el saludo
      if (memberships.length > 0) {
        setStudentInfo({
          nombre: memberships[0].nombre,
          apellidos: memberships[0].apellidos,
          email: studentEmail
        });
      } else if (extraDocs.length > 0) {
        const extraMatch = extraDocs[0].extraStudents?.find(
          (s) => s.email?.toLowerCase() === studentEmail
        );
        setStudentInfo({
          nombre: extraMatch?.nombre || 'Alumno/a',
          apellidos: extraMatch?.apellidos || '',
          email: studentEmail
        });
      } else {
        setStudentInfo({ nombre: '', apellidos: '', email: studentEmail });
      }

      const uniqueGroups = [];
      const seenGrpIds = new Set();
      memberships.forEach((m) => {
        if (m.grupoId && !seenGrpIds.has(m.grupoId)) {
          seenGrpIds.add(m.grupoId);
          uniqueGroups.push({
            grupoId: m.grupoId,
            grupoNombre: m.grupoNombre,
            cursoAcademicoId: m.cursoAcademicoId
          });
        }
      });
      setStudentGroups(uniqueGroups);

      // B. Obtener instancias de encuesta de sus grupos + de sus módulos extra
      const groupInstPromises = Array.from(seenGrpIds).map((gId) =>
        getDocs(query(collection(db, 'encuesta_instancias'), where('grupoId', '==', gId)))
      );
      const extraImpIds = extraDocs.map((d) => d.imparticionId || d.id).filter(Boolean);
      const extraInstPromises = extraImpIds.map((impId) =>
        getDocs(query(collection(db, 'encuesta_instancias'), where('imparticionId', '==', impId)))
      );

      const allInstSnaps = await Promise.all([...groupInstPromises, ...extraInstPromises]);
      const instMap = new Map();
      allInstSnaps.forEach((snap) => {
        snap.docs.forEach((d) => {
          const data = { id: d.id, ...d.data() };
          if (data.estado === 'abierta') {
            instMap.set(d.id, data);
          }
        });
      });

      const candidateInstances = Array.from(instMap.values());

      // C. Verificar exclusiones a nivel de módulo (ies_imparticion_alumnos)
      const extraImpSet = new Set(extraImpIds);
      const uniqueImpIds = [...new Set(candidateInstances.map((i) => i.imparticionId))];
      const overrideSnaps = await Promise.all(
        uniqueImpIds.map((impId) => getDoc(doc(db, 'ies_imparticion_alumnos', impId)))
      );

      const excludedImpIds = new Set();
      overrideSnaps.forEach((snap) => {
        if (snap.exists()) {
          const data = snap.data();
          const exList = (data.excludedEmails || []).map((e) => e.toLowerCase());
          if (exList.includes(studentEmail) && !extraImpSet.has(snap.id)) {
            excludedImpIds.add(snap.id);
          }
        }
      });

      const eligible = candidateInstances
        .filter((inst) => !excludedImpIds.has(inst.imparticionId))
        .sort((a, b) => {
          const ordCmp = (Number(a.campanaOrden) || 0) - (Number(b.campanaOrden) || 0);
          if (ordCmp !== 0) return ordCmp;
          return (a.asignaturaNombre || '').localeCompare(b.asignaturaNombre || '', 'es');
        });

      const pending = eligible.filter((i) => !completedSet.has(i.id));
      const completed = eligible.filter((i) => completedSet.has(i.id));

      setPendingSurveys(pending);
      setCompletedSurveys(completed);
    } catch (err) {
      console.error('Error cargando encuestas del alumno:', err);
      setLoadError('No se pudieron cargar tus encuestas en este momento. Inténtalo de nuevo.');
    } finally {
      setLoadingSurveys(false);
    }
  }, []);

  // 1. Detectar si viene desde Magic Link
  useEffect(() => {
    if (isSignInWithEmailLink(auth, window.location.href) && !authAttemptedRef.current) {
      authAttemptedRef.current = true;
      magicLinkUrlRef.current = window.location.href;
      const savedEmail = window.localStorage.getItem('studentEmailForSignIn');
      if (savedEmail) {
        const timer = setTimeout(() => {
          completeEmailLinkSignIn(savedEmail, magicLinkUrlRef.current);
        }, 0);
        return () => clearTimeout(timer);
      }
    }
  }, [completeEmailLinkSignIn]);

  // 2. Observar sesión de Firebase Auth
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      if (user) {
        if (!isAllowedStudentEmail(user.email)) {
          await signOut(auth);
          setCurrentUser(null);
          setAuthError('Solo se permiten cuentas oficiales @educa.madrid.org.');
        } else {
          setCurrentUser(user);
        }
      } else {
        setCurrentUser(null);
      }
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  // 3. Cargar encuestas cuando el alumno esté autenticado
  useEffect(() => {
    if (currentUser?.email) {
      const timer = setTimeout(() => {
        loadStudentSurveys(currentUser.email);
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [currentUser?.email, loadStudentSurveys]);

  const handleSendMagicLink = async (e) => {
    e.preventDefault();
    setAuthError(null);
    setSendingLink(true);

    const { email: cleanEmail, error } = formatStudentEmail(userInput);
    if (error) {
      setAuthError(error);
      setSendingLink(false);
      return;
    }

    try {
      await sendSignInLinkToEmail(auth, cleanEmail, {
        url: window.location.origin + '/encuestas',
        handleCodeInApp: true
      });
      window.localStorage.setItem('studentEmailForSignIn', cleanEmail);
      setSentToEmail(cleanEmail);
      setEmailSent(true);
    } catch (err) {
      console.error('Error enviando enlace mágico a alumno:', err);
      setAuthError(`No se pudo enviar el correo: ${err.message || 'Inténtalo de nuevo.'}`);
    } finally {
      setSendingLink(false);
    }
  };

  const handleOpenSurvey = async (instancia) => {
    setFormError(null);
    setMissingIds(new Set());
    setRatings({});
    setOpenAnswers({});
    setJustCompletedTitle('');

    let tpl = DEFAULT_SURVEY_TEMPLATE;
    if (instancia.plantillaId) {
      try {
        const snap = await getDoc(doc(db, 'encuesta_plantillas', instancia.plantillaId));
        if (snap.exists()) {
          tpl = { id: snap.id, ...snap.data() };
        }
      } catch (e) {
        console.warn('Usando plantilla estándar local:', e);
      }
    }

    setActiveTemplate(tpl);
    setActiveSurvey(instancia);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const closedQuestions = useMemo(
    () => getAllClosedQuestions(activeTemplate),
    [activeTemplate]
  );

  const answeredCount = useMemo(
    () => closedQuestions.filter((q) => ratings[q.id] !== undefined).length,
    [closedQuestions, ratings]
  );

  const handleSelectRating = (qId, val) => {
    setRatings((prev) => ({ ...prev, [qId]: val }));
    setMissingIds((prev) => {
      if (!prev.has(qId)) return prev;
      const next = new Set(prev);
      next.delete(qId);
      return next;
    });
  };

  const handleSubmitSurvey = async (e) => {
    e.preventDefault();
    if (!activeSurvey || !currentUser?.email) return;

    // Validar que todas las preguntas obligatorias estén contestadas
    const missing = closedQuestions.filter((q) => q.required && ratings[q.id] === undefined);
    if (missing.length > 0) {
      setMissingIds(new Set(missing.map((q) => q.id)));
      setFormError(
        `Faltan ${missing.length} ${missing.length === 1 ? 'pregunta obligatoria' : 'preguntas obligatorias'} por responder.`
      );
      const firstEl = document.getElementById(`survey-q-${missing[0].id}`);
      if (firstEl) firstEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    setSubmitting(true);
    setFormError(null);

    try {
      const emailHash = await hashStudentEmail(currentUser.email);
      const participationId = `${activeSurvey.id}__${emailHash}`;
      const todayDay = new Date().toISOString().split('T')[0];

      // Limpiar comentarios abiertos (solo guardar si el alumno escribió algo)
      const cleanedOpen = {};
      let hasAnyOpenText = false;
      (activeTemplate.openQuestions || []).forEach((oq) => {
        const txt = (openAnswers[oq.id] || '').trim();
        if (txt) {
          cleanedOpen[oq.id] = txt;
          hasAnyOpenText = true;
        }
      });

      // Transacción atómica: garantiza 1 voto por alumno + disociación total de identidad
      await runTransaction(db, async (tx) => {
        const instRef = doc(db, 'encuesta_instancias', activeSurvey.id);
        const partRef = doc(db, 'encuesta_participaciones', participationId);

        const [instSnap, partSnap] = await Promise.all([tx.get(instRef), tx.get(partRef)]);

        if (!instSnap.exists()) {
          throw new Error('La encuesta ya no existe.');
        }
        if (instSnap.data().estado !== 'abierta') {
          throw new Error('Esta encuesta ya ha sido cerrada por el departamento.');
        }
        if (partSnap.exists()) {
          throw new Error('Ya has enviado tu respuesta para esta encuesta anteriormente.');
        }

        // 1. Justificante de participación (solo hash, SIN enlace a la respuesta)
        tx.set(partRef, {
          iesId: activeSurvey.iesId,
          campanaId: activeSurvey.campanaId,
          instanciaId: activeSurvey.id,
          emailHash,
          submittedDay: todayDay
        });

        // 2. Respuesta numérica 100% anónima (ID aleatorio independiente, SIN datos de alumno)
        const respRef = doc(collection(db, 'encuesta_respuestas'));
        tx.set(respRef, {
          iesId: activeSurvey.iesId,
          cursoAcademicoId: activeSurvey.cursoAcademicoId,
          departamento: activeSurvey.departamento || '',
          campanaId: activeSurvey.campanaId,
          instanciaId: activeSurvey.id,
          imparticionId: activeSurvey.imparticionId,
          grupoId: activeSurvey.grupoId,
          grupoNombre: activeSurvey.grupoNombre,
          asignaturaSigla: activeSurvey.asignaturaSigla,
          profesorId: activeSurvey.profesorId || '',
          ratings,
          submittedDay: todayDay
        });

        // 3. Comentarios abiertos en colección separada (privados solo para el profesor, ID independiente)
        if (hasAnyOpenText) {
          const commentRef = doc(collection(db, 'encuesta_comentarios_privados'));
          tx.set(commentRef, {
            iesId: activeSurvey.iesId,
            cursoAcademicoId: activeSurvey.cursoAcademicoId,
            campanaId: activeSurvey.campanaId,
            instanciaId: activeSurvey.id,
            imparticionId: activeSurvey.imparticionId,
            profesorId: activeSurvey.profesorId || '',
            openAnswers: cleanedOpen,
            submittedDay: todayDay
          });
        }

        // 4. Incrementar contador en la instancia
        tx.update(instRef, {
          respuestasCount: increment(1),
          updatedAt: serverTimestamp()
        });
      });

      const completedName = `${activeSurvey.asignaturaNombre} (${activeSurvey.grupoNombre})`;
      setActiveSurvey(null);
      setJustCompletedTitle(completedName);
      await loadStudentSurveys(currentUser.email);
    } catch (err) {
      console.error('Error enviando encuesta:', err);
      setFormError(err.message || 'No se pudo enviar la encuesta. Inténtalo de nuevo.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogout = async () => {
    await signOut(auth);
    setActiveSurvey(null);
    setPendingSurveys([]);
    setCompletedSurveys([]);
    setEmailSent(false);
    setUserInput('');
  };

  // ==================== PANTALLAS DE ACCESO ====================

  if (!authReady || verifyingLink) {
    return (
      <div className="role-theme-alumno" style={styles.authContainer}>
        <div className="glass-panel animate-fade-in" style={styles.authCard}>
          <div className="spinner-small" style={{ width: '32px', height: '32px', margin: '0 auto 1rem' }} />
          <h2 style={{ fontSize: '1.25rem', textAlign: 'center' }}>
            {verifyingLink ? 'Verificando tu enlace seguro...' : 'Cargando Portal de Encuestas...'}
          </h2>
        </div>
      </div>
    );
  }

  if (needsEmailConfirmation && !currentUser) {
    return (
      <div className="role-theme-alumno" style={styles.authContainer}>
        <div className="glass-panel animate-fade-in" style={styles.authCard}>
          <div style={styles.brandHeader}>
            <span style={styles.brandBadge}>ALUMNADO · ENCUESTAS</span>
            <h1 style={styles.brandTitle}>Confirmar Acceso</h1>
          </div>
          <p style={{ fontSize: '0.9rem', textAlign: 'center', lineHeight: '1.5' }}>
            Has abierto el enlace desde otro dispositivo o navegador. Introduce de nuevo tu usuario de EducaMadrid para entrar.
          </p>
          {authError && <div style={styles.errorBox}>{authError}</div>}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              completeEmailLinkSignIn(confirmInput, magicLinkUrlRef.current);
            }}
            style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: '1rem' }}
          >
            <input
              type="text"
              className="input-field"
              placeholder="tu_usuario o tu_usuario@educa.madrid.org"
              value={confirmInput}
              onChange={(e) => setConfirmInput(e.target.value)}
              required
              autoFocus
            />
            <button type="submit" className="btn-primary" style={styles.orangeBtn}>
              Completar Acceso
            </button>
          </form>
        </div>
      </div>
    );
  }

  if (!currentUser) {
    return (
      <div className="role-theme-alumno" style={styles.authContainer}>
        <div className="glass-panel animate-fade-in" style={styles.authCard}>
          <div style={styles.brandHeader}>
            <span style={styles.brandBadge}>EDUTRACK · CALIDAD DOCENTE</span>
            <h1 style={styles.brandTitle}>Encuestas de Alumnado</h1>
            <p style={{ fontSize: '0.88rem', color: 'var(--text-secondary)', marginTop: '0.35rem' }}>
              Evalúa tus módulos de forma rápida y 100% anónima
            </p>
          </div>

          {emailSent ? (
            <div style={{ width: '100%', textAlign: 'center' }}>
              <div style={styles.mailIconCircle}>
                <Mail size={30} />
              </div>
              <h2 style={{ fontSize: '1.35rem', marginBottom: '0.5rem' }}>¡Enlace enviado!</h2>
              <p style={{ fontSize: '0.9rem', marginBottom: '0.85rem' }}>
                Hemos enviado un enlace directo de acceso a:
              </p>
              <div style={styles.emailHighlight}>{sentToEmail}</div>
              <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', lineHeight: '1.5', marginBottom: '1.5rem' }}>
                Abre tu correo y pulsa en el enlace para ver tus encuestas pendientes. Revisa la carpeta de spam si no llega en un minuto.
              </p>
              <button
                type="button"
                className="btn-secondary"
                style={{ width: '100%' }}
                onClick={() => {
                  setEmailSent(false);
                  setAuthError(null);
                }}
              >
                Usar otro correo / Reenviar enlace
              </button>
            </div>
          ) : (
            <>
              <div style={styles.anonymityCard}>
                <ShieldCheck size={20} color="#34d399" style={{ flexShrink: 0, marginTop: '2px' }} />
                <div style={{ fontSize: '0.82rem', lineHeight: '1.45', color: '#cbd5e1' }}>
                  <strong style={{ color: '#6ee7b7' }}>Anonimato garantizado:</strong> Tu correo solo se utiliza para saber qué módulos cursas y evitar envíos duplicados. Tus respuestas se guardan completamente desligadas de tu identidad.
                </div>
              </div>

              {authError && <div style={styles.errorBox}>{authError}</div>}

              <form
                onSubmit={handleSendMagicLink}
                style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: '1rem' }}
              >
                <div>
                  <label style={styles.label}>Usuario o Correo de EducaMadrid</label>
                  <input
                    type="text"
                    className="input-field"
                    placeholder="tu_usuario o tu_usuario@educa.madrid.org"
                    value={userInput}
                    onChange={(e) => setUserInput(e.target.value)}
                    required
                    autoFocus
                  />
                  <span style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', marginTop: '4px', display: 'block' }}>
                    Si escribes solo tu usuario (sin @), se añade @educa.madrid.org automáticamente.
                  </span>
                </div>

                <button
                  type="submit"
                  className="btn-primary"
                  disabled={sendingLink}
                  style={styles.orangeBtn}
                >
                  {sendingLink ? (
                    <div className="spinner-small" />
                  ) : (
                    <>
                      <Mail size={18} />
                      Enviar Enlace a mi Correo
                    </>
                  )}
                </button>
              </form>

              <div style={{ marginTop: '0.75rem', textAlign: 'center', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                ¿Eres profesor?{' '}
                <Link to="/login" style={{ color: '#fb923c', fontWeight: '600' }}>
                  Acceder al panel docente
                </Link>
              </div>
            </>
          )}
        </div>
      </div>
    );
  }

  // ==================== PORTAL AUTENTICADO DEL ALUMNO ====================

  const totalSurveys = pendingSurveys.length + completedSurveys.length;
  const progressPct = totalSurveys > 0 ? Math.round((completedSurveys.length / totalSurveys) * 100) : 0;

  return (
    <div className="role-theme-alumno" style={styles.portalShell}>
      {/* Navbar superior limpia */}
      <header style={styles.portalNavbar}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          <span style={{ fontWeight: '800', fontSize: '1.2rem', color: '#fff' }}>EduTrack</span>
          <span style={styles.portalPill}>Portal de Encuestas</span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: '0.85rem', fontWeight: '600', color: 'var(--text-primary)' }}>
              {studentInfo?.nombre
                ? `${studentInfo.nombre} ${studentInfo.apellidos}`.trim()
                : currentUser.email}
            </div>
            <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>
              {currentUser.email}
            </div>
          </div>
          <button
            type="button"
            className="btn-secondary"
            onClick={handleLogout}
            style={{ padding: '0.45rem 0.85rem', fontSize: '0.82rem', gap: '6px' }}
          >
            <LogOut size={15} />
            Salir
          </button>
        </div>
      </header>

      <main style={styles.portalMain}>
        {/* Aviso temporal para cuenta fake de pruebas */}
        {isTempTestEmail(currentUser.email) && (
          <div style={styles.testModeBanner}>
            <AlertTriangle size={16} color="#fbbf24" style={{ flexShrink: 0 }} />
            <span>
              <strong>Modo pruebas activo ({currentUser.email}):</strong> Estás visualizando el portal exacto del alumnado con la cuenta temporal de pruebas. Recuerda eliminar esta excepción antes de producción.
            </span>
          </div>
        )}

        {/* ==================== VISTA FORMULARIO DE ENCUESTA ==================== */}
        {activeSurvey ? (
          <div className="animate-fade-in">
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setActiveSurvey(null)}
              style={{ marginBottom: '1.25rem', padding: '0.5rem 0.9rem', fontSize: '0.85rem', gap: '6px' }}
            >
              <ArrowLeft size={16} />
              Volver a mis encuestas
            </button>

            {/* Cabecera fija de progreso */}
            <div className="glass-panel" style={styles.surveyHeaderCard}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '1rem' }}>
                <div>
                  <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.5rem' }}>
                    <span style={styles.campaignChip}>{activeSurvey.campanaTitulo}</span>
                    <span className="badge">{activeSurvey.grupoNombre}</span>
                    <span className="badge">{activeSurvey.cursoAcademicoLabel}</span>
                  </div>
                  <h1 style={{ fontSize: '1.6rem', fontWeight: '800', marginBottom: '0.25rem' }}>
                    {activeSurvey.asignaturaNombre} ({activeSurvey.asignaturaSigla})
                  </h1>
                  <p style={{ fontSize: '0.92rem', color: 'var(--text-secondary)' }}>
                    Profesor/a: <strong style={{ color: 'var(--text-primary)' }}>{activeSurvey.profesorNombre}</strong>
                  </p>
                </div>

                <div style={{ minWidth: '170px', textAlign: 'right' }}>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: '4px' }}>
                    Progreso obligatorio
                  </div>
                  <div style={{ fontSize: '1.25rem', fontWeight: '800', color: '#fb923c' }}>
                    {answeredCount} / {closedQuestions.length}
                  </div>
                  <div style={styles.progressTrack}>
                    <div
                      style={{
                        ...styles.progressFill,
                        width: `${Math.round((answeredCount / Math.max(1, closedQuestions.length)) * 100)}%`
                      }}
                    />
                  </div>
                </div>
              </div>

              <div style={{ ...styles.anonymityCard, marginTop: '1.25rem', marginBottom: 0 }}>
                <ShieldCheck size={18} color="#34d399" style={{ flexShrink: 0, marginTop: '2px' }} />
                <div style={{ fontSize: '0.82rem', color: '#cbd5e1', lineHeight: '1.45' }}>
                  <strong style={{ color: '#6ee7b7' }}>Encuesta 100% anónima:</strong> Tu voto no guarda ni tu nombre ni tu correo. Los comentarios escritos al final son privados y solo los verá tu profesor de forma anónima.
                </div>
              </div>
            </div>

            {formError && (
              <div style={{ ...styles.errorBox, marginTop: '1rem', fontWeight: '600' }}>
                {formError}
              </div>
            )}

            <form onSubmit={handleSubmitSurvey} style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem', marginTop: '1.5rem' }}>
              {/* Secciones de preguntas cerradas (1 a 6) */}
              {(activeTemplate.sections || []).map((section) => {
                const scaleValues = [];
                for (let v = activeTemplate.scaleMin ?? 1; v <= (activeTemplate.scaleMax ?? 6); v++) {
                  scaleValues.push(v);
                }

                return (
                  <section
                    key={section.id}
                    className="glass-panel"
                    style={{
                      padding: '1.5rem',
                      borderRadius: '16px',
                      borderLeft: `4px solid ${section.accentColor || '#f97316'}`
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.75rem', flexWrap: 'wrap', marginBottom: '1.25rem' }}>
                      <h2 style={{ fontSize: '1.2rem', fontWeight: '800', letterSpacing: '0.03em' }}>
                        {section.title}
                      </h2>
                      <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                        ({section.scaleHint})
                      </span>
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                      {(section.questions || []).map((q) => {
                        const selectedVal = ratings[q.id];
                        const isMissing = missingIds.has(q.id);
                        return (
                          <div
                            key={q.id}
                            id={`survey-q-${q.id}`}
                            style={{
                              padding: '1rem',
                              borderRadius: '12px',
                              background: isMissing
                                ? 'rgba(239, 68, 68, 0.08)'
                                : 'rgba(255, 255, 255, 0.025)',
                              border: `1px solid ${
                                isMissing
                                  ? 'rgba(239, 68, 68, 0.5)'
                                  : selectedVal
                                  ? 'rgba(249, 115, 22, 0.35)'
                                  : 'rgba(255, 255, 255, 0.06)'
                              }`
                            }}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', marginBottom: '0.75rem' }}>
                              <span style={{ fontSize: '0.96rem', fontWeight: '600', color: 'var(--text-primary)' }}>
                                {q.label}
                                {q.required && (
                                  <span style={{ color: '#f87171', marginLeft: '5px' }} title="Obligatoria">
                                    *
                                  </span>
                                )}
                              </span>
                              {selectedVal && (
                                <span style={{ fontSize: '0.78rem', fontWeight: '700', color: '#fb923c', whiteSpace: 'nowrap' }}>
                                  Valor: {selectedVal}/6
                                </span>
                              )}
                            </div>

                            <div style={styles.ratingRow}>
                              {scaleValues.map((val) => {
                                const isActive = selectedVal === val;
                                return (
                                  <button
                                    key={val}
                                    type="button"
                                    onClick={() => handleSelectRating(q.id, val)}
                                    style={{
                                      ...styles.ratingBtn,
                                      ...(isActive ? styles.ratingBtnActive : {})
                                    }}
                                  >
                                    {val}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                );
              })}

              {/* Comentarios abiertos (opcionales y privados para el profesor) */}
              {(activeTemplate.openQuestions || []).length > 0 && (
                <section
                  className="glass-panel"
                  style={{
                    padding: '1.5rem',
                    borderRadius: '16px',
                    borderLeft: '4px solid #8b5cf6'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '1.25rem' }}>
                    <h2 style={{ fontSize: '1.2rem', fontWeight: '800', letterSpacing: '0.03em' }}>
                      COMENTARIOS ABIERTOS
                    </h2>
                    <span className="badge" style={{ background: 'rgba(139, 92, 246, 0.15)', color: '#c4b5fd', borderColor: 'rgba(139, 92, 246, 0.35)', gap: '5px' }}>
                      <Lock size={12} /> Opcional · Solo visible para tu profesor (anónimo)
                    </span>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '1.1rem' }}>
                    {activeTemplate.openQuestions.map((oq) => (
                      <div key={oq.id}>
                        <label style={{ display: 'block', fontSize: '0.92rem', fontWeight: '600', color: 'var(--text-primary)', marginBottom: '0.5rem' }}>
                          {oq.label}
                        </label>
                        <textarea
                          className="input-field"
                          rows={3}
                          placeholder="Escribe tus sugerencias de forma constructiva y respetuosa (opcional)..."
                          value={openAnswers[oq.id] || ''}
                          onChange={(e) =>
                            setOpenAnswers((prev) => ({ ...prev, [oq.id]: e.target.value }))
                          }
                          style={{ resize: 'vertical', lineHeight: '1.5' }}
                        />
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Botón de envío */}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '1rem', paddingBottom: '2rem' }}>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setActiveSurvey(null)}
                  disabled={submitting}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="btn-primary"
                  disabled={submitting}
                  style={{ ...styles.orangeBtn, padding: '0.9rem 2rem', fontSize: '1rem' }}
                >
                  {submitting ? (
                    <div className="spinner-small" />
                  ) : (
                    <>
                      <Send size={18} />
                      Enviar Encuesta Anónima
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        ) : (
          /* ==================== VISTA LISTADO DE ENCUESTAS DEL ALUMNO ==================== */
          <div className="animate-fade-in">
            {justCompletedTitle && (
              <div style={styles.successBanner}>
                <Sparkles size={20} color="#34d399" style={{ flexShrink: 0 }} />
                <div>
                  <strong style={{ color: '#6ee7b7' }}>¡Encuesta enviada de forma anónima!</strong>
                  <div style={{ fontSize: '0.86rem', color: '#d1fae5', marginTop: '2px' }}>
                    Gracias por valorar <strong>{justCompletedTitle}</strong>. Tu opinión nos ayuda a mejorar la calidad docente.
                  </div>
                </div>
              </div>
            )}

            {/* Tarjeta resumen del alumno */}
            <div className="glass-panel" style={{ padding: '1.75rem', borderRadius: '20px', marginBottom: '1.75rem', borderLeft: '5px solid #f97316' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1.25rem' }}>
                <div>
                  <p style={{ fontSize: '0.78rem', textTransform: 'uppercase', letterSpacing: '1.5px', color: '#fb923c', fontWeight: '700', marginBottom: '0.3rem' }}>
                    Evaluación de Calidad Docente
                  </p>
                  <h1 style={{ fontSize: '1.9rem', fontWeight: '800', marginBottom: '0.4rem' }}>
                    {studentInfo?.nombre ? `Hola, ${studentInfo.nombre}` : 'Tus Encuestas'}
                  </h1>
                  <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
                    {studentGroups.map((g) => (
                      <span key={g.grupoId} className="badge" style={{ background: 'rgba(249, 115, 22, 0.14)', color: '#fdba74', borderColor: 'rgba(249, 115, 22, 0.3)' }}>
                        Grupo {g.grupoNombre}
                      </span>
                    ))}
                    <span style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
                      Todas tus respuestas son estrictamente anónimas.
                    </span>
                  </div>
                </div>

                {totalSurveys > 0 && (
                  <div style={{ minWidth: '190px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.82rem', marginBottom: '6px' }}>
                      <span style={{ color: 'var(--text-secondary)' }}>Completadas</span>
                      <strong style={{ color: progressPct === 100 ? '#34d399' : '#fb923c' }}>
                        {completedSurveys.length} de {totalSurveys} ({progressPct}%)
                      </strong>
                    </div>
                    <div style={styles.progressTrack}>
                      <div
                        style={{
                          ...styles.progressFill,
                          background:
                            progressPct === 100
                              ? 'linear-gradient(90deg, #10b981, #34d399)'
                              : 'linear-gradient(90deg, #f97316, #fb923c)',
                          width: `${progressPct}%`
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>

            {loadError && <div style={{ ...styles.errorBox, marginBottom: '1.25rem' }}>{loadError}</div>}

            {loadingSurveys ? (
              <div style={{ textAlign: 'center', padding: '3rem', color: 'var(--text-secondary)' }}>
                Buscando tus encuestas activas...
              </div>
            ) : totalSurveys === 0 ? (
              <div className="glass-panel" style={{ padding: '3rem 2rem', textAlign: 'center', borderRadius: '18px' }}>
                <ClipboardList size={44} style={{ opacity: 0.35, marginBottom: '0.75rem', color: '#fb923c' }} />
                <h2 style={{ fontSize: '1.3rem', marginBottom: '0.5rem' }}>
                  No tienes encuestas activas en este momento
                </h2>
                <p style={{ maxWidth: '520px', margin: '0 auto', fontSize: '0.92rem', lineHeight: '1.5' }}>
                  {studentGroups.length === 0
                    ? `Tu cuenta (${currentUser.email}) aún no figura en ningún listado de grupo. Avisa a tu profesor si crees que debería aparecer.`
                    : 'Cuando el departamento publique una nueva convocatoria de encuestas para tus módulos, aparecerán aquí automáticamente.'}
                </p>
              </div>
            ) : (
              <>
                {/* Encuestas Pendientes */}
                <section style={{ marginBottom: '2rem' }}>
                  <h2 style={{ fontSize: '1.2rem', fontWeight: '700', marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <ClipboardList size={20} color="#fb923c" />
                    Pendientes por contestar ({pendingSurveys.length})
                  </h2>

                  {pendingSurveys.length === 0 ? (
                    <div className="glass-panel" style={{ padding: '2rem', textAlign: 'center', borderRadius: '16px', border: '1px solid rgba(16, 185, 129, 0.3)' }}>
                      <CheckCircle2 size={36} color="#34d399" style={{ marginBottom: '0.5rem' }} />
                      <h3 style={{ color: '#6ee7b7', marginBottom: '0.25rem' }}>
                        ¡Has completado todas tus encuestas!
                      </h3>
                      <p style={{ fontSize: '0.88rem' }}>
                        Muchas gracias por tu participación.
                      </p>
                    </div>
                  ) : (
                    <div style={styles.cardsGrid}>
                      {pendingSurveys.map((inst) => (
                        <div key={inst.id} className="glass-panel" style={styles.surveyCard}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
                            <span style={styles.campaignChip}>{inst.campanaTitulo}</span>
                            <span className="badge">{inst.grupoNombre}</span>
                          </div>

                          <div style={{ marginTop: '0.85rem' }}>
                            <span style={{ fontSize: '0.78rem', fontWeight: '800', color: '#fb923c', letterSpacing: '0.05em' }}>
                              {inst.asignaturaSigla}
                            </span>
                            <h3 style={{ fontSize: '1.1rem', fontWeight: '700', marginTop: '2px', lineHeight: '1.3' }}>
                              {inst.asignaturaNombre}
                            </h3>
                            <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', marginTop: '0.35rem' }}>
                              Profesor/a: <strong style={{ color: 'var(--text-primary)' }}>{inst.profesorNombre}</strong>
                            </p>
                          </div>

                          <button
                            type="button"
                            className="btn-primary"
                            onClick={() => handleOpenSurvey(inst)}
                            style={{ ...styles.orangeBtn, marginTop: '1.25rem', width: '100%', padding: '0.7rem' }}
                          >
                            Realizar Encuesta
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {/* Encuestas ya completadas */}
                {completedSurveys.length > 0 && (
                  <section>
                    <h2 style={{ fontSize: '1.1rem', fontWeight: '700', marginBottom: '0.85rem', color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <CheckCircle2 size={18} color="#34d399" />
                      Ya completadas ({completedSurveys.length})
                    </h2>
                    <div style={styles.cardsGrid}>
                      {completedSurveys.map((inst) => (
                        <div
                          key={inst.id}
                          className="glass-panel"
                          style={{ ...styles.surveyCard, opacity: 0.72, borderColor: 'rgba(16, 185, 129, 0.25)' }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <span className="badge">{inst.campanaTitulo}</span>
                            <span className="badge" style={{ background: 'rgba(16, 185, 129, 0.15)', color: '#34d399', borderColor: 'rgba(16, 185, 129, 0.35)', gap: '4px' }}>
                              <CheckCircle2 size={12} /> Enviada
                            </span>
                          </div>
                          <h3 style={{ fontSize: '1rem', fontWeight: '700', marginTop: '0.75rem' }}>
                            {inst.asignaturaSigla} — {inst.asignaturaNombre}
                          </h3>
                          <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginTop: '0.25rem' }}>
                            {inst.grupoNombre} · {inst.profesorNombre}
                          </p>
                        </div>
                      ))}
                    </div>
                  </section>
                )}
              </>
            )}
          </div>
        )}
      </main>
    </div>
  );
}

const styles = {
  authContainer: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: '100vh',
    padding: '1.25rem',
    background: 'radial-gradient(circle at top left, rgba(249, 115, 22, 0.14), var(--bg-color) 60%)',
    overflowY: 'auto'
  },
  authCard: {
    width: '100%',
    maxWidth: '460px',
    padding: '2.25rem 2rem',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '1.25rem'
  },
  brandHeader: {
    textAlign: 'center'
  },
  brandBadge: {
    display: 'inline-block',
    fontSize: '0.7rem',
    fontWeight: '800',
    letterSpacing: '1.5px',
    color: '#fb923c',
    background: 'rgba(249, 115, 22, 0.14)',
    border: '1px solid rgba(249, 115, 22, 0.3)',
    padding: '0.25rem 0.7rem',
    borderRadius: '20px',
    marginBottom: '0.65rem'
  },
  brandTitle: {
    fontSize: '2rem',
    fontWeight: '800',
    background: 'linear-gradient(135deg, #fff 0%, #fdba74 100%)',
    WebkitBackgroundClip: 'text',
    WebkitTextFillColor: 'transparent'
  },
  mailIconCircle: {
    width: '62px',
    height: '62px',
    borderRadius: '50%',
    background: 'rgba(249, 115, 22, 0.15)',
    color: '#fb923c',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    margin: '0 auto 1rem'
  },
  emailHighlight: {
    background: 'var(--surface-hover)',
    padding: '0.7rem 1rem',
    borderRadius: '10px',
    fontWeight: '700',
    color: '#fb923c',
    wordBreak: 'break-all',
    marginBottom: '1rem'
  },
  anonymityCard: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '0.75rem',
    padding: '0.85rem 1rem',
    borderRadius: '12px',
    background: 'rgba(16, 185, 129, 0.08)',
    border: '1px solid rgba(16, 185, 129, 0.25)',
    width: '100%'
  },
  label: {
    display: 'block',
    fontSize: '0.84rem',
    fontWeight: '600',
    color: 'var(--text-secondary)',
    marginBottom: '0.4rem'
  },
  orangeBtn: {
    background: 'linear-gradient(135deg, #f97316 0%, #ea580c 100%)',
    color: '#fff'
  },
  errorBox: {
    width: '100%',
    padding: '0.8rem 1rem',
    borderRadius: '10px',
    background: 'rgba(239, 68, 68, 0.14)',
    border: '1px solid rgba(239, 68, 68, 0.35)',
    color: '#fca5a5',
    fontSize: '0.86rem'
  },
  portalShell: {
    display: 'flex',
    flexDirection: 'column',
    height: '100vh',
    backgroundColor: 'var(--bg-color)',
    overflow: 'hidden'
  },
  portalNavbar: {
    height: '64px',
    flexShrink: 0,
    backgroundColor: 'var(--glass-bg)',
    backdropFilter: 'blur(10px)',
    borderBottom: '1px solid var(--border-color)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '0 1.5rem'
  },
  portalPill: {
    fontSize: '0.75rem',
    fontWeight: '700',
    padding: '0.2rem 0.65rem',
    borderRadius: '20px',
    background: 'rgba(249, 115, 22, 0.16)',
    color: '#fb923c',
    border: '1px solid rgba(249, 115, 22, 0.35)'
  },
  portalMain: {
    flex: 1,
    overflowY: 'auto',
    padding: '1.75rem 1.5rem 3rem',
    maxWidth: '1060px',
    width: '100%',
    margin: '0 auto'
  },
  testModeBanner: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.75rem',
    padding: '0.75rem 1rem',
    borderRadius: '12px',
    background: 'rgba(245, 158, 11, 0.12)',
    border: '1px solid rgba(245, 158, 11, 0.35)',
    color: '#fde68a',
    fontSize: '0.84rem',
    marginBottom: '1.25rem'
  },
  successBanner: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.85rem',
    padding: '1rem 1.25rem',
    borderRadius: '14px',
    background: 'rgba(16, 185, 129, 0.12)',
    border: '1px solid rgba(16, 185, 129, 0.35)',
    marginBottom: '1.25rem'
  },
  progressTrack: {
    width: '100%',
    height: '8px',
    borderRadius: '8px',
    background: 'rgba(255, 255, 255, 0.08)',
    overflow: 'hidden',
    marginTop: '4px'
  },
  progressFill: {
    height: '100%',
    background: 'linear-gradient(90deg, #f97316, #fb923c)',
    borderRadius: '8px',
    transition: 'width 0.3s ease'
  },
  cardsGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))',
    gap: '1.1rem'
  },
  surveyCard: {
    padding: '1.35rem',
    borderRadius: '16px',
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'space-between'
  },
  campaignChip: {
    display: 'inline-block',
    fontSize: '0.74rem',
    fontWeight: '700',
    padding: '0.2rem 0.65rem',
    borderRadius: '6px',
    background: 'rgba(249, 115, 22, 0.16)',
    color: '#fb923c',
    border: '1px solid rgba(249, 115, 22, 0.3)'
  },
  surveyHeaderCard: {
    padding: '1.5rem',
    borderRadius: '18px',
    borderTop: '4px solid #f97316'
  },
  ratingRow: {
    display: 'grid',
    gridTemplateColumns: 'repeat(6, minmax(0, 1fr))',
    gap: '0.5rem'
  },
  ratingBtn: {
    height: '44px',
    borderRadius: '10px',
    border: '1px solid rgba(255, 255, 255, 0.12)',
    background: 'rgba(255, 255, 255, 0.04)',
    color: 'var(--text-primary)',
    fontWeight: '700',
    fontSize: '1.05rem',
    cursor: 'pointer',
    fontFamily: 'inherit',
    transition: 'all 0.15s ease'
  },
  ratingBtnActive: {
    background: 'linear-gradient(135deg, #f97316 0%, #ea580c 100%)',
    borderColor: '#fb923c',
    color: '#fff',
    transform: 'scale(1.03)',
    boxShadow: '0 4px 14px rgba(249, 115, 22, 0.4)'
  }
};
