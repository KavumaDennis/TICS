import Constants from 'expo-constants';
import {
  GoogleSignin,
  isCancelledResponse,
  isErrorWithCode,
  isSuccessResponse,
  statusCodes,
} from '@react-native-google-signin/google-signin';

// Public Web OAuth Client ID (client_type: 3 in google-services.json).
// Used as a last-resort fallback so release APKs never fail to configure
// GoogleSignin if EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID was omitted at build time.
const FALLBACK_GOOGLE_WEB_CLIENT_ID =
  '956886937569-s0db9qdqbkrgvpid8tv6179h17260bi5.apps.googleusercontent.com';

let configured = false;

export function getGoogleWebClientId(): string {
  const fromEnv = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID?.trim();
  if (fromEnv) return fromEnv;

  const fromExtra = (Constants.expoConfig?.extra as { googleWebClientId?: string } | undefined)
    ?.googleWebClientId?.trim();
  if (fromExtra) return fromExtra;

  return FALLBACK_GOOGLE_WEB_CLIENT_ID;
}

export function ensureGoogleSignInConfigured(): string {
  const webClientId = getGoogleWebClientId();
  if (!configured && webClientId) {
    GoogleSignin.configure({
      webClientId,
      offlineAccess: false,
    });
    configured = true;
  }
  return webClientId;
}

export type GoogleSignInResult =
  | { status: 'success'; idToken: string }
  | { status: 'cancelled' }
  | { status: 'error'; message: string };

/**
 * Runs the native Google Sign-In flow and returns a Firebase-compatible ID token.
 * Safe for both development builds and standalone release APKs.
 */
export async function signInWithGoogleNative(): Promise<GoogleSignInResult> {
  ensureGoogleSignInConfigured();

  try {
    try {
      await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
    } catch {
      return {
        status: 'error',
        message: 'Google Play Services is not available or needs to be updated.',
      };
    }

    const response = await GoogleSignin.signIn();

    if (isCancelledResponse(response)) {
      return { status: 'cancelled' };
    }

    if (!isSuccessResponse(response)) {
      return { status: 'error', message: 'Google sign-in did not complete.' };
    }

    const idToken = response.data.idToken;
    if (!idToken) {
      return {
        status: 'error',
        message: 'Google sign-in did not return an ID token.',
      };
    }

    return { status: 'success', idToken };
  } catch (e: any) {
    if (isErrorWithCode(e)) {
      if (e.code === statusCodes.SIGN_IN_CANCELLED) {
        return { status: 'cancelled' };
      }
      if (e.code === statusCodes.IN_PROGRESS) {
        return { status: 'error', message: 'Sign-in is already in progress.' };
      }
      if (e.code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) {
        return { status: 'error', message: 'Google Play Services is not available.' };
      }
      if (String(e.code) === '10' || /DEVELOPER_ERROR/i.test(String(e.message ?? ''))) {
        return {
          status: 'error',
          message:
            'Google sign-in configuration error (DEVELOPER_ERROR). Ensure this APK signing SHA-1 is registered in Firebase.',
        };
      }
    }
    return { status: 'error', message: e?.message ?? 'Google sign-in failed.' };
  }
}
