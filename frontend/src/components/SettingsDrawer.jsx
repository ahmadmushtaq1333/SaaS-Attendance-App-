import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { X, Sun, Moon, Shield, Building2, Mail, User as UserIcon, LogOut, Fingerprint, BellRing, Send, ScanLine } from "lucide-react";
import AnimatedPresence from "./ui/AnimatedPresence";
import API from "../services/api";
import { useToast } from "./ui/ToastProvider";
import { readInstantScanPref, writeInstantScanPref } from "../utils/qrToken";

export default function SettingsDrawer({
  open,
  onClose,
  user,
  lightMode,
  setLightMode,
  onLogout,
}) {
  const toast = useToast();
  const [digestEnabled, setDigestEnabled] = useState(true);
  const [digestLoading, setDigestLoading] = useState(false);
  const [sendingDigest, setSendingDigest] = useState(false);
  const [instantScanEnabled, setInstantScanEnabled] = useState(() => readInstantScanPref());

  const toggleInstantScan = () => {
    const next = !instantScanEnabled;
    setInstantScanEnabled(next);
    writeInstantScanPref(next);
    toast.success(next ? "Quorum will open straight to the QR scanner." : "Quorum will open to your dashboard overview.");
  };

  useEffect(() => {
    if (!open) return;
    const handleEsc = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleEsc);
    return () => window.removeEventListener("keydown", handleEsc);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || user?.role !== "teacher") return;
    setDigestLoading(true);
    API.get("/reports/teacher/digest-preferences/")
      .then((res) => {
        if (typeof res.data?.weekly_digest_enabled === "boolean") {
          setDigestEnabled(res.data.weekly_digest_enabled);
        }
      })
      .catch(() => {})
      .finally(() => setDigestLoading(false));
  }, [open, user?.role]);

  const toggleDigest = async () => {
    const next = !digestEnabled;
    setDigestEnabled(next);
    try {
      await API.patch("/reports/teacher/digest-preferences/", { weekly_digest_enabled: next });
      toast.success(next ? "Weekly at-risk digest enabled." : "Weekly at-risk digest paused.");
    } catch {
      setDigestEnabled(!next);
      toast.error("Could not update digest preference.");
    }
  };

  const sendTestDigest = async () => {
    setSendingDigest(true);
    try {
      const res = await API.post("/reports/teacher/digest-send/");
      toast.success(res.data?.message || "Weekly digest sent to your inbox.");
    } catch (err) {
      toast.error(err.response?.data?.error || "Could not send digest.");
    } finally {
      setSendingDigest(false);
    }
  };

  const displayName = user?.full_name || user?.email?.split("@")[0] || "User";
  const passkeysCount = user?.webauthn_credentials?.length || 0;

  return createPortal(
    <AnimatedPresence
      show={open}
      duration={210}
      enterClass="ui-backdrop-in"
      exitClass="ui-backdrop-out"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1100,
        background: "rgba(6, 11, 24, 0.58)",
        backdropFilter: "blur(6px)",
        WebkitBackdropFilter: "blur(6px)",
        display: "flex",
        justifyContent: "flex-end",
      }}
    >
      <div
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
        style={{ width: "100%", height: "100%", display: "flex", justifyContent: "flex-end" }}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Settings"
          className={open ? "ui-drawer-in" : "ui-drawer-out"}
          style={{
            width: "min(410px, 100vw)",
            height: "100%",
            background: "var(--bg-surface)",
            borderLeft: "1px solid var(--glass-border)",
            padding: 24,
            display: "flex",
            flexDirection: "column",
            gap: 20,
            overflowY: "auto",
            boxShadow: "-18px 0 54px rgba(0, 0, 0, 0.45)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div>
              <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: "var(--text-primary)" }}>
                Workspace Settings
              </h2>
              <p style={{ margin: "2px 0 0", fontSize: 12, color: "var(--text-muted)" }}>
                Appearance and account details
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close settings"
              className="btn-secondary"
              style={{ padding: 8, borderRadius: 10 }}
            >
              <X size={16} />
            </button>
          </div>

          {/* Account Summary */}
          <div
            style={{
              background: "var(--glass-a)",
              border: "1px solid var(--glass-border)",
              borderRadius: 14,
              padding: 16,
              display: "flex",
              flexDirection: "column",
              gap: 12,
            }}
          >
            <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: "0.7px" }}>
              Account Profile
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <UserIcon size={15} color="var(--emerald)" />
              <span style={{ fontSize: 14, fontWeight: 600, color: "var(--text-primary)" }}>{displayName}</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <Mail size={15} color="var(--text-muted)" />
              <span style={{ fontSize: 13, color: "var(--text-secondary)" }}>{user?.email}</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <Shield size={15} color="var(--purple)" />
              <span style={{ fontSize: 13, color: "var(--text-secondary)", textTransform: "capitalize" }}>
                Role: {user?.is_superuser ? "Administrator" : user?.role === "teacher" ? "Faculty" : user?.role || "Member"}
              </span>
            </div>
            {user?.institution_name && (
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <Building2 size={15} color="var(--cyan)" />
                <span style={{ fontSize: 13, color: "var(--text-secondary)" }}>{user.institution_name}</span>
              </div>
            )}
          </div>

          {/* Appearance */}
          <div
            style={{
              background: "var(--glass-a)",
              border: "1px solid var(--glass-border)",
              borderRadius: 14,
              padding: 16,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
            }}
          >
            <div>
              <div style={{ fontSize: 14, fontWeight: 600, color: "var(--text-primary)" }}>Theme Appearance</div>
              <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>
                Currently using {lightMode ? "Light mode" : "Dark mode"}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setLightMode?.(!lightMode)}
              className="btn-secondary"
              style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "8px 14px", fontSize: 13 }}
            >
              {lightMode ? <Moon size={14} /> : <Sun size={14} />}
              {lightMode ? "Dark Mode" : "Light Mode"}
            </button>
          </div>

          {/* Teacher Weekly At-Risk Digest (F11) */}
          {user?.role === "teacher" && (
            <div
              style={{
                background: "var(--glass-a)",
                border: "1px solid var(--glass-border)",
                borderRadius: 14,
                padding: 16,
                display: "flex",
                flexDirection: "column",
                gap: 12,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <BellRing size={16} color="var(--cyan)" />
                  <div>
                    <div style={{ fontSize: 14, fontWeight: 600, color: "var(--text-primary)" }}>
                      Weekly At-Risk Digest
                    </div>
                    <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                      Monday summary of students &lt;75%
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={digestEnabled}
                  disabled={digestLoading}
                  onClick={toggleDigest}
                  className={digestEnabled ? "btn-primary" : "btn-secondary"}
                  style={{ padding: "6px 12px", fontSize: 12 }}
                >
                  {digestEnabled ? "On" : "Off"}
                </button>
              </div>
              <button
                type="button"
                onClick={sendTestDigest}
                disabled={sendingDigest}
                className="btn-secondary"
                style={{ width: "100%", justifyContent: "center", fontSize: 12.5, padding: "8px 12px" }}
              >
                <Send size={13} /> {sendingDigest ? "Sending…" : "Send Digest Email Now"}
              </button>
            </div>
          )}

          {user?.role === "student" && (
            <>
              <div
                style={{
                  background: "var(--glass-a)",
                  border: "1px solid var(--glass-border)",
                  borderRadius: 14,
                  padding: 16,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 12,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <ScanLine size={16} color="var(--emerald)" />
                  <div>
                    <div style={{ fontSize: 14, fontWeight: 600, color: "var(--text-primary)" }}>
                      Open straight to camera
                    </div>
                    <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>
                      Launch QR scanner immediately on open
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={instantScanEnabled}
                  onClick={toggleInstantScan}
                  className={instantScanEnabled ? "btn-primary" : "btn-secondary"}
                  style={{ padding: "6px 12px", fontSize: 12, flexShrink: 0 }}
                >
                  {instantScanEnabled ? "On" : "Off"}
                </button>
              </div>

              <div
                style={{
                  background: "var(--glass-a)",
                  border: "1px solid var(--glass-border)",
                  borderRadius: 14,
                  padding: 16,
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <Fingerprint size={16} color="var(--emerald)" />
                  <span style={{ fontSize: 14, fontWeight: 600, color: "var(--text-primary)" }}>
                    Passkey Access
                  </span>
                </div>
                <p style={{ margin: 0, fontSize: 12, color: "var(--text-secondary)", lineHeight: 1.5 }}>
                  Linked biometric passkeys: {passkeysCount}.
                </p>
              </div>
            </>
          )}

          <div style={{ marginTop: "auto", paddingTop: 12, borderTop: "1px solid var(--glass-border)" }}>
            <button
              type="button"
              onClick={() => {
                onClose();
                onLogout?.();
              }}
              className="btn-danger"
              style={{ width: "100%", justifyContent: "center", padding: "10px 16px", fontSize: 13 }}
            >
              <LogOut size={15} /> Sign Out of Quorum
            </button>
          </div>
        </div>
      </div>
    </AnimatedPresence>,
    document.body
  );
}
