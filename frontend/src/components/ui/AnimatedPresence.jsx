import { useEffect, useRef, useState } from "react";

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
 * Smoothly fades out the previous view (freezing its last rendered frame in a ref
 * with zero extra state re-renders) before fading in the next view whenever `activeKey` changes.
 */
export function FadeSwitch({
  activeKey,
  fadeOutDuration = 135,
  className = "",
  style,
  children,
}) {
  const [displayKey, setDisplayKey] = useState(activeKey);
  const [isEntering, setIsEntering] = useState(false);
  const lastLiveNodeRef = useRef(children);

  const isTransitioningOut = activeKey !== displayKey;

  if (!isTransitioningOut) {
    lastLiveNodeRef.current = children;
  }

  useEffect(() => {
    if (!isTransitioningOut) return;
    const timer = setTimeout(() => {
      setDisplayKey(activeKey);
      setIsEntering(true);
    }, fadeOutDuration);
    return () => clearTimeout(timer);
  }, [activeKey, isTransitioningOut, fadeOutDuration]);

  useEffect(() => {
    if (!isEntering) return;
    const done = setTimeout(() => setIsEntering(false), 230);
    return () => clearTimeout(done);
  }, [isEntering, displayKey]);

  const phaseClass = isTransitioningOut ? "ui-fade-out" : isEntering ? "ui-fade-in" : "";

  return (
    <div
      key={displayKey}
      className={`${phaseClass} ${className}`.trim()}
      style={{
        ...(isTransitioningOut ? { pointerEvents: "none" } : null),
        ...style,
      }}
    >
      {isTransitioningOut ? lastLiveNodeRef.current : children}
    </div>
  );
}
