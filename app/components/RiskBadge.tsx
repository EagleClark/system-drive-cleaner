import { RISK_META } from '../lib/rules';
import type { RiskLevel } from '../lib/types';

export function RiskBadge({
  risk,
  compact = false,
}: {
  risk: RiskLevel;
  compact?: boolean;
}) {
  const meta = RISK_META[risk];

  return (
    <span className={`risk-pill risk-pill-${risk}`} title={meta.description}>
      <span className="risk-pill-dot" />
      {compact ? meta.shortLabel : meta.label}
    </span>
  );
}
