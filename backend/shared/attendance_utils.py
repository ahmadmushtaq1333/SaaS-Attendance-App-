import math

DEFAULT_ATTENDANCE_THRESHOLD = 75.0
MAX_CLEARANCE_MARGIN_PCT = 5.0
MIN_CLEARANCE_MARGIN_PCT = 0.5
FLOAT_EPSILON = 1e-9


def calculate_attendance_percentage(attended_count: int, total_sessions: int) -> float:
    """Single source of truth for raw attendance % across reports and student views."""
    if total_sessions == 0:
        return 0.0
    return round((attended_count / total_sessions) * 100.0, 2)


def is_borderline_eligible(
    raw_pct: float,
    total_sessions: int,
    margin: float = MAX_CLEARANCE_MARGIN_PCT,
    target_pct: float = DEFAULT_ATTENDANCE_THRESHOLD,
) -> bool:
    """Returns True when a student has >= 1 session and is within `margin`% below `target_pct`."""
    if total_sessions <= 0:
        return False
    lower_bound = float(target_pct) - float(margin)
    return (lower_bound - FLOAT_EPSILON) <= float(raw_pct) < (float(target_pct) - FLOAT_EPSILON)


def serialize_clearance(clearance) -> dict | None:
    """Formats an AttendanceClearance model instance consistently across API endpoints."""
    if clearance is None:
        return None
    cleared_by_user = getattr(clearance, "cleared_by", None)
    cleared_by_label = None
    if cleared_by_user is not None:
        cleared_by_label = cleared_by_user.full_name or cleared_by_user.email
    return {
        "cleared_at": clearance.cleared_at.isoformat() if clearance.cleared_at else None,
        "cleared_by": cleared_by_label,
        "original_percentage": round(float(clearance.original_percentage), 2),
        "target_percentage": round(float(clearance.target_percentage), 2),
        "margin_applied": round(float(clearance.margin_applied), 2),
        "reason": clearance.reason or "",
    }


def calculate_attendance_safety(attended_count: int, total_sessions: int, target_pct: float = 75.0) -> dict:
    """
    Computes attendance safety metrics in simple, clear terms:
    - safe_to_miss: how many future classes the student can safely skip while staying >= target_pct.
    - needed_to_recover: how many consecutive future classes the student must attend to reach >= target_pct.
    - status: 'safe' | 'warning' | 'critical' | 'unstarted'
    - message: Plain English summary explanation for students.
    """
    if total_sessions <= 0:
        return {
            "attendance_percentage": 0.0,
            "target_pct": target_pct,
            "safe_to_miss": 0,
            "needed_to_recover": 0,
            "status": "unstarted",
            "message": "No classes have been held yet. You are all set!",
        }

    # Defensive clamping
    attended = max(0, min(attended_count, total_sessions))
    pct = calculate_attendance_percentage(attended, total_sessions)
    target_ratio = target_pct / 100.0

    if pct >= target_pct:
        # If student skips 'm' classes: attended / (total + m) >= target_ratio
        # m <= (attended / target_ratio) - total
        if target_ratio > 0:
            safe_to_miss = max(0, int(math.floor((attended / target_ratio) - total_sessions)))
        else:
            safe_to_miss = 999
        needed_to_recover = 0
        if safe_to_miss == 0:
            status = "warning"
            message = f"You are right on the edge at {pct}%. You cannot miss the next class without dropping below {target_pct}%."
        else:
            status = "safe"
            class_str = "class" if safe_to_miss == 1 else "classes"
            message = f"You are in the safe zone! You can safely miss up to {safe_to_miss} more {class_str}."
    else:
        # If student attends 'c' consecutive classes: (attended + c) / (total + c) >= target_ratio
        # c * (1 - target_ratio) >= target_ratio * total - attended
        # c >= (target_ratio * total - attended) / (1 - target_ratio)
        one_minus_target = 1.0 - target_ratio
        if one_minus_target > 0:
            needed = (target_ratio * total_sessions - attended) / one_minus_target
            needed_to_recover = max(1, int(math.ceil(needed)))
        else:
            needed_to_recover = 999
        safe_to_miss = 0
        status = "critical" if pct < 50.0 else "warning"
        class_str = "class" if needed_to_recover == 1 else "classes"
        message = f"You are below {target_pct}%. You must attend the next {needed_to_recover} {class_str} in a row to get back on track."

    return {
        "attendance_percentage": pct,
        "target_pct": target_pct,
        "safe_to_miss": safe_to_miss,
        "needed_to_recover": needed_to_recover,
        "status": status,
        "message": message,
    }


def resolve_effective_attendance(
    attended_count: int,
    total_sessions: int,
    clearance=None,
    target_pct: float = DEFAULT_ATTENDANCE_THRESHOLD,
) -> dict:
    """
    Single source of truth combining raw attendance counts with an optional
    AttendanceClearance grace override.

    - If the student has an active clearance AND their raw attendance is still below target_pct:
      returns effective attendance_percentage = clearance.target_percentage (default 75.0),
      is_cleared = True, status = "cleared", and preserves raw_attendance_percentage.
    - If raw attendance naturally reaches >= target_pct, natural recovery takes precedence
      (is_cleared = False) and the student's higher real % is returned.
    """
    attended = max(0, min(attended_count, total_sessions)) if total_sessions > 0 else 0
    raw_pct = calculate_attendance_percentage(attended, total_sessions)

    if clearance is not None and total_sessions > 0 and raw_pct < (target_pct - FLOAT_EPSILON):
        effective_pct = round(float(clearance.target_percentage or target_pct), 2)
        target_label = f"{int(effective_pct)}" if effective_pct.is_integer() else f"{effective_pct:.1f}"
        return {
            "attendance_percentage": effective_pct,
            "raw_attendance_percentage": raw_pct,
            "target_pct": target_pct,
            "is_cleared": True,
            "clearance": serialize_clearance(clearance),
            "is_borderline": False,
            "gap_to_threshold": 0.0,
            "safe_to_miss": 0,
            "needed_to_recover": 0,
            "status": "cleared",
            "message": (
                f"Cleared to {target_label}% by your instructor "
                f"(actual: {raw_pct:.1f}%, {attended}/{total_sessions} classes)."
            ),
        }

    safety = calculate_attendance_safety(attended, total_sessions, target_pct=target_pct)
    borderline = is_borderline_eligible(raw_pct, total_sessions, margin=MAX_CLEARANCE_MARGIN_PCT, target_pct=target_pct)
    gap = round(target_pct - raw_pct, 2) if (total_sessions > 0 and raw_pct < target_pct) else 0.0

    return {
        **safety,
        "raw_attendance_percentage": raw_pct,
        "is_cleared": False,
        "clearance": None,
        "is_borderline": borderline,
        "gap_to_threshold": gap,
    }
