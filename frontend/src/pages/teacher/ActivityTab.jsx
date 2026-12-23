import { useCallback, useEffect, useState } from "react";
import { Activity, RotateCcw, RefreshCw, AlertCircle, ShieldCheck } from "lucide-react";
import API from "../../services/api";
import { formatLocalDate } from "../../utils/date";
import { SkeletonTable } from "../../components/ui/Skeleton";
import { useToast } from "../../components/ui/ToastProvider";
import { teacherCache } from "../../utils/teacherCache";

export default function ActivityTab({ embedded = false, onSessionRestored }) {
  const toast = useToast();
  const [items, setItems] = useState(() => teacherCache.activity || []);
  const [loading, setLoading] = useState(!teacherCache.activity);
  const [error, setError] = useState("");
  const [restoringId, setRestoringId] = useState(null);

  const fetchActivity = useCallback(async () => {
    if (!teacherCache.activity) setLoading(true);
    setError("");
    try {
      const res = await API.get("/auth/teacher-activity/");
      const next = res.data?.items || [];
      teacherCache.activity = next;
      setItems(next);
    } catch (err) {
      if (!teacherCache.activity) {
        setError(err.response?.data?.error || "Failed to load activity log.");
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchActivity();
  }, [fetchActivity]);

  const handleRestore = async (sessionId) => {
    setRestoringId(sessionId);
    try {
      await API.post(`/sessions/${sessionId}/restore/`);
      toast.success("Session restored cleanly.");
      await fetchActivity();
      onSessionRestored?.();
    } catch (err) {
      toast.error(err.response?.data?.error || "Could not restore session.");
    } finally {
      setRestoringId(null);
    }
  };

  return (
    <div
      className={embedded ? "" : "panel-pad glass-b"}
      style={{
        borderRadius: embedded ? 0 : 16,
        display: "flex",
        flexDirection: "column",
        gap: 14,
      }}
    >
      {embedded ? (
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <button type="button" onClick={fetchActivity} className="btn-secondary" style={{ padding: "6px 11px", fontSize: 12 }}>
            <RefreshCw size={12} className={loading ? "animate-spin" : ""} /> Refresh
          </button>
        </div>
      ) : (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <div style={{ width: 44, height: 44, borderRadius: 12, background: "var(--emerald-dim)", border: "1px solid var(--tier-safe-border)", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <Activity size={22} color="var(--emerald)" />
            </div>
            <div>
              <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>Activity &amp; Recovery Log</h2>
              <p style={{ margin: 0, fontSize: 13, color: "var(--text-muted)" }}>
                Your recent overrides, warning dispatches, and deleted session recovery
              </p>
            </div>
          </div>
          <button type="button" onClick={fetchActivity} className="btn-secondary" style={{ padding: "8px 12px", fontSize: 12.5 }}>
            <RefreshCw size={13} className={loading ? "animate-spin" : ""} /> Refresh
          </button>
        </div>
      )}

      {error ? (
        <div className="alert alert-danger" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={{ display: "flex", alignItems: "center", gap: 8 }}><AlertCircle size={15} /> {error}</span>
          <button type="button" onClick={fetchActivity} className="btn-secondary" style={{ fontSize: 12 }}>Retry</button>
        </div>
      ) : loading ? (
        <SkeletonTable rows={5} columns={3} />
      ) : items.length === 0 ? (
        <p className="text-meta" style={{ padding: "24px 0", textAlign: "center", margin: 0 }}>
          No recorded teacher actions yet.
        </p>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {items.map((item) => (
            <div
              key={item.id}
              className="glass-c"
              style={{
                padding: "12px 14px",
                borderRadius: 12,
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 10,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                <ShieldCheck size={16} color="var(--emerald)" style={{ flexShrink: 0 }} />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--text-primary)" }}>
                    {item.action_label}
                    {item.target_label ? ` — ${item.target_label}` : ""}
                  </div>
                  <div className="text-meta" style={{ fontSize: 11.5, marginTop: 2 }}>
                    {formatLocalDate(item.created_at)}
                  </div>
                </div>
              </div>

              {item.can_restore && (
                <button
                  type="button"
                  onClick={() => handleRestore(item.target_id)}
                  disabled={restoringId === item.target_id}
                  className="btn-primary teacher-touch-btn"
                  style={{ padding: "6px 12px", fontSize: 12 }}
                >
                  <RotateCcw size={13} /> {restoringId === item.target_id ? "Restoring…" : "Restore Session"}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
