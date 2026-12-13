import { useState, useEffect, useCallback } from 'react';
import { KeyRound, ShieldCheck, PauseCircle, PlayCircle, Eye, EyeOff } from 'lucide-react';
import Modal from '../common/Modal';
import {
  getDepartmentPassphraseStatus,
  manageDepartmentPassphrase
} from '../../services/authService';

/**
 * Panel de gestión de la palabra de paso de alta docente del departamento.
 * Permite a Jefatura crear/modificar la palabra de paso y pausar o reactivar las altas.
 * La palabra de paso nunca se almacena en claro ni se devuelve al navegador.
 */
export default function DepartmentPassphraseCard({
  iesId,
  myDeptName
}) {
  const [status, setStatus] = useState({
    loading: false,
    configured: false,
    active: false,
    updatedAt: null,
    updatedByName: null
  });
  const [feedback, setFeedback] = useState(null);
  const [saving, setSaving] = useState(false);

  const [editModalOpen, setEditModalOpen] = useState(false);
  const [passInput, setPassInput] = useState('');
  const [passConfirm, setPassConfirm] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [modalError, setModalError] = useState(null);

  const effectiveDept = myDeptName || '';

  const loadStatus = useCallback(async () => {
    if (!iesId || !effectiveDept) return;
    setStatus((prev) => ({ ...prev, loading: true }));
    try {
      const res = await getDepartmentPassphraseStatus({
        iesId,
        departamento: effectiveDept
      });
      setStatus({
        loading: false,
        configured: Boolean(res?.configured),
        active: Boolean(res?.active),
        updatedAt: res?.updatedAt || null,
        updatedByName: res?.updatedByName || null
      });
    } catch (err) {
      console.error('Error cargando estado de palabra de paso:', err);
      setStatus((prev) => ({ ...prev, loading: false }));
    }
  }, [iesId, effectiveDept]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadStatus();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadStatus]);

  if (!iesId || !effectiveDept) return null;

  const openEditModal = () => {
    setPassInput('');
    setPassConfirm('');
    setShowPass(false);
    setModalError(null);
    setEditModalOpen(true);
  };

  const handleSavePassphrase = async (e) => {
    e.preventDefault();
    setModalError(null);
    const clean = passInput.trim();
    if (clean.length < 6) {
      setModalError('La palabra de paso debe tener al menos 6 caracteres.');
      return;
    }
    if (clean.toLowerCase() !== passConfirm.trim().toLowerCase()) {
      setModalError('Las palabras de paso no coinciden.');
      return;
    }

    setSaving(true);
    try {
      const res = await manageDepartmentPassphrase({
        iesId,
        departamento: effectiveDept,
        action: 'set',
        passphrase: clean
      });
      setStatus({
        loading: false,
        configured: Boolean(res?.configured),
        active: Boolean(res?.active),
        updatedAt: res?.updatedAt || null,
        updatedByName: res?.updatedByName || null
      });
      setEditModalOpen(false);
      setFeedback({
        type: 'success',
        text: `Palabra de paso de ${effectiveDept} guardada y activada. Ya puedes compartirla con los docentes nuevos.`
      });
      setTimeout(() => setFeedback(null), 5000);
    } catch (err) {
      setModalError(err.message || 'No se pudo guardar la palabra de paso.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async () => {
    if (!effectiveDept) return;
    setSaving(true);
    setFeedback(null);
    try {
      const res = await manageDepartmentPassphrase({
        iesId,
        departamento: effectiveDept,
        action: 'toggle',
        active: !status.active
      });
      setStatus({
        loading: false,
        configured: Boolean(res?.configured),
        active: Boolean(res?.active),
        updatedAt: res?.updatedAt || null,
        updatedByName: res?.updatedByName || null
      });
      setFeedback({
        type: 'info',
        text: res?.active
          ? `Altas docentes reactivadas para ${effectiveDept}.`
          : `Altas docentes pausadas para ${effectiveDept}. Nadie podrá registrarse con la palabra de paso hasta que las reactives.`
      });
      setTimeout(() => setFeedback(null), 5000);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err.message || 'No se pudo cambiar el estado de la palabra de paso.'
      });
    } finally {
      setSaving(false);
    }
  };

  const formattedDate = status.updatedAt
    ? new Date(status.updatedAt).toLocaleDateString('es-ES', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric'
      })
    : null;

  return (
    <>
      <div
        className="glass-panel"
        style={{
          padding: '0.9rem 1.15rem',
          marginBottom: '1rem',
          borderRadius: '14px',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.6rem',
          borderLeft: `3px solid ${
            status.active ? '#10b981' : status.configured ? '#f59e0b' : '#6366f1'
          }`
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '0.75rem'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
            <KeyRound size={18} color={status.active ? '#34d399' : '#a5b4fc'} />
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                <strong style={{ fontSize: '0.92rem' }}>Palabra de paso para alta docente</strong>
                <span className="badge" style={{ fontSize: '0.74rem' }}>
                  {effectiveDept}
                </span>

                <span
                  className="badge"
                  style={{
                    fontSize: '0.72rem',
                    background: status.active
                      ? 'rgba(16, 185, 129, 0.16)'
                      : status.configured
                      ? 'rgba(245, 158, 11, 0.16)'
                      : 'rgba(148, 163, 184, 0.14)',
                    color: status.active
                      ? '#34d399'
                      : status.configured
                      ? '#fbbf24'
                      : '#cbd5e1',
                    borderColor: status.active
                      ? 'rgba(16, 185, 129, 0.35)'
                      : status.configured
                      ? 'rgba(245, 158, 11, 0.35)'
                      : 'rgba(148, 163, 184, 0.25)'
                  }}
                >
                  {status.loading
                    ? 'Comprobando...'
                    : status.active
                    ? 'Activa'
                    : status.configured
                    ? 'Pausada'
                    : 'Sin configurar'}
                </span>
              </div>
              <p style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: '2px' }}>
                Los profesores nuevos que introduzcan esta palabra en <code>/login</code> se dan de alta directamente en <strong>{effectiveDept}</strong> (rol profesor) y bloquea al alumnado.
                {formattedDate && (
                  <>
                    {' '}· Último cambio: {formattedDate}
                    {status.updatedByName ? ` (${status.updatedByName})` : ''}
                  </>
                )}
              </p>
            </div>
          </div>

          <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn-primary"
              disabled={saving || !effectiveDept}
              onClick={openEditModal}
              style={{ padding: '0.42rem 0.85rem', fontSize: '0.8rem', gap: '6px' }}
            >
              <KeyRound size={14} />
              {status.configured ? 'Cambiar palabra' : 'Crear palabra de paso'}
            </button>

            {status.configured && (
              <button
                type="button"
                className="btn-secondary"
                disabled={saving}
                onClick={handleToggleActive}
                style={{
                  padding: '0.42rem 0.8rem',
                  fontSize: '0.8rem',
                  gap: '6px',
                  color: status.active ? '#fbbf24' : '#34d399'
                }}
              >
                {status.active ? <PauseCircle size={14} /> : <PlayCircle size={14} />}
                {status.active ? 'Pausar altas' : 'Reactivar altas'}
              </button>
            )}
          </div>
        </div>

        {feedback && (
          <div
            style={{
              padding: '0.55rem 0.8rem',
              borderRadius: '8px',
              fontSize: '0.8rem',
              background:
                feedback.type === 'error'
                  ? 'rgba(239, 68, 68, 0.12)'
                  : feedback.type === 'success'
                  ? 'rgba(16, 185, 129, 0.12)'
                  : 'rgba(99, 102, 241, 0.12)',
              border: `1px solid ${
                feedback.type === 'error'
                  ? 'rgba(239, 68, 68, 0.35)'
                  : feedback.type === 'success'
                  ? 'rgba(16, 185, 129, 0.35)'
                  : 'rgba(99, 102, 241, 0.35)'
              }`,
              color:
                feedback.type === 'error'
                  ? '#fca5a5'
                  : feedback.type === 'success'
                  ? '#6ee7b7'
                  : '#c7d2fe'
            }}
          >
            {feedback.text}
          </div>
        )}
      </div>

      <Modal
        isOpen={editModalOpen}
        onClose={() => !saving && setEditModalOpen(false)}
        title={
          status.configured
            ? `Cambiar palabra de paso · ${effectiveDept}`
            : `Crear palabra de paso · ${effectiveDept}`
        }
        maxWidth="480px"
      >
        <form onSubmit={handleSavePassphrase} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <div
            style={{
              display: 'flex',
              gap: '0.65rem',
              padding: '0.75rem 0.9rem',
              borderRadius: '10px',
              background: 'rgba(99, 102, 241, 0.1)',
              border: '1px solid rgba(99, 102, 241, 0.28)',
              fontSize: '0.8rem',
              color: '#cbd5e1',
              lineHeight: '1.45'
            }}
          >
            <ShieldCheck size={18} color="#a5b4fc" style={{ flexShrink: 0, marginTop: '2px' }} />
            <div>
              Se guarda cifrada/hasheada en servidor (<strong>HMAC-SHA256</strong>) y nunca vuelve a mostrarse en claro. No distingue mayúsculas ni minúsculas. Solo concede el rol <strong>profesor</strong>.
            </div>
          </div>

          {modalError && (
            <div
              style={{
                padding: '0.65rem 0.85rem',
                borderRadius: '8px',
                background: 'rgba(239, 68, 68, 0.12)',
                border: '1px solid rgba(239, 68, 68, 0.38)',
                color: '#fca5a5',
                fontSize: '0.82rem'
              }}
            >
              {modalError}
            </div>
          )}

          <div>
            <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: '600', marginBottom: '0.35rem' }}>
              Nueva palabra de paso (mín. 6 caracteres)
            </label>
            <div style={{ position: 'relative' }}>
              <input
                type={showPass ? 'text' : 'password'}
                className="input-field"
                placeholder="Ej: informatica26"
                value={passInput}
                onChange={(e) => setPassInput(e.target.value)}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                required
                autoFocus
                style={{ paddingRight: '2.5rem' }}
              />
              <button
                type="button"
                onClick={() => setShowPass((v) => !v)}
                title={showPass ? 'Ocultar' : 'Mostrar'}
                style={{
                  position: 'absolute',
                  right: '8px',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  background: 'none',
                  border: 'none',
                  color: 'var(--text-secondary)',
                  cursor: 'pointer',
                  padding: '4px'
                }}
              >
                {showPass ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: '600', marginBottom: '0.35rem' }}>
              Confirmar palabra de paso
            </label>
            <input
              type={showPass ? 'text' : 'password'}
              className="input-field"
              placeholder="Repite la palabra de paso"
              value={passConfirm}
              onChange={(e) => setPassConfirm(e.target.value)}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              required
            />
          </div>

          <div
            style={{
              display: 'flex',
              justifyContent: 'flex-end',
              alignItems: 'center',
              gap: '0.65rem',
              marginTop: '0.35rem',
              paddingTop: '0.75rem',
              borderTop: '1px solid rgba(255,255,255,0.08)'
            }}
          >
            <button
              type="button"
              className="btn-secondary"
              disabled={saving}
              onClick={() => setEditModalOpen(false)}
            >
              Cancelar
            </button>
            <button type="submit" className="btn-primary" disabled={saving}>
              {saving ? 'Guardando...' : 'Guardar y activar'}
            </button>
          </div>
        </form>
      </Modal>
    </>
  );
}
