import Modal from '../common/Modal';
import { formatScore, getScoreHeatmapStyle } from '../../utils/surveyMetrics';

const LEVEL_COLORS = {
  1: { bar: '#ef4444', bg: 'rgba(239, 68, 68, 0.14)', text: '#fca5a5' },
  2: { bar: '#f97316', bg: 'rgba(249, 115, 22, 0.14)', text: '#fdba74' },
  3: { bar: '#f59e0b', bg: 'rgba(245, 158, 11, 0.14)', text: '#fcd34d' },
  4: { bar: '#60a5fa', bg: 'rgba(96, 165, 250, 0.14)', text: '#93c5fd' },
  5: { bar: '#34d399', bg: 'rgba(52, 211, 153, 0.14)', text: '#6ee7b7' },
  6: { bar: '#10b981', bg: 'rgba(16, 185, 129, 0.18)', text: '#34d399' }
};

const getLevelStyle = (level) =>
  LEVEL_COLORS[level] || { bar: '#818cf8', bg: 'rgba(129, 140, 248, 0.14)', text: '#c7d2fe' };

/**
 * Modal con gráfico de barras verticales que muestra la distribución exacta
 * de calificaciones (escala 1-6) que produjeron la nota de un ítem concreto.
 */
export default function ItemDistributionModal({
  isOpen,
  onClose,
  question,
  score,
  distribution,
  scaleMin = 1,
  scaleMax = 6,
  contextTitle = '',
  profesorNombre = ''
}) {
  const levels = [];
  for (let lv = scaleMin; lv <= scaleMax; lv++) {
    levels.push(lv);
  }

  const counts = levels.map((lv) => Number(distribution?.[lv] || 0));
  const totalVotes = counts.reduce((acc, c) => acc + c, 0);
  const maxCount = Math.max(1, ...counts);
  const rawAverage =
    totalVotes > 0
      ? levels.reduce((acc, lv, idx) => acc + lv * counts[idx], 0) / totalVotes
      : null;

  const heat = getScoreHeatmapStyle(score);
  const modalTitle = question?.shortLabel
    ? `Distribución de votos · ${question.shortLabel}`
    : 'Distribución de votos';

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={modalTitle} maxWidth="540px">
      <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
        {/* Contexto y enunciado completo del ítem */}
        <div
          style={{
            padding: '0.75rem 0.9rem',
            borderRadius: '10px',
            background: 'rgba(255,255,255,0.03)',
            border: '1px solid rgba(255,255,255,0.08)'
          }}
        >
          {(contextTitle || profesorNombre) && (
            <div style={{ fontSize: '0.78rem', color: '#a5b4fc', fontWeight: '700', marginBottom: '0.25rem' }}>
              {contextTitle}
              {profesorNombre ? ` · ${profesorNombre}` : ''}
            </div>
          )}
          <div style={{ fontSize: '0.86rem', color: 'var(--text-primary)', lineHeight: '1.4' }}>
            {question?.label || question?.shortLabel || 'Ítem de la encuesta'}
          </div>
        </div>

        {/* Indicadores resumen */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
            gap: '0.6rem'
          }}
        >
          <div
            style={{
              padding: '0.6rem 0.75rem',
              borderRadius: '10px',
              background: 'rgba(255,255,255,0.03)',
              border: '1px solid rgba(255,255,255,0.07)',
              textAlign: 'center'
            }}
          >
            <div style={{ fontSize: '0.68rem', textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--text-secondary)', fontWeight: '700' }}>
              Nota (0–10)
            </div>
            <div
              style={{
                display: 'inline-block',
                marginTop: '0.25rem',
                padding: '0.18rem 0.55rem',
                borderRadius: '7px',
                fontSize: '1.05rem',
                fontWeight: '900',
                background: heat.background,
                color: heat.color
              }}
            >
              {formatScore(score, 2)}
            </div>
          </div>

          <div
            style={{
              padding: '0.6rem 0.75rem',
              borderRadius: '10px',
              background: 'rgba(255,255,255,0.03)',
              border: '1px solid rgba(255,255,255,0.07)',
              textAlign: 'center'
            }}
          >
            <div style={{ fontSize: '0.68rem', textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--text-secondary)', fontWeight: '700' }}>
              Media escala {scaleMin}–{scaleMax}
            </div>
            <div style={{ marginTop: '0.28rem', fontSize: '1.05rem', fontWeight: '800', color: '#e2e8f0' }}>
              {rawAverage !== null ? rawAverage.toFixed(2).replace('.', ',') : '-'}
            </div>
          </div>

          <div
            style={{
              padding: '0.6rem 0.75rem',
              borderRadius: '10px',
              background: 'rgba(255,255,255,0.03)',
              border: '1px solid rgba(255,255,255,0.07)',
              textAlign: 'center'
            }}
          >
            <div style={{ fontSize: '0.68rem', textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--text-secondary)', fontWeight: '700' }}>
              Votos
            </div>
            <div style={{ marginTop: '0.28rem', fontSize: '1.05rem', fontWeight: '800', color: '#34d399' }}>
              {totalVotes}
            </div>
          </div>
        </div>

        {/* Gráfico de barras verticales */}
        {totalVotes === 0 ? (
          <div
            style={{
              padding: '1.5rem',
              borderRadius: '12px',
              textAlign: 'center',
              color: 'var(--text-secondary)',
              background: 'rgba(255,255,255,0.02)',
              border: '1px solid rgba(255,255,255,0.06)'
            }}
          >
            No hay votos registrados para este ítem.
          </div>
        ) : (
          <div
            style={{
              padding: '1rem 0.85rem 0.85rem',
              borderRadius: '12px',
              background: 'rgba(15, 23, 42, 0.55)',
              border: '1px solid rgba(255,255,255,0.08)'
            }}
          >
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: `repeat(${levels.length}, minmax(0, 1fr))`,
                gap: '0.6rem',
                alignItems: 'end'
              }}
            >
              {levels.map((lv, idx) => {
                const count = counts[idx];
                const pct = totalVotes > 0 ? Math.round((count / totalVotes) * 100) : 0;
                const heightPct = count > 0 ? `${Math.max(8, Math.round((count / maxCount) * 100))}%` : '2px';
                const lvStyle = getLevelStyle(lv);
                const eqTen = scaleMax > scaleMin
                  ? (((lv - scaleMin) / (scaleMax - scaleMin)) * 10).toFixed(1).replace('.', ',')
                  : '10,0';

                return (
                  <div
                    key={lv}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: '0.4rem'
                    }}
                    title={`Calificación ${lv} (${eqTen} sobre 10): ${count} ${count === 1 ? 'voto' : 'votos'} (${pct}%)`}
                  >
                    <div style={{ textAlign: 'center', minHeight: '30px', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end' }}>
                      <span style={{ fontSize: '0.9rem', fontWeight: '800', color: count > 0 ? lvStyle.text : 'rgba(148, 163, 184, 0.45)', lineHeight: 1.1 }}>
                        {count}
                      </span>
                      <span style={{ fontSize: '0.68rem', color: 'var(--text-secondary)', lineHeight: 1.15 }}>
                        {pct}%
                      </span>
                    </div>

                    <div
                      style={{
                        width: '100%',
                        height: '160px',
                        display: 'flex',
                        alignItems: 'flex-end',
                        justifyContent: 'center',
                        paddingBottom: '2px',
                        borderBottom: '1px solid rgba(255,255,255,0.12)'
                      }}
                    >
                      <div
                        style={{
                          width: '100%',
                          maxWidth: '46px',
                          height: heightPct,
                          borderRadius: '8px 8px 3px 3px',
                          background: count > 0
                            ? `linear-gradient(180deg, ${lvStyle.bar} 0%, ${lvStyle.bar}cc 100%)`
                            : 'rgba(148, 163, 184, 0.18)',
                          boxShadow: count > 0 ? `0 4px 12px ${lvStyle.bar}33` : 'none',
                          transition: 'height 0.25s ease'
                        }}
                      />
                    </div>

                    <div style={{ textAlign: 'center', lineHeight: 1.2 }}>
                      <div
                        style={{
                          display: 'inline-block',
                          minWidth: '24px',
                          padding: '2px 7px',
                          borderRadius: '6px',
                          fontSize: '0.84rem',
                          fontWeight: '800',
                          background: count > 0 ? lvStyle.bg : 'rgba(255,255,255,0.04)',
                          color: count > 0 ? lvStyle.text : '#94a3b8'
                        }}
                      >
                        {lv}
                      </div>
                      <div style={{ fontSize: '0.65rem', color: 'var(--text-secondary)', marginTop: '3px' }}>
                        {eqTen}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
