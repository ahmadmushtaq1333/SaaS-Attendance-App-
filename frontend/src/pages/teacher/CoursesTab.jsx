import { useMemo, useState } from "react";
import { BookOpen, Clock, Eye, Play, Search, Users, Link2, Zap } from "lucide-react";
import { getSavedCourseDuration, saveCourseDuration } from "../../hooks/useTeacherSession";
import { SkeletonTable } from "../../components/ui/Skeleton";

export default function CoursesTab({
  courses = [],
  loading = false,
  activeSession = null,
  actionLoading = false,
  onStartSession,
  onResumeLive,
  onOpenReportsCourse,
}) {
  const [search, setSearch] = useState("");
  const [topicDraft, setTopicDraft] = useState("");
  const [durationsByCourse, setDurationsByCourse] = useState({});

  const getCourseDurationValue = (courseId) => {
    if (durationsByCourse[courseId] !== undefined) return durationsByCourse[courseId];
    return String(getSavedCourseDuration(courseId, 60));
  };

  const setCourseDurationDraft = (courseId, val) => {
    setDurationsByCourse((prev) => ({ ...prev, [courseId]: val }));
  };

  const commitCourseDuration = (courseId) => {
    const raw = getCourseDurationValue(courseId);
    const clamped = Math.max(1, Math.min(480, parseInt(raw, 10) || 60));
    setCourseDurationDraft(courseId, String(clamped));
    saveCourseDuration(courseId, clamped);
    return clamped;
  };

  const applyPresetAll = (mins) => {
    const next = {};
    for (const c of courses) {
      next[c.id] = String(mins);
      saveCourseDuration(c.id, mins);
    }
    setDurationsByCourse(next);
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return courses;
    return courses.filter(
      (c) =>
        (c.name || "").toLowerCase().includes(q) ||
        (c.department || "").toLowerCase().includes(q) ||
        (c.institution || "").toLowerCase().includes(q)
    );
  }, [courses, search]);

  return (
    <div className="panel-pad glass-b" style={{ borderRadius: 16, display: "flex", flexDirection: "column", gap: 18 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <div style={{ width: 44, height: 44, borderRadius: 12, background: "rgba(167,139,250,0.15)", display: "flex", alignItems: "center", justifyContent: "center" }}>
            <BookOpen size={22} color="var(--purple)" />
          </div>
          <div>
            <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>My Courses</h2>
            <p style={{ margin: 0, fontSize: 13, color: "var(--text-muted)" }}>
              {courses.length} assigned course{courses.length === 1 ? "" : "s"} · durations remembered per course
            </p>
          </div>
        </div>

        <div style={{ position: "relative", minWidth: 220, flex: "0 1 280px" }}>
          <Search size={14} style={{ position: "absolute", left: 11, top: "50%", transform: "translateY(-50%)", color: "var(--text-muted)" }} />
          <input
            type="search"
            className="form-input"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter courses…"
            style={{ paddingLeft: 34, fontSize: 13, minHeight: 40 }}
          />
        </div>
      </div>

      {/* Optional Topic + Quick Presets Bar */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 12, padding: "12px 14px", background: "var(--glass-c)", borderRadius: 12, border: "1px solid var(--glass-border)", alignItems: "center" }}>
        <div style={{ flex: "1 1 220px", minWidth: 0 }}>
          <input
            type="text"
            maxLength={255}
            className="form-input"
            value={topicDraft}
            onChange={(e) => setTopicDraft(e.target.value)}
            placeholder="Optional topic for next session (e.g. Ch 4 · Indexing)…"
            style={{ fontSize: 13, minHeight: 38 }}
          />
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <span className="text-meta" style={{ fontSize: 12, display: "inline-flex", alignItems: "center", gap: 4 }}>
            <Clock size={13} color="var(--emerald)" /> Set all:
          </span>
          {[15, 30, 60, 90, 120].map((mins) => (
            <button
              key={mins}
              type="button"
              onClick={() => applyPresetAll(mins)}
              className="btn-secondary"
              style={{ padding: "5px 10px", fontSize: 11.5, borderRadius: 7 }}
            >
              {mins >= 60 ? `${mins / 60}h` : `${mins}m`}
            </button>
          ))}
        </div>
      </div>

      {loading && courses.length === 0 ? (
        <SkeletonTable rows={4} columns={3} />
      ) : filtered.length === 0 ? (
        <p className="text-meta" style={{ textAlign: "center", padding: "24px 0", margin: 0 }}>
          {courses.length === 0 ? "No courses assigned to your account." : "No courses match your filter."}
        </p>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {filtered.map((course, i) => {
            const isLiveCourse = activeSession?.course === course.id;
            const durationStr = getCourseDurationValue(course.id);
            const accents = [
              { fg: "var(--emerald)", bg: "rgba(79,142,247,0.16)", br: "rgba(79,142,247,0.3)" },
              { fg: "var(--cyan)", bg: "rgba(129,140,248,0.16)", br: "rgba(129,140,248,0.3)" },
              { fg: "var(--purple)", bg: "rgba(167,139,250,0.16)", br: "rgba(167,139,250,0.3)" },
            ][i % 3];

            return (
              <div
                key={course.id}
                className="glass-c"
                style={{
                  padding: "14px 16px",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: 12,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0, flex: "1 1 240px" }}>
                  <div
                    style={{
                      width: 40,
                      height: 40,
                      borderRadius: 10,
                      flexShrink: 0,
                      background: accents.bg,
                      border: `1px solid ${accents.br}`,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: 15,
                      fontWeight: 700,
                      color: accents.fg,
                    }}
                  >
                    {course.name?.charAt(0)?.toUpperCase() || "C"}
                  </div>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <span style={{ fontWeight: 700, fontSize: 15, wordBreak: "break-word" }}>{course.name}</span>
                      {isLiveCourse && (
                        <span className="badge badge-good" style={{ fontSize: 10.5, padding: "2px 8px", display: "inline-flex", alignItems: "center", gap: 4 }}>
                          <span className="pulse-dot" style={{ width: 5, height: 5 }} /> Live
                        </span>
                      )}
                    </div>
                    <div className="text-meta" style={{ fontSize: 12, marginTop: 2, display: "flex", flexWrap: "wrap", gap: 8 }}>
                      <span>
                        {course.institution}
                        {course.department ? ` · ${course.department}` : ""}
                        {course.semester_name ? ` · ${course.semester_name}` : ""}
                        {course.section_name ? ` · ${course.section_name}` : ""}
                      </span>
                      {course.enrolled_count !== undefined && (
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>
                          <Users size={11} /> {course.enrolled_count}
                        </span>
                      )}
                      {course.linked_courses?.length > 0 && (
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 3, color: "var(--purple)" }}>
                          <Link2 size={11} /> {course.linked_courses.length} linked
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                    <input
                      type="number"
                      min="1"
                      max="480"
                      aria-label={`Session duration in minutes for ${course.name}`}
                      className="form-input"
                      value={durationStr}
                      onChange={(e) => setCourseDurationDraft(course.id, e.target.value)}
                      onBlur={() => commitCourseDuration(course.id)}
                      style={{ width: 64, padding: "6px 8px", textAlign: "center", fontWeight: 700, fontSize: 13, minHeight: 38 }}
                    />
                    <span className="text-meta" style={{ fontSize: 12 }}>m</span>
                  </div>

                  <button
                    type="button"
                    onClick={() => onOpenReportsCourse?.(course.id)}
                    className="btn-secondary teacher-touch-btn"
                    style={{ padding: "7px 13px", fontSize: 13 }}
                  >
                    <Eye size={13} /> Reports
                  </button>

                  {isLiveCourse ? (
                    <button
                      type="button"
                      onClick={onResumeLive}
                      className="btn-primary teacher-touch-btn"
                      style={{ padding: "7px 14px", fontSize: 13 }}
                    >
                      <Zap size={13} /> Open Live
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={async () => {
                        const mins = commitCourseDuration(course.id);
                        const sess = await onStartSession?.(course.id, mins, topicDraft);
                        if (sess) {
                          setTopicDraft("");
                          onResumeLive?.();
                        }
                      }}
                      disabled={actionLoading}
                      className="btn-primary teacher-touch-btn"
                      style={{ padding: "7px 14px", fontSize: 13 }}
                    >
                      <Play size={13} /> Start
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
