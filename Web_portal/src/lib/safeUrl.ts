/**
 * Validates that a URL uses an allowed http(s) protocol, preventing
 * javascript:, data:, tel:, sms:, or other unsafe scheme injection from
 * user-supplied Firestore fields. Mirrors frontend/src/utils/safeUrl.ts.
 */
const SAFE_HTTP_URL_RE = /^https?:\/\/[^\s]+$/i;

export function isSafeHttpUrl(url?: string | null): url is string {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!SAFE_HTTP_URL_RE.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function sanitizeHttpUrl(url?: string | null): string | null {
  if (!isSafeHttpUrl(url)) return null;
  return url.trim();
}
