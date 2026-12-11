export interface UrlValidationResult {
  valid: boolean;
  normalized?: string;
  error?: string;
}

function isLocalDevHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === 'localhost' || h === '127.0.0.1' || h === '10.0.2.2' || h === '[::1]') {
    return true;
  }
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  return false;
}

/**
 * Validates the Cloud Sandbox server URL.
 * Requires HTTPS by default; HTTP is permitted ONLY when allowInsecureDev is enabled
 * AND the host is a local development/LAN address.
 */
export function validateSandboxUrl(raw: string, allowInsecureDev: boolean): UrlValidationResult {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) {
    return { valid: false, error: 'Sandbox URL is required' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Enter a valid URL (e.g. https://sandbox.example.com)' };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, error: 'Embedded credentials in URL are not allowed' };
  }

  if (parsed.protocol === 'https:') {
    return { valid: true, normalized: trimmed };
  }

  if (parsed.protocol === 'http:') {
    if (!allowInsecureDev) {
      return {
        valid: false,
        error: 'HTTPS is required in production. Enable "Allow Local Dev HTTP" only on trusted LAN.',
      };
    }
    if (!isLocalDevHost(parsed.hostname)) {
      return {
        valid: false,
        error: 'Plain HTTP is restricted to local/LAN dev hosts (localhost, 10.0.2.2, 192.168.x.x).',
      };
    }
    return { valid: true, normalized: trimmed };
  }

  return { valid: false, error: 'URL must use https:// (or local dev http://)' };
}

/**
 * Validates relative workspace file paths on the client before sending to local or cloud driver.
 */
export function assertSafeRelativePath(relPath: string): string {
  const normalized = relPath.replaceAll('\\', '/').trim();
  if (!normalized || normalized.includes('\0')) {
    throw new Error('File path must be non-empty and contain no null bytes');
  }
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
    throw new Error('Absolute file paths are forbidden');
  }
  const segments = normalized.split('/').filter(Boolean);
  if (segments.some((s) => s === '..')) {
    throw new Error('Parent directory traversal ("..") is forbidden');
  }
  return segments.join('/');
}
