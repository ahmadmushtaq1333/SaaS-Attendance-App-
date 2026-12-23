import { useMemo, useState } from "react";
import { TrendingUp, Award, AlertCircle, Calendar } from "lucide-react";
import { formatLocalDate, parseUTCDate } from "../../utils/date";
import { ATTENDANCE_THRESHOLD } from "../../constants/riskTiers";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export default function AttendanceTrendsPanel({ report }) {
  const [hoveredIdx, setHoveredIdx] = useState(null);

  const sessions = useMemo(() => report?.session_list || [], [report?.session_list]);
  const totalEnrolled = report?.students?.length || 0;

  const stats = useMemo(() => {
    if (sessions.length === 0) return null;
    const points = sessions.map((s, idx) => {
      const rate = typeof s.attendance_rate === "number"
        ? s.attendance_rate
        : totalEnrolled > 0
        ? Math.round(((s.present_count || 0) / totalEnrolled) * 1000) / 10
        : 0;
      return {
        ...s,
        index: idx,
        rate,
        dateObj: parseUTCDate(s.start_time),
      };
    });

    const avgRate = points.reduce((acc, p) => acc + p.rate, 0) / points.length;
    const best = [...points].sort((a, b) => b.rate - a.rate)[0];
    const lowest = [...points].sort((a, b) => a.rate - b.rate)[0];

    // Weekday breakdown (Mon=0 ... Sun=6)
    const weekdayBuckets = Array.from({ length: 7 }, (_, i) => ({
      label: WEEKDAYS[i],
      sum: 0,
      count: 0,
    }));
    for (const p of points) {
      if (p.dateObj && !Number.isNaN(p.dateObj.getTime())) {
        const jsDay = p.dateObj.getDay(); // 0=Sun..6=Sat
        const idx = jsDay === 0 ? 6 : jsDay - 1;
        weekdayBuckets[idx].sum += p.rate;
        weekdayBuckets[idx].count += 1;
      }
    }
    const weekdaySummary = weekdayBuckets.map((b) => ({
      ...b,
      avg: b.count > 0 ? Math.round((b.sum / b.count) * 10) / 10 : null,
    }));

    return { points, avgRate: Math.round(avgRate * 10) / 10, best, lowest, weekdaySummary };
  }, [sessions, totalEnrolled]);

  if (!stats || stats.points.length === 0) {
    return (
      <div className="panel-pad glass-b" style={{ borderRadius: 16, textAlign: "center", padding: "40px 24px" }}>
        <TrendingUp size={28} color="var(--cyan)" style={{ marginBottom: 10 }} />
        <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>No Trend Data Yet</h3>
        <p className="text-meta" style={{ marginTop: 6 }}>
          Hold at least one session to view attendance rate trends and weekday analytics.
        </p>
      </div>
    );
  }

  const W = 720;
  const H = 220;
  const PAD_L = 42;
  const PAD_R = 18;
  const PAD_T = 18;
  const PAD_B = 34;
  const chartW = W - PAD_L - PAD_R;
  const chartH = H - PAD_T - PAD_B;

  const getX = (i) =>
    stats.points.length === 1
      ? PAD_L + chartW / 2
      : PAD_L + (i / (stats.points.length - 1)) * chartW;
  const getY = (pct) => PAD_T + chartH - (Math.max(0, Math.min(100, pct)) / 100) * chartH;

  const lineCoords = stats.points.map((p, i) => `${getX(i)},${getY(p.rate)}`).join(" ");
  const areaPath =
    stats.points.length > 1
      ? `M ${getX(0)},${PAD_T + chartH} L ${stats.points
          .map((p, i) => `${getX(i)},${getY(p.rate)}`)
          .join(" L ")} L ${getX(stats.points.length - 1)},${PAD_T + chartH} Z`
      : "";

  const thresholdY = getY(ATTENDANCE_THRESHOLD);
  const activePoint = hoveredIdx !== null ? stats.points[hoveredIdx] : stats.points[stats.points.length - 1];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {/* Highlights */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 12 }}>
        <div className="glass-a" style={{ padding: 16, borderRadius: 14 }}>
          <div className="text-meta" style={{ fontSize: 11.5, fontWeight: 600 }}>Course Average Rate</div>
          <div style={{ fontSize: 26, fontWeight: 700, color: stats.avgRate >= 75 ? "var(--emerald)" : "var(--warning)", marginTop: 4, fontVariantNumeric: "tabular-nums" }}>
            {stats.avgRate}%
          </div>
          <div className="text-meta" style={{ fontSize: 12, marginTop: 2 }}>
            Across {stats.points.length} session{stats.points.length === 1 ? "" : "s"}
          </div>
        </div>

        <div className="glass-a" style={{ padding: 16, borderRadius: 14 }}>
          <div className="text-meta" style={{ fontSize: 11.5, fontWeight: 600, display: "flex", alignItems: "center", gap: 5 }}>
            <Award size={13} color="var(--emerald)" /> Best Attended Session
          </div>
          <div style={{ fontSize: 24, fontWeight: 700, color: "var(--emerald)", marginTop: 4, fontVariantNumeric: "tabular-nums" }}>
            {stats.best.rate}%
          </div>
          <div className="text-meta" style={{ fontSize: 12, marginTop: 2 }}>
            Session {stats.best.session_number} · {formatLocalDate(stats.best.start_time, false)}
          </div>
        </div>

        <div className="glass-a" style={{ padding: 16, borderRadius: 14 }}>
          <div className="text-meta" style={{ fontSize: 11.5, fontWeight: 600, display: "flex", alignItems: "center", gap: 5 }}>
            <AlertCircle size={13} color="var(--danger)" /> Lowest Attendance
          </div>
          <div style={{ fontSize: 24, fontWeight: 700, color: "var(--danger)", marginTop: 4, fontVariantNumeric: "tabular-nums" }}>
            {stats.lowest.rate}%
          </div>
          <div className="text-meta" style={{ fontSize: 12, marginTop: 2 }}>
            Session {stats.lowest.session_number} · {formatLocalDate(stats.lowest.start_time, false)}
          </div>
        </div>
      </div>

      {/* Session-by-Session Chart */}
      <div className="glass-b panel-pad" style={{ borderRadius: 16 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 12 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, display: "flex", alignItems: "center", gap: 8 }}>
              <TrendingUp size={17} color="var(--emerald)" /> Attendance Rate by Session
            </h3>
            <p className="text-meta" style={{ margin: "2px 0 0", fontSize: 12 }}>
              Dashed line indicates the global 75% target
            </p>
          </div>
          {activePoint && (
            <div className="glass-c" style={{ padding: "6px 12px", borderRadius: 10, fontSize: 12 }}>
              <strong>Session {activePoint.session_number}</strong>
              {activePoint.topic ? ` (${activePoint.topic})` : ""} ·{" "}
              <span style={{ color: "var(--emerald)", fontWeight: 700 }}>{activePoint.rate}%</span>{" "}
              ({activePoint.present_count ?? 0}/{totalEnrolled})
            </div>
          )}
        </div>

        <div style={{ width: "100%", overflowX: "auto" }}>
          <svg
            viewBox={`0 0 ${W} ${H}`}
            role="img"
            aria-label="Session-by-session attendance rate chart"
            style={{ width: "100%", minWidth: 460, height: "auto", display: "block" }}
          >
            <defs>
              <linearGradient id="trendGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--emerald)" stopOpacity="0.28" />
                <stop offset="100%" stopColor="var(--emerald)" stopOpacity="0.01" />
              </linearGradient>
            </defs>

            {[0, 25, 50, 75, 100].map((tick) => {
              const y = getY(tick);
              return (
                <g key={tick}>
                  <line
                    x1={PAD_L}
                    x2={W - PAD_R}
                    y1={y}
                    y2={y}
                    stroke="rgba(148,187,255,0.12)"
                    strokeWidth="1"
                  />
                  <text x={PAD_L - 8} y={y + 4} textAnchor="end" fontSize="10.5" fill="var(--text-muted)">
                    {tick}%
                  </text>
                </g>
              );
            })}

            {/* 75% Reference Line */}
            <line
              x1={PAD_L}
              x2={W - PAD_R}
              y1={thresholdY}
              y2={thresholdY}
              stroke="var(--warning)"
              strokeDasharray="5 4"
              strokeWidth="1.5"
            />

            {areaPath && <path d={areaPath} fill="url(#trendGrad)" />}

            {stats.points.length > 1 && (
              <polyline
                fill="none"
                stroke="var(--emerald)"
                strokeWidth="2.5"
                strokeLinejoin="round"
                strokeLinecap="round"
                points={lineCoords}
              />
            )}

            {stats.points.map((p, i) => {
              const cx = getX(i);
              const cy = getY(p.rate);
              const isActive = hoveredIdx === i;
              const dotColor = p.rate >= 75 ? "var(--emerald)" : "var(--danger)";
              return (
                <g
                  key={p.id}
                  tabIndex={0}
                  onMouseEnter={() => setHoveredIdx(i)}
                  onFocus={() => setHoveredIdx(i)}
                  onMouseLeave={() => setHoveredIdx(null)}
                  style={{ cursor: "pointer", outline: "none" }}
                >
                  <circle cx={cx} cy={cy} r={isActive ? 7 : 4.5} fill={dotColor} stroke="var(--bg-surface)" strokeWidth="2" />
                  {(stats.points.length <= 14 || i % Math.ceil(stats.points.length / 10) === 0 || i === stats.points.length - 1) && (
                    <text x={cx} y={H - 10} textAnchor="middle" fontSize="10.5" fill="var(--text-muted)">
                      S{p.session_number}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        </div>
      </div>

      {/* Weekday Breakdown */}
      <div className="glass-b panel-pad" style={{ borderRadius: 16 }}>
        <h3 style={{ margin: "0 0 14px", fontSize: 15, fontWeight: 700, display: "flex", alignItems: "center", gap: 8 }}>
          <Calendar size={16} color="var(--emerald)" /> Attendance by Weekday
        </h3>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", gap: 8 }}>
          {stats.weekdaySummary.map((day) => (
            <div
              key={day.label}
              className="glass-c"
              style={{
                padding: "10px 8px",
                borderRadius: 10,
                textAlign: "center",
                opacity: day.count === 0 ? 0.5 : 1,
              }}
            >
              <div style={{ fontSize: 11.5, fontWeight: 700, color: "var(--text-secondary)" }}>{day.label}</div>
              <div
                style={{
                  fontSize: 16,
                  fontWeight: 800,
                  marginTop: 6,
                  color:
                    day.avg === null
                      ? "var(--text-muted)"
                      : day.avg >= 75
                      ? "var(--tier-safe)"
                      : "var(--warning)",
                }}
              >
                {day.avg !== null ? `${day.avg}%` : "—"}
              </div>
              <div style={{ fontSize: 10.5, color: "var(--text-muted)", marginTop: 2 }}>
                {day.count} {day.count === 1 ? "class" : "classes"}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
