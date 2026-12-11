import { useState } from 'react';
import { ShieldCheck, Lock, Server, Trash2, KeyRound, Info } from 'lucide-react';
import Modal from '../common/Modal';

/**
 * Pie de página discreto + modal informativo con la garantía criptográfica
 * de anonimato y no-permanencia de datos personales (Art. 13 RGPD / AEPD / ENS).
 */
export function PrivacyCryptoFooter({ compact = false, style = {} }) {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <>
      <footer
        style={{
          marginTop: compact ? '1rem' : '2rem',
          paddingTop: compact ? '0.75rem' : '1rem',
          borderTop: '1px solid rgba(255, 255, 255, 0.08)',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '0.5rem 0.85rem',
          fontSize: '0.76rem',
          color: 'var(--text-secondary)',
          textAlign: 'center',
          ...style
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
          <ShieldCheck size={14} color="#34d399" />
          Anonimato garantizado criptográficamente (HMAC-SHA256) · Tu correo nunca se almacena en la base de datos.
        </span>
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          style={{
            background: 'none',
            border: 'none',
            padding: 0,
            color: '#6ee7b7',
            fontWeight: '700',
            fontSize: '0.76rem',
            cursor: 'pointer',
            textDecoration: 'underline',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '4px'
          }}
        >
          <Info size={13} />
          Más info
        </button>
      </footer>

      <PrivacyCryptoModal isOpen={isOpen} onClose={() => setIsOpen(false)} />
    </>
  );
}

export function PrivacyCryptoModal({ isOpen, onClose }) {
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Garantía Criptográfica de Anonimato y Privacidad"
      maxWidth="660px"
      footer={
        <div style={{ display: 'flex', justifyContent: 'flex-end', width: '100%' }}>
          <button type="button" className="btn-primary" onClick={onClose}>
            Entendido
          </button>
        </div>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', fontSize: '0.88rem', lineHeight: '1.55', color: '#e2e8f0' }}>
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
              Ningún correo ni dato personal se guarda en la base de datos
            </strong>
            Tu dirección <code>@educa.madrid.org</code> se utiliza <strong>únicamente como comprobación en memoria</strong> para verificar que perteneces al grupo y evitar votos duplicados. Jamás se persiste en disco ni en registros (logs).
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.8rem' }}>
          <div style={itemCardStyle}>
            <KeyRound size={18} color="#60a5fa" style={{ flexShrink: 0, marginTop: '2px' }} />
            <div>
              <strong style={{ color: '#fff', display: 'block' }}>
                1. Doble sal encadenada (HMAC-SHA256) y censo cifrado en Cloud EducaMadrid
              </strong>
              El censo anual de pertenencia a grupo/módulo nunca almacena correos ni nombres: solo guarda resúmenes irreversibles <code>HMAC-SHA256(salGrupo, correo)</code> cifrados con <code>AES-256-GCM</code> dentro de <strong>Cloud EducaMadrid</strong> (infraestructura de la Comunidad de Madrid) y se purga al finalizar el curso académico. Al abrir cada encuesta, el servidor encadena una segunda clave efímera aleatoria de 256 bits (<code>salInstancia</code>) exclusiva de ese módulo y evaluación.
            </div>
          </div>

          <div style={itemCardStyle}>
            <Lock size={18} color="#a78bfa" style={{ flexShrink: 0, marginTop: '2px' }} />
            <div>
              <strong style={{ color: '#fff', display: 'block' }}>
                2. Disociación absoluta de tus respuestas y comentarios
              </strong>
              Cuando envías la encuesta, el servidor comprueba tu hash en la lista blanca y lo marca como utilizado, pero guarda tus valoraciones numéricas y tus comentarios abiertos en colecciones independientes con identificadores aleatorios, <strong>sin ningún enlace al hash, al correo ni a la hora exacta de envío</strong> (solo se conserva el día). Ni el profesorado ni los administradores pueden saber qué ha respondido cada alumno.
            </div>
          </div>

          <div style={itemCardStyle}>
            <Trash2 size={18} color="#fbbf24" style={{ flexShrink: 0, marginTop: '2px' }} />
            <div>
              <strong style={{ color: '#fff', display: 'block' }}>
                3. Destrucción al cerrar la encuesta y purga anual del censo
              </strong>
              En cuanto se cierra la encuesta (o al expirar el plazo automático), el servidor <strong>elimina definitivamente la sal de campaña y todos los hashes de participación</strong>, haciendo imposible saber quién votó. El censo anual seudonimizado en Cloud EducaMadrid se elimina por completo al cierre del curso académico (Art. 5.1.e RGPD).
            </div>
          </div>

          <div style={itemCardStyle}>
            <Server size={18} color="#34d399" style={{ flexShrink: 0, marginTop: '2px' }} />
            <div>
              <strong style={{ color: '#fff', display: 'block' }}>
                4. Tratamiento en la Unión Europea y marco normativo (Art. 13 RGPD)
              </strong>
              Todo el procesamiento criptográfico en memoria se realiza en servidores situados en <strong>Madrid (región <code>europe-southwest1</code>, UE)</strong> bajo el Esquema Nacional de Seguridad (ENS), el RGPD (UE 2016/679), la LOPDGDD (LO 3/2018) y las directrices de la Delegada de Protección de Datos de la Consejería de Educación de la Comunidad de Madrid. La finalidad exclusiva es la evaluación anónima de la calidad docente del centro.
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
}

const itemCardStyle = {
  display: 'flex',
  gap: '0.75rem',
  alignItems: 'flex-start',
  padding: '0.8rem 0.95rem',
  borderRadius: '10px',
  background: 'rgba(255, 255, 255, 0.03)',
  border: '1px solid rgba(255, 255, 255, 0.07)'
};

export default PrivacyCryptoModal;
