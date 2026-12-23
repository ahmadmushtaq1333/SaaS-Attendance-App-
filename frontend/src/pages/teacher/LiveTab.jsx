import { useState, useEffect } from "react";
import {
  Zap, RefreshCw, Maximize2, Pause, Play, Plus, BookOpen, ShieldCheck,
  ClipboardCheck, Edit3, Check, Wifi, WifiOff, Clock, StopCircle
} from "lucide-react";
import QRCodeDisplay from "../../components/QRCodeDisplay";
import QrZoomModal from "../../components/QrZoomModal";
import ReplicateAttendanceButton from "../../components/ReplicateAttendanceButton";
import RosterPanel from "../../components/teacher/RosterPanel";
import RollCallModal from "../../components/teacher/RollCallModal";
import ConfirmModal from "../../components/ui/ConfirmModal";
import { buildScanUrl } from "../../utils/qrToken";

export default function LiveTab({
  courses = [],
  activeSession = null,
  sessionTimeLeft = 0,
  rotationInterval = 10,
  setRotationInterval,
  tokenUuid = null,
  scanUrl = null,
  qrCode = null,
  qrTimeLeft = 10,
  qrLoading = false,
  forceRotate,
  roster = null,
  rosterLoading = false,
  recentScans = [],
  isWsConnected = false,
  rosterSearchRef = null,
  isZoomed = false,
  setIsZoomed,
  onStopSession,
  onExtendSession,
  onTogglePause,
  onUpdateTopic,
  onToggleStudent,
  onOpenStudent,
  onGoCourses,
  onReplicated,
}) {
  const [editingTopic, setEditingTopic] = useState(false);
  const [topicDraft, setTopicDraft] = useState(activeSession?.topic || "");
  const [rollCallOpen, setRollCallOpen] = useState(false);
  const [confirmStopOpen, setConfirmStopOpen] = useState(false);

  useEffect(() => {
    setTopicDraft(activeSession?.topic || "");
    setEditingTopic(false);
  }, [activeSession?.id, activeSession?.topic]);

  const formatTime = (secs) => `${Math.floor(secs / 60)}m ${(secs % 60).toString().padStart(2, "0")}s`;

  if (!activeSession) {
    return (
      <div className="panel-pad glass-b" style={{ borderRadius: 16, textAlign: "center", padding: "52px 24px" }}>
        <div style={{ width: 64, height: 64, margin: "0 auto 16px", background: "var(--emerald-dim)", borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center" }}>
          <ShieldCheck size={30} color="var(--emerald)" strokeWidth={1.6} />
        </div>
        <h2 style={{ margin: 0, fontSize: 19, fontWeight: 700 }}>No Active Session</h2>
        <p className="text-meta" style={{ marginTop: 8, maxWidth: 420, marginInline: "auto", fontSize: 13.5 }}>
          Start a live attendance session from My Courses or the Overview quick-start bar to project a rotating QR code.
        </p>
        <button type="button" onClick={onGoCourses} className="btn-primary teacher-touch-btn" style={{ marginTop: 18, gap: 6 }}>
          <BookOpen size={15} /> Open My Courses
        </button>
      </div>
    );
  }

  const liveCourse = courses.find((c) => c.id === activeSession.course);
  const presentCount = roster?.present_count ?? roster?.students?.filter((s) => s.is_present).length ?? 0;
  const totalEnrolled = roster?.total_enrolled ?? roster?.students?.length ?? 0;
  const attendancePercentage = totalEnrolled > 0 ? ((presentCount / totalEnrolled) * 100).toFixed(1) : "0.0";
  const isPaused = Boolean(activeSession.is_paused);
  const isUrgent = qrTimeLeft <= Math.max(2, Math.floor(rotationInterval * 0.3));
  const progressPct = Math.max(0, Math.min(100, (qrTimeLeft / rotationInterval) * 100));

  const elapsedMinutes = activeSession.start_time
    ? Math.floor((Date.now() - new Date(activeSession.start_time).getTime()) / 60000)
    : 0;
  const inLateWindow = elapsedMinutes >= 10;

  const handleSaveTopic = async () => {
    await onUpdateTopic?.(activeSession.id, topicDraft.trim());
    setEditingTopic(false);
  };

  const handleStopClick = () => {
    if (sessionTimeLeft > 600) {
      setConfirmStopOpen(true);
    } else {
      onStopSession?.();
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <ConfirmModal
        open={confirmStopOpen}
        title="End Live Attendance Session?"
        description={`There is still ${formatTime(sessionTimeLeft)} remaining. Ending now immediately stops students from scanning.`}
        confirmLabel="End Session"
        variant="danger"
        onConfirm={() => {
          setConfirmStopOpen(false);
          onStopSession?.();
        }}
        onCancel={() => setConfirmStopOpen(false)}
      />

      {/* Top Live Status Banner */}
      <div className="glass-b panel-pad" style={{ borderRadius: 16, display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
          <div style={{ width: 44, height: 44, borderRadius: 12, background: "var(--emerald-dim)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
            <Zap size={22} color="var(--emerald)" />
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>
                {activeSession.course_name || liveCourse?.name || "Live Attendance"}
              </h2>
              {activeSession.session_number && (
                <span
                  className="badge"
                  style={{
                    background: "var(--glass-c)",
                    border: "1px solid var(--glass-border)",
                    color: "var(--text-primary)",
                    fontSize: 11,
                    fontWeight: 700,
                  }}
                >
                  Session {activeSession.session_number}
                </span>
              )}
              {isPaused ? (
                <span className="badge badge-warning" style={{ fontSize: 11 }}>Paused</span>
              ) : (
                <span className="badge badge-good" style={{ fontSize: 11, display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <span className="pulse-dot" style={{ width: 6, height: 6 }} /> Live · {formatTime(sessionTimeLeft)}
                </span>
              )}
              {inLateWindow && (
                <span className="badge badge-warning" style={{ fontSize: 11, display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <Clock size={11} /> Late Window (+{elapsedMinutes}m)
                </span>
              )}
            </div>

            {/* Inline Topic Editor */}
            {editingTopic ? (
              <div style={{ display: "flex", gap: 6, marginTop: 6, alignItems: "center", flexWrap: "wrap" }}>
                <input
                  type="text"
                  maxLength={255}
                  className="form-input"
                  value={topicDraft}
                  onChange={(e) => setTopicDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleSaveTopic();
                    if (e.key === "Escape") setEditingTopic(false);
                  }}
                  placeholder="Enter lecture topic…"
                  style={{ padding: "5px 10px", fontSize: 12.5, width: "min(280px, 60vw)" }}
                  autoFocus
                />
                <button type="button" onClick={handleSaveTopic} className="btn-primary" style={{ padding: "5px 10px", fontSize: 12 }}>
                  <Check size={13} /> Save
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setEditingTopic(true)}
                style={{
                  background: "none",
                  border: "none",
                  padding: "2px 0",
                  marginTop: 4,
                  color: "var(--text-muted)",
                  fontSize: 12.5,
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                  fontFamily: "inherit",
                }}
              >
                <Edit3 size={12} />
                {activeSession.topic ? `Topic: ${activeSession.topic}` : "Add lecture topic…"}
              </button>
            )}
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span
            className="badge"
            style={{
              background: isWsConnected ? "var(--tier-safe-bg)" : "var(--glass-c)",
              color: isWsConnected ? "var(--tier-safe)" : "var(--text-muted)",
              border: "1px solid var(--glass-border)",
              fontSize: 11.5,
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
            }}
          >
            {isWsConnected ? <Wifi size={12} /> : <WifiOff size={12} />}
            {isWsConnected ? "Real-time Stream" : "Sync Polling (5s)"}
          </span>

          <button
            type="button"
            onClick={() => setRollCallOpen(true)}
            className="btn-secondary teacher-touch-btn"
            style={{ fontSize: 12.5, padding: "7px 12px" }}
          >
            <ClipboardCheck size={14} /> Roll-Call Grid
          </button>
        </div>
      </div>

      {/* Two-Column Split: QR Presentation (Left) + Searchable Live Roster (Right) */}
      <div className="live-split-grid">
        {/* Left: QR Presenter & Controls */}
        <div className="glass-b panel-pad" style={{ borderRadius: 16, display: "flex", flexDirection: "column", alignItems: "center", gap: 16 }}>
          {/* Big Live Stats */}
          <div
            style={{
              display: "flex",
              width: "100%",
              padding: "12px 14px",
              background: "var(--emerald-dim)",
              border: "1px solid rgba(79, 142, 247, 0.22)",
              borderRadius: 12,
              justifyContent: "space-around",
              alignItems: "center",
            }}
          >
            <div style={{ textAlign: "center" }}>
              <div className="text-meta" style={{ fontSize: 11 }}>Present / Total</div>
              <div style={{ fontSize: 22, fontWeight: 800, color: "var(--emerald)" }}>
                {presentCount} / {totalEnrolled}
              </div>
            </div>
            <div style={{ height: 34, width: 1, background: "var(--glass-border)" }} />
            <div style={{ textAlign: "center" }}>
              <div className="text-meta" style={{ fontSize: 11 }}>Attendance Rate</div>
              <div style={{ fontSize: 22, fontWeight: 800, color: "var(--cyan)" }}>{attendancePercentage}%</div>
            </div>
          </div>

          {/* QR Box */}
          {isPaused ? (
            <div
              style={{
                width: 220,
                height: 220,
                borderRadius: 16,
                background: "var(--tier-warning-bg)",
                border: "1px dashed var(--tier-warning-border)",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                gap: 8,
                padding: 20,
                textAlign: "center",
              }}
            >
              <Pause size={32} color="var(--warning)" />
              <div style={{ fontSize: 15, fontWeight: 700, color: "var(--text-primary)" }}>Scanning Paused</div>
              <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                Resume to display a fresh rotating QR code.
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setIsZoomed(true)}
              title="Click or press Q for Projector Mode"
              aria-label="Open projector fullscreen QR view"
              style={{
                background: "none",
                border: "none",
                padding: 0,
                cursor: "pointer",
                position: "relative",
              }}
            >
              <div className="qr-ring" style={{ position: "relative" }}>
                <QRCodeDisplay
                  value={buildScanUrl(tokenUuid, scanUrl)}
                  fallbackSrc={qrCode}
                  size={216}
                  alt="Attendance QR Code"
                />
                <div
                  style={{
                    position: "absolute",
                    bottom: 10,
                    right: 10,
                    background: "rgba(0,0,0,0.75)",
                    color: "#fff",
                    padding: 6,
                    borderRadius: 8,
                    display: "flex",
                    alignItems: "center",
                  }}
                >
                  <Maximize2 size={14} />
                </div>
              </div>
            </button>
          )}

          {!isPaused && (
            <div style={{ fontSize: 12, color: "var(--text-muted)", textAlign: "center", marginTop: -6 }}>
              Scan with Quorum or your phone&apos;s camera
            </div>
          )}

          {/* Rotation Controls */}
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8, width: "100%" }}>
            <div style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "4px 8px", background: "var(--glass-c)", borderRadius: 10, border: "1px solid var(--glass-border)" }}>
              <span className="text-meta" style={{ fontSize: 12, fontWeight: 600 }}>Rotation:</span>
              {[10, 5].map((sec) => (
                <button
                  key={sec}
                  type="button"
                  onClick={() => setRotationInterval(sec)}
                  className={rotationInterval === sec ? "btn-primary" : "btn-secondary"}
                  style={{ padding: "6px 12px", fontSize: 12, borderRadius: 7, minHeight: 34 }}
                >
                  {sec}s
                </button>
              ))}
            </div>

            {!isPaused && (
              <>
                <div className={`countdown-badge ${isUrgent ? "urgent" : ""}`}>
                  <RefreshCw size={13} className={isUrgent || qrLoading ? "animate-spin" : ""} />
                  Code rotates in {qrTimeLeft}s
                </div>
                <div className="progress-bar" style={{ width: "min(230px, 75vw)" }}>
                  <div className={`progress-fill ${isUrgent ? "danger" : ""}`} style={{ width: `${progressPct}%` }} />
                </div>
              </>
            )}
          </div>

          {/* Action Controls Grid */}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, justifyContent: "center", width: "100%" }}>
            {!isPaused && (
              <button
                type="button"
                onClick={forceRotate}
                disabled={qrLoading}
                className="btn-secondary teacher-touch-btn"
                style={{ fontSize: 12.5, padding: "8px 12px" }}
                title="Invalidate current QR immediately & mint a new one (Shortcut: R)"
              >
                <RefreshCw size={13} className={qrLoading ? "animate-spin" : ""} /> Force Rotate
              </button>
            )}

            <button
              type="button"
              onClick={onTogglePause}
              className="btn-secondary teacher-touch-btn"
              style={{ fontSize: 12.5, padding: "8px 12px" }}
            >
              {isPaused ? <><Play size={13} /> Resume</> : <><Pause size={13} /> Pause</>}
            </button>

            <button
              type="button"
              onClick={() => onExtendSession?.(5)}
              className="btn-secondary teacher-touch-btn"
              style={{ fontSize: 12.5, padding: "8px 12px" }}
            >
              <Plus size={13} /> 5m
            </button>

            <button
              type="button"
              onClick={() => setIsZoomed(true)}
              className="btn-secondary teacher-touch-btn"
              style={{ fontSize: 12.5, padding: "8px 12px" }}
              title="Projector Fullscreen (Shortcut: Q)"
            >
              <Maximize2 size={13} /> Projector
            </button>

            <ReplicateAttendanceButton
              sourceSessionId={activeSession.id}
              sourceCourse={
                liveCourse
                  ? { id: liveCourse.id, name: liveCourse.name }
                  : { id: activeSession.course, name: activeSession.course_name || "Current Course" }
              }
              sourceStartTime={activeSession.start_time}
              linkedCourses={liveCourse?.linked_courses || []}
              onSuccess={() => onReplicated?.()}
            />

            <button
              type="button"
              onClick={handleStopClick}
              className="btn-danger teacher-touch-btn"
              style={{ fontSize: 12.5, padding: "8px 14px" }}
              title="End Session (Shortcut: E)"
            >
              <StopCircle size={13} /> End Session
            </button>
          </div>
        </div>

        {/* Right: Searchable Live Roster + Scan Feed */}
        <RosterPanel
          roster={roster}
          loading={rosterLoading}
          recentScans={recentScans}
          sessionStartTime={activeSession.start_time}
          searchInputRef={rosterSearchRef}
          onToggleStudent={onToggleStudent}
          onOpenStudent={(studentId) => onOpenStudent?.(activeSession.course, studentId)}
        />
      </div>

      {/* Projector Fullscreen Modal */}
      <QrZoomModal
        open={isZoomed && Boolean(activeSession)}
        tokenUuid={buildScanUrl(tokenUuid, scanUrl)}
        qrCode={qrCode}
        timeLeft={qrTimeLeft}
        rotationInterval={rotationInterval}
        loading={qrLoading}
        courseName={activeSession.course_name || liveCourse?.name || ""}
        sessionNumber={activeSession.session_number || null}
        topic={activeSession.topic || ""}
        presentCount={presentCount}
        totalEnrolled={totalEnrolled}
        isPaused={isPaused}
        lastScan={recentScans[0] || null}
        onTogglePause={onTogglePause}
        onExtend5m={() => onExtendSession?.(5)}
        onForceRotate={forceRotate}
        onClose={() => setIsZoomed(false)}
      />

      {/* Quick Manual Roll-Call Modal */}
      <RollCallModal
        open={rollCallOpen}
        courseName={activeSession.course_name || liveCourse?.name || ""}
        students={roster?.students || []}
        onToggleStudent={onToggleStudent}
        onClose={() => setRollCallOpen(false)}
      />
    </div>
  );
}
