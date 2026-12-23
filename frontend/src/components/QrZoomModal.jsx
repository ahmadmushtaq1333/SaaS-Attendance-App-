import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { X, RefreshCw, Pause, Play, Plus, Users, CheckCircle2 } from "lucide-react";
import QRCodeDisplay from "./QRCodeDisplay";
import AnimatedPresence from "./ui/AnimatedPresence";

/**
 * QrZoomModal — Projector Mode
 *
 * Focus-trapped fullscreen projection modal with smooth fade-in/out,
 * course title, live present counter, last scan toast, and pause/+5m controls.
 */
export default function QrZoomModal({
  open = true,
  qrCode,
  tokenUuid,
  timeLeft,
  rotationInterval = 10,
  loading,
  courseName = "",
  sessionNumber = null,
  topic = "",
  presentCount = 0,
  totalEnrolled = 0,
  isPaused = false,
  lastScan = null,
  onTogglePause,
  onExtend5m,
  onForceRotate,
  onClose,
}) {
  const closeBtnRef = useRef(null);
  const previousFocusRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement;
    const raf = requestAnimationFrame(() => closeBtnRef.current?.focus());

    const handleKeyDown = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose?.();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("keydown", handleKeyDown);
      if (previousFocusRef.current && typeof previousFocusRef.current.focus === "function") {
        previousFocusRef.current.focus();
      }
    };
  }, [open, onClose]);

  const isUrgent = timeLeft <= Math.max(2, Math.floor(rotationInterval * 0.3));
  const progressPct = Math.max(0, Math.min(100, (timeLeft / rotationInterval) * 100));

  return createPortal(
    <AnimatedPresence
      show={open}
      duration={190}
      enterClass="ui-backdrop-in"
      exitClass="ui-backdrop-out"
      className="qr-zoom-backdrop"
      style={{ zIndex: 1200 }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Attendance QR Code Fullscreen"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose?.();
        }}
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: 20,
        }}
      >
        <button
          ref={closeBtnRef}
          type="button"
          onClick={onClose}
          className="btn-secondary"
          aria-label="Close fullscreen view"
          style={{
            position: "fixed",
            top: 20,
            right: 20,
            padding: "10px 16px",
            gap: 6,
            zIndex: 1201,
            borderRadius: 10,
            minHeight: 42,
          }}
        >
          <X size={18} /> Close
        </button>

        {/* Projection Card Container */}
        <div className={`qr-zoom-card ${open ? "ui-modal-in" : "ui-modal-out"}`} style={{ maxWidth: 520, width: "100%" }}>
          {(courseName || totalEnrolled > 0) && (
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, width: "100%", marginBottom: 14, flexWrap: "wrap" }}>
              <div style={{ minWidth: 0, textAlign: "left" }}>
                {courseName && (
                  <div style={{ fontSize: 16, fontWeight: 700, color: "var(--text-primary)" }}>
                    {courseName}
                    {sessionNumber ? ` · Session ${sessionNumber}` : ""}
                  </div>
                )}
                {topic && (
                  <div style={{ fontSize: 12.5, color: "var(--text-muted)", marginTop: 2 }}>{topic}</div>
                )}
              </div>
              <div className="badge badge-good" style={{ fontSize: 13, padding: "6px 12px", display: "inline-flex", alignItems: "center", gap: 6 }}>
                <Users size={14} /> {presentCount} / {totalEnrolled} Present
              </div>
            </div>
          )}

          <div className="qr-zoom-qr-box" style={{ position: "relative" }}>
            {isPaused ? (
              <div
                style={{
                  width: Math.min(360, Math.floor(window.innerWidth * 0.68)),
                  height: Math.min(360, Math.floor(window.innerWidth * 0.68)),
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 10,
                  color: "#1e293b",
                  textAlign: "center",
                  padding: 24,
                }}
              >
                <Pause size={44} color="#d97706" />
                <div style={{ fontSize: 18, fontWeight: 800 }}>Scanning Paused</div>
                <div style={{ fontSize: 13, color: "#475569" }}>Resume scanning to display a fresh QR code.</div>
              </div>
            ) : (
              <QRCodeDisplay
                value={tokenUuid}
                fallbackSrc={qrCode}
                size={Math.min(380, Math.floor(window.innerWidth * 0.68))}
                style={{
                  maxWidth: "min(380px, 70vw, 58vh)",
                  maxHeight: "min(380px, 70vw, 58vh)",
                }}
                alt="Fullscreen Live Attendance QR Code"
              />
            )}
          </div>

          <div
            style={{
              marginTop: 18,
              textAlign: "center",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 10,
              width: "100%",
            }}
          >
            {!isPaused && (
              <>
                <div className={`countdown-badge ${isUrgent ? "urgent" : ""}`}>
                  <RefreshCw size={14} className={isUrgent || loading ? "animate-spin" : ""} />
                  <span>Code rotates in {timeLeft}s</span>
                </div>

                <div className="progress-bar" style={{ width: "min(280px, 70vw)", height: 6 }}>
                  <div className={`progress-fill ${isUrgent ? "danger" : ""}`} style={{ width: `${progressPct}%` }} />
                </div>
              </>
            )}

            {lastScan && (
              <div
                key={lastScan.id}
                className="ui-fade-in"
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  padding: "5px 12px",
                  borderRadius: 99,
                  background: "var(--tier-safe-bg)",
                  border: "1px solid var(--tier-safe-border)",
                  color: "var(--tier-safe)",
                  fontSize: 12.5,
                  fontWeight: 600,
                }}
              >
                <CheckCircle2 size={13} /> Just scanned: {lastScan.name} ({lastScan.regNo})
              </div>
            )}

            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "center", marginTop: 4 }}>
              {onForceRotate && !isPaused && (
                <button type="button" onClick={onForceRotate} className="btn-secondary" style={{ fontSize: 12.5, padding: "7px 12px" }} disabled={loading}>
                  <RefreshCw size={13} /> Rotate Now
                </button>
              )}
              {onTogglePause && (
                <button type="button" onClick={onTogglePause} className="btn-secondary" style={{ fontSize: 12.5, padding: "7px 12px" }}>
                  {isPaused ? <><Play size={13} /> Resume</> : <><Pause size={13} /> Pause</>}
                </button>
              )}
              {onExtend5m && (
                <button type="button" onClick={onExtend5m} className="btn-secondary" style={{ fontSize: 12.5, padding: "7px 12px" }}>
                  <Plus size={13} /> 5 min
                </button>
              )}
            </div>

            <p style={{ margin: 0, fontSize: 12, color: "var(--text-muted)" }}>
              Scan with Quorum or your phone&apos;s camera · Press ESC to exit.
            </p>
          </div>
        </div>
      </div>
    </AnimatedPresence>,
    document.body
  );
}
