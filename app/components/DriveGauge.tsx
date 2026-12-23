import { formatPercent } from '../lib/format';

const TICKS = Array.from({ length: 72 }, (_, index) => {
  const angle = ((index * 5 - 90) * Math.PI) / 180;
  const inner = 118;
  const outer = 124;
  return {
    x1: 130 + Math.cos(angle) * inner,
    y1: 130 + Math.sin(angle) * inner,
    x2: 130 + Math.cos(angle) * outer,
    y2: 130 + Math.sin(angle) * outer,
  };
});

export function DriveGauge({ percent }: { percent: number }) {
  const clamped = Math.max(0, Math.min(100, percent));

  return (
    <div
      className="drive-gauge"
      role="img"
      aria-label={`C 盘已使用 ${formatPercent(clamped)}`}
    >
      <svg viewBox="0 0 260 260" aria-hidden="true">
        <defs>
          <linearGradient id="gauge-stroke" x1="20" y1="10" x2="240" y2="250" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#e9fff5" />
            <stop offset="0.55" stopColor="#83e7bd" />
            <stop offset="1" stopColor="#2ab984" />
          </linearGradient>
          <linearGradient id="gauge-inner" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#ffffff" stopOpacity="0.08" />
            <stop offset="1" stopColor="#ffffff" stopOpacity="0.01" />
          </linearGradient>
        </defs>

        <circle cx="130" cy="130" r="112" fill="url(#gauge-inner)" />
        {TICKS.map((tick, index) => (
          <line
            key={index}
            x1={tick.x1}
            y1={tick.y1}
            x2={tick.x2}
            y2={tick.y2}
            stroke="#d7f8e7"
            strokeOpacity="0.24"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        ))}
        <circle
          cx="130"
          cy="130"
          r="88"
          fill="none"
          stroke="#d7f8e7"
          strokeOpacity="0.10"
          strokeWidth="16"
        />
        <circle
          cx="130"
          cy="130"
          r="88"
          fill="none"
          stroke="url(#gauge-stroke)"
          strokeWidth="16"
          strokeLinecap="round"
          pathLength="100"
          strokeDasharray={`${clamped} 100`}
          transform="rotate(-90 130 130)"
        />
      </svg>
      <div className="drive-gauge-center">
        <span className="drive-gauge-drive">C:</span>
        <strong>{Math.round(clamped)}<small>%</small></strong>
        <span className="drive-gauge-caption">已使用</span>
      </div>
    </div>
  );
}
