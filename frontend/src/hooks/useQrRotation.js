import { useState, useEffect, useRef, useCallback } from "react";
import API from "../services/api";

const DEFAULT_ROTATION_SEC = 10;

/**
 * Custom hook to manage robust, modular auto-rotation of attendance QR codes.
 *
 * Fixes:
 * - B1: forceRotate() passes ?force=1 to immediately invalidate old tokens beyond grace window.
 * - B2: Separates session initialization from rotationInterval changes so toggling 10s<->5s
 *       immediately fetches a fresh token instead of resurrecting stale initialTokenUuid.
 * - B11: Clears error banner automatically once rotation recovers; pauses cleanly when session is paused.
 */
export function useQrRotation({
  sessionId,
  initialQrCode = null,
  initialTokenUuid = null,
  rotationInterval = 10,
  isPaused = false,
  onSessionExpired,
  onError,
  onClearError,
}) {
  const [tokenUuid, setTokenUuid] = useState(initialTokenUuid);
  const [scanUrl, setScanUrl] = useState(null);
  const [qrCode, setQrCode] = useState(initialQrCode);
  const [timeLeft, setTimeLeft] = useState(rotationInterval);
  const [loading, setLoading] = useState(false);

  const abortRef = useRef(null);
  const isMountedRef = useRef(true);
  const isFetchingRef = useRef(false);
  const isExpiredRef = useRef(false);
  const prevSessionIdRef = useRef(null);
  const prevIntervalRef = useRef(rotationInterval);

  const fetchQr = useCallback(
    async (isManual = false, { force = false } = {}) => {
      if (!sessionId || isExpiredRef.current || isPaused) return;
      if (isFetchingRef.current && !isManual) return;

      if (abortRef.current) {
        abortRef.current.abort();
      }
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      isFetchingRef.current = true;
      setLoading(true);

      try {
        const params = new URLSearchParams({
          interval: String(rotationInterval),
          lightweight: "1",
        });
        if (force) params.set("force", "1");

        const res = await API.get(`/sessions/${sessionId}/qr/?${params.toString()}`, {
          signal: ctrl.signal,
        });

        if (!isMountedRef.current) return;

        if (res.data?.session_expired) {
          isExpiredRef.current = true;
          setTokenUuid(null);
          setScanUrl(null);
          setQrCode(null);
          onSessionExpired?.();
          return;
        }

        if (res.data?.is_paused) {
          setTokenUuid(null);
          setScanUrl(null);
          setQrCode(null);
          return;
        }

        onClearError?.();

        if (res.data?.token_uuid) {
          setTokenUuid(res.data.token_uuid);
        }
        if (typeof res.data?.scan_url === "string" && res.data.scan_url) {
          setScanUrl(res.data.scan_url);
        }
        if (res.data?.qr_code) {
          setQrCode(res.data.qr_code);
        }

        if (typeof res.data?.expires_in === "number") {
          const cappedSeconds = Math.min(rotationInterval, Math.max(1, Math.round(res.data.expires_in)));
          setTimeLeft(cappedSeconds);
        } else if (res.data?.token_expires_at) {
          const msLeft = new Date(res.data.token_expires_at).getTime() - Date.now();
          const secondsLeft = Math.min(rotationInterval, Math.max(1, Math.round(msLeft / 1000)));
          setTimeLeft(secondsLeft);
        } else {
          setTimeLeft(rotationInterval);
        }
      } catch (err) {
        if (err.name === "CanceledError" || err.name === "AbortError") {
          return;
        }
        if (!isMountedRef.current) return;

        const errMsg = err.response?.data?.error || "Failed to rotate QR code";
        onError?.(errMsg);
        setTimeLeft(Math.min(4, rotationInterval));
      } finally {
        isFetchingRef.current = false;
        if (isMountedRef.current) {
          setLoading(false);
        }
      }
    },
    [sessionId, rotationInterval, isPaused, onSessionExpired, onError, onClearError]
  );

  // Effect 1: Only apply initialQrCode/initialTokenUuid when sessionId changes
  useEffect(() => {
    isMountedRef.current = true;
    isExpiredRef.current = false;

    if (!sessionId) {
      prevSessionIdRef.current = null;
      setTokenUuid(null);
      setScanUrl(null);
      setQrCode(null);
      setTimeLeft(DEFAULT_ROTATION_SEC);
      return;
    }

    const sessionChanged = prevSessionIdRef.current !== sessionId;
    prevSessionIdRef.current = sessionId;

    if (sessionChanged) {
      if (initialTokenUuid || initialQrCode) {
        if (initialTokenUuid) setTokenUuid(initialTokenUuid);
        if (initialQrCode) setQrCode(initialQrCode);
        setTimeLeft(rotationInterval);
      } else if (!isPaused) {
        fetchQr(true);
      }
    }

    return () => {
      isMountedRef.current = false;
      abortRef.current?.abort();
    };
    // Intentionally exclude rotationInterval/initial props re-sync after session starts
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  // Effect 2: Switching rotationInterval (10s <-> 5s) or resuming from pause immediately fetches a fresh token
  useEffect(() => {
    if (!sessionId || isExpiredRef.current || isPaused) {
      prevIntervalRef.current = rotationInterval;
      return;
    }
    if (prevIntervalRef.current !== rotationInterval) {
      prevIntervalRef.current = rotationInterval;
      fetchQr(true, { force: true });
    }
  }, [rotationInterval, sessionId, isPaused, fetchQr]);

  useEffect(() => {
    if (sessionId && !isPaused && !tokenUuid && !isExpiredRef.current) {
      fetchQr(true);
    }
  }, [isPaused, sessionId, tokenUuid, fetchQr]);

  // Countdown timer effect
  useEffect(() => {
    if (!sessionId || isExpiredRef.current || isPaused) return;

    if (timeLeft <= 0) {
      fetchQr();
      return;
    }

    const timer = setTimeout(() => {
      setTimeLeft((prev) => Math.max(0, prev - 1));
    }, 1000);

    return () => clearTimeout(timer);
  }, [timeLeft, sessionId, isPaused, fetchQr]);

  const forceRotate = useCallback(async () => {
    await fetchQr(true, { force: true });
  }, [fetchQr]);

  return { tokenUuid, scanUrl, qrCode, timeLeft, loading, forceRotate };
}
