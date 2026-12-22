/**
 * Pure utilities for universal QR scan URLs and token extraction.
 * Shared across teacher QR rendering, in-app scanner, offline sync, and /scan deep links.
 */

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function extractTokenUuid(rawValue) {
  if (rawValue === null || rawValue === undefined) return null;
  const text = String(rawValue).trim();
  if (!text) return null;

  if (UUID_REGEX.test(text)) {
    return text.toLowerCase();
  }

  try {
    const parsed = new URL(text, "https://quorum.local");
    for (const key of ["t", "token", "token_uuid"]) {
      const candidate = parsed.searchParams.get(key);
      if (candidate) {
        const clean = candidate.trim();
        return UUID_REGEX.test(clean) ? clean.toLowerCase() : null;
      }
    }
  } catch {
    return null;
  }

  return null;
}

export function buildScanUrl(tokenUuid, serverScanUrl = null) {
  const cleanServerUrl = typeof serverScanUrl === "string" ? serverScanUrl.trim() : "";
  if (cleanServerUrl && (cleanServerUrl.startsWith("https://") || cleanServerUrl.startsWith("http://"))) {
    return cleanServerUrl;
  }

  const normalized = extractTokenUuid(tokenUuid);
  if (!normalized) return "";

  if (typeof window !== "undefined" && window.location?.origin) {
    return `${window.location.origin.replace(/\/$/, "")}/scan?t=${normalized}`;
  }
  return normalized;
}

export function readScanTokenFromLocation(loc) {
  if (!loc) return null;
  const pathname = String(loc.pathname || "").replace(/\/+$/, "") || "/";
  const search = String(loc.search || "");
  if (!search) return null;

  try {
    const params = new URLSearchParams(search);
    const hasScanPath = pathname === "/scan";
    if (!hasScanPath && !params.has("t")) {
      return null;
    }
    const raw = params.get("t") || params.get("token") || params.get("token_uuid");
    return extractTokenUuid(raw);
  } catch {
    return null;
  }
}

export const INSTANT_SCAN_STORAGE_KEY = "quorum_instant_scan";

export function readInstantScanPref() {
  try {
    return typeof window !== "undefined" && window.localStorage?.getItem(INSTANT_SCAN_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function writeInstantScanPref(enabled) {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    if (enabled) {
      window.localStorage.setItem(INSTANT_SCAN_STORAGE_KEY, "1");
    } else {
      window.localStorage.removeItem(INSTANT_SCAN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota/private-mode errors
  }
}
