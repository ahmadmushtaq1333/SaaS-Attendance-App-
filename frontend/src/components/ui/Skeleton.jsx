export function SkeletonBlock({ width = "100%", height = 16, radius = 8, style }) {
  return (
    <div
      className="skeleton-block"
      aria-hidden="true"
      style={{ width, height, borderRadius: radius, ...style }}
    />
  );
}

export function SkeletonKpiRow({ count = 4 }) {
  return (
    <div className="admin-kpi-grid" aria-busy="true" aria-label="Loading metrics">
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          style={{
            background: "var(--glass-a)",
            border: "1px solid var(--glass-border)",
            borderRadius: 16,
            padding: "18px 16px",
            display: "flex",
            flexDirection: "column",
            gap: 10,
          }}
        >
          <SkeletonBlock width={36} height={36} radius={10} />
          <SkeletonBlock width="45%" height={26} radius={8} />
          <SkeletonBlock width="65%" height={12} radius={6} />
        </div>
      ))}
    </div>
  );
}

export function SkeletonTable({ rows = 5, columns = 4 }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }} aria-busy="true" aria-label="Loading table">
      {Array.from({ length: rows }).map((_, rIdx) => (
        <div
          key={rIdx}
          style={{
            display: "grid",
            gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
            gap: 12,
            padding: "12px 14px",
            borderRadius: 10,
            background: "rgba(255,255,255,0.025)",
            border: "1px solid rgba(255,255,255,0.05)",
          }}
        >
          {Array.from({ length: columns }).map((__, cIdx) => (
            <SkeletonBlock key={cIdx} height={14} width={cIdx === 0 ? "80%" : "60%"} />
          ))}
        </div>
      ))}
    </div>
  );
}

export function SkeletonPage() {
  return (
    <div className="ui-fade-in" style={{ display: "flex", flexDirection: "column", gap: 18, padding: "8px 0" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 8, flex: 1 }}>
          <SkeletonBlock width={220} height={26} radius={8} />
          <SkeletonBlock width={320} height={14} radius={6} />
        </div>
        <SkeletonBlock width={140} height={42} radius={12} />
      </div>
      <SkeletonKpiRow count={4} />
      <div
        style={{
          background: "var(--glass-b)",
          border: "1px solid var(--glass-border)",
          borderRadius: 16,
          padding: 20,
        }}
      >
        <SkeletonTable rows={5} columns={4} />
      </div>
    </div>
  );
}
