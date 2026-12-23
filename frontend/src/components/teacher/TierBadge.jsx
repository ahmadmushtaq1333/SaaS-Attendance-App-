import { AlertOctagon, AlertTriangle, CheckCircle2, ShieldAlert, ShieldCheck } from "lucide-react";
import { getTierForPercentage, RISK_TIERS } from "../../constants/riskTiers";

const TIER_ICONS = {
  CRITICAL: AlertOctagon,
  SEVERE: ShieldAlert,
  WARNING: AlertTriangle,
  CLEARED: ShieldCheck,
  SAFE: CheckCircle2,
};

export default function TierBadge({ tierKey, percentage, isCleared = false, compact = false }) {
  const cfg = isCleared
    ? RISK_TIERS.CLEARED
    : tierKey
    ? RISK_TIERS[tierKey] || RISK_TIERS.SAFE
    : getTierForPercentage(percentage);
  const Icon = TIER_ICONS[cfg.key] || CheckCircle2;

  return (
    <span
      className="badge"
      style={{
        background: cfg.bg,
        color: cfg.color,
        border: `1px solid ${cfg.border}`,
        display: "inline-flex",
        alignItems: "center",
        gap: 5,
        fontSize: compact ? 11 : 12,
        padding: compact ? "2px 8px" : "4px 10px",
        fontWeight: 600,
        whiteSpace: "nowrap",
      }}
    >
      <Icon size={compact ? 11 : 13} aria-hidden="true" />
      {compact ? cfg.shortLabel : cfg.label}
    </span>
  );
}
