import { Linking } from 'react-native';

/**
 * Safely open an external web URL, enforcing an explicit http/https allowlist
 * so untrusted Firestore or API fields cannot invoke tel:, sms:, intent:, or
 * internal deep-link schemes.
 */
export async function openSafeExternalUrl(rawUrl?: string | null): Promise<boolean> {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!/^https?:\/\/[^\s]+$/i.test(trimmed)) {
    return false;
  }
  try {
    await Linking.openURL(trimmed);
    return true;
  } catch {
    return false;
  }
}
