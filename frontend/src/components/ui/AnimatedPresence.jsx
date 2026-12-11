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
 * Smoothly fades out the previous view before fading in the next view whenever `activeKey` changes.
 */
export function FadeSwitch({
  activeKey,
  fadeOutDuration = 160,
  className = "",
  style,
  children,
}) {
  const [displayKey, setDisplayKey] = useState(activeKey);
  const [exitingSnapshot, setExitingSnapshot] = useState(null);
  const [lastLiveNode, setLastLiveNode] = useState(children);

  useEffect(() => {
    if (activeKey === displayKey && !exitingSnapshot) {
      setLastLiveNode(children);
    }
  }, [activeKey, displayKey, exitingSnapshot, children]);

  useEffect(() => {
    if (activeKey === displayKey) {
      setExitingSnapshot(null);
      return;
    }
    setExitingSnapshot({ key: displayKey, node: lastLiveNode });
    const timer = setTimeout(() => {
      setDisplayKey(activeKey);
      setExitingSnapshot(null);
      setLastLiveNode(children);
    }, fadeOutDuration);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey, displayKey, fadeOutDuration]);

  const isTransitioningOut = activeKey !== displayKey;
  const renderedNode = isTransitioningOut
    ? (exitingSnapshot?.node ?? lastLiveNode)
    : children;

  return (
    <div
      key={isTransitioningOut ? `exit-${displayKey}` : `enter-${displayKey}`}
      className={`${isTransitioningOut ? "ui-fade-out" : "ui-fade-in"} ${className}`.trim()}
      style={{
        ...(isTransitioningOut ? { pointerEvents: "none" } : null),
        ...style,
      }}
    >
      {renderedNode}
    </div>
  );
}
