import { useEffect, useState } from "react";

/**
 * Keeps children mounted long enough to play a smooth exit fade-out animation
 * before unmounting from the DOM.
 */
export default function AnimatedPresence({
  show,
  duration = 190,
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
 * Smoothly fades out the previous view (without unmounting/remounting it mid-exit)
 * before fading in the next view whenever `activeKey` changes.
 */
export function FadeSwitch({
  activeKey,
  fadeOutDuration = 165,
  className = "",
  style,
  children,
}) {
  const [displayKey, setDisplayKey] = useState(activeKey);
  const [lastLiveNode, setLastLiveNode] = useState(children);

  const isTransitioningOut = activeKey !== displayKey;

  useEffect(() => {
    if (!isTransitioningOut) {
      setLastLiveNode(children);
    }
  }, [isTransitioningOut, children]);

  useEffect(() => {
    if (!isTransitioningOut) return;
    const timer = setTimeout(() => {
      setDisplayKey(activeKey);
    }, fadeOutDuration);
    return () => clearTimeout(timer);
  }, [activeKey, isTransitioningOut, fadeOutDuration]);

  return (
    <div
      key={displayKey}
      className={`${isTransitioningOut ? "ui-fade-out" : "ui-fade-in"} ${className}`.trim()}
      style={{
        ...(isTransitioningOut ? { pointerEvents: "none" } : null),
        ...style,
      }}
    >
      {isTransitioningOut ? lastLiveNode : children}
    </div>
  );
}
