/**
 * Redacts API keys, bearer tokens, and private secrets before displaying or logging errors.
 */
export function redactSecrets(input: string): string {
  return input
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_GEMINI_KEY]')
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED_TOKEN]')
    .replace(/x-goog-api-key['":\s=]+[A-Za-z0-9_-]+/gi, 'x-goog-api-key=[REDACTED]');
}

/**
 * Masks an API key for UI display (shows only first 6 and last 4 chars).
 */
export function maskKeyPreview(key: string): string {
  const trimmed = key.trim();
  if (trimmed.length <= 12) return '••••••••';
  return `${trimmed.slice(0, 6)}••••••${trimmed.slice(-4)}`;
}
