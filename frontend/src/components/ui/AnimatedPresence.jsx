import { useEffect, useState } from "react";

/**
 * Keeps children mounted long enough to play a smooth exit fade-out animation
 * before unmounting from the DOM.
 */
export default function AnimatedPresence({
  show,
  duration = 180,
  enterClass = "ui-fade-in",
  exitClass = "ui-fade-out",
  className = "",
  style,
  onExited,
  children,
}) {
  const [shouldRender, setShouldRender] = useState(show);
  const [isExiting, setIsExiting] = useState(false);

  useEffect(() => {
    if (show) {
      setShouldRender(true);
      setIsExiting(false);
      return;
    }
    if (shouldRender) {
      setIsExiting(true);
      const timer = setTimeout(() => {
        setShouldRender(false);
        setIsExiting(false);
        onExited?.();
      }, duration);
      return () => clearTimeout(timer);
    }
  }, [show, duration, shouldRender, onExited]);

  if (!shouldRender) return null;

  const animClass = isExiting ? exitClass : enterClass;
  return (
    <div
      className={`${animClass} ${className}`.trim()}
      style={{
        ...(isExiting ? { pointerEvents: "none" } : null),
        ...style,
      }}
    >
      {children}
    </div>
  );
}

/**
 * Single-layer synchronous view transition keyed directly on `activeKey`.
 * Animates on the exact same paint as the new view — zero 1-frame flash,
 * zero overlapping glass-card ghosting, and zero height/scrollbar jump.
 */
export function FadeSwitch({
  activeKey,
  className = "",
  style,
  children,
}) {
  return (
    <div
      key={activeKey}
      className={`ui-view-enter ${className}`.trim()}
      style={{
        width: "100%",
        ...style,
      }}
    >
      {children}
    </div>
  );
}
