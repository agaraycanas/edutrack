import { SlidersHorizontal } from 'lucide-react';

const TOGGLE_ITEMS = [
  {
    key: 'adjustParticipation',
    label: 'Part.',
    activeBg: 'rgba(16, 185, 129, 0.18)',
    activeBorder: 'rgba(16, 185, 129, 0.5)',
    activeColor: '#6ee7b7',
    tooltip:
      'Ajuste por participación (Media Bayesiana hacia 5,0): atenúa muestras con pocos votos usando m = máx(3, 25% del grupo). Los módulos con 0 votos permanecen en "-".'
  },
  {
    key: 'weightItems',
    label: 'Pond.',
    activeBg: 'rgba(99, 102, 241, 0.22)',
    activeBorder: 'rgba(129, 140, 248, 0.55)',
    activeColor: '#c7d2fe',
    tooltip:
      'Ponderación de ítems (pesos 1, 2 o 3 de la plantilla): importancia baja (×1), normal (×2) o alta (×3) al calcular NOTA y Nota PR.'
  },
  {
    key: 'weightCampaigns',
    label: 'Camp.',
    activeBg: 'rgba(245, 158, 11, 0.18)',
    activeBorder: 'rgba(245, 158, 11, 0.5)',
    activeColor: '#fde68a',
    tooltip:
      'Ponderación por convocatoria en la media FINAL (1ª: ×1, 2ª: ×2, 3ª: ×3…): da más peso a las evaluaciones más recientes.'
  }
];

/**
 * Barra compacta de conmutadores estadísticos independientes para las vistas de encuestas.
 */
export default function SurveyAdjustmentsBar({
  adjustments,
  onChange,
  campaignsCount = 1,
  disabledKeys = []
}) {
  const toggleKey = (key) => {
    if (disabledKeys.includes(key)) return;
    onChange((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '0.4rem',
        flexWrap: 'wrap',
        padding: '0.28rem 0.45rem',
        borderRadius: '10px',
        background: 'rgba(255, 255, 255, 0.03)',
        border: '1px solid var(--border-color)'
      }}
    >
      <span
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '4px',
          fontSize: '0.7rem',
          fontWeight: '700',
          color: 'var(--text-secondary)',
          marginRight: '0.1rem'
        }}
        title="Ajustes estadísticos aplicables en tiempo real sobre la visualización de notas"
      >
        <SlidersHorizontal size={12} />
        Sesgos:
      </span>

      {TOGGLE_ITEMS.map((item) => {
        const isDisabled = disabledKeys.includes(item.key);
        const checked = isDisabled ? false : !!adjustments?.[item.key];
        const isCampaignItem = item.key === 'weightCampaigns';
        const disabledHint = isDisabled
          ? ' (no aplicable en Histórico: se usan medias anuales con peso estándar)'
          : '';
        const singleCampaignHint =
          !isDisabled && isCampaignItem && campaignsCount <= 1
            ? ' (activo cuando haya 2 o más convocatorias)'
            : '';

        return (
          <label
            key={item.key}
            title={`${item.tooltip}${disabledHint || singleCampaignHint}`}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              padding: '0.24rem 0.52rem',
              borderRadius: '7px',
              fontSize: '0.74rem',
              fontWeight: checked ? '700' : '600',
              cursor: isDisabled ? 'not-allowed' : 'pointer',
              userSelect: 'none',
              background: checked ? item.activeBg : 'rgba(255, 255, 255, 0.02)',
              border: `1px solid ${checked ? item.activeBorder : 'rgba(255, 255, 255, 0.08)'}`,
              color: checked ? item.activeColor : 'var(--text-secondary)',
              opacity: isDisabled ? 0.42 : isCampaignItem && campaignsCount <= 1 && !checked ? 0.65 : 1,
              transition: 'all 0.15s ease'
            }}
          >
            <input
              type="checkbox"
              checked={checked}
              disabled={isDisabled}
              onChange={() => toggleKey(item.key)}
              style={{
                margin: 0,
                width: '13px',
                height: '13px',
                accentColor: item.activeColor,
                cursor: isDisabled ? 'not-allowed' : 'pointer'
              }}
            />
            <span>{item.label}</span>
          </label>
        );
      })}
    </div>
  );
}
