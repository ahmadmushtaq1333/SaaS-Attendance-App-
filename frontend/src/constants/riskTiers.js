export const ATTENDANCE_THRESHOLD = 75;

/**
 * Single source of truth for attendance risk tiers across Overview, Live, Alerts,
 * Reports, Student 360 Drawer, and Exports.
 * Never rely on colour alone: every tier pairs an icon key + accessible text label.
 */
export const RISK_TIERS = {
  CRITICAL: {
    key: "CRITICAL",
    label: "Critical (< 25%)",
    shortLabel: "Critical",
    color: "var(--tier-critical)",
    bg: "var(--tier-critical-bg)",
    border: "var(--tier-critical-border)",
    solidBg: "#DC2626",
    badgeClass: "badge-defaulter",
    barClass: "danger",
  },
  SEVERE: {
    key: "SEVERE",
    label: "Severe (25% - 50%)",
    shortLabel: "Severe",
    color: "var(--tier-severe)",
    bg: "var(--tier-severe-bg)",
    border: "var(--tier-severe-border)",
    solidBg: "#C2410C",
    badgeClass: "badge-defaulter",
    barClass: "danger",
  },
  WARNING: {
    key: "WARNING",
    label: "Warning (50% - 75%)",
    shortLabel: "Watch",
    color: "var(--tier-warning)",
    bg: "var(--tier-warning-bg)",
    border: "var(--tier-warning-border)",
    solidBg: "#B45309",
    badgeClass: "badge-warning",
    barClass: "warning",
  },
  SAFE: {
    key: "SAFE",
    label: "Good (>= 75%)",
    shortLabel: "Good",
    color: "var(--tier-safe)",
    bg: "var(--tier-safe-bg)",
    border: "var(--tier-safe-border)",
    solidBg: "#047857",
    badgeClass: "badge-good",
    barClass: "",
  },
};

export function getTierForPercentage(pct) {
  const value = Number(pct) || 0;
  if (value < 25) return RISK_TIERS.CRITICAL;
  if (value < 50) return RISK_TIERS.SEVERE;
  if (value < ATTENDANCE_THRESHOLD) return RISK_TIERS.WARNING;
  return RISK_TIERS.SAFE;
}
