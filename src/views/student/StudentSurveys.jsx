import { useState, useEffect, useMemo, useCallback } from 'react';
import { Link, useParams, useNavigate } from 'react-router-dom';
import {
  ShieldCheck,
  CheckCircle2,
  ArrowLeft,
  Send,
  Lock,
  AlertTriangle,
  KeyRound,
  Info,
  Users,
  ChevronRight,
  LogOut,
  ClipboardList
} from 'lucide-react';
import {
  DEFAULT_SURVEY_TEMPLATE,
  formatStudentEmail,
  isTempTestEmail,
  getAllClosedQuestions
} from '../../config/surveysConfig';
import {
  getPublicSurveyInfo,
  getPublicGroupInfo,
  getGroupPendingSurveys,
  verifySurveyAccess,
  submitAnonymousSurvey
} from '../../services/surveyService';
import {
  PrivacyCryptoFooter,
  PrivacyCryptoModal
} from '../../components/surveys/PrivacyCryptoModal';

/**
 * Portal público de encuestas para alumnado.
 * - SIN Firebase Auth (cero envíos de correos a Google EE. UU.)
 * - SIN lectura directa de Firestore ni censos permanentes
 * - Verificación efímera en memoria mediante HMAC-SHA256 en Cloud Functions (Madrid)
 */
export default function StudentSurveys() {
  const { instanciaId: paramInstanciaId, groupCode: paramGroupCode } = useParams();
  const navigate = useNavigate();

  // Paso actual: 'code' | 'verify' | 'group_verify' | 'group_menu' | 'form' | 'done'
  const [step, setStep] = useState(
    paramGroupCode ? 'group_verify' : paramInstanciaId ? 'verify' : 'code'
  );
  const [loadingSurvey, setLoadingSurvey] = useState(
    Boolean(paramInstanciaId || paramGroupCode)
  );
  const [codeInput, setCodeInput] = useState('');
  const [codeError, setCodeError] = useState(null);

  // Modo individual
  const [survey, setSurvey] = useState(null);
  const [template, setTemplate] = useState(DEFAULT_SURVEY_TEMPLATE);

  // Modo grupo (Opción B)
  const [groupInfo, setGroupInfo] = useState(null);
  const [pendingSurveys, setPendingSurveys] = useState([]);
  const [templatesById, setTemplatesById] = useState({});
  const [lastSubmittedLabel, setLastSubmittedLabel] = useState('');
  const [completedInSessionCount, setCompletedInSessionCount] = useState(0);

  // Verificación efímera de correo (solo en estado de React mientras vota; se borra al finalizar o salir)
  const [emailInput, setEmailInput] = useState('');
  const [verifiedEmail, setVerifiedEmail] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState(null);

  // Formulario de respuestas
  const [ratings, setRatings] = useState({});
  const [openAnswers, setOpenAnswers] = useState({});
  const [missingIds, setMissingIds] = useState(new Set());
  const [formError, setFormError] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  // Modal de garantía criptográfica desde enlace rápido en aviso Art. 13
  const [privacyModalOpen, setPrivacyModalOpen] = useState(false);

  const loadSurveyByParams = useCallback(async ({ instanciaId, publicCode }) => {
    setLoadingSurvey(true);
    setCodeError(null);
    setVerifyError(null);
    setGroupInfo(null);
    setPendingSurveys([]);
    setTemplatesById({});
    setLastSubmittedLabel('');
    setCompletedInSessionCount(0);
    try {
      const res = await getPublicSurveyInfo({ instanciaId, publicCode });
      setSurvey(res.survey);
      setTemplate(res.template || DEFAULT_SURVEY_TEMPLATE);
      setStep('verify');
    } catch (err) {
      console.error('Error cargando información pública de encuesta:', err);
      setSurvey(null);
      setCodeError(
        err.message ||
          'No se encontró ninguna encuesta con ese enlace o código. Comprueba el código con tu profesor/a.'
      );
      setStep('code');
    } finally {
      setLoadingSurvey(false);
    }
  }, []);

  const loadGroupByCode = useCallback(async (groupCode) => {
    setLoadingSurvey(true);
    setCodeError(null);
    setVerifyError(null);
    setSurvey(null);
    setPendingSurveys([]);
    setTemplatesById({});
    setVerifiedEmail('');
    setEmailInput('');
    setLastSubmittedLabel('');
    setCompletedInSessionCount(0);
    try {
      const res = await getPublicGroupInfo({ groupCode });
      setGroupInfo(res.group);
      setStep('group_verify');
    } catch (err) {
      console.error('Error cargando información pública de grupo:', err);
      setGroupInfo(null);
      setCodeError(
        err.message ||
          'No se encontró ningún enlace de grupo activo con ese código. Comprueba el código con tu profesor/a.'
      );
      setStep('code');
    } finally {
      setLoadingSurvey(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (paramGroupCode) {
        loadGroupByCode(paramGroupCode);
      } else if (paramInstanciaId) {
        loadSurveyByParams({ instanciaId: paramInstanciaId });
      } else {
        setSurvey(null);
        setGroupInfo(null);
        setPendingSurveys([]);
        setVerifiedEmail('');
        setStep('code');
        setLoadingSurvey(false);
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [paramGroupCode, paramInstanciaId, loadGroupByCode, loadSurveyByParams]);

  const handleCodeSubmit = async (e) => {
    e.preventDefault();
    const raw = codeInput.trim();
    if (!raw) return;

    // 1. Permitir pegar una URL completa de grupo /encuestas/g/<groupCode>
    const groupUrlMatch = raw.match(/\/encuestas\/g\/([A-Za-z0-9_-]+)/i);
    if (groupUrlMatch && groupUrlMatch[1]) {
      navigate(`/encuestas/g/${encodeURIComponent(groupUrlMatch[1])}`);
      return;
    }

    // 2. Permitir pegar una URL completa de módulo /encuestas/<instanciaId>
    const urlMatch = raw.match(/\/encuestas\/([A-Za-z0-9_-]+)/);
    if (urlMatch && urlMatch[1]) {
      navigate(`/encuestas/${encodeURIComponent(urlMatch[1])}`);
      return;
    }

    // 3. Detectar código corto de grupo (G-XXXX-XXXX o G + 8 caracteres)
    const cleaned = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (cleaned.startsWith('G') && cleaned.length === 9) {
      const formattedGroupCode = `G-${cleaned.slice(1, 5)}-${cleaned.slice(5, 9)}`;
      navigate(`/encuestas/g/${encodeURIComponent(formattedGroupCode)}`);
      return;
    }

    await loadSurveyByParams({ publicCode: raw });
  };

  const handleVerifyGroupEmail = async (e) => {
    e.preventDefault();
    if (!groupInfo?.groupCode) return;

    setVerifyError(null);
    const { email: cleanEmail, error } = formatStudentEmail(emailInput);
    if (error || !cleanEmail) {
      setVerifyError(error || 'Correo no válido.');
      return;
    }

    setVerifying(true);
    try {
      const res = await getGroupPendingSurveys({
        groupCode: groupInfo.groupCode,
        email: cleanEmail
      });

      if (!res.ok) {
        setVerifyError(res.message || 'No se pudo consultar tus encuestas pendientes.');
        return;
      }

      const list = Array.isArray(res.pendingSurveys) ? res.pendingSurveys : [];
      setPendingSurveys(list);
      setTemplatesById(res.templatesById || {});
      setLastSubmittedLabel('');
      setCompletedInSessionCount(0);
      // Si no hay pendientes, no retenemos el correo en memoria
      if (list.length > 0) {
        setVerifiedEmail(cleanEmail);
      } else {
        setVerifiedEmail('');
        setEmailInput('');
      }
      setStep('group_menu');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setVerifyError(err.message || 'Error al comprobar tus encuestas pendientes. Inténtalo de nuevo.');
    } finally {
      setVerifying(false);
    }
  };

  const handleOpenPendingSurvey = (item) => {
    setSurvey(item);
    setTemplate(templatesById[item.plantillaId] || DEFAULT_SURVEY_TEMPLATE);
    setRatings({});
    setOpenAnswers({});
    setMissingIds(new Set());
    setFormError(null);
    setStep('form');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleExitGroupSession = () => {
    setVerifiedEmail('');
    setEmailInput('');
    setPendingSurveys([]);
    setSurvey(null);
    setRatings({});
    setOpenAnswers({});
    setLastSubmittedLabel('');
    setCompletedInSessionCount(0);
    setVerifyError(null);
    setStep('group_verify');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleVerifyEmail = async (e) => {
    e.preventDefault();
    if (!survey?.id) return;

    setVerifyError(null);
    const { email: cleanEmail, error } = formatStudentEmail(emailInput);
    if (error || !cleanEmail) {
      setVerifyError(error || 'Correo no válido.');
      return;
    }

    setVerifying(true);
    try {
      const res = await verifySurveyAccess({
        instanciaId: survey.id,
        email: cleanEmail
      });

      if (!res.ok) {
        setVerifyError(res.message || 'No se pudo verificar tu acceso.');
        return;
      }

      setVerifiedEmail(cleanEmail);
      setRatings({});
      setOpenAnswers({});
      setMissingIds(new Set());
      setFormError(null);
      setStep('form');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setVerifyError(err.message || 'Error al verificar tu acceso. Inténtalo de nuevo.');
    } finally {
      setVerifying(false);
    }
  };

  const closedQuestions = useMemo(() => getAllClosedQuestions(template), [template]);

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
    if (!survey?.id || !verifiedEmail) return;

    const missing = closedQuestions.filter((q) => q.required !== false && ratings[q.id] === undefined);
    if (missing.length > 0) {
      setMissingIds(new Set(missing.map((q) => q.id)));
      setFormError(
        `Faltan ${missing.length} ${
          missing.length === 1 ? 'pregunta obligatoria' : 'preguntas obligatorias'
        } por responder.`
      );
      const firstEl = document.getElementById(`survey-q-${missing[0].id}`);
      if (firstEl) firstEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    setSubmitting(true);
    setFormError(null);

    try {
      await submitAnonymousSurvey({
        instanciaId: survey.id,
        email: verifiedEmail,
        ratings,
        openAnswers
      });

      setRatings({});
      setOpenAnswers({});
      setMissingIds(new Set());

      if (groupInfo) {
        const remaining = pendingSurveys.filter((item) => item.id !== survey.id);
        const submittedTitle = `${survey.asignaturaNombre}${survey.asignaturaSigla ? ` (${survey.asignaturaSigla})` : ''}`;
        setPendingSurveys(remaining);
        setCompletedInSessionCount((prev) => prev + 1);

        if (remaining.length > 0) {
          setLastSubmittedLabel(submittedTitle);
          setSurvey(null);
          setStep('group_menu');
        } else {
          // Todas completadas: borrar el correo de la memoria del navegador inmediatamente
          setVerifiedEmail('');
          setEmailInput('');
          setLastSubmittedLabel(submittedTitle);
          setStep('done');
        }
      } else {
        // Borrar el correo de la memoria del navegador inmediatamente tras enviar
        setVerifiedEmail('');
        setEmailInput('');
        setStep('done');
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      console.error('Error enviando encuesta anónima:', err);
      setFormError(err.message || 'No se pudo enviar tu respuesta. Inténtalo de nuevo.');
    } finally {
      setSubmitting(false);
    }
  };

  // ==================== CARGA INICIAL ====================
  if (loadingSurvey) {
    return (
      <div className="role-theme-alumno" style={styles.authContainer}>
        <div className="glass-panel animate-fade-in" style={styles.authCard}>
          <div className="spinner-small" style={{ width: '32px', height: '32px', margin: '0 auto 1rem' }} />
          <h2 style={{ fontSize: '1.2rem', textAlign: 'center' }}>Cargando encuesta...</h2>
        </div>
      </div>
    );
  }

  // ==================== PASO 1: INTRODUCIR CÓDIGO DE ENCUESTA O GRUPO ====================
  if (step === 'code' || (!survey && !groupInfo)) {
    return (
      <div className="role-theme-alumno" style={styles.authContainer}>
        <div className="glass-panel animate-fade-in" style={styles.authCard}>
          <div style={styles.brandHeader}>
            <span style={styles.brandBadge}>EDUTRACK · CALIDAD DOCENTE</span>
            <h1 style={styles.brandTitle}>Encuestas de Alumnado</h1>
            <p style={{ fontSize: '0.88rem', color: 'var(--text-secondary)', marginTop: '0.35rem' }}>
              Introduce el código de grupo o de módulo que te haya facilitado tu profesor/a (o escanea el QR del aula).
            </p>
          </div>

          {codeError && <div style={styles.errorBox}>{codeError}</div>}

          <form
            onSubmit={handleCodeSubmit}
            style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: '1rem' }}
          >
            <div>
              <label style={styles.label}>Código de grupo o de encuesta</label>
              <input
                type="text"
                className="input-field"
                placeholder="Ej: G-ABCD-2345 o ABCD-2345"
                value={codeInput}
                onChange={(e) => setCodeInput(e.target.value)}
                style={{ textAlign: 'center', fontFamily: 'monospace', fontSize: '1.1rem', letterSpacing: '0.08em' }}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                required
                autoFocus
              />
            </div>

            <button type="submit" className="btn-primary" style={styles.orangeBtn}>
              <KeyRound size={18} />
              Acceder a la encuesta
            </button>
          </form>

          <div style={{ marginTop: '0.5rem', textAlign: 'center', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
            ¿Eres profesor?{' '}
            <Link to="/login" style={{ color: '#fb923c', fontWeight: '600' }}>
              Acceder al panel docente
            </Link>
          </div>

          <PrivacyCryptoFooter compact />
        </div>
      </div>
    );
  }

  // ==================== PASO 2B: ACCESO AL PORTAL DE GRUPO (OPCIÓN B) ====================
  if (step === 'group_verify' && groupInfo) {
    const isClosed = groupInfo.estado !== 'abierta';

    return (
      <div className="role-theme-alumno" style={styles.authContainer}>
        <div className="glass-panel animate-fade-in" style={styles.authCard}>
          <div style={styles.brandHeader}>
            <span style={styles.brandBadge}>{groupInfo.campanaTitulo || 'ENCUESTAS DE CALIDAD'}</span>
            <h1 style={{ ...styles.brandTitle, fontSize: '1.5rem' }}>
              Encuestas del grupo {groupInfo.grupoNombre}
            </h1>
            <p style={{ fontSize: '0.88rem', color: 'var(--text-secondary)', marginTop: '0.35rem' }}>
              {groupInfo.cursoAcademicoLabel ? `Curso ${groupInfo.cursoAcademicoLabel} · ` : ''}
              Acceso unificado para todos los módulos abiertos de tu grupo
            </p>
          </div>

          {isClosed ? (
            <div style={{ width: '100%', textAlign: 'center', padding: '0.75rem 0' }}>
              <div style={{ ...styles.mailIconCircle, background: 'rgba(148, 163, 184, 0.14)', color: '#cbd5e1' }}>
                <Lock size={28} />
              </div>
              <h2 style={{ fontSize: '1.2rem', marginBottom: '0.5rem' }}>Encuestas cerradas</h2>
              <p style={{ fontSize: '0.88rem', color: 'var(--text-secondary)', lineHeight: '1.5', marginBottom: '1.25rem' }}>
                Las encuestas de este grupo en esta convocatoria ya han sido cerradas y purgadas.
              </p>
              <button
                type="button"
                className="btn-secondary"
                style={{ width: '100%' }}
                onClick={() => navigate('/encuestas')}
              >
                Introducir otro código
              </button>
            </div>
          ) : (
            <>
              {/* Aviso breve Art. 13 RGPD */}
              <div style={styles.anonymityCard}>
                <ShieldCheck size={20} color="#34d399" style={{ flexShrink: 0, marginTop: '2px' }} />
                <div style={{ fontSize: '0.8rem', lineHeight: '1.45', color: '#cbd5e1' }}>
                  <strong style={{ color: '#6ee7b7' }}>Comprobación 100 % anónima (Art. 13 RGPD):</strong>{' '}
                  Tu correo solo se comprueba en memoria mediante criptografía (<code>HMAC-SHA256</code>) dentro de tu grupo para mostrarte las encuestas que aún tienes pendientes. <strong>Nunca se guarda en la base de datos</strong> y tus votos se almacenan totalmente disociados.{' '}
                  <button
                    type="button"
                    onClick={() => setPrivacyModalOpen(true)}
                    style={styles.inlineInfoBtn}
                  >
                    <Info size={12} /> Más info
                  </button>
                </div>
              </div>

              {verifyError && <div style={styles.errorBox}>{verifyError}</div>}

              <form
                onSubmit={handleVerifyGroupEmail}
                style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: '1rem' }}
              >
                <div>
                  <label style={styles.label}>Tu usuario o correo de EducaMadrid</label>
                  <input
                    type="text"
                    className="input-field"
                    placeholder="tu_usuario o tu_usuario@educa.madrid.org"
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    required
                    autoFocus
                  />
                  <span style={{ fontSize: '0.73rem', color: 'var(--text-secondary)', marginTop: '4px', display: 'block' }}>
                    Sin contraseñas ni enlaces por correo. Si escribes solo tu usuario, se añade @educa.madrid.org.
                  </span>
                </div>

                <button
                  type="submit"
                  className="btn-primary"
                  disabled={verifying}
                  style={styles.orangeBtn}
                >
                  {verifying ? (
                    <div className="spinner-small" />
                  ) : (
                    <>
                      <Users size={18} />
                      Ver mis encuestas pendientes
                    </>
                  )}
                </button>
              </form>
            </>
          )}

          <PrivacyCryptoFooter compact />
          <PrivacyCryptoModal isOpen={privacyModalOpen} onClose={() => setPrivacyModalOpen(false)} />
        </div>
      </div>
    );
  }

  // ==================== PASO 2C: MENÚ DE ENCUESTAS PENDIENTES DEL GRUPO ====================
  if (step === 'group_menu' && groupInfo) {
    return (
      <div className="role-theme-alumno" style={styles.portalShell}>
        <header style={styles.portalNavbar}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
            <span style={{ fontWeight: '800', fontSize: '1.15rem', color: '#fff' }}>EduTrack</span>
            <span style={styles.portalPill}>Grupo {groupInfo.grupoNombre}</span>
          </div>

          <button
            type="button"
            className="btn-secondary"
            onClick={handleExitGroupSession}
            style={{ padding: '0.45rem 0.85rem', fontSize: '0.8rem', gap: '6px' }}
          >
            <LogOut size={14} />
            Salir
          </button>
        </header>

        <main style={styles.portalMain}>
          {verifiedEmail && isTempTestEmail(verifiedEmail) && (
            <div style={styles.testModeBanner}>
              <AlertTriangle size={16} color="#fbbf24" style={{ flexShrink: 0 }} />
              <span>
                <strong>Modo pruebas activo:</strong> estás probando el menú de grupo con la cuenta temporal de pruebas.
              </span>
            </div>
          )}

          {lastSubmittedLabel && (
            <div style={styles.successBanner}>
              <CheckCircle2 size={18} color="#34d399" style={{ flexShrink: 0, marginTop: '1px' }} />
              <div>
                <strong>¡Encuesta enviada de forma anónima!</strong> Se ha registrado tu valoración de{' '}
                <strong>{lastSubmittedLabel}</strong> sin vínculo con tu identidad.
                {pendingSurveys.length > 0 && (
                  <>
                    {' '}Te {pendingSurveys.length === 1 ? 'queda 1 encuesta pendiente' : `quedan ${pendingSurveys.length} encuestas pendientes`}.
                  </>
                )}
              </div>
            </div>
          )}

          <div className="glass-panel animate-fade-in" style={styles.surveyHeaderCard}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.75rem' }}>
              <div>
                <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap', marginBottom: '0.5rem' }}>
                  <span style={styles.campaignChip}>{groupInfo.campanaTitulo}</span>
                  <span className="badge">{groupInfo.grupoNombre}</span>
                  {groupInfo.cursoAcademicoLabel && <span className="badge">{groupInfo.cursoAcademicoLabel}</span>}
                </div>
                <h1 style={{ fontSize: '1.45rem', fontWeight: '800', marginBottom: '0.25rem' }}>
                  Tus encuestas pendientes
                </h1>
                <p style={{ fontSize: '0.88rem', color: 'var(--text-secondary)' }}>
                  Selecciona un módulo para valorarlo. Al finalizar, volverás aquí automáticamente hasta completar los que tengas abiertos.
                </p>
              </div>
            </div>
          </div>

          {pendingSurveys.length === 0 ? (
            /* Salvaguarda 1: mensaje neutro idéntico si ya votó todo, no hay abiertos o no figura en el grupo */
            <div
              className="glass-panel animate-fade-in"
              style={{
                marginTop: '1.25rem',
                padding: 'clamp(1.5rem, 4vw, 2.25rem)',
                borderRadius: '18px',
                textAlign: 'center',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '0.85rem'
              }}
            >
              <div style={{ ...styles.mailIconCircle, background: 'rgba(16, 185, 129, 0.14)', color: '#34d399', margin: 0 }}>
                <ClipboardList size={28} />
              </div>
              <h2 style={{ fontSize: '1.25rem', fontWeight: '800' }}>
                No tienes encuestas pendientes en este momento
              </h2>
              <p style={{ maxWidth: '520px', fontSize: '0.88rem', color: 'var(--text-secondary)', lineHeight: '1.55' }}>
                Esto puede deberse a que ya has completado todas las encuestas abiertas de este grupo, a que algún módulo todavía no se ha abierto o a que tu usuario no figura en ninguna encuesta activa de este grupo. Si crees que falta algún módulo, consulta con tu profesor/a.
              </p>
              <button
                type="button"
                className="btn-secondary"
                onClick={handleExitGroupSession}
                style={{ marginTop: '0.35rem' }}
              >
                Comprobar con otro usuario
              </button>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem', marginTop: '1.25rem' }}>
              {pendingSurveys.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleOpenPendingSurvey(item)}
                  className="glass-panel animate-fade-in"
                  style={styles.pendingSurveyCard}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap', textAlign: 'left', flex: 1, minWidth: 0 }}>
                    {item.asignaturaSigla && (
                      <span style={styles.siglaChip}>{item.asignaturaSigla}</span>
                    )}
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontSize: '1.02rem', fontWeight: '800', color: '#fff', lineHeight: 1.3 }}>
                        {item.asignaturaNombre || item.asignaturaSigla}
                      </div>
                      <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginTop: '2px' }}>
                        Profesor/a: <strong style={{ color: '#e2e8f0' }}>{item.profesorNombre || '—'}</strong>
                      </div>
                    </div>
                  </div>
                  <span style={styles.pendingActionPill}>
                    Responder <ChevronRight size={15} />
                  </span>
                </button>
              ))}

              <p style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', textAlign: 'center', marginTop: '0.35rem' }}>
                Tu usuario solo se mantiene temporalmente en la memoria de esta pestaña y se borra automáticamente al terminar o pulsar «Salir».
              </p>
            </div>
          )}

          <PrivacyCryptoFooter />
          <PrivacyCryptoModal isOpen={privacyModalOpen} onClose={() => setPrivacyModalOpen(false)} />
        </main>
      </div>
    );
  }

  // ==================== PASO 2: VERIFICACIÓN EFÍMERA DEL CORREO ====================
  if (step === 'verify') {
    const isClosed = survey.estado !== 'abierta';

    return (
      <div className="role-theme-alumno" style={styles.authContainer}>
        <div className="glass-panel animate-fade-in" style={styles.authCard}>
          <div style={styles.brandHeader}>
            <span style={styles.brandBadge}>{survey.campanaTitulo || 'ENCUESTA DE CALIDAD'}</span>
            <h1 style={{ ...styles.brandTitle, fontSize: '1.45rem' }}>
              {survey.asignaturaNombre} ({survey.asignaturaSigla})
            </h1>
            <p style={{ fontSize: '0.88rem', color: 'var(--text-secondary)', marginTop: '0.35rem' }}>
              Grupo <strong style={{ color: '#fff' }}>{survey.grupoNombre}</strong> · Profesor/a:{' '}
              <strong style={{ color: '#fff' }}>{survey.profesorNombre}</strong>
            </p>
          </div>

          {isClosed ? (
            <div style={{ width: '100%', textAlign: 'center', padding: '0.75rem 0' }}>
              <div style={{ ...styles.mailIconCircle, background: 'rgba(148, 163, 184, 0.14)', color: '#cbd5e1' }}>
                <Lock size={28} />
              </div>
              <h2 style={{ fontSize: '1.2rem', marginBottom: '0.5rem' }}>Encuesta cerrada</h2>
              <p style={{ fontSize: '0.88rem', color: 'var(--text-secondary)', lineHeight: '1.5', marginBottom: '1.25rem' }}>
                Esta encuesta no admite respuestas en este momento o ya ha sido cerrada y purgada por el profesorado.
              </p>
              <button
                type="button"
                className="btn-secondary"
                style={{ width: '100%' }}
                onClick={() => navigate('/encuestas')}
              >
                Introducir otro código de encuesta
              </button>
            </div>
          ) : (
            <>
              {/* Aviso breve Art. 13 RGPD */}
              <div style={styles.anonymityCard}>
                <ShieldCheck size={20} color="#34d399" style={{ flexShrink: 0, marginTop: '2px' }} />
                <div style={{ fontSize: '0.8rem', lineHeight: '1.45', color: '#cbd5e1' }}>
                  <strong style={{ color: '#6ee7b7' }}>Comprobación 100 % anónima (Art. 13 RGPD):</strong>{' '}
                  Tu correo solo se comprueba en memoria mediante criptografía (<code>HMAC-SHA256</code>) para verificar que perteneces al grupo y evitar duplicados. <strong>Nunca se guarda en la base de datos</strong> y tu voto se almacena totalmente disociado.{' '}
                  <button
                    type="button"
                    onClick={() => setPrivacyModalOpen(true)}
                    style={styles.inlineInfoBtn}
                  >
                    <Info size={12} /> Más info
                  </button>
                </div>
              </div>

              {verifyError && <div style={styles.errorBox}>{verifyError}</div>}

              <form
                onSubmit={handleVerifyEmail}
                style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: '1rem' }}
              >
                <div>
                  <label style={styles.label}>Tu usuario o correo de EducaMadrid</label>
                  <input
                    type="text"
                    className="input-field"
                    placeholder="tu_usuario o tu_usuario@educa.madrid.org"
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    required
                    autoFocus
                  />
                  <span style={{ fontSize: '0.73rem', color: 'var(--text-secondary)', marginTop: '4px', display: 'block' }}>
                    Sin contraseñas ni enlaces por correo. Si escribes solo tu usuario, se añade @educa.madrid.org.
                  </span>
                </div>

                <button
                  type="submit"
                  className="btn-primary"
                  disabled={verifying}
                  style={styles.orangeBtn}
                >
                  {verifying ? (
                    <div className="spinner-small" />
                  ) : (
                    <>
                      <ShieldCheck size={18} />
                      Verificar acceso y comenzar
                    </>
                  )}
                </button>
              </form>
            </>
          )}

          <PrivacyCryptoFooter compact />
          <PrivacyCryptoModal isOpen={privacyModalOpen} onClose={() => setPrivacyModalOpen(false)} />
        </div>
      </div>
    );
  }

  // ==================== PASO 4: CONFIRMACIÓN ====================
  if (step === 'done') {
    const isGroupDone = Boolean(groupInfo);
    return (
      <div className="role-theme-alumno" style={styles.authContainer}>
        <div className="glass-panel animate-fade-in" style={styles.authCard}>
          <div style={{ ...styles.mailIconCircle, background: 'rgba(16, 185, 129, 0.16)', color: '#34d399' }}>
            <CheckCircle2 size={32} />
          </div>
          <h1 style={{ fontSize: '1.5rem', fontWeight: '800', textAlign: 'center' }}>
            {isGroupDone
              ? '¡Todas tus encuestas han sido enviadas!'
              : '¡Encuesta enviada de forma anónima!'}
          </h1>
          <p style={{ fontSize: '0.9rem', color: 'var(--text-secondary)', textAlign: 'center', lineHeight: '1.55' }}>
            {isGroupDone ? (
              <>
                Gracias por valorar tus módulos de <strong style={{ color: '#fff' }}>{groupInfo.grupoNombre}</strong>
                {completedInSessionCount > 1
                  ? ` (${completedInSessionCount} encuestas completadas en esta sesión)`
                  : lastSubmittedLabel
                  ? ` (${lastSubmittedLabel})`
                  : ''}.
                Todas tus respuestas han quedado registradas sin ningún vínculo con tu identidad y tu correo ha sido descartado de memoria.
              </>
            ) : (
              <>
                Gracias por valorar <strong style={{ color: '#fff' }}>{survey?.asignaturaNombre} ({survey?.grupoNombre})</strong>. Tu respuesta ha quedado registrada sin ningún vínculo con tu identidad y tu correo ha sido descartado de memoria.
              </>
            )}
          </p>

          <button
            type="button"
            className="btn-secondary"
            style={{ width: '100%', marginTop: '0.5rem' }}
            onClick={() => {
              setSurvey(null);
              setGroupInfo(null);
              setPendingSurveys([]);
              setCodeInput('');
              navigate('/encuestas');
            }}
          >
            Responder otra encuesta con código
          </button>

          <PrivacyCryptoFooter compact />
        </div>
      </div>
    );
  }

  // ==================== PASO 3: FORMULARIO DE ENCUESTA ====================
  return (
    <div className="role-theme-alumno" style={styles.portalShell}>
      <header style={styles.portalNavbar}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          <span style={{ fontWeight: '800', fontSize: '1.2rem', color: '#fff' }}>EduTrack</span>
          <span style={styles.portalPill}>Encuesta Anónima</span>
        </div>

        <button
          type="button"
          className="btn-secondary"
          onClick={() => {
            if (groupInfo) {
              setSurvey(null);
              setRatings({});
              setOpenAnswers({});
              setMissingIds(new Set());
              setFormError(null);
              setStep('group_menu');
            } else {
              setVerifiedEmail('');
              setStep('verify');
            }
          }}
          style={{ padding: '0.45rem 0.85rem', fontSize: '0.82rem', gap: '6px' }}
        >
          <ArrowLeft size={15} />
          {groupInfo ? 'Volver a mis encuestas' : 'Cancelar'}
        </button>
      </header>

      <main style={styles.portalMain}>
        {isTempTestEmail(verifiedEmail) && (
          <div style={styles.testModeBanner}>
            <AlertTriangle size={16} color="#fbbf24" style={{ flexShrink: 0 }} />
            <span>
              <strong>Modo pruebas activo:</strong> estás probando el flujo exacto del alumnado con la cuenta temporal de pruebas.
            </span>
          </div>
        )}

        <div className="animate-fade-in">
          {/* Cabecera fija de progreso */}
          <div className="glass-panel" style={styles.surveyHeaderCard}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '1rem' }}>
              <div>
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.5rem' }}>
                  <span style={styles.campaignChip}>{survey.campanaTitulo}</span>
                  <span className="badge">{survey.grupoNombre}</span>
                  {survey.cursoAcademicoLabel && <span className="badge">{survey.cursoAcademicoLabel}</span>}
                </div>
                <h1 style={{ fontSize: '1.55rem', fontWeight: '800', marginBottom: '0.25rem' }}>
                  {survey.asignaturaNombre} ({survey.asignaturaSigla})
                </h1>
                <p style={{ fontSize: '0.92rem', color: 'var(--text-secondary)' }}>
                  Profesor/a: <strong style={{ color: 'var(--text-primary)' }}>{survey.profesorNombre}</strong>
                </p>
              </div>

              <div style={{ flex: '1 1 160px', maxWidth: '220px', textAlign: 'right', marginLeft: 'auto' }}>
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
                <strong style={{ color: '#6ee7b7' }}>Encuesta 100 % anónima:</strong> tu voto no guarda ni tu nombre ni tu correo ni ningún identificador. Los comentarios escritos al final son privados y solo los verá tu profesor de forma anónima.{' '}
                <button
                  type="button"
                  onClick={() => setPrivacyModalOpen(true)}
                  style={styles.inlineInfoBtn}
                >
                  <Info size={12} /> Más info
                </button>
              </div>
            </div>
          </div>

          {formError && (
            <div style={{ ...styles.errorBox, marginTop: '1rem', fontWeight: '600' }}>
              {formError}
            </div>
          )}

          <form onSubmit={handleSubmitSurvey} style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem', marginTop: '1.5rem' }}>
            {(template.sections || []).map((section) => {
              const scaleValues = [];
              for (let v = template.scaleMin ?? 1; v <= (template.scaleMax ?? 6); v++) {
                scaleValues.push(v);
              }

              return (
                <section
                  key={section.id}
                  className="glass-panel"
                  style={{
                    padding: 'clamp(1rem, 3vw, 1.5rem)',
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
                            padding: 'clamp(0.75rem, 2.5vw, 1rem)',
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
                              {q.required !== false && (
                                <span style={{ color: '#f87171', marginLeft: '5px' }} title="Obligatoria">
                                  *
                                </span>
                              )}
                            </span>
                            {selectedVal && (
                              <span style={{ fontSize: '0.78rem', fontWeight: '700', color: '#fb923c', whiteSpace: 'nowrap' }}>
                                Valor: {selectedVal}/{template.scaleMax ?? 6}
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

            {/* Preguntas abiertas privadas */}
            {(template.openQuestions || []).length > 0 && (
              <section
                className="glass-panel"
                style={{
                  padding: 'clamp(1rem, 3vw, 1.5rem)',
                  borderRadius: '16px',
                  borderLeft: '4px solid #8b5cf6'
                }}
              >
                <div style={{ marginBottom: '1rem' }}>
                  <h2 style={{ fontSize: '1.2rem', fontWeight: '800', marginBottom: '0.25rem' }}>
                    COMENTARIOS Y PROPUESTAS DE MEJORA (OPCIONAL)
                  </h2>
                  <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                    Estos comentarios son estrictamente anónimos y privados: solo podrá leerlos tu profesor/a (ordenados alfabéticamente, nunca por orden de envío).
                  </p>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                  {(template.openQuestions || []).map((oq) => (
                    <div key={oq.id}>
                      <label style={styles.label}>{oq.label}</label>
                      <textarea
                        className="input-field"
                        rows={3}
                        maxLength={4000}
                        placeholder="Escribe aquí tus sugerencias constructivas (opcional)..."
                        value={openAnswers[oq.id] || ''}
                        onChange={(e) =>
                          setOpenAnswers((prev) => ({ ...prev, [oq.id]: e.target.value }))
                        }
                        style={{ resize: 'vertical' }}
                      />
                    </div>
                  ))}
                </div>
              </section>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', alignItems: 'center' }}>
              <button
                type="submit"
                className="btn-primary"
                disabled={submitting}
                style={{ ...styles.orangeBtn, padding: '0.9rem 1.75rem', fontSize: '1rem' }}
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

          <PrivacyCryptoFooter />
          <PrivacyCryptoModal isOpen={privacyModalOpen} onClose={() => setPrivacyModalOpen(false)} />
        </div>
      </main>
    </div>
  );
}

const styles = {
  authContainer: {
    height: '100%',
    minHeight: 0,
    flex: 1,
    overflowY: 'auto',
    overflowX: 'hidden',
    WebkitOverflowScrolling: 'touch',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    padding: 'clamp(0.85rem, 3vw, 1.5rem)'
  },
  authCard: {
    width: '100%',
    maxWidth: '480px',
    margin: 'auto',
    padding: 'clamp(1.35rem, 4vw, 2.25rem) clamp(1.1rem, 4vw, 2rem)',
    borderRadius: '20px',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '1.15rem'
  },
  brandHeader: {
    textAlign: 'center',
    width: '100%'
  },
  brandBadge: {
    display: 'inline-block',
    padding: '4px 12px',
    borderRadius: '20px',
    background: 'rgba(249, 115, 22, 0.16)',
    border: '1px solid rgba(249, 115, 22, 0.35)',
    color: '#fb923c',
    fontSize: '0.72rem',
    fontWeight: '800',
    letterSpacing: '0.08em',
    marginBottom: '0.65rem'
  },
  brandTitle: {
    fontSize: '1.7rem',
    fontWeight: '900',
    letterSpacing: '-0.02em'
  },
  mailIconCircle: {
    width: '62px',
    height: '62px',
    borderRadius: '50%',
    background: 'rgba(249, 115, 22, 0.16)',
    color: '#fb923c',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    margin: '0 auto 0.75rem'
  },
  anonymityCard: {
    width: '100%',
    display: 'flex',
    gap: '0.75rem',
    alignItems: 'flex-start',
    padding: '0.85rem 1rem',
    borderRadius: '12px',
    background: 'rgba(16, 185, 129, 0.08)',
    border: '1px solid rgba(16, 185, 129, 0.28)'
  },
  inlineInfoBtn: {
    background: 'none',
    border: 'none',
    padding: 0,
    color: '#6ee7b7',
    fontWeight: '700',
    fontSize: '0.8rem',
    cursor: 'pointer',
    textDecoration: 'underline',
    display: 'inline-flex',
    alignItems: 'center',
    gap: '3px',
    verticalAlign: 'baseline'
  },
  errorBox: {
    width: '100%',
    padding: '0.8rem 1rem',
    borderRadius: '10px',
    background: 'rgba(239, 68, 68, 0.12)',
    border: '1px solid rgba(239, 68, 68, 0.38)',
    color: '#fca5a5',
    fontSize: '0.85rem',
    lineHeight: '1.45'
  },
  label: {
    display: 'block',
    fontSize: '0.84rem',
    fontWeight: '600',
    marginBottom: '0.4rem',
    color: 'var(--text-primary)'
  },
  orangeBtn: {
    background: 'linear-gradient(135deg, #f97316, #ea580c)',
    border: 'none',
    color: '#fff',
    fontWeight: '700',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '0.55rem'
  },
  portalShell: {
    height: '100%',
    minHeight: 0,
    flex: 1,
    overflowY: 'auto',
    overflowX: 'hidden',
    WebkitOverflowScrolling: 'touch',
    display: 'flex',
    flexDirection: 'column'
  },
  portalNavbar: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: '0.8rem clamp(0.85rem, 3vw, 1.5rem)',
    borderBottom: '1px solid rgba(255,255,255,0.08)',
    background: 'rgba(15, 23, 42, 0.85)',
    backdropFilter: 'blur(12px)',
    position: 'sticky',
    top: 0,
    zIndex: 20
  },
  portalPill: {
    fontSize: '0.72rem',
    fontWeight: '700',
    padding: '3px 10px',
    borderRadius: '20px',
    background: 'rgba(249, 115, 22, 0.18)',
    color: '#fb923c',
    border: '1px solid rgba(249, 115, 22, 0.35)'
  },
  portalMain: {
    width: '100%',
    maxWidth: '880px',
    margin: '0 auto',
    padding: 'clamp(1rem, 3vw, 1.75rem) clamp(0.75rem, 3vw, 1.25rem) 3rem',
    flex: '1 0 auto'
  },
  testModeBanner: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.6rem',
    padding: '0.75rem 1rem',
    borderRadius: '12px',
    background: 'rgba(245, 158, 11, 0.14)',
    border: '1px solid rgba(245, 158, 11, 0.35)',
    color: '#fde68a',
    fontSize: '0.82rem',
    marginBottom: '1.25rem'
  },
  surveyHeaderCard: {
    padding: 'clamp(1rem, 3vw, 1.5rem)',
    borderRadius: '18px'
  },
  campaignChip: {
    display: 'inline-block',
    padding: '3px 10px',
    borderRadius: '20px',
    background: 'rgba(249, 115, 22, 0.18)',
    color: '#fdba74',
    fontSize: '0.75rem',
    fontWeight: '700'
  },
  progressTrack: {
    width: '100%',
    height: '7px',
    borderRadius: '999px',
    background: 'rgba(255, 255, 255, 0.08)',
    overflow: 'hidden',
    marginTop: '6px'
  },
  progressFill: {
    height: '100%',
    background: 'linear-gradient(90deg, #f97316, #fb923c)',
    transition: 'width 0.25s ease'
  },
  ratingRow: {
    display: 'grid',
    gridTemplateColumns: 'repeat(6, minmax(0, 1fr))',
    gap: 'clamp(0.3rem, 1.5vw, 0.5rem)'
  },
  ratingBtn: {
    height: '44px',
    borderRadius: '10px',
    border: '1px solid rgba(255, 255, 255, 0.12)',
    background: 'rgba(255, 255, 255, 0.04)',
    color: '#e2e8f0',
    fontSize: '1rem',
    fontWeight: '700',
    cursor: 'pointer',
    transition: 'all 0.15s ease'
  },
  ratingBtnActive: {
    background: 'linear-gradient(135deg, #f97316, #ea580c)',
    borderColor: '#fb923c',
    color: '#fff',
    transform: 'translateY(-1px)',
    boxShadow: '0 4px 12px rgba(249, 115, 22, 0.35)'
  },
  successBanner: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '0.65rem',
    padding: '0.85rem 1rem',
    borderRadius: '12px',
    background: 'rgba(16, 185, 129, 0.14)',
    border: '1px solid rgba(16, 185, 129, 0.38)',
    color: '#a7f3d0',
    fontSize: '0.85rem',
    lineHeight: '1.45',
    marginBottom: '1.15rem'
  },
  pendingSurveyCard: {
    width: '100%',
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: '0.85rem',
    flexWrap: 'wrap',
    padding: 'clamp(0.9rem, 2.5vw, 1.15rem) clamp(1rem, 3vw, 1.35rem)',
    borderRadius: '14px',
    cursor: 'pointer',
    border: '1px solid rgba(255, 255, 255, 0.1)',
    transition: 'transform 0.15s ease, border-color 0.15s ease'
  },
  siglaChip: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '0.35rem 0.7rem',
    borderRadius: '9px',
    background: 'rgba(249, 115, 22, 0.18)',
    border: '1px solid rgba(249, 115, 22, 0.38)',
    color: '#fdba74',
    fontWeight: '800',
    fontSize: '0.82rem',
    letterSpacing: '0.03em',
    flexShrink: 0
  },
  pendingActionPill: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    padding: '0.45rem 0.9rem',
    borderRadius: '10px',
    background: 'linear-gradient(135deg, #f97316, #ea580c)',
    color: '#fff',
    fontWeight: '700',
    fontSize: '0.82rem',
    whiteSpace: 'nowrap',
    marginLeft: 'auto'
  }
};
