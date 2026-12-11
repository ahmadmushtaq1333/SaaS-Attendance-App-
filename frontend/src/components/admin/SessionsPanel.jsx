import { useState, useEffect, useCallback } from "react";
import API from "../../services/api";
import { RefreshCw, Trash2, Activity, History } from "lucide-react";
import { formatLocalDate, parseUTCDate } from "../../utils/date";
import ConfirmModal from "../ui/ConfirmModal";
import { SkeletonTable } from "../ui/Skeleton";
import { useToast } from "../ui/ToastProvider";
import { FadeSwitch } from "../ui/AnimatedPresence";

export default function SessionsPanel({ externalSearch = "", refreshSignal = 0, onDataChanged }) {
  const toast = useToast();
  const [subTab, setSubTab] = useState("active"); // "active" | "history"
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [resetTarget, setResetTarget] = useState(null);
  const [resetLoading, setResetLoading] = useState(false);

  const fetchSessions = useCallback(async () => {
    setLoading(true);
    try {
      const res = await API.get("/admin/sessions/");
      setSessions(res.data.results || res.data || []);
    } catch {
      toast.error("Failed to fetch sessions.");
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    fetchSessions();
  }, [fetchSessions, refreshSignal]);

  const confirmReset = async () => {
    if (!resetTarget) return;
    setResetLoading(true);
    try {
      const res = await API.post("/admin/sessions/reset/", { session_id: resetTarget.id });
      toast.success(res.data?.message || `Session #${resetTarget.id} reset.`);
      setResetTarget(null);
      fetchSessions();
      onDataChanged?.();
    } catch (err) {
      toast.error(err.response?.data?.error || "Error resetting session.");
    } finally {
      setResetLoading(false);
    }
  };

  const activeSessions = sessions.filter(
    (s) => !s.is_replicated && parseUTCDate(s.expiry_time) >= new Date() && s.status !== "Expired"
  );
  const expiredSessions = sessions.filter(
    (s) => s.is_replicated || parseUTCDate(s.expiry_time) < new Date() || s.status === "Expired"
  );

  const displayed = (subTab === "active" ? activeSessions : expiredSessions).filter(
    (s) => !externalSearch.trim() || (s.course_name || "").toLowerCase().includes(externalSearch.toLowerCase()) || String(s.id).includes(externalSearch.trim())
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <ConfirmModal
        open={Boolean(resetTarget)}
        title={`Force-Reset Session #${resetTarget?.id}`}
        description={`This will immediately expire session #${resetTarget?.id} (${resetTarget?.course_name}) and permanently clear all marked attendance records for it. This action is recorded in the admin audit log.`}
        confirmLabel="Force Reset Session"
        variant="danger"
        loading={resetLoading}
        onConfirm={confirmReset}
        onCancel={() => !resetLoading && setResetTarget(null)}
      />

      {/* Direct Sub-Tabs */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
        <div className="admin-subtabs" role="tablist" aria-label="Session tabs">
          <button
            type="button"
            role="tab"
            aria-selected={subTab === "active"}
            className={`admin-subtab ${subTab === "active" ? "active" : ""}`}
            onClick={() => setSubTab("active")}
          >
            <Activity size={14} /> Live ({activeSessions.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === "history"}
            className={`admin-subtab ${subTab === "history" ? "active" : ""}`}
            onClick={() => setSubTab("history")}
          >
            <History size={14} /> History ({expiredSessions.length})
          </button>
        </div>

        <button type="button" onClick={fetchSessions} className="btn-secondary" style={{ padding: "8px 13px", fontSize: 13 }} disabled={loading}>
          <RefreshCw size={14} className={loading ? "animate-spin" : ""} /> Refresh
        </button>
      </div>

      <FadeSwitch activeKey={subTab} fadeOutDuration={150} className="admin-surface" style={{ padding: 0, overflow: "hidden" }}>
        {loading ? (
          <SkeletonTable rows={5} columns={5} />
        ) : (
          <div className="table-container">
            <table>
              <thead>
                <tr>
                  <th>Session</th>
                  <th>Course</th>
                  <th>Scans</th>
                  <th>Started</th>
                  <th>{subTab === "active" ? "Expires" : "Ended"}</th>
                  <th>{subTab === "active" ? "Action" : "Status"}</th>
                </tr>
              </thead>
              <tbody>
                {displayed.map((session) => (
                  <tr key={session.id}>
                    <td>
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        {subTab === "active" && <div className="pulse-dot" style={{ width: 7, height: 7 }} />}
                        <span style={{ fontFamily: "monospace", fontSize: 12, color: "var(--text-muted)" }}>
                          #{session.id}
                        </span>
                      </div>
                    </td>
                    <td style={{ fontWeight: 600 }}>{session.course_name}</td>
                    <td>
                      <span className="badge badge-good" style={{ background: "rgba(79,142,247,0.14)", color: "var(--emerald)" }}>
                        {session.present_count ?? 0} / {session.enrolled_count ?? 0}
                      </span>
                    </td>
                    <td>{formatLocalDate(session.start_time)}</td>
                    <td>{formatLocalDate(session.expiry_time)}</td>
                    <td>
                      {subTab === "active" ? (
                        <button
                          type="button"
                          onClick={() => setResetTarget(session)}
                          className="btn-danger"
                          style={{ padding: "6px 12px", fontSize: 12 }}
                        >
                          <Trash2 size={12} /> Force Reset
                        </button>
                      ) : (
                        <span className="badge badge-defaulter">
                          {session.is_replicated ? "Replicated" : "Expired"}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
                {displayed.length === 0 && (
                  <tr>
                    <td colSpan="6" style={{ textAlign: "center", padding: "30px 0", color: "var(--text-muted)" }}>
                      {subTab === "active" ? "No active sessions at this time." : "No session history available."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </FadeSwitch>
    </div>
  );
}
