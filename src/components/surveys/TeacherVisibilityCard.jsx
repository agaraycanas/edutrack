import { useState } from 'react';
import { Lock, Users, Building2, EyeOff, ShieldCheck, AlertTriangle, ChevronDown, ChevronUp } from 'lucide-react';
import Modal from '../common/Modal';
import { TeacherPrivacyButton } from './TeacherPrivacyModal';

const VISIBILITY_OPTIONS = [
  {
    id: 'private',
    label: 'Solo yo',
    shortBadge: 'Solo yo (Privado)',
    description:
      'Autoevaluación estrictamente privada. Solo tú ves tus notas y tu historial; tus respuestas aportan a las medias agregadas sin mostrar tu nombre.',
    icon: Lock,
    accent: '#34d399',
    recommended: true
  },
  {
    id: 'dept',
    label: 'Con Jefatura de Departamento',
    shortBadge: 'Compartido con Jefatura Dpto.',
    description:
      'Tu Jefe/a de Departamento puede ver tus medias numéricas para coordinación y memoria anual. Tus comentarios abiertos siguen siendo solo tuyos.',
    icon: Users,
    accent: '#60a5fa'
  },
  {
    id: 'studies',
    label: 'Con Jefatura de Dpto. y Estudios',
    shortBadge: 'Compartido con Dpto. y Estudios',
    description:
      'Visible en medias numéricas para Jefatura de Departamento y Jefatura de Estudios / Dirección. Comentarios abiertos siempre privados.',
    icon: Building2,
    accent: '#a78bfa'
  },
  {
    id: 'anon_close',
    label: 'Anonimizar al cerrar (solo agregados)',
    shortBadge: 'Anonimizar al cerrar',
    description:
      'Máxima privacidad (irreversible): al cerrarse cada encuesta se borran tus comentarios y todo vínculo con tu identidad, conservando solo el dato anónimo en las medias del grupo/módulo/dpto.',
    icon: EyeOff,
    accent: '#fbbf24',
    irreversible: true
  }
];

export default function TeacherVisibilityCard({
  visibilityLevel = 'private',
  saving = false,
  storageSource = null,
  onChangeVisibility
}) {
  const [expanded, setExpanded] = useState(false);
  const [confirmAnonModal, setConfirmAnonModal] = useState({
    isOpen: false,
    anonymizeClosedNow: false
  });

  const currentOpt =
    VISIBILITY_OPTIONS.find((o) => o.id === visibilityLevel) || VISIBILITY_OPTIONS[0];
  const CurrentIcon = currentOpt.icon;

  const handleSelectOption = (optId) => {
    if (saving || optId === visibilityLevel) return;
    if (optId === 'anon_close') {
      setConfirmAnonModal({ isOpen: true, anonymizeClosedNow: false });
      return;
    }
    onChangeVisibility?.({ visibilityLevel: optId, anonymizeClosedNow: false });
  };

  const handleConfirmAnon = async () => {
    const anonNow = confirmAnonModal.anonymizeClosedNow;
    setConfirmAnonModal({ isOpen: false, anonymizeClosedNow: false });
    await onChangeVisibility?.({
      visibilityLevel: 'anon_close',
      anonymizeClosedNow: anonNow
    });
  };

  return (
    <>
      <div
        className="glass-panel"
        style={{
          padding: '0.85rem 1.1rem',
          borderRadius: '14px',
          border: `1px solid ${currentOpt.accent}44`,
          background: 'rgba(15, 23, 42, 0.55)',
          marginBottom: '1rem'
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '0.65rem'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                fontSize: '0.82rem',
                fontWeight: '700',
                color: '#e2e8f0'
              }}
            >
              <ShieldCheck size={16} color={currentOpt.accent} />
              ¿Con quién comparto esta información?
            </span>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '0.22rem 0.62rem',
                borderRadius: '999px',
                fontSize: '0.75rem',
                fontWeight: '800',
                background: `${currentOpt.accent}20`,
                border: `1px solid ${currentOpt.accent}55`,
                color: currentOpt.accent
              }}
            >
              <CurrentIcon size={12} />
              {currentOpt.shortBadge}
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            <TeacherPrivacyButton compact storageSource={storageSource} />
            <button
              type="button"
              onClick={() => setExpanded((e) => !e)}
              disabled={saving}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '0.26rem 0.68rem',
                borderRadius: '8px',
                border: '1px solid var(--border-color)',
                background: 'rgba(255, 255, 255, 0.04)',
                color: '#e2e8f0',
                fontSize: '0.75rem',
                fontWeight: '700',
                cursor: 'pointer',
                fontFamily: 'inherit'
              }}
            >
              {saving ? 'Guardando...' : expanded ? 'Ocultar opciones' : 'Cambiar visibilidad'}
              {expanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            </button>
          </div>
        </div>

        {expanded && (
          <div style={{ marginTop: '0.85rem', paddingTop: '0.85rem', borderTop: '1px solid rgba(255,255,255,0.08)' }}>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                gap: '0.6rem'
              }}
            >
              {VISIBILITY_OPTIONS.map((opt) => {
                const Icon = opt.icon;
                const active = opt.id === visibilityLevel;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={saving}
                    onClick={() => handleSelectOption(opt.id)}
                    style={{
                      textAlign: 'left',
                      padding: '0.75rem 0.85rem',
                      borderRadius: '11px',
                      cursor: saving ? 'wait' : 'pointer',
                      fontFamily: 'inherit',
                      border: `1.5px solid ${active ? opt.accent : 'rgba(255,255,255,0.09)'}`,
                      background: active ? `${opt.accent}18` : 'rgba(255,255,255,0.02)',
                      color: '#e2e8f0',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '0.35rem',
                      transition: 'all 0.15s ease'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.4rem' }}>
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                          fontWeight: '800',
                          fontSize: '0.8rem',
                          color: active ? opt.accent : '#fff'
                        }}
                      >
                        <Icon size={14} />
                        {opt.label}
                      </span>
                      {opt.recommended && (
                        <span
                          style={{
                            fontSize: '0.65rem',
                            fontWeight: '700',
                            padding: '1px 6px',
                            borderRadius: '999px',
                            background: 'rgba(16, 185, 129, 0.2)',
                            color: '#6ee7b7'
                          }}
                        >
                          Por defecto
                        </span>
                      )}
                    </div>
                    <span style={{ fontSize: '0.74rem', color: '#94a3b8', lineHeight: '1.42' }}>
                      {opt.description}
                    </span>
                  </button>
                );
              })}
            </div>
            <p style={{ fontSize: '0.73rem', color: 'var(--text-secondary)', marginTop: '0.65rem', marginBottom: 0 }}>
              Los niveles <strong>Solo yo</strong>, <strong>Jefatura de Departamento</strong> y <strong>Jefatura de Estudios</strong> son 100 % reversibles en cualquier momento sin pérdida de datos. En todos los casos, los <strong>comentarios abiertos del alumnado</strong> son estrictamente privados solo para ti.
            </p>
          </div>
        )}
      </div>

      <Modal
        isOpen={confirmAnonModal.isOpen}
        onClose={() => setConfirmAnonModal({ isOpen: false, anonymizeClosedNow: false })}
        title="Confirmar anonimización al cierre (irreversible)"
        maxWidth="540px"
        footer={
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem', width: '100%' }}>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setConfirmAnonModal({ isOpen: false, anonymizeClosedNow: false })}
            >
              Cancelar
            </button>
            <button
              type="button"
              className="btn-primary"
              style={{ background: '#d97706', borderColor: '#f59e0b' }}
              onClick={handleConfirmAnon}
            >
              Activar anonimización al cierre
            </button>
          </div>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem', fontSize: '0.86rem', color: '#e2e8f0', lineHeight: '1.5' }}>
          <div
            style={{
              display: 'flex',
              gap: '0.65rem',
              alignItems: 'flex-start',
              padding: '0.8rem 0.9rem',
              borderRadius: '10px',
              background: 'rgba(245, 158, 11, 0.12)',
              border: '1px solid rgba(245, 158, 11, 0.38)',
              color: '#fde68a'
            }}
          >
            <AlertTriangle size={20} style={{ flexShrink: 0, marginTop: '2px' }} />
            <div>
              <strong>Esta acción elimina de forma irreversible tu vínculo nominal al cerrarse cada encuesta.</strong>
              <div style={{ fontSize: '0.8rem', color: '#fef3c7', marginTop: '0.2rem' }}>
                Tus respuestas seguirán aportando de forma anónima a la media global del módulo, ciclo y departamento, pero se borrarán tus comentarios abiertos y ni tú ni nadie podrá consultar ya tu ficha nominal de esas encuestas cerradas.
              </div>
            </div>
          </div>

          <p style={{ margin: 0, fontSize: '0.82rem', color: '#cbd5e1' }}>
            Si solo quieres impedir que Jefatura vea tus notas pero poder consultar tu propio historial y comentarios privados, te recomendamos elegir <strong>«Solo yo»</strong>.
          </p>

          <label
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: '0.55rem',
              padding: '0.7rem 0.85rem',
              borderRadius: '9px',
              background: 'rgba(255,255,255,0.03)',
              border: '1px solid rgba(255,255,255,0.09)',
              cursor: 'pointer',
              fontSize: '0.8rem'
            }}
          >
            <input
              type="checkbox"
              checked={confirmAnonModal.anonymizeClosedNow}
              onChange={(e) =>
                setConfirmAnonModal((p) => ({ ...p, anonymizeClosedNow: e.target.checked }))
              }
              style={{ marginTop: '3px', width: 'auto' }}
            />
            <span>
              Anonimizar <strong>también ahora</strong> mis encuestas ya cerradas de este curso académico (irreversible).
            </span>
          </label>
        </div>
      </Modal>
    </>
  );
}
