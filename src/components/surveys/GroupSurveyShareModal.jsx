import { useState, useEffect } from 'react';
import QRCode from 'qrcode';
import {
  ShieldCheck,
  Copy,
  Check,
  ExternalLink,
  AlertTriangle,
  Users
} from 'lucide-react';
import Modal from '../common/Modal';
import {
  getOrCreateGroupSurveyLink,
  buildGroupSurveyUrl
} from '../../services/surveyService';

/**
 * Modal para compartir el enlace único y código QR de un grupo en una convocatoria (Opción B).
 * Permite al alumnado de ese grupo entrar una sola vez y ver en un menú todas sus encuestas abiertas pendientes.
 * - QR generado 100 % en local (cero peticiones a terceros)
 * - Aislado estrictamente a ese grupo y convocatoria
 * - Se purga automáticamente al cerrar la convocatoria o todas las encuestas del grupo
 */
export default function GroupSurveyShareModal({
  isOpen,
  onClose,
  campanaId,
  campanaTitulo = '',
  grupoId,
  grupoNombre = ''
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [data, setData] = useState(null);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [copiedKey, setCopiedKey] = useState('');

  useEffect(() => {
    let active = true;
    if (!isOpen || !campanaId || !grupoId) return undefined;

    const loadLink = async () => {
      setLoading(true);
      setError(null);
      setData(null);
      setQrDataUrl('');
      setCopiedKey('');
      try {
        const res = await getOrCreateGroupSurveyLink({ campanaId, grupoId });
        if (!active) return;
        setData(res);
      } catch (err) {
        if (!active) return;
        setError(err.message || 'No se pudo obtener el enlace QR del grupo.');
      } finally {
        if (active) setLoading(false);
      }
    };

    loadLink();
    return () => {
      active = false;
    };
  }, [isOpen, campanaId, grupoId]);

  const groupUrl = data?.groupCode ? buildGroupSurveyUrl(data.groupCode) : '';

  // Generar código QR 100 % en local
  useEffect(() => {
    let active = true;
    if (!isOpen || !groupUrl) return undefined;

    QRCode.toDataURL(groupUrl, {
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
  }, [isOpen, groupUrl]);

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
      setError('No se pudo copiar automáticamente al portapapeles.');
    }
  };

  const resolvedGroupName = data?.grupoNombre || grupoNombre || 'Grupo';
  const resolvedCampTitle = data?.campanaTitulo || campanaTitulo || 'Encuestas de Calidad';
  const openCount = data?.openInstancesCount ?? 0;
  const totalCount = data?.totalInstancesCount ?? 0;

  const moodleSnippet = `Encuestas anónimas de calidad docente — Grupo ${resolvedGroupName} (${resolvedCampTitle})\nEnlace único del grupo:\n${groupUrl}\nEntra con tu usuario @educa.madrid.org y verás el menú con todas tus encuestas pendientes de este grupo (tu correo solo se comprueba en memoria, nunca se guarda y tus votos son 100 % anónimos).`;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`Enlace QR del grupo ${resolvedGroupName} · ${resolvedCampTitle}`}
      maxWidth="700px"
      footer={
        <div style={{ display: 'flex', justifyContent: 'flex-end', width: '100%' }}>
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cerrar ventana
          </button>
        </div>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
        {loading ? (
          <div style={{ padding: '2.5rem 1rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
            <div className="spinner-small" style={{ width: '28px', height: '28px', margin: '0 auto 0.75rem' }} />
            Obteniendo enlace QR compartido de {resolvedGroupName}...
          </div>
        ) : error ? (
          <div style={styles.errorBox}>{error}</div>
        ) : data ? (
          <>
            {/* Resumen de módulos abiertos del grupo */}
            <div style={styles.statusHeader}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                <span className="badge" style={{ background: 'rgba(99, 102, 241, 0.18)', color: '#c7d2fe', borderColor: 'rgba(99, 102, 241, 0.35)', gap: '5px' }}>
                  <Users size={12} /> Grupo {resolvedGroupName}
                </span>
                <span
                  className="badge"
                  style={{
                    background: openCount > 0 ? 'rgba(16, 185, 129, 0.16)' : 'rgba(245, 158, 11, 0.16)',
                    color: openCount > 0 ? '#34d399' : '#fbbf24',
                    borderColor: openCount > 0 ? 'rgba(16, 185, 129, 0.35)' : 'rgba(245, 158, 11, 0.35)'
                  }}
                >
                  {openCount} / {totalCount} {totalCount === 1 ? 'módulo abierto' : 'módulos abiertos'}
                </span>
                {data.groupCode && (
                  <span className="badge" style={{ color: '#93c5fd', borderColor: 'rgba(59,130,246,0.35)', fontFamily: 'monospace' }}>
                    {data.groupCode}
                  </span>
                )}
              </div>
              <span style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
                Enlace compartido entre todo el profesorado del grupo
              </span>
            </div>

            {openCount === 0 ? (
              <div style={styles.warningBox}>
                <AlertTriangle size={18} color="#fbbf24" style={{ flexShrink: 0, marginTop: '2px' }} />
                <div>
                  <strong style={{ color: '#fde68a', display: 'block', marginBottom: '2px' }}>
                    Todavía no hay módulos abiertos en {resolvedGroupName}
                  </strong>
                  Puedes difundir ya este enlace o esperar a abrir las encuestas: cada módulo aparecerá automáticamente en el menú del alumnado en cuanto su profesor lo abra.
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                <span>Módulos visibles ahora:</span>
                {(data.openInstances || []).map((m) => (
                  <span
                    key={m.id}
                    className="badge"
                    title={`${m.asignaturaNombre}${m.profesorNombre ? ` · ${m.profesorNombre}` : ''}`}
                    style={{ background: 'rgba(16, 185, 129, 0.1)', color: '#6ee7b7', borderColor: 'rgba(16, 185, 129, 0.28)', fontSize: '0.72rem' }}
                  >
                    {m.asignaturaSigla || m.asignaturaNombre}
                  </span>
                ))}
              </div>
            )}

            {/* QR + Código + Enlace + Mensaje Moodle */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '1.25rem', alignItems: 'center' }}>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.6rem', padding: '1rem', borderRadius: '14px', background: 'rgba(255,255,255,0.03)', border: '1px solid var(--border-color)' }}>
                {qrDataUrl ? (
                  <img
                    src={qrDataUrl}
                    alt={`Código QR de encuestas del grupo ${resolvedGroupName}`}
                    style={{ width: '210px', height: '210px', borderRadius: '10px', background: '#fff', padding: '6px' }}
                  />
                ) : (
                  <div style={{ width: '210px', height: '210px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-secondary)' }}>
                    Generando QR...
                  </div>
                )}
                <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', textAlign: 'center' }}>
                  QR generado 100 % en local · Un único enlace para todos los módulos abiertos de {resolvedGroupName}.
                </span>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
                <div>
                  <div style={styles.smallLabel}>Código corto del grupo</div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginTop: '0.25rem' }}>
                    <code style={styles.codePill}>{data.groupCode}</code>
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => copyText('code', data.groupCode)}
                      style={{ padding: '0.35rem 0.65rem', fontSize: '0.78rem', gap: '5px' }}
                    >
                      {copiedKey === 'code' ? <Check size={14} color="#34d399" /> : <Copy size={14} />}
                      {copiedKey === 'code' ? 'Copiado' : 'Copiar'}
                    </button>
                  </div>
                </div>

                <div>
                  <div style={styles.smallLabel}>Enlace directo del grupo</div>
                  <div style={{ display: 'flex', gap: '0.45rem', marginTop: '0.25rem' }}>
                    <input
                      type="text"
                      readOnly
                      className="input-field"
                      value={groupUrl}
                      style={{ fontSize: '0.78rem', fontFamily: 'monospace' }}
                    />
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => copyText('url', groupUrl)}
                      style={{ padding: '0.35rem 0.65rem', fontSize: '0.78rem', flexShrink: 0 }}
                      title="Copiar enlace del grupo"
                    >
                      {copiedKey === 'url' ? <Check size={15} color="#34d399" /> : <Copy size={15} />}
                    </button>
                    <a
                      href={groupUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="btn-secondary"
                      style={{ padding: '0.35rem 0.65rem', fontSize: '0.78rem', flexShrink: 0, display: 'inline-flex', alignItems: 'center' }}
                      title="Abrir portal del grupo como alumno"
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

            {/* Nota de privacidad y salvaguardas */}
            <div style={styles.privacyBanner}>
              <ShieldCheck size={18} color="#34d399" style={{ flexShrink: 0, marginTop: '2px' }} />
              <div style={{ fontSize: '0.78rem', lineHeight: '1.45', color: '#cbd5e1' }}>
                <strong style={{ color: '#6ee7b7' }}>Privacidad blindada (RGPD / ENS):</strong> este enlace está aislado exclusivamente a <strong>{resolvedGroupName}</strong> en esta evaluación, solo muestra encuestas pendientes (sin revelar si un usuario ya votó o no figura), incluye protección antienumeración por límite de intentos y se destruye automáticamente al cerrar la convocatoria.
              </div>
            </div>
          </>
        ) : null}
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
    padding: '0.7rem 0.9rem',
    borderRadius: '10px',
    background: 'rgba(255, 255, 255, 0.03)',
    border: '1px solid rgba(255, 255, 255, 0.07)'
  },
  privacyBanner: {
    display: 'flex',
    gap: '0.65rem',
    alignItems: 'flex-start',
    padding: '0.75rem 0.9rem',
    borderRadius: '10px',
    background: 'rgba(16, 185, 129, 0.09)',
    border: '1px solid rgba(16, 185, 129, 0.28)'
  },
  warningBox: {
    display: 'flex',
    gap: '0.65rem',
    alignItems: 'flex-start',
    padding: '0.75rem 0.9rem',
    borderRadius: '10px',
    background: 'rgba(245, 158, 11, 0.1)',
    border: '1px solid rgba(245, 158, 11, 0.32)',
    color: '#fef3c7',
    fontSize: '0.8rem',
    lineHeight: '1.45'
  },
  errorBox: {
    padding: '0.85rem 1rem',
    borderRadius: '10px',
    background: 'rgba(239, 68, 68, 0.12)',
    border: '1px solid rgba(239, 68, 68, 0.35)',
    color: '#fca5a5',
    fontSize: '0.85rem'
  },
  smallLabel: {
    fontSize: '0.75rem',
    fontWeight: '700',
    color: 'var(--text-secondary)',
    textTransform: 'uppercase',
    letterSpacing: '0.04em'
  },
  codePill: {
    padding: '0.35rem 0.75rem',
    borderRadius: '8px',
    background: 'rgba(59, 130, 246, 0.15)',
    border: '1px solid rgba(59, 130, 246, 0.35)',
    color: '#93c5fd',
    fontSize: '1.05rem',
    fontWeight: '800',
    letterSpacing: '0.08em'
  }
};
