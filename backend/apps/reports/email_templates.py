"""
Email templates for attendance warning notifications & weekly teacher digests.
Keeps content separate from view logic for modularity and maintainability.
"""
import html

ATTENDANCE_THRESHOLD = 75.0

TIER_CONFIG = {
    "CRITICAL": {
        "threshold": 25,
        "severity_text": "CRITICAL",
        "action_required": "Immediate action is required. You are at severe risk of academic penalty or course failure due to non-attendance.",
        "color": "#dc2626",
    },
    "SEVERE": {
        "threshold": 50,
        "severity_text": "SEVERE",
        "action_required": "Urgent improvement is needed. Please ensure you attend the upcoming sessions to meet the minimum requirements.",
        "color": "#ea580c",
    },
    "WARNING": {
        "threshold": 75,
        "severity_text": "WARNING",
        "action_required": "Your attendance has fallen below the acceptable 75% threshold. Consistent attendance is expected moving forward.",
        "color": "#ca8a04",
    },
}


def get_tier_for_percentage(percentage):
    """
    Determine the attendance tier based on percentage.
    Returns the tier name or None if >= 75%.
    """
    if percentage < 25.0:
        return "CRITICAL"
    if percentage < 50.0:
        return "SEVERE"
    if percentage < ATTENDANCE_THRESHOLD:
        return "WARNING"
    return None


def get_bulk_tier_email(
    course_name,
    tier,
    institution_name=None,
    instructor_name=None,
    custom_note="",
    student_stats=None,
):
    """
    Returns (subject, plain_body, html_body) for an attendance warning email.
    Supports optional personalised student metrics and an optional custom instructor note.
    """
    config = TIER_CONFIG.get(tier)
    if not config:
        raise ValueError(f"Invalid tier: {tier}")

    clean_note = (custom_note or "").strip()
    inst_label = institution_name or "Quorum Academic"
    instr_label = instructor_name or "Your Course Instructor"
    subject = f"[{config['severity_text']}] Attendance Warning: {course_name}"

    stats_plain = ""
    stats_html = ""
    if student_stats:
        pct = student_stats.get("attendance_percentage", 0)
        attended = student_stats.get("attended_count", 0)
        total = student_stats.get("total_sessions", 0)
        needed = student_stats.get("needed_to_recover", 0)
        stats_plain = (
            f"\nYour Current Standing: {pct}% ({attended} of {total} sessions attended).\n"
            + (
                f"To reach 75%, you need to attend the next {needed} consecutive session(s).\n"
                if needed > 0
                else ""
            )
        )
        recovery_line = (
            f'<p style="margin: 6px 0 0 0; font-size: 13px; color: #334155;">'
            f"To recover to <strong>75%</strong>, you must attend the next <strong>{needed}</strong> consecutive session(s).</p>"
            if needed > 0
            else ""
        )
        stats_html = (
            f'<div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px 15px;margin:14px 0;">'
            f'<div style="font-size:14px;color:#0f172a;">Current Standing: <strong>{pct}%</strong> ({attended} / {total} sessions)</div>'
            f"{recovery_line}</div>"
        )

    note_plain = f"\nNote from {instr_label}:\n\"{clean_note}\"\n" if clean_note else ""
    escaped_note = html.escape(clean_note).replace("\n", "<br>")
    note_html = (
        f'<div style="background:#eff6ff;border-left:4px solid #2563eb;padding:12px 15px;margin:16px 0;border-radius:4px;">'
        f'<div style="font-size:12px;font-weight:bold;color:#1e40af;margin-bottom:4px;">Note from {html.escape(instr_label)}</div>'
        f'<div style="font-size:14px;color:#1e293b;">{escaped_note}</div>'
        f"</div>"
        if clean_note
        else ""
    )

    plain_body = f"""Dear Student,

This is an automated attendance notice from {inst_label} regarding your course: {course_name}.

Your current attendance has fallen below the {config['threshold']}% threshold, placing you in the {config['severity_text']} tier.
{stats_plain}
{config['action_required']}
{note_plain}
Please review your attendance records on the student portal and contact your instructor ({instr_label}) if you believe this is an error or require assistance.

Regards,
{instr_label}
{inst_label}
"""

    html_body = f"""
    <html>
      <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Arial, sans-serif; color: #1e293b; line-height: 1.6; max-width: 600px; margin: 0 auto; padding: 20px;">
        <div style="font-size: 12px; color: #64748b; text-transform: uppercase; letter-spacing: 0.6px; margin-bottom: 6px;">{html.escape(inst_label)}</div>
        <h2 style="color: {config['color']}; border-bottom: 1px solid #e2e8f0; padding-bottom: 10px; margin-top: 0;">
          Attendance Warning · {html.escape(course_name)}
        </h2>
        <p>Dear Student,</p>
        <p>This is an official attendance notification regarding <strong>{html.escape(course_name)}</strong>.</p>
        <div style="background-color: #f9fafb; border-left: 4px solid {config['color']}; padding: 15px; margin: 18px 0; border-radius: 4px;">
          <p style="margin: 0 0 8px 0;">Your attendance is below the <strong>{config['threshold']}%</strong> threshold (<strong>{config['severity_text']}</strong> tier).</p>
          <p style="margin: 0; font-weight: 600; color: {config['color']};">{config['action_required']}</p>
        </div>
        {stats_html}
        {note_html}
        <p>Please review your attendance record on the Quorum student portal and reach out to your instructor if you have questions.</p>
        <p style="font-size: 0.9em; color: #64748b; margin-top: 24px;">
          Regards,<br>
          <strong>{html.escape(instr_label)}</strong><br>
          {html.escape(inst_label)}
        </p>
      </body>
    </html>
    """

    return subject, plain_body, html_body


def get_teacher_weekly_digest_email(teacher_name, institution_name, courses_summary):
    """Builds the weekly at-risk attendance digest email for a teacher."""
    inst_label = institution_name or "Quorum"
    subject = f"[{inst_label}] Weekly Attendance Digest ({len(courses_summary)} course(s))"

    plain_lines = [
        f"Hello {teacher_name},",
        "",
        "Here is your weekly attendance summary across your active courses:",
        "",
    ]
    html_rows = []
    for c in courses_summary:
        plain_lines.append(
            f"- {c['course_name']}: {c['total_sessions']} session(s), "
            f"avg {c['average_attendance']}%, {c['at_risk_count']} student(s) below 75% "
            f"({c['critical_count']} critical)"
        )
        risk_color = "#dc2626" if c["at_risk_count"] > 0 else "#059669"
        html_rows.append(
            f"<tr>"
            f"<td style='padding:10px 12px;border-bottom:1px solid #e2e8f0;font-weight:600;'>{html.escape(c['course_name'])}</td>"
            f"<td style='padding:10px 12px;border-bottom:1px solid #e2e8f0;text-align:center;'>{c['total_sessions']}</td>"
            f"<td style='padding:10px 12px;border-bottom:1px solid #e2e8f0;text-align:center;'>{c['average_attendance']}%</td>"
            f"<td style='padding:10px 12px;border-bottom:1px solid #e2e8f0;text-align:center;color:{risk_color};font-weight:700;'>{c['at_risk_count']}</td>"
            f"</tr>"
        )

    plain_lines.extend([
        "",
        "Open the Quorum Teacher Console to review details or send targeted notices.",
        "",
        f"Regards,\n{inst_label} Attendance System",
    ])
    plain_body = "\n".join(plain_lines)

    html_body = f"""
    <html>
      <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Arial, sans-serif; color: #1e293b; line-height: 1.6; max-width: 640px; margin: 0 auto; padding: 20px;">
        <div style="font-size: 12px; color: #64748b; text-transform: uppercase; letter-spacing: 0.6px;">{html.escape(inst_label)}</div>
        <h2 style="color: #0f172a; border-bottom: 1px solid #e2e8f0; padding-bottom: 10px;">Weekly Attendance Digest</h2>
        <p>Hello <strong>{html.escape(teacher_name)}</strong>,</p>
        <p>Here is the current attendance standing across your assigned courses (75% global threshold):</p>
        <table style="width:100%;border-collapse:collapse;margin:16px 0;font-size:14px;">
          <thead>
            <tr style="background:#f1f5f9;text-align:left;">
              <th style="padding:10px 12px;">Course</th>
              <th style="padding:10px 12px;text-align:center;">Sessions</th>
              <th style="padding:10px 12px;text-align:center;">Class Avg</th>
              <th style="padding:10px 12px;text-align:center;">At Risk (&lt;75%)</th>
            </tr>
          </thead>
          <tbody>
            {"".join(html_rows)}
          </tbody>
        </table>
        <p style="font-size: 13px; color: #64748b;">Sign in to your Quorum Teacher Console to inspect individual timelines or send warning notices.</p>
      </body>
    </html>
    """
    return subject, plain_body, html_body
