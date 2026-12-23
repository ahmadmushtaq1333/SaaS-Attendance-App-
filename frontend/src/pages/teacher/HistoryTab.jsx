import { useCallback, useEffect, useRef, useState } from "react";
import {
  History, Search, Trash2, Edit3, Check, X, Sliders, ChevronLeft, ChevronRight, RefreshCw, AlertCircle
} from "lucide-react";
import API from "../../services/api";
import { formatLocalDate, parseUTCDate } from "../../utils/date";
import ReplicateAttendanceButton from "../../components/ReplicateAttendanceButton";
import ConfirmModal from "../../components/ui/ConfirmModal";
import { SkeletonTable } from "../../components/ui/Skeleton";
import { useToast } from "../../components/ui/ToastProvider";
import { teacherCache } from "../../utils/teacherCache";
import { reconcileSelectedCourseId } from "../../utils/teacherRouteUtils";

export default function HistoryTab({
  embedded = false,
  courses = [],
  coursesLoading = false,
  initialCourseId = null,
  onOpenOverride,
  onUpdateTopic,
  onSessionDeletedOrRestored,
}) {
  const toast = useToast();

  const [courseFilter, setCourseFilter] = useState(() =>
    courses.length > 0
      ? reconcileSelectedCourseId(initialCourseId, courses, { allowEmpty: true })
      : initialCourseId
      ? String(initialCourseId)
      : ""
  );
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  const initKey = `${page}|${courseFilter}|||`;
  const initCached = teacherCache.history.get(initKey);

  const [sessions, setSessions] = useState(() => initCached?.results || []);
  const [totalCount, setTotalCount] = useState(() => initCached?.count || 0);
  const [totalPages, setTotalPages] = useState(() => initCached?.total_pages || 1);
  const [loading, setLoading] = useState(!initCached);
  const [error, setError] = useState("");

  const [editingId, setEditingId] = useState(null);
  const [topicDraft, setTopicDraft] = useState("");
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const requestSeqRef = useRef(0);
  const abortControllerRef = useRef(null);

  useEffect(() => {
    if (embedded && initialCourseId !== undefined) {
      const nextVal = initialCourseId ? String(initialCourseId) : "";
      setCourseFilter(nextVal);
      setPage(1);
    }
  }, [embedded, initialCourseId]);

  // Reconcile courseFilter against loaded courses so an invalid/stale courseId never yields empty history under "All Courses"
  useEffect(() => {
    if (coursesLoading || !courseFilter) return;
    const validFilter = reconcileSelectedCourseId(courseFilter, courses, { allowEmpty: true });
    if (validFilter !== courseFilter) {
      setCourseFilter(validFilter);
      setPage(1);
    }
  }, [courses, coursesLoading, courseFilter]);

  const fetchHistory = useCallback(async ({ forceFresh = false } = {}) => {
    // Wait for courses to finish loading if an initial course filter needs validation
    if (coursesLoading && courseFilter) {
      setLoading(true);
      return;
    }
    if (courseFilter && courses.length > 0 && !courses.some((c) => String(c.id) === String(courseFilter))) {
      return;
    }

    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const ctrl = new AbortController();
    abortControllerRef.current = ctrl;
    const seq = ++requestSeqRef.current;

    const cacheKey = `${page}|${courseFilter}|${dateFrom}|${dateTo}|${search.trim()}`;
    const cached = forceFresh ? null : teacherCache.history.get(cacheKey);
    if (cached) {
      setSessions(cached.results);
      setTotalCount(cached.count);
      setTotalPages(cached.total_pages);
      setLoading(false);
    } else {
      setLoading(true);
    }
    setError("");
    try {
      const params = new URLSearchParams({
        page: String(page),
        page_size: "12",
      });
      if (courseFilter) params.set("course", courseFilter);
      if (dateFrom) params.set("date_from", dateFrom);
      if (dateTo) params.set("date_to", dateTo);
      if (search.trim()) params.set("search", search.trim());

      const res = await API.get(`/sessions/?${params.toString()}`, {
        signal: ctrl.signal,
      });
      if (seq !== requestSeqRef.current) return;

      const payload = Array.isArray(res.data)
        ? { results: res.data, count: res.data.length, total_pages: 1 }
        : {
            results: res.data?.results || [],
            count: res.data?.count || 0,
            total_pages: res.data?.total_pages || 1,
          };

      // If deletions shrank total_pages below current page, clamp back cleanly
      if (page > payload.total_pages) {
        setPage(payload.total_pages);
        return;
      }

      teacherCache.history.set(cacheKey, payload);
      setError("");
      setSessions(payload.results);
      setTotalCount(payload.count);
      setTotalPages(payload.total_pages);
    } catch (err) {
      if (err.name === "CanceledError" || err.name === "AbortError" || seq !== requestSeqRef.current) {
        return;
      }
      if (!cached) {
        setError(err.response?.data?.error || "Failed to load session history.");
      }
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, [courses, coursesLoading, page, courseFilter, dateFrom, dateTo, search]);

  useEffect(() => {
    fetchHistory();
    return () => {
      abortControllerRef.current?.abort();
    };
  }, [fetchHistory]);

  const handleUndoDelete = async (sessionId) => {
    try {
      await API.post(`/sessions/${sessionId}/restore/`);
      teacherCache.history.clear();
      teacherCache.reports.clear();
      toast.success("Session restored.");
      fetchHistory({ forceFresh: true });
      onSessionDeletedOrRestored?.();
    } catch {
      toast.error("Failed to restore session.");
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    const id = deleteTarget.id;
    try {
      await API.delete(`/sessions/${id}/`);
      teacherCache.history.clear();
      teacherCache.reports.clear();
      setDeleteTarget(null);
      fetchHistory({ forceFresh: true });
      onSessionDeletedOrRestored?.();
      toast.info("Session moved to trash.", 10000, {
        label: "Undo",
        onClick: () => handleUndoDelete(id),
      });
    } catch {
      toast.error("Failed to delete session.");
    } finally {
      setDeleting(false);
    }
  };

  const handleSaveTopic = async (sessionId) => {
    const updated = await onUpdateTopic?.(sessionId, topicDraft.trim());
    if (updated) {
      teacherCache.history.clear();
      setSessions((prev) => prev.map((s) => (s.id === sessionId ? { ...s, topic: updated.topic } : s)));
    }
    setEditingId(null);
  };

  return (
    <div className="panel-pad glass-b" style={{ borderRadius: 16, display: "flex", flexDirection: "column", gap: 18 }}>
      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Delete Attendance Session?"
        description="This removes the session from active reports and student percentages. You can undo right after or restore from Activity."
        confirmLabel="Delete Session"
        variant="danger"
        loading={deleting}
        onConfirm={confirmDelete}
        onCancel={() => !deleting && setDeleteTarget(null)}
      />

      {/* Header */}
      {!embedded && (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <div style={{ width: 44, height: 44, borderRadius: 12, background: "var(--emerald-dim)", border: "1px solid var(--tier-safe-border)", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <History size={22} color="var(--emerald)" />
            </div>
            <div>
              <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>Session History</h2>
              <p style={{ margin: 0, fontSize: 13, color: "var(--text-muted)" }}>
                {totalCount} recorded session{totalCount === 1 ? "" : "s"}
              </p>
            </div>
          </div>

          <button type="button" onClick={() => fetchHistory({ forceFresh: true })} className="btn-secondary" style={{ padding: "8px 12px", fontSize: 12.5 }}>
            <RefreshCw size={13} className={loading ? "animate-spin" : ""} /> Refresh
          </button>
        </div>
      )}

      {/* Filters */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, padding: "12px 14px", background: "var(--glass-c)", borderRadius: 12, border: "1px solid var(--glass-border)", alignItems: "flex-end" }}>
        <div style={{ flex: "1 1 180px" }}>
          <label htmlFor="hist-course" className="text-meta" style={{ display: "block", fontSize: 11, marginBottom: 4 }}>Course</label>
          <select
            id="hist-course"
            className="form-input"
            value={courseFilter}
            onChange={(e) => {
              setCourseFilter(e.target.value);
              setPage(1);
            }}
            style={{ fontSize: 13, minHeight: 38 }}
          >
            <option value="">All Courses</option>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </div>

        <div style={{ flex: "1 1 180px", position: "relative" }}>
          <label htmlFor="hist-search" className="text-meta" style={{ display: "block", fontSize: 11, marginBottom: 4 }}>Topic / Course Search</label>
          <div style={{ position: "relative" }}>
            <Search size={13} style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: "var(--text-muted)" }} />
            <input
              id="hist-search"
              type="search"
              className="form-input"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search topic…"
              style={{ paddingLeft: 30, fontSize: 13, minHeight: 38 }}
            />
          </div>
        </div>

        <div style={{ width: 145 }}>
          <label htmlFor="hist-from" className="text-meta" style={{ display: "block", fontSize: 11, marginBottom: 4 }}>From Date</label>
          <input
            id="hist-from"
            type="date"
            className="form-input"
            value={dateFrom}
            onChange={(e) => {
              setDateFrom(e.target.value);
              setPage(1);
            }}
            style={{ fontSize: 12.5, minHeight: 38 }}
          />
        </div>

        <div style={{ width: 145 }}>
          <label htmlFor="hist-to" className="text-meta" style={{ display: "block", fontSize: 11, marginBottom: 4 }}>To Date</label>
          <input
            id="hist-to"
            type="date"
            className="form-input"
            value={dateTo}
            onChange={(e) => {
              setDateTo(e.target.value);
              setPage(1);
            }}
            style={{ fontSize: 12.5, minHeight: 38 }}
          />
        </div>

        {(courseFilter || dateFrom || dateTo || search) && (
          <button
            type="button"
            onClick={() => {
              setCourseFilter("");
              setDateFrom("");
              setDateTo("");
              setSearch("");
              setPage(1);
            }}
            className="btn-secondary"
            style={{ minHeight: 38, fontSize: 12, padding: "6px 12px" }}
          >
            Clear
          </button>
        )}
      </div>

      {/* Session List */}
      {error ? (
        <div className="alert alert-danger" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={{ display: "flex", alignItems: "center", gap: 8 }}><AlertCircle size={15} /> {error}</span>
          <button type="button" onClick={() => fetchHistory({ forceFresh: true })} className="btn-secondary" style={{ fontSize: 12 }}>Retry</button>
        </div>
      ) : loading ? (
        <SkeletonTable rows={6} columns={3} />
      ) : sessions.length === 0 ? (
        <p className="text-meta" style={{ textAlign: "center", padding: "28px 0", margin: 0 }}>
          No sessions found matching your filters.
        </p>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {sessions.map((s) => {
            const isPast = s.is_replicated || s.is_active === false || parseUTCDate(s.expiry_time) < new Date();
            const sessionCourse = courses.find((c) => c.id === s.course);
            const linkedCourses = sessionCourse?.linked_courses || [];
            const sourceCourseStub = sessionCourse
              ? { id: sessionCourse.id, name: sessionCourse.name }
              : s.course
              ? { id: s.course, name: s.course_name || "Current Course" }
              : null;

            return (
              <div
                key={s.id}
                className="glass-c"
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  padding: "12px 16px",
                  borderRadius: 12,
                  flexWrap: "wrap",
                  gap: 10,
                }}
              >
                <div style={{ minWidth: 0, flex: "1 1 240px" }}>
                  <div style={{ fontWeight: 700, fontSize: 14, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <span>{s.course_name ? `${s.course_name} · ` : ""}Session {s.session_number ?? s.id}</span>
                    {s.is_replicated ? (
                      <span className="badge badge-warning" style={{ fontSize: 10.5 }}>Replicated</span>
                    ) : (
                      <span className={`badge ${isPast ? "badge-defaulter" : "badge-good"}`} style={{ fontSize: 10.5 }}>
                        {isPast ? "Ended" : "Active"}
                      </span>
                    )}
                  </div>

                  <div className="text-meta" style={{ fontSize: 12, marginTop: 3 }}>
                    {formatLocalDate(s.start_time)}
                    {s.present_count !== undefined && (
                      <span style={{ color: "var(--emerald)", fontWeight: 600 }}>
                        {" · "}
                        {s.present_count}
                        {s.enrolled_count !== undefined ? ` / ${s.enrolled_count}` : ""} present
                      </span>
                    )}
                  </div>

                  {editingId === s.id ? (
                    <div style={{ display: "flex", gap: 6, marginTop: 6, alignItems: "center", flexWrap: "wrap" }}>
                      <input
                        type="text"
                        maxLength={255}
                        className="form-input"
                        value={topicDraft}
                        onChange={(e) => setTopicDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") handleSaveTopic(s.id);
                          if (e.key === "Escape") setEditingId(null);
                        }}
                        placeholder="Lecture topic…"
                        style={{ padding: "5px 10px", fontSize: 12, width: "min(260px, 60vw)" }}
                        autoFocus
                      />
                      <button type="button" onClick={() => handleSaveTopic(s.id)} className="btn-primary" style={{ padding: "5px 10px", fontSize: 11.5 }}>
                        <Check size={12} /> Save
                      </button>
                      <button type="button" onClick={() => setEditingId(null)} className="btn-secondary" style={{ padding: "5px 8px", fontSize: 11.5 }}>
                        <X size={12} />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(s.id);
                        setTopicDraft(s.topic || "");
                      }}
                      style={{
                        background: "none",
                        border: "none",
                        padding: "2px 0",
                        marginTop: 4,
                        color: s.topic ? "var(--text-secondary)" : "var(--text-muted)",
                        fontSize: 12,
                        cursor: "pointer",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 5,
                        fontFamily: "inherit",
                      }}
                    >
                      <Edit3 size={11} />
                      {s.topic ? `Topic: ${s.topic}` : "Add topic…"}
                    </button>
                  )}
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    onClick={() => onOpenOverride?.(s.course, s.id)}
                    className="btn-secondary teacher-touch-btn"
                    style={{ padding: "7px 12px", fontSize: 12.5 }}
                    title="Manage attendance for this session"
                  >
                    <Sliders size={13} /> Manage
                  </button>

                  <ReplicateAttendanceButton
                    sourceSessionId={s.id}
                    sourceCourse={sourceCourseStub}
                    sourceStartTime={s.start_time}
                    linkedCourses={linkedCourses}
                    onSuccess={() => {
                      teacherCache.history.clear();
                      teacherCache.reports.clear();
                      fetchHistory({ forceFresh: true });
                      onSessionDeletedOrRestored?.();
                    }}
                  />

                  <button
                    type="button"
                    onClick={() => setDeleteTarget(s)}
                    className="btn-danger teacher-touch-btn"
                    style={{ padding: "7px 10px" }}
                    aria-label={`Delete Session ${s.session_number ?? s.id}`}
                    title="Delete session (supports Undo)"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", paddingTop: 6 }}>
          <span className="text-meta" style={{ fontSize: 12 }}>
            Page {page} of {totalPages}
          </span>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="btn-secondary"
              style={{ padding: "6px 12px", fontSize: 12 }}
            >
              <ChevronLeft size={14} /> Prev
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="btn-secondary"
              style={{ padding: "6px 12px", fontSize: 12 }}
            >
              Next <ChevronRight size={14} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
