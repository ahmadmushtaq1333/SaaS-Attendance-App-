import { useEffect } from "react";
import { createPortal } from "react-dom";
import { X, Sun, Moon, Shield, Building2, Mail, User as UserIcon, LogOut, Fingerprint } from "lucide-react";
import AnimatedPresence from "./ui/AnimatedPresence";

export default function SettingsDrawer({
  open,
  onClose,
  user,
  lightMode,
  setLightMode,
  onLogout,
}) {
  useEffect(() => {
    if (!open) return;
    const handleEsc = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleEsc);
    return () => window.removeEventListener("keydown", handleEsc);
  }, [open, onClose]);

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
          {/* Header */}
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div>
              <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: "var(--text-primary)" }}>
                Workspace Settings
              </h2>
              <p style={{ margin: "2px 0 0", fontSize: 12, color: "var(--text-muted)" }}>
                Preferences, appearance, and account security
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
                Role: {user?.is_superuser ? "System Superuser" : user?.role}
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
                Currently using {lightMode ? "Light Glass" : "Midnight Dark"}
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

          {/* Security & Biometric Status */}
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
                Security & Session
              </span>
            </div>
            <p style={{ margin: 0, fontSize: 12, color: "var(--text-secondary)", lineHeight: 1.5 }}>
              {user?.role === "student"
                ? `Registered WebAuthn passkeys: ${passkeysCount}. Daily device locks reset automatically at local midnight (Asia/Karachi).`
                : "HTTPOnly JWT cookie rotation is active. Administrative actions are logged to the immutable audit trail."}
            </p>
          </div>

          <div style={{ marginTop: "auto", paddingTop: 12, borderTop: "1px solid rgba(255,255,255,0.08)" }}>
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
