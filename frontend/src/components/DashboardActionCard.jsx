import { useState } from "react";
import { ArrowRight } from "lucide-react";

/**
 * Accessible action launcher card with valid color-mix() tinting and keyboard focus support.
 */
export default function DashboardActionCard({
  icon: Icon,
  color = "var(--emerald)",
  title,
  description,
  stats,
  onClick,
  buttonText,
  badge,
}) {
  const [hover, setHover] = useState(false);

  return (
    <button
      type="button"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onClick={onClick}
      className="focus-ring"
      style={{
        width: "100%",
        textAlign: "left",
        fontFamily: "inherit",
        background: "var(--glass-a)",
        border: "1px solid var(--glass-border)",
        borderRadius: 16,
        padding: 22,
        display: "flex",
        flexDirection: "column",
        gap: 16,
        transition: "transform 0.22s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.22s ease, border-color 0.22s ease",
        transform: hover ? "translateY(-3px)" : "none",
        boxShadow: hover ? "0 16px 36px rgba(0, 0, 0, 0.16)" : "0 4px 12px rgba(0, 0, 0, 0.04)",
        borderColor: hover ? `color-mix(in srgb, ${color} 45%, transparent)` : "var(--glass-border)",
        position: "relative",
        overflow: "hidden",
        cursor: "pointer",
      }}
    >
      <div
        aria-hidden="true"
        style={{
          position: "absolute",
          top: 0,
          right: 0,
          width: 120,
          height: 120,
          background: color,
          opacity: 0.06,
          borderRadius: "50%",
          transform: hover ? "translate(25%,-25%) scale(1.1)" : "translate(30%,-30%)",
          transition: "transform 0.3s ease",
          pointerEvents: "none",
        }}
      />
      <div style={{ display: "flex", alignItems: "center", gap: 14, width: "100%" }}>
        <div
          aria-hidden="true"
          style={{
            width: 44,
            height: 44,
            borderRadius: 12,
            background: `color-mix(in srgb, ${color} 15%, transparent)`,
            border: `1px solid color-mix(in srgb, ${color} 28%, transparent)`,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color,
            transform: hover ? "scale(1.05)" : "none",
            transition: "transform 0.2s ease",
            flexShrink: 0,
          }}
        >
          <Icon size={21} />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: "var(--text-primary)" }}>
              {title}
            </h3>
            {badge}
          </div>
          <p style={{ margin: "3px 0 0", fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.45 }}>
            {description}
          </p>
        </div>
      </div>

      {stats && (
        <div
          style={{
            display: "flex",
            gap: 16,
            padding: "12px 14px",
            background: "var(--glass-c)",
            borderRadius: 10,
            border: "1px solid var(--glass-inner)",
            width: "100%",
          }}
        >
          {stats.map((stat, i) => (
            <div key={i} style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 11, color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: "0.5px" }}>
                {stat.label}
              </div>
              <div style={{ fontSize: 18, fontWeight: 700, color: stat.color || "var(--text-primary)", marginTop: 2 }}>
                {stat.value}
              </div>
            </div>
          ))}
        </div>
      )}

      <div
        style={{
          marginTop: "auto",
          width: "100%",
          minHeight: 42,
          padding: "10px 16px",
          borderRadius: 10,
          background: color,
          color: "#fff",
          fontWeight: 600,
          fontSize: 13,
          boxShadow: `0 6px 16px color-mix(in srgb, ${color} 32%, transparent)`,
          opacity: hover ? 1 : 0.92,
          display: "flex",
          justifyContent: "center",
          alignItems: "center",
          gap: 6,
          transition: "opacity 0.18s ease",
        }}
      >
        {buttonText} <ArrowRight size={14} aria-hidden="true" />
      </div>
    </button>
  );
}
