import { useState, useEffect, useRef, useCallback } from "react";
import { getAccessToken } from "../services/api";

/**
 * useSessionWebSocket
 *
 * Establishes a real-time bidirectional WebSocket channel for live attendance updates.
 * Includes ?token= fallback for browsers/cross-origin hosts where HttpOnly cookies
 * aren't attached to WebSocket upgrades, plus automatic reconnect & heartbeats.
 */
export function useSessionWebSocket({
  sessionId,
  onAttendanceMarked,
  onRosterOverride,
  onSessionStopped,
  onSessionUpdated,
  enabled = true,
}) {
  const [isConnected, setIsConnected] = useState(false);
  const [status, setStatus] = useState("disconnected");
  const [lastMessage, setLastMessage] = useState(null);

  const socketRef = useRef(null);
  const reconnectTimeoutRef = useRef(null);
  const heartbeatIntervalRef = useRef(null);
  const reconnectAttemptsRef = useRef(0);
  const isMountedRef = useRef(true);

  const callbacksRef = useRef({
    onAttendanceMarked,
    onRosterOverride,
    onSessionStopped,
    onSessionUpdated,
  });
  useEffect(() => {
    callbacksRef.current = {
      onAttendanceMarked,
      onRosterOverride,
      onSessionStopped,
      onSessionUpdated,
    };
  });

  const getWebSocketUrl = useCallback((id) => {
    const apiUrl = import.meta.env.VITE_API_URL;
    let base;

    if (apiUrl) {
      base = apiUrl.replace(/\/api\/?$/, "");
      base = base.replace(/^http:/, "ws:").replace(/^https:/, "wss:");
    } else {
      const isHttps = window.location.protocol === "https:";
      const wsProto = isHttps ? "wss:" : "ws:";
      const host = window.location.hostname;
      const port = window.location.port === "5173" ? "8000" : window.location.port;
      base = `${wsProto}//${host}${port ? `:${port}` : ""}`;
    }

    const token = getAccessToken();
    const qs = token ? `?token=${encodeURIComponent(token)}` : "";
    return `${base}/ws/sessions/${id}/${qs}`;
  }, []);

  const connect = useCallback(() => {
    if (!sessionId || !enabled) return;

    if (socketRef.current) {
      try {
        socketRef.current.close();
      } catch {
        /* ignore */
      }
    }

    const wsUrl = getWebSocketUrl(sessionId);
    setStatus("connecting");

    try {
      const ws = new WebSocket(wsUrl);
      socketRef.current = ws;

      ws.onopen = () => {
        if (!isMountedRef.current) return;
        setIsConnected(true);
        setStatus("connected");
        reconnectAttemptsRef.current = 0;

        if (heartbeatIntervalRef.current) clearInterval(heartbeatIntervalRef.current);
        heartbeatIntervalRef.current = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "ping" }));
          }
        }, 30000);
      };

      ws.onmessage = (event) => {
        if (!isMountedRef.current) return;
        try {
          const payload = JSON.parse(event.data);
          setLastMessage(payload);

          if (payload.type === "attendance.marked") {
            callbacksRef.current.onAttendanceMarked?.(payload.data);
          } else if (payload.type === "roster.override") {
            callbacksRef.current.onRosterOverride?.(payload.data);
          } else if (payload.type === "session.stopped") {
            callbacksRef.current.onSessionStopped?.(payload.data);
          } else if (payload.type === "session.updated") {
            callbacksRef.current.onSessionUpdated?.(payload.data);
          }
        } catch (err) {
          console.error("Failed to parse WebSocket message:", err);
        }
      };

      ws.onerror = () => {
        if (!isMountedRef.current) return;
        setStatus("error");
      };

      ws.onclose = (event) => {
        if (!isMountedRef.current) return;
        setIsConnected(false);
        setStatus("disconnected");
        if (heartbeatIntervalRef.current) clearInterval(heartbeatIntervalRef.current);

        if (event.code !== 1000 && event.code !== 4401 && event.code !== 4403) {
          const delay = Math.min(10000, 1000 * Math.pow(2, reconnectAttemptsRef.current));
          reconnectAttemptsRef.current += 1;
          reconnectTimeoutRef.current = setTimeout(connect, delay);
        }
      };
    } catch (err) {
      console.warn("WebSocket initialization failed, falling back to polling:", err);
      setStatus("error");
      setIsConnected(false);
    }
  }, [sessionId, enabled, getWebSocketUrl]);

  useEffect(() => {
    isMountedRef.current = true;
    connect();

    return () => {
      isMountedRef.current = false;
      if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current);
      if (heartbeatIntervalRef.current) clearInterval(heartbeatIntervalRef.current);
      if (socketRef.current) {
        socketRef.current.close(1000, "Component unmounted");
      }
    };
  }, [connect]);

  return { isConnected, status, lastMessage };
}
