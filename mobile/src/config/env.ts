import { NativeModules, Platform } from 'react-native';
import { validateSandboxUrl } from '../security/urlValidator';

/**
 * Default free-tier Vercel cloud sandbox & storage backend.
 */
export const DEFAULT_CLOUD_SANDBOX_URL = 'https://antigravity-mobile-api.vercel.app';

/**
 * Resolves the Cloud Sandbox API URL transparently so end users never have to type a server URL.
 *
 * Priority:
 * 1. User-saved custom URL in SecureStore (only if explicitly configured under Vault -> Advanced)
 * 2. Build-time EXPO_PUBLIC_SANDBOX_URL (set in .env / eas.json for Play Store & App Store builds)
 * 3. Automatic local/LAN dev endpoint in __DEV__ mode (extracts Expo Metro host IP on real phones)
 * 4. Built-in default Vercel cloud sandbox URL for production releases
 */
export function resolveBackendApiUrl(customSavedUrl?: string): {
  url: string | null;
  isLocalDev: boolean;
} {
  const custom = customSavedUrl?.trim();
  if (custom) {
    const isLocal = isLocalUrl(custom);
    const check = validateSandboxUrl(custom, isLocal);
    if (check.valid && check.normalized) {
      return { url: check.normalized, isLocalDev: isLocal };
    }
  }

  const envUrl =
    typeof process !== 'undefined' ? process.env?.EXPO_PUBLIC_SANDBOX_URL?.trim() : undefined;
  if (envUrl) {
    const isLocal = isLocalUrl(envUrl);
    const check = validateSandboxUrl(envUrl, isLocal);
    if (check.valid && check.normalized) {
      return { url: check.normalized, isLocalDev: isLocal };
    }
  }

  if (typeof __DEV__ !== 'undefined' && __DEV__) {
    const devUrl = detectDevBackendUrl();
    return { url: devUrl, isLocalDev: true };
  }

  return { url: DEFAULT_CLOUD_SANDBOX_URL, isLocalDev: false };
}

function isLocalUrl(url: string): boolean {
  return /^http:\/\/(localhost|127\.0\.0\.1|10\.0\.2\.2|192\.168\.|10\.)/i.test(url);
}

function detectDevBackendUrl(): string {
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.hostname) {
    return `http://${window.location.hostname}:8787`;
  }

  const scriptURL: unknown = NativeModules?.SourceCode?.scriptURL;
  if (typeof scriptURL === 'string') {
    try {
      const parsed = new URL(scriptURL);
      if (parsed.hostname && parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') {
        return `http://${parsed.hostname}:8787`;
      }
    } catch {
      // Fallback below
    }
  }

  return Platform.OS === 'android' ? 'http://10.0.2.2:8787' : 'http://localhost:8787';
}
