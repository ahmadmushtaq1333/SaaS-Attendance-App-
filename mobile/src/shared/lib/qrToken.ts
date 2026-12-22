/**
 * Pure TypeScript utilities for universal QR scan URLs and token extraction.
 * Mirrors backend qr_service.py and web qrToken.js.
 */

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function extractTokenUuid(rawValue: string | null | undefined): string | null {
  if (!rawValue) return null;
  const text = String(rawValue).trim();
  if (!text) return null;

  if (UUID_REGEX.test(text)) {
    return text.toLowerCase();
  }

  // Extract ?t=, ?token=, or ?token_uuid= without relying on full URL polyfills on RN
  const queryStart = text.indexOf('?');
  if (queryStart === -1) return null;
  const hashStart = text.indexOf('#', queryStart);
  const queryString = hashStart === -1 ? text.slice(queryStart + 1) : text.slice(queryStart + 1, hashStart);

  for (const part of queryString.split('&')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = decodeURIComponent(part.slice(0, eqIdx)).trim().toLowerCase();
    if (key === 't' || key === 'token' || key === 'token_uuid') {
      const value = decodeURIComponent(part.slice(eqIdx + 1)).trim();
      return UUID_REGEX.test(value) ? value.toLowerCase() : null;
    }
  }

  return null;
}

export function parseScanDeepLink(url: string | null | undefined): string | null {
  if (!url) return null;
  const lower = String(url).trim().toLowerCase();
  if (!lower.startsWith('quorum://') && !lower.startsWith('https://') && !lower.startsWith('http://')) {
    return null;
  }
  if (!lower.includes('/scan') && !lower.includes('://scan') && !lower.includes('?t=')) {
    return null;
  }
  return extractTokenUuid(url);
}
