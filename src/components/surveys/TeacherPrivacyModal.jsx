import { useState } from 'react';
import {
  ShieldCheck,
  Lock,
  Cloud,
  EyeOff,
  Scale,
  ExternalLink,
  CheckCircle2,
  X,
  FileText
} from 'lucide-react';
import Modal from '../common/Modal';

export const PRIVACY_NOTICE_VERSION = '2026-12-v1';

const LEGISLATION_LINKS = [
  {
    label: 'RGPD — Reglamento (UE) 2016/679 (DOUE / BOE)',
    desc: 'Arts. 5 (minimización y plazo), 6 (base jurídica), 13 (transparencia), 17/21 (supresión y oposición) y 25 (privacidad desde el diseño y por defecto).',
    href: 'https://www.boe.es/doue/2016/119/L00001-00088.pdf'
  },
  {
    label: 'LOPDGDD — Ley Orgánica 3/2018 (BOE)',
    desc: 'Protección de Datos Personales y garantía de los derechos digitales en España.',
    href: 'https://www.boe.es/buscar/act.php?id=BOE-A-2018-16673'
  },
  {
    label: 'ENS — Esquema Nacional de Seguridad (RD 311/2022, BOE)',
    desc: 'Marco de medidas de seguridad exigibles en el ámbito del sector público.',
    href: 'https://www.boe.es/buscar/act.php?id=BOE-A-2022-7191'
  },
  {
    label: 'Agencia Española de Protección de Datos (AEPD)',
    desc: 'Guías sobre anonimización, seudonimización y protección de datos en centros educativos.',
    href: 'https://www.aepd.es/'
  },
  {
    label: 'DPD — Consejería de Educación de la Comunidad de Madrid',
    desc: 'Delegación de Protección de Datos para centros docentes públicos (protecciondatos.educacion@madrid.org).',
    href: 'https://www.educa2.madrid.org/web/dpd'
  }
];

/**
 * Botón compacto para colocar junto a las cabeceras de estadísticas e históricos.
 */
export function TeacherPrivacyButton({
  label = 'Política de privacidad y RGPD',
  compact = false,
  storageSource = null,
  style = {}
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title="Consultar cómo se protegen los datos de encuestas y el marco normativo RGPD / Comunidad de Madrid"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '5px',
          padding: compact ? '0.24rem 0.6rem' : '0.35rem 0.75rem',
          borderRadius: '8px',
          border: '1px solid rgba(16, 185, 129, 0.35)',
          background: 'rgba(16, 185, 129, 0.1)',
          color: '#6ee7b7',
          fontSize: compact ? '0.73rem' : '0.78rem',
          fontWeight: '700',
          cursor: 'pointer',
          fontFamily: 'inherit',
          whiteSpace: 'nowrap',
          ...style
        }}
      >
        <ShieldCheck size={compact ? 13 : 15} />
        {label}
      </button>

      <TeacherPrivacyModal
        isOpen={open}
        onClose={() => setOpen(false)}
        storageSource={storageSource}
      />
    </>
  );
}

/**
 * Banner informativo mostrado la primera vez que un docente o responsable entra
 * en Encuestas tras actualizar el modelo de privacidad y convergencia RGPD.
 */
export function TeacherPrivacyFirstVisitBanner({
  visible = false,
  onAcknowledge,
  acknowledging = false,
  roleContext = 'profesor',
  storageSource = null
}) {
  const [modalOpen, setModalOpen] = useState(false);

  if (!visible) return null;

  return (
    <>
      <div
        role="region"
        aria-label="Aviso de privacidad y protección de datos en Encuestas"
        style={{
          padding: '1rem 1.2rem',
          borderRadius: '14px',
          background: 'linear-gradient(135deg, rgba(16, 185, 129, 0.13), rgba(59, 130, 246, 0.1))',
          border: '1px solid rgba(16, 185, 129, 0.38)',
          marginBottom: '1rem',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.7rem'
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.75rem' }}>
          <div style={{ display: 'flex', gap: '0.7rem', alignItems: 'flex-start' }}>
            <ShieldCheck size={22} color="#34d399" style={{ flexShrink: 0, marginTop: '2px' }} />
            <div>
              <strong style={{ color: '#ecfdf5', fontSize: '0.94rem', display: 'block', marginBottom: '0.2rem' }}>
                Cómo protegemos tus datos y tu privacidad en las Encuestas de Calidad (RGPD · Comunidad de Madrid)
              </strong>
              <p style={{ fontSize: '0.82rem', color: '#cbd5e1', lineHeight: '1.5', margin: 0 }}>
                Esta herramienta tiene finalidad <strong>estrictamente pedagógica y de mejora interna</strong> (nunca sancionadora ni de rankings públicos):
              </p>
            </div>
          </div>
          {onAcknowledge && (
            <button
              type="button"
              onClick={onAcknowledge}
              disabled={acknowledging}
              title="Entendido, ocultar este aviso"
              style={{
                background: 'rgba(255,255,255,0.06)',
                border: '1px solid rgba(255,255,255,0.12)',
                borderRadius: '8px',
                color: '#cbd5e1',
                padding: '4px',
                cursor: 'pointer',
                flexShrink: 0
              }}
            >
              <X size={15} />
            </button>
          )}
        </div>

        <ul
          style={{
            margin: 0,
            paddingLeft: '1.45rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.32rem',
            fontSize: '0.8rem',
            color: '#e2e8f0',
            lineHeight: '1.45'
          }}
        >
          <li>
            <strong>Privacidad por defecto (&laquo;Solo yo&raquo;):</strong>{' '}
            {roleContext === 'management'
              ? 'las tablas nominales por profesor solo muestran a docentes en activo que hayan habilitado expresamente compartir sus medias; la Matriz del departamento muestra únicamente resultados por módulo, sin iniciales ni nombres.'
              : 'solo tú puedes ver tus valoraciones nominales y tu historial personal, salvo que decidas compartir tus medias numéricas con Jefatura o anonimizarlas al cierre.'}
          </li>
          <li>
            <strong>Comentarios abiertos 100 % privados:</strong> los textos escritos por el alumnado son accesibles técnicamente <strong>solo por el profesor evaluado</strong> (bloqueados en reglas de base de datos incluso para Jefatura y Dirección).
          </li>
          <li>
            <strong>Custodia soberana en Cloud EducaMadrid:</strong> los datos sensibles (censo hasheado de alumnado e históricos nominales docentes) se almacenan cifrados con <code>AES-256-GCM</code> en <strong>Cloud EducaMadrid</strong> (infraestructura oficial de la Consejería de Educación), sin analítica externa ni entrenamiento de IA.
          </li>
        </ul>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.55rem', alignItems: 'center', marginTop: '0.15rem' }}>
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '0.42rem 0.85rem',
              borderRadius: '8px',
              border: '1px solid rgba(96, 165, 250, 0.45)',
              background: 'rgba(59, 130, 246, 0.16)',
              color: '#bfdbfe',
              fontSize: '0.78rem',
              fontWeight: '700',
              cursor: 'pointer',
              fontFamily: 'inherit'
            }}
          >
            <FileText size={14} />
            Ver política completa y normativa legal
          </button>

          {onAcknowledge && (
            <button
              type="button"
              onClick={onAcknowledge}
              disabled={acknowledging}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '0.42rem 0.85rem',
                borderRadius: '8px',
                border: '1px solid rgba(16, 185, 129, 0.5)',
                background: 'rgba(16, 185, 129, 0.22)',
                color: '#6ee7b7',
                fontSize: '0.78rem',
                fontWeight: '700',
                cursor: 'pointer',
                fontFamily: 'inherit'
              }}
            >
              <CheckCircle2 size={14} />
              {acknowledging ? 'Guardando...' : 'Entendido, no volver a mostrar'}
            </button>
          )}
        </div>
      </div>

      <TeacherPrivacyModal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        storageSource={storageSource}
      />
    </>
  );
}

/**
 * Modal completo de Política de Privacidad y Cumplimiento Normativo para Encuestas Docentes.
 */
export function TeacherPrivacyModal({ isOpen, onClose, storageSource = null }) {
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Política de Privacidad y Marco Normativo — Encuestas de Calidad"
      maxWidth="740px"
      footer={
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%', gap: '0.75rem', flexWrap: 'wrap' }}>
          <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
            Versión informativa {PRIVACY_NOTICE_VERSION} · Art. 13 RGPD
          </span>
          <button type="button" className="btn-primary" onClick={onClose}>
            Entendido
          </button>
        </div>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', fontSize: '0.86rem', lineHeight: '1.55', color: '#e2e8f0' }}>
        <div
          style={{
            padding: '0.9rem 1rem',
            borderRadius: '12px',
            background: 'rgba(16, 185, 129, 0.1)',
            border: '1px solid rgba(16, 185, 129, 0.3)',
            display: 'flex',
            gap: '0.75rem',
            alignItems: 'flex-start'
          }}
        >
          <ShieldCheck size={22} color="#34d399" style={{ flexShrink: 0, marginTop: '2px' }} />
          <div>
            <strong style={{ color: '#6ee7b7', display: 'block', marginBottom: '0.2rem' }}>
              Finalidad exclusivamente pedagógica y de mejora continua del Departamento
            </strong>
            Las encuestas internas de calidad tienen como único fin apoyar la autoevaluación docente, mejorar la programación de los módulos y elaborar las estadísticas agregadas de la Memoria Anual del departamento. <strong>No tienen finalidad sancionadora, disciplinaria ni de clasificación pública entre compañeros</strong>, y carecen de analítica externa, cookies publicitarias o cesión a modelos de IA.
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          <div style={cardStyle}>
            <Cloud size={18} color="#38bdf8" style={{ flexShrink: 0, marginTop: '2px' }} />
            <div>
              <strong style={{ color: '#fff', display: 'block', marginBottom: '0.15rem' }}>
                1. Separación de datos y custodia cifrada en Cloud EducaMadrid
              </strong>
              Los datos sensibles —el censo hasheado de alumnado (<code>HMAC-SHA256</code>) y el archivo histórico nominal del profesorado— se almacenan cifrados en reposo (<code>AES-256-GCM</code>) en <strong>Cloud EducaMadrid</strong> (infraestructura oficial de la Consejería de Educación de la Comunidad de Madrid). El procesamiento auxiliar se ejecuta en región <strong>Madrid (<code>europe-southwest1</code>, UE)</strong> bajo el Esquema Nacional de Seguridad (ENS).
              {storageSource === 'cloud_educamadrid' && (
                <span style={{ display: 'inline-block', marginLeft: '6px', color: '#6ee7b7', fontWeight: '700' }}>
                  (Histórico activo desde Cloud EducaMadrid cifrado ✓)
                </span>
              )}
            </div>
          </div>

          <div style={cardStyle}>
            <Lock size={18} color="#a78bfa" style={{ flexShrink: 0, marginTop: '2px' }} />
            <div>
              <strong style={{ color: '#fff', display: 'block', marginBottom: '0.15rem' }}>
                2. Privacidad por defecto del profesorado y control granular (Art. 25 RGPD)
              </strong>
              Cada docente elige en todo momento quién puede ver sus resultados nominales:
              <ul style={{ margin: '0.35rem 0 0', paddingLeft: '1.15rem', display: 'flex', flexDirection: 'column', gap: '0.22rem', fontSize: '0.82rem', color: '#cbd5e1' }}>
                <li><strong>Solo yo (por defecto):</strong> autoevaluación estrictamente privada; tus encuestas solo suman a las medias agregadas de Departamento, Ciclo y Módulo.</li>
                <li><strong>Con Jefatura de Departamento / Jefatura de Estudios:</strong> autorizas expresamente la consulta de tus medias numéricas con fines de coordinación pedagógica (revocable en cualquier momento).</li>
                <li><strong>Anonimizar al cerrar (Arts. 17 y 21 RGPD):</strong> al cerrarse la encuesta se destruyen tus comentarios y cualquier vínculo nominal, conservándose únicamente el aporte numérico anónimo a las medias del departamento.</li>
                <li><strong>Comentarios abiertos:</strong> siempre <strong>100 % exclusivos del profesor evaluado</strong>; las reglas de seguridad de la base de datos bloquean su lectura incluso a Jefatura y Dirección.</li>
              </ul>
            </div>
          </div>

          <div style={cardStyle}>
            <EyeOff size={18} color="#fbbf24" style={{ flexShrink: 0, marginTop: '2px' }} />
            <div>
              <strong style={{ color: '#fff', display: 'block', marginBottom: '0.15rem' }}>
                3. Cuadros por módulo sin identidades y conservación limitada (Art. 5.1.e RGPD)
              </strong>
              La Matriz de resultados del departamento y la evolución histórica por módulo muestran únicamente indicadores por asignatura/grupo, <strong>sin siglas ni nombres de profesorado</strong>. Los registros históricos de docentes que ya causaron baja en el centro se muestran únicamente de forma anonimizada dentro de las medias agregadas de Departamento, Ciclos y Módulos. El censo de alumnado se purga al finalizar cada curso y los hashes de voto al cerrarse cada encuesta.
            </div>
          </div>

          <div style={cardStyle}>
            <Scale size={18} color="#34d399" style={{ flexShrink: 0, marginTop: '2px' }} />
            <div style={{ width: '100%' }}>
              <strong style={{ color: '#fff', display: 'block', marginBottom: '0.35rem' }}>
                4. Marco normativo oficial y ejercicio de derechos
              </strong>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                {LEGISLATION_LINKS.map((item) => (
                  <div
                    key={item.href}
                    style={{
                      padding: '0.5rem 0.65rem',
                      borderRadius: '8px',
                      background: 'rgba(15, 23, 42, 0.55)',
                      border: '1px solid rgba(255, 255, 255, 0.06)'
                    }}
                  >
                    <a
                      href={item.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{
                        color: '#93c5fd',
                        fontWeight: '700',
                        fontSize: '0.8rem',
                        textDecoration: 'none',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '5px'
                      }}
                    >
                      {item.label}
                      <ExternalLink size={12} />
                    </a>
                    <div style={{ fontSize: '0.75rem', color: '#94a3b8', marginTop: '2px' }}>
                      {item.desc}
                    </div>
                  </div>
                ))}
              </div>
              <p style={{ fontSize: '0.76rem', color: '#cbd5e1', marginTop: '0.6rem', marginBottom: 0 }}>
                El Responsable del Tratamiento en el ámbito del centro público es la <strong>Consejería de Educación de la Comunidad de Madrid / Dirección del IES</strong>. Puedes ejercer tus derechos de acceso, rectificación, supresión u oposición directamente desde el selector de privacidad de tu perfil de Encuestas o dirigiéndote a la Jefatura de Departamento, Dirección del centro o a la DPD (<a href="mailto:protecciondatos.educacion@madrid.org" style={{ color: '#6ee7b7' }}>protecciondatos.educacion@madrid.org</a>).
              </p>
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
}

const cardStyle = {
  display: 'flex',
  gap: '0.75rem',
  alignItems: 'flex-start',
  padding: '0.8rem 0.95rem',
  borderRadius: '10px',
  background: 'rgba(255, 255, 255, 0.03)',
  border: '1px solid rgba(255, 255, 255, 0.07)'
};

export default TeacherPrivacyModal;
