export const ATTENDANCE_THRESHOLD = 75;
export const MAX_CLEARANCE_MARGIN = 5;
export const DEFAULT_CLEARANCE_MARGIN = 4;
export const CLEARANCE_MARGIN_OPTIONS = [2, 3, 4, 5];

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
    dotColor: "var(--danger)",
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
    dotColor: "var(--tier-severe)",
    bg: "var(--tier-severe-bg)",
    border: "var(--tier-severe-border)",
    solidBg: "#EA580C",
    badgeClass: "badge-defaulter",
    barClass: "danger",
  },
  WARNING: {
    key: "WARNING",
    label: "Warning (50% - 75%)",
    shortLabel: "Watch",
    color: "var(--tier-warning)",
    dotColor: "var(--warning)",
    bg: "var(--tier-warning-bg)",
    border: "var(--tier-warning-border)",
    solidBg: "#D97706",
    badgeClass: "badge-warning",
    barClass: "warning",
  },
  CLEARED: {
    key: "CLEARED",
    label: "Cleared (75%)",
    shortLabel: "Cleared",
    color: "var(--tier-safe)",
    dotColor: "var(--emerald)",
    bg: "var(--tier-safe-bg)",
    border: "var(--tier-safe-border)",
    solidBg: "#2563EB",
    badgeClass: "badge-good",
    barClass: "",
  },
  SAFE: {
    key: "SAFE",
    label: "Good (>= 75%)",
    shortLabel: "Good",
    color: "var(--tier-safe)",
    dotColor: "var(--emerald)",
    bg: "var(--tier-safe-bg)",
    border: "var(--tier-safe-border)",
    solidBg: "#2563EB",
    badgeClass: "badge-good",
    barClass: "",
  },
};

export function getTierForPercentage(pct, isCleared = false) {
  if (isCleared) return RISK_TIERS.CLEARED;
  const value = Number(pct) || 0;
  if (value < 25) return RISK_TIERS.CRITICAL;
  if (value < 50) return RISK_TIERS.SEVERE;
  if (value < ATTENDANCE_THRESHOLD) return RISK_TIERS.WARNING;
  return RISK_TIERS.SAFE;
}

export function isBorderlineWithinMargin(student, margin = DEFAULT_CLEARANCE_MARGIN, totalSessions = 1) {
  if (!student || student.is_cleared || totalSessions <= 0) return false;
  const rawPct =
    typeof student.raw_attendance_percentage === "number"
      ? student.raw_attendance_percentage
      : Number(student.attendance_percentage) || 0;
  const lower = ATTENDANCE_THRESHOLD - Number(margin);
  return rawPct >= lower - 1e-9 && rawPct < ATTENDANCE_THRESHOLD - 1e-9;
}
