import { useState, useEffect, useMemo, useRef } from 'react';
import QRCode from 'qrcode';
import {
  ShieldCheck,
  QrCode,
  Copy,
  Check,
  Upload,
  UserCheck,
  RotateCcw,
  Lock,
  AlertTriangle,
  ExternalLink,
  Unlock,
  HelpCircle
} from 'lucide-react';
import Modal from '../common/Modal';
import {
  openSurveyInstance,
  rehabilitateSurveyEmail,
  resetSurveyInstance,
  closeAndPurgeSurveyInstance,
  extractStudentEmailsFromText,
  extractStudentEmailsFromFile,
  buildStudentSurveyUrl
} from '../../services/surveyService';
import { getRosterSummary } from '../../services/rosterService';

/**
 * Modal de gestión criptográfica de una instancia de encuesta de módulo:
 * - Abrir con carga efímera de correos (texto pegado o archivo Moodle)
 * - Compartir enlace directo / código corto / QR generado 100% en local
 * - Rehabilitar voto de un alumno (o añadir alumno incorporado tarde)
 * - Rehacer encuesta (borra respuestas y hashes y republica con nueva sal)
 * - Cerrar y purgar (destruye definitivamente sal y hashes)
 */
export default function SurveyManageModal({
  isOpen,
  onClose,
  instance,
  initialMode = null, // 'open' | 'share' | 'rehabilitate' | 'reset' | 'close'
  staffEmailsSet = new Set(),
  onUpdated
}) {
  const defaultTab = useMemo(() => {
    if (initialMode) return initialMode;
    if (!instance) return 'open';
    if (instance.estado === 'abierta') return 'share';
    if (instance.estado === 'cerrada') return 'reset';
    return 'open';
  }, [initialMode, instance]);

  const [tab, setTab] = useState(defaultTab);
  const [openSource, setOpenSource] = useState('roster'); // 'roster' | 'manual'
  const [rosterInfo, setRosterInfo] = useState({ loading: false, effectiveCount: 0, groupCount: 0, isCustomized: false });
  const [rawEmailsText, setRawEmailsText] = useState('');
  const [expirationDays, setExpirationDays] = useState(14);
  const [rehabEmail, setRehabEmail] = useState('');
  const [addIfMissing, setAddIfMissing] = useState(false);
  const [resetWithNewEmails, setResetWithNewEmails] = useState(true);
  const [confirmResetChecked, setConfirmResetChecked] = useState(false);
  const [showFormatHelp, setShowFormatHelp] = useState(false);

  const [qrDataUrl, setQrDataUrl] = useState('');
  const [copiedKey, setCopiedKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState(null); // { type: 'success'|'error'|'info', text }
  const [liveInstance, setLiveInstance] = useState(instance);

  const fileInputRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return;
    const timer = setTimeout(() => {
      setLiveInstance(instance);
      setTab(defaultTab);
      setRawEmailsText('');
      setRehabEmail('');
      setAddIfMissing(false);
      setConfirmResetChecked(false);
      setFeedback(null);
      setCopiedKey('');
    }, 0);
    return () => clearTimeout(timer);
  }, [isOpen, instance, defaultTab]);

  // Consultar el conteo efectivo del censo anual en Cloud EducaMadrid para apertura en 1 clic
  useEffect(() => {
    let active = true;
    if (!isOpen || !instance?.iesId || !instance?.cursoAcademicoId || !instance?.imparticionId) {
      return undefined;
    }
    const loadCount = async () => {
      setRosterInfo((prev) => ({ ...prev, loading: true }));
      try {
        const res = await getRosterSummary({
          iesId: instance.iesId,
          cursoAcademicoId: instance.cursoAcademicoId,
          groupIds: instance.grupoId ? [instance.grupoId] : [],
          imparticionIds: [instance.imparticionId]
        });
        if (!active) return;
        const impInfo = res.imparticiones?.[instance.imparticionId];
        const eff = impInfo?.effectiveCount || 0;
        setRosterInfo({
          loading: false,
          effectiveCount: eff,
          groupCount: impInfo?.groupCount || 0,
          isCustomized: Boolean(impInfo?.isCustomized)
        });
        setOpenSource(eff > 0 ? 'roster' : 'manual');
      } catch {
        if (!active) return;
        setRosterInfo({ loading: false, effectiveCount: 0, groupCount: 0, isCustomized: false });
        setOpenSource('manual');
      }
    };
    loadCount();
    return () => {
      active = false;
    };
  }, [isOpen, instance?.iesId, instance?.cursoAcademicoId, instance?.grupoId, instance?.imparticionId]);

  const surveyUrl = liveInstance?.id ? buildStudentSurveyUrl(liveInstance.id) : '';

  // Generar código QR 100% en local (cero peticiones a terceros)
  useEffect(() => {
    let active = true;
    if (!isOpen || !surveyUrl || liveInstance?.estado !== 'abierta') {
      return undefined;
    }
    QRCode.toDataURL(surveyUrl, {
      width: 240,
      margin: 2,
      color: { dark: '#0f172a', light: '#ffffff' }
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [isOpen, surveyUrl, liveInstance?.estado]);

  const parsedEmails = useMemo(
    () => extractStudentEmailsFromText(rawEmailsText, staffEmailsSet),
    [rawEmailsText, staffEmailsSet]
  );

  if (!liveInstance) return null;

  const isOpenState = liveInstance.estado === 'abierta';
  const isClosedState = liveInstance.estado === 'cerrada';

  const handleFileImport = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFeedback(null);
    try {
      const res = await extractStudentEmailsFromFile(file, staffEmailsSet);
      if (res.validEmails.length === 0) {
        setFeedback({
          type: 'error',
          text: 'No se encontraron correos @educa.madrid.org válidos en el archivo.'
        });
      } else {
        setRawEmailsText((prev) => {
          const prefix = prev.trim() ? `${prev.trim()}\n` : '';
          return `${prefix}${res.validEmails.join('\n')}`;
        });
        setFeedback({
          type: 'info',
          text: `Detectados ${res.validEmails.length} correos válidos en memoria desde "${file.name}" (el archivo no se sube al servidor).`
        });
      }
    } catch (err) {
      setFeedback({ type: 'error', text: err.message || 'No se pudo leer el archivo.' });
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const copyText = async (key, text) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? '' : prev)), 2200);
    } catch {
      setFeedback({ type: 'error', text: 'No se pudo copiar automáticamente al portapapeles.' });
    }
  };

  const handleOpenSurvey = async (e) => {
    e.preventDefault();
    const useRoster = openSource === 'roster';
    if (useRoster && rosterInfo.effectiveCount === 0) {
      setFeedback({
        type: 'error',
        text: 'El censo anual de este módulo tiene 0 alumnos. Cárgalo en Alumnado o cambia a "Listado manual".'
      });
      return;
    }
    if (!useRoster && parsedEmails.validEmails.length === 0) {
      setFeedback({
        type: 'error',
        text: 'Introduce o importa al menos un correo @educa.madrid.org válido.'
      });
      return;
    }

    setBusy(true);
    setFeedback(null);
    try {
      const res = await openSurveyInstance({
        instanciaId: liveInstance.id,
        useRoster,
        emails: useRoster ? null : parsedEmails.validEmails,
        expirationDays
      });

      const updatedInst = {
        ...liveInstance,
        estado: 'abierta',
        publicCode: res.publicCode,
        totalAlumnosSnapshot: res.count,
        privacyPurged: false
      };
      setLiveInstance(updatedInst);
      setRawEmailsText('');
      setTab('share');
      setFeedback({
        type: 'success',
        text: useRoster
          ? `Encuesta abierta en 1 clic con ${res.count} hashes encadenados desde el censo anual en Cloud EducaMadrid.`
          : `Encuesta abierta con ${res.count} hashes temporales. Los correos originales ya fueron descartados de memoria.`
      });
      if (onUpdated) await onUpdated();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err.message || 'No se pudo abrir la encuesta.'
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRehabilitate = async (e) => {
    e.preventDefault();
    if (!rehabEmail.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await rehabilitateSurveyEmail({
        instanciaId: liveInstance.id,
        email: rehabEmail.trim(),
        addIfMissing
      });
      setFeedback({
        type: res.ok ? 'success' : 'error',
        text: res.message || (res.ok ? 'Acceso rehabilitado.' : 'No se pudo rehabilitar.')
      });
      if (res.ok) {
        setRehabEmail('');
        if (onUpdated) await onUpdated();
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err.message || 'Error al rehabilitar el correo.'
      });
    } finally {
      setBusy(false);
    }
  };

  const handleResetSurvey = async (e) => {
    e.preventDefault();
    if (!confirmResetChecked) return;
    const useRoster = resetWithNewEmails && openSource === 'roster';
    if (resetWithNewEmails && !useRoster && parsedEmails.validEmails.length === 0) {
      setFeedback({
        type: 'error',
        text: 'Pega o importa el nuevo listado de correos, o selecciona el censo anual.'
      });
      return;
    }
    if (useRoster && rosterInfo.effectiveCount === 0) {
      setFeedback({
        type: 'error',
        text: 'El censo anual de este módulo tiene 0 alumnos. Usa "Listado manual" o desmarca reabrir.'
      });
      return;
    }

    setBusy(true);
    setFeedback(null);
    try {
      const res = await resetSurveyInstance({
        instanciaId: liveInstance.id,
        useRoster,
        emails: resetWithNewEmails && !useRoster ? parsedEmails.validEmails : null,
        expirationDays
      });

      const updatedInst = {
        ...liveInstance,
        estado: res.reopened ? 'abierta' : 'pendiente',
        publicCode: res.reopened ? res.publicCode : null,
        totalAlumnosSnapshot: res.reopened ? res.count : 0,
        respuestasCount: 0,
        privacyPurged: !res.reopened
      };
      setLiveInstance(updatedInst);
      setRawEmailsText('');
      setConfirmResetChecked(false);
      setTab(res.reopened ? 'share' : 'open');
      setFeedback({
        type: 'success',
        text: res.reopened
          ? `Encuesta reiniciada (${res.responsesDeleted} respuestas previas borradas) y reabierta con ${res.count} hashes y nueva clave criptográfica.`
          : `Encuesta reiniciada (${res.responsesDeleted} respuestas previas borradas) y purgada. Lista para abrir cuando quieras.`
      });
      if (onUpdated) await onUpdated();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err.message || 'No se pudo rehacer la encuesta.'
      });
    } finally {
      setBusy(false);
    }
  };

  const handleCloseAndPurge = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await closeAndPurgeSurveyInstance({ instanciaId: liveInstance.id });
      setLiveInstance((prev) => ({
        ...prev,
        estado: 'cerrada',
        privacyPurged: true
      }));
      setFeedback({
        type: 'success',
        text: `Encuesta cerrada y purgada definitivamente (${res.hashesDeleted} hashes y clave efímera eliminados). Las respuestas son ahora 100 % anónimas.`
      });
      if (onUpdated) await onUpdated();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err.message || 'No se pudo cerrar y purgar la encuesta.'
      });
    } finally {
      setBusy(false);
    }
  };

  const moodleSnippet = `Encuesta anónima de calidad docente — ${liveInstance.asignaturaNombre} (${liveInstance.grupoNombre})\nEnlace directo: ${surveyUrl}${
    liveInstance.publicCode ? `\nCódigo de acceso: ${liveInstance.publicCode}` : ''
  }\nIntroduce tu usuario @educa.madrid.org (solo para verificar que perteneces al grupo; el correo no se guarda y tu voto es 100 % anónimo).`;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`${liveInstance.asignaturaSigla || 'Módulo'} · ${liveInstance.grupoNombre} (${liveInstance.campanaTitulo || 'Encuesta'})`}
      maxWidth="700px"
      footer={
        <div style={{ display: 'flex', justifyContent: 'flex-end', width: '100%' }}>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>
            Cerrar ventana
          </button>
        </div>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
        {/* Estado actual compacto */}
        <div style={styles.statusHeader}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            <span
              className="badge"
              style={{
                background: isOpenState
                  ? 'rgba(16, 185, 129, 0.16)'
                  : isClosedState
                  ? 'rgba(148, 163, 184, 0.18)'
                  : 'rgba(245, 158, 11, 0.16)',
                color: isOpenState ? '#34d399' : isClosedState ? '#cbd5e1' : '#fbbf24',
                borderColor: isOpenState
                  ? 'rgba(16, 185, 129, 0.35)'
                  : isClosedState
                  ? 'rgba(148, 163, 184, 0.3)'
                  : 'rgba(245, 158, 11, 0.35)',
                gap: '5px'
              }}
            >
              {isOpenState ? <Unlock size={12} /> : <Lock size={12} />}
              {isOpenState ? 'Abierta' : isClosedState ? 'Cerrada y purgada' : 'Pendiente de abrir'}
            </span>
            <span className="badge">
              {liveInstance.respuestasCount || 0}
              {liveInstance.totalAlumnosSnapshot > 0 ? ` / ${liveInstance.totalAlumnosSnapshot}` : ''} votos
            </span>
            {liveInstance.publicCode && isOpenState && (
              <span className="badge" style={{ color: '#93c5fd', borderColor: 'rgba(59,130,246,0.35)', fontFamily: 'monospace' }}>
                Código: {liveInstance.publicCode}
              </span>
            )}
          </div>
          <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
            {liveInstance.profesorNombre}
          </span>
        </div>

        {/* Pestañas de acción */}
        <div style={styles.tabsRow}>
          {!isOpenState && !isClosedState && (
            <button
              type="button"
              onClick={() => { setTab('open'); setFeedback(null); }}
              style={{ ...styles.tabBtn, ...(tab === 'open' ? styles.tabBtnActive : {}) }}
            >
              <Unlock size={14} /> Abrir encuesta
            </button>
          )}
          {isOpenState && (
            <>
              <button
                type="button"
                onClick={() => { setTab('share'); setFeedback(null); }}
                style={{ ...styles.tabBtn, ...(tab === 'share' ? styles.tabBtnActive : {}) }}
              >
                <QrCode size={14} /> Enlace y QR
              </button>
              <button
                type="button"
                onClick={() => { setTab('rehabilitate'); setFeedback(null); }}
                style={{ ...styles.tabBtn, ...(tab === 'rehabilitate' ? styles.tabBtnActive : {}) }}
              >
                <UserCheck size={14} /> Rehabilitar alumno
              </button>
              <button
                type="button"
                onClick={() => { setTab('close'); setFeedback(null); }}
                style={{ ...styles.tabBtn, ...(tab === 'close' ? styles.tabBtnActive : {}) }}
              >
                <Lock size={14} /> Cerrar y purgar
              </button>
            </>
          )}
          {(isOpenState || isClosedState) && (
            <button
              type="button"
              onClick={() => { setTab('reset'); setFeedback(null); }}
              style={{
                ...styles.tabBtn,
                ...(tab === 'reset' ? styles.tabBtnDangerActive : {})
              }}
            >
              <RotateCcw size={14} /> Rehacer
            </button>
          )}
        </div>

        {/* Feedback */}
        {feedback && (
          <div
            style={{
              padding: '0.75rem 0.95rem',
              borderRadius: '10px',
              fontSize: '0.84rem',
              lineHeight: '1.45',
              background:
                feedback.type === 'success'
                  ? 'rgba(16, 185, 129, 0.12)'
                  : feedback.type === 'error'
                  ? 'rgba(239, 68, 68, 0.12)'
                  : 'rgba(59, 130, 246, 0.12)',
              border: `1px solid ${
                feedback.type === 'success'
                  ? 'rgba(16, 185, 129, 0.35)'
                  : feedback.type === 'error'
                  ? 'rgba(239, 68, 68, 0.35)'
                  : 'rgba(59, 130, 246, 0.35)'
              }`,
              color:
                feedback.type === 'success'
                  ? '#6ee7b7'
                  : feedback.type === 'error'
                  ? '#fca5a5'
                  : '#bfdbfe'
            }}
          >
            {feedback.text}
          </div>
        )}

        {/* ==================== TAB: ABRIR ENCUESTA ==================== */}
        {tab === 'open' && (
          <form onSubmit={handleOpenSurvey} style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
            <div style={styles.privacyBanner}>
              <ShieldCheck size={18} color="#34d399" style={{ flexShrink: 0, marginTop: '2px' }} />
              <div style={{ fontSize: '0.8rem', lineHeight: '1.45', color: '#cbd5e1' }}>
                <strong style={{ color: '#6ee7b7' }}>Doble sal criptográfica (HMAC-SHA256):</strong> puedes abrir la encuesta en 1 clic usando el censo anual cifrado en <strong>Cloud EducaMadrid</strong> o pegar un listado manual efímero. Al cerrar, se destruye la sal y todos los hashes de votación.
              </div>
            </div>

            {/* Selector origen: Censo anual vs Listado manual */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.55rem' }}>
              <button
                type="button"
                onClick={() => setOpenSource('roster')}
                style={{
                  ...styles.tabBtn,
                  flexDirection: 'column',
                  alignItems: 'flex-start',
                  padding: '0.65rem 0.85rem',
                  ...(openSource === 'roster' ? styles.tabBtnActive : {})
                }}
              >
                <span style={{ fontWeight: '700' }}>Censo anual (Cloud EducaMadrid)</span>
                <span style={{ fontSize: '0.74rem', opacity: 0.85, fontWeight: '400' }}>
                  {rosterInfo.loading
                    ? 'Consultando censo...'
                    : rosterInfo.effectiveCount > 0
                    ? `${rosterInfo.effectiveCount} alumnos listos (${rosterInfo.isCustomized ? 'ajustado en módulo' : 'heredado del grupo'})`
                    : 'Sin alumnos cargados aún'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setOpenSource('manual')}
                style={{
                  ...styles.tabBtn,
                  flexDirection: 'column',
                  alignItems: 'flex-start',
                  padding: '0.65rem 0.85rem',
                  ...(openSource === 'manual' ? styles.tabBtnActive : {})
                }}
              >
                <span style={{ fontWeight: '700' }}>Listado manual puntual</span>
                <span style={{ fontSize: '0.74rem', opacity: 0.85, fontWeight: '400' }}>
                  Pegar correos o importar Moodle solo para esta campaña
                </span>
              </button>
            </div>

            {openSource === 'manual' && (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem' }}>
                    <label style={styles.label}>Listado de correos del módulo (@educa.madrid.org)</label>
                    <button
                      type="button"
                      onClick={() => setShowFormatHelp((prev) => !prev)}
                      title="Admite CSV/Excel de Moodle, correos completos o solo usuarios sin @ (ej.: t1, t2, t3 o uno por línea). Haz clic para ver detalles."
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                        padding: '2px 7px',
                        borderRadius: '999px',
                        border: '1px solid rgba(147, 197, 253, 0.35)',
                        background: showFormatHelp ? 'rgba(59, 130, 246, 0.22)' : 'rgba(59, 130, 246, 0.1)',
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
                      <Upload size={14} /> Importar desde Moodle (Excel/CSV)
                    </button>
                  </div>
                </div>

                {showFormatHelp && (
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
                        <strong>Exportación de Moodle / Excel / CSV:</strong> archivo <code>.csv</code>, <code>.xlsx</code>, <code>.ods</code> o texto copiado con nombres y comas (extrae solo los correos y omite profesores).
                      </li>
                      <li>
                        <strong>Correos completos:</strong> <code>alumno1@educa.madrid.org</code> (uno por línea o separados por comas o <code>;</code>).
                      </li>
                      <li>
                        <strong>Solo usuarios (sin dominio):</strong> <code>t1, t2, t3</code> o uno por línea (añade <code>@educa.madrid.org</code> automáticamente).
                      </li>
                    </ul>
                  </div>
                )}

                <textarea
                  className="input-field"
                  rows={6}
                  placeholder="Pega correos o usuarios (ej.: t1, t2, t3 · uno por línea · o texto/CSV copiado de Moodle)..."
                  value={rawEmailsText}
                  onChange={(e) => setRawEmailsText(e.target.value)}
                  style={{ fontFamily: 'monospace', fontSize: '0.82rem', resize: 'vertical' }}
                />
              </>
            )}

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                {openSource === 'roster' ? (
                  <>
                    Alumnos efectivos en censo:{' '}
                    <strong style={{ color: rosterInfo.effectiveCount > 0 ? '#34d399' : '#fbbf24' }}>
                      {rosterInfo.loading ? '...' : rosterInfo.effectiveCount}
                    </strong>
                  </>
                ) : (
                  <>
                    Válidos: <strong style={{ color: '#34d399' }}>{parsedEmails.validEmails.length}</strong>
                    {parsedEmails.duplicateCount > 0 && ` · Duplicados ignorados: ${parsedEmails.duplicateCount}`}
                    {parsedEmails.staffSkippedCount > 0 && ` · Profesores omitidos: ${parsedEmails.staffSkippedCount}`}
                    {parsedEmails.invalidCount > 0 && (
                      <span style={{ color: '#fbbf24' }}>{` · No válidos: ${parsedEmails.invalidCount}`}</span>
                    )}
                  </>
                )}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.8rem' }}>
                <label style={{ color: 'var(--text-secondary)' }}>Auto-cierre y purga:</label>
                <select
                  className="input-field"
                  value={expirationDays}
                  onChange={(e) => setExpirationDays(Number(e.target.value))}
                  style={{ width: 'auto', padding: '0.3rem 1.8rem 0.3rem 0.6rem', fontSize: '0.8rem' }}
                >
                  <option value={3}>3 días</option>
                  <option value={7}>7 días</option>
                  <option value={14}>14 días (recomendado)</option>
                  <option value={30}>30 días</option>
                </select>
              </div>
            </div>

            <button
              type="submit"
              className="btn-primary"
              disabled={
                busy ||
                (openSource === 'roster'
                  ? rosterInfo.loading || rosterInfo.effectiveCount === 0
                  : parsedEmails.validEmails.length === 0)
              }
              style={{ alignSelf: 'flex-end' }}
            >
              {busy
                ? 'Generando hashes en Madrid...'
                : openSource === 'roster'
                ? `Abrir en 1 clic (${rosterInfo.effectiveCount} alumnos)`
                : `Abrir encuesta (${parsedEmails.validEmails.length} alumnos)`}
            </button>
          </form>
        )}

        {/* ==================== TAB: COMPARTIR ENLACE Y QR ==================== */}
        {tab === 'share' && isOpenState && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '1.25rem', alignItems: 'center' }}>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.6rem', padding: '1rem', borderRadius: '14px', background: 'rgba(255,255,255,0.03)', border: '1px solid var(--border-color)' }}>
              {qrDataUrl ? (
                <img
                  src={qrDataUrl}
                  alt="Código QR de la encuesta"
                  style={{ width: '210px', height: '210px', borderRadius: '10px', background: '#fff', padding: '6px' }}
                />
              ) : (
                <div style={{ width: '210px', height: '210px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-secondary)' }}>
                  Generando QR...
                </div>
              )}
              <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', textAlign: 'center' }}>
                QR generado 100 % en local · Proyéctalo en clase o pega el enlace en el Aula Virtual.
              </span>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
              <div>
                <div style={styles.smallLabel}>Código corto de acceso</div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginTop: '0.25rem' }}>
                  <code style={styles.codePill}>{liveInstance.publicCode || '—'}</code>
                  {liveInstance.publicCode && (
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => copyText('code', liveInstance.publicCode)}
                      style={{ padding: '0.35rem 0.65rem', fontSize: '0.78rem', gap: '5px' }}
                    >
                      {copiedKey === 'code' ? <Check size={14} color="#34d399" /> : <Copy size={14} />}
                      {copiedKey === 'code' ? 'Copiado' : 'Copiar'}
                    </button>
                  )}
                </div>
              </div>

              <div>
                <div style={styles.smallLabel}>Enlace directo al módulo</div>
                <div style={{ display: 'flex', gap: '0.45rem', marginTop: '0.25rem' }}>
                  <input
                    type="text"
                    readOnly
                    className="input-field"
                    value={surveyUrl}
                    style={{ fontSize: '0.78rem', fontFamily: 'monospace' }}
                  />
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => copyText('url', surveyUrl)}
                    style={{ padding: '0.35rem 0.65rem', fontSize: '0.78rem', flexShrink: 0 }}
                    title="Copiar enlace"
                  >
                    {copiedKey === 'url' ? <Check size={15} color="#34d399" /> : <Copy size={15} />}
                  </button>
                  <a
                    href={surveyUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="btn-secondary"
                    style={{ padding: '0.35rem 0.65rem', fontSize: '0.78rem', flexShrink: 0, display: 'inline-flex', alignItems: 'center' }}
                    title="Abrir encuesta como alumno"
                  >
                    <ExternalLink size={15} />
                  </a>
                </div>
              </div>

              <button
                type="button"
                className="btn-primary"
                onClick={() => copyText('moodle', moodleSnippet)}
                style={{ width: '100%', gap: '6px' }}
              >
                {copiedKey === 'moodle' ? <Check size={16} /> : <Copy size={16} />}
                {copiedKey === 'moodle'
                  ? '¡Mensaje copiado para Moodle!'
                  : 'Copiar mensaje completo para Aula Virtual'}
              </button>
            </div>
          </div>
        )}

        {/* ==================== TAB: REHABILITAR ALUMNO ==================== */}
        {tab === 'rehabilitate' && isOpenState && (
          <form onSubmit={handleRehabilitate} style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
            <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', lineHeight: '1.5' }}>
              Si un alumno no puede votar por un error técnico o porque otra persona utilizó su correo, introduce su usuario o correo de EducaMadrid. El servidor recalculará su hash en memoria y volverá a habilitar su voto sin guardar el correo.
            </p>

            <div>
              <label style={styles.label}>Usuario o correo del alumno afectado</label>
              <input
                type="text"
                className="input-field"
                placeholder="usuario o usuario@educa.madrid.org"
                value={rehabEmail}
                onChange={(e) => setRehabEmail(e.target.value)}
                required
              />
            </div>

            <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.82rem', color: '#cbd5e1', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={addIfMissing}
                onChange={(e) => setAddIfMissing(e.target.checked)}
              />
              Añadir a la lista blanca si este alumno no figuraba en el listado inicial (incorporación tardía)
            </label>

            <button
              type="submit"
              className="btn-primary"
              disabled={busy || !rehabEmail.trim()}
              style={{ alignSelf: 'flex-end', gap: '6px' }}
            >
              <UserCheck size={16} />
              {busy ? 'Procesando...' : 'Rehabilitar acceso'}
            </button>
          </form>
        )}

        {/* ==================== TAB: CERRAR Y PURGAR ==================== */}
        {tab === 'close' && isOpenState && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <div style={styles.privacyBanner}>
              <ShieldCheck size={20} color="#34d399" style={{ flexShrink: 0, marginTop: '2px' }} />
              <div style={{ fontSize: '0.84rem', lineHeight: '1.5', color: '#cbd5e1' }}>
                <strong style={{ color: '#6ee7b7', display: 'block', marginBottom: '0.2rem' }}>
                  Cierre y purga criptográfica irreversible
                </strong>
                Al cerrar esta encuesta se bloqueará cualquier nuevo envío y el servidor <strong>destruirá definitivamente la clave secreta (sal) y todos los hashes de verificación</strong>. Las <strong>{liveInstance.respuestasCount || 0} respuestas</strong> y comentarios anónimos recibidos se conservarán intactos.
              </div>
            </div>

            <button
              type="button"
              className="btn-primary"
              onClick={handleCloseAndPurge}
              disabled={busy}
              style={{ alignSelf: 'flex-end', background: '#f59e0b', gap: '6px' }}
            >
              <Lock size={16} />
              {busy ? 'Cerrando y purgando...' : 'Cerrar encuesta y purgar hashes'}
            </button>
          </div>
        )}

        {/* ==================== TAB: REHACER ENCUESTA ==================== */}
        {tab === 'reset' && (
          <form onSubmit={handleResetSurvey} style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
            <div style={styles.dangerBanner}>
              <AlertTriangle size={20} color="#f87171" style={{ flexShrink: 0, marginTop: '2px' }} />
              <div style={{ fontSize: '0.83rem', lineHeight: '1.45', color: '#fecaca' }}>
                <strong>Atención — Reinicio completo:</strong> «Rehacer encuesta» borra <strong>todas las respuestas ({liveInstance.respuestasCount || 0})</strong>, los comentarios privados y la lista blanca de hashes actuales, generando una nueva clave criptográfica (sal) desde cero. Úsalo ante incidencias graves o sabotaje.
              </div>
            </div>

            <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.83rem', color: '#e2e8f0', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={resetWithNewEmails}
                onChange={(e) => setResetWithNewEmails(e.target.checked)}
              />
              Reabrir inmediatamente ({openSource === 'roster' && rosterInfo.effectiveCount > 0 ? `usando censo anual: ${rosterInfo.effectiveCount} alumnos` : 'cargando listado manual'})
            </label>

            {resetWithNewEmails && openSource === 'manual' && (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <label style={styles.label}>Nuevo listado de correos (@educa.madrid.org)</label>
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
                      style={{ padding: '0.3rem 0.7rem', fontSize: '0.76rem', gap: '5px' }}
                    >
                      <Upload size={13} /> Importar Moodle
                    </button>
                  </div>
                </div>
                <textarea
                  className="input-field"
                  rows={4}
                  placeholder="Pega aquí los correos del grupo..."
                  value={rawEmailsText}
                  onChange={(e) => setRawEmailsText(e.target.value)}
                  style={{ fontFamily: 'monospace', fontSize: '0.8rem' }}
                />
                <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                  Correos válidos detectados: <strong style={{ color: '#34d399' }}>{parsedEmails.validEmails.length}</strong>
                </div>
              </>
            )}

            <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.83rem', color: '#fca5a5', cursor: 'pointer', fontWeight: '600' }}>
              <input
                type="checkbox"
                checked={confirmResetChecked}
                onChange={(e) => setConfirmResetChecked(e.target.checked)}
              />
              Confirmo que deseo borrar las respuestas actuales y reiniciar esta encuesta
            </label>

            <button
              type="submit"
              className="btn-primary"
              disabled={
                busy ||
                !confirmResetChecked ||
                (resetWithNewEmails &&
                  (openSource === 'roster'
                    ? rosterInfo.effectiveCount === 0
                    : parsedEmails.validEmails.length === 0))
              }
              style={{ alignSelf: 'flex-end', background: '#dc2626', gap: '6px' }}
            >
              <RotateCcw size={16} />
              {busy
                ? 'Reiniciando...'
                : resetWithNewEmails
                ? `Borrar y reabrir (${openSource === 'roster' ? rosterInfo.effectiveCount : parsedEmails.validEmails.length} alumnos)`
                : 'Borrar respuestas y dejar pendiente'}
            </button>
          </form>
        )}
      </div>
    </Modal>
  );
}

const styles = {
  statusHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: '0.5rem',
    paddingBottom: '0.65rem',
    borderBottom: '1px solid rgba(255,255,255,0.08)'
  },
  tabsRow: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '0.4rem'
  },
  tabBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    padding: '0.45rem 0.8rem',
    borderRadius: '9px',
    background: 'rgba(255,255,255,0.04)',
    border: '1px solid var(--border-color)',
    color: 'var(--text-secondary)',
    fontSize: '0.8rem',
    fontWeight: '600',
    cursor: 'pointer'
  },
  tabBtnActive: {
    background: 'rgba(99, 102, 241, 0.2)',
    borderColor: 'rgba(99, 102, 241, 0.5)',
    color: '#fff'
  },
  tabBtnDangerActive: {
    background: 'rgba(239, 68, 68, 0.18)',
    borderColor: 'rgba(239, 68, 68, 0.5)',
    color: '#fca5a5'
  },
  privacyBanner: {
    display: 'flex',
    gap: '0.7rem',
    alignItems: 'flex-start',
    padding: '0.8rem 0.95rem',
    borderRadius: '10px',
    background: 'rgba(16, 185, 129, 0.08)',
    border: '1px solid rgba(16, 185, 129, 0.28)'
  },
  dangerBanner: {
    display: 'flex',
    gap: '0.7rem',
    alignItems: 'flex-start',
    padding: '0.8rem 0.95rem',
    borderRadius: '10px',
    background: 'rgba(239, 68, 68, 0.1)',
    border: '1px solid rgba(239, 68, 68, 0.35)'
  },
  label: {
    display: 'block',
    fontSize: '0.82rem',
    fontWeight: '600',
    color: 'var(--text-primary)'
  },
  smallLabel: {
    fontSize: '0.74rem',
    textTransform: 'uppercase',
    letterSpacing: '0.04em',
    color: 'var(--text-secondary)',
    fontWeight: '700'
  },
  codePill: {
    fontSize: '1.15rem',
    fontWeight: '800',
    letterSpacing: '0.1em',
    padding: '0.35rem 0.75rem',
    borderRadius: '8px',
    background: 'rgba(59, 130, 246, 0.15)',
    border: '1px solid rgba(59, 130, 246, 0.35)',
    color: '#93c5fd'
  }
};
