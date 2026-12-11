import dns from 'node:dns/promises';
import net from 'node:net';

export class SsrfSecurityError extends Error {
  readonly statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = 'SsrfSecurityError';
  }
}

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return true; // 0.0.0.0/8, 10.0.0.0/8, 127.0.0.0/8
  if (a === 169 && b === 254) return true; // Link-local & cloud metadata 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

function isPrivateIp(ip: string): boolean {
  const kind = net.isIP(ip);
  if (kind === 4) {
    return isPrivateIpv4(ip);
  }
  if (kind === 6) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('::ffff:')) {
      return isPrivateIpv4(lower.slice(7));
    }
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // ULA fc00::/7
    if (lower.startsWith('fe80:')) return true; // Link-local fe80::/10
    return false;
  }
  return true;
}

/**
 * Validates a remote Git repository URL against SSRF and protocol abuse.
 * Allows only public HTTPS URLs without embedded credentials.
 */
export async function validateSafeGitUrl(
  rawUrl: string,
  lookupFn: typeof dns.lookup = dns.lookup
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new SsrfSecurityError('Malformed repository URL');
  }

  if (parsed.protocol !== 'https:') {
    throw new SsrfSecurityError('Only HTTPS repository URLs are permitted');
  }
  if (parsed.username || parsed.password) {
    throw new SsrfSecurityError('Embedded URL credentials are forbidden');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost')
  ) {
    throw new SsrfSecurityError('Local or internal hostnames are forbidden');
  }

  if (net.isIP(host)) {
    if (isPrivateIp(host)) {
      throw new SsrfSecurityError('Private or reserved IP addresses are forbidden');
    }
    return parsed;
  }

  const resolved = await lookupFn(host, { all: true });
  if (resolved.length === 0) {
    throw new SsrfSecurityError('Repository hostname could not be resolved');
  }
  for (const record of resolved) {
    if (isPrivateIp(record.address)) {
      throw new SsrfSecurityError('Repository hostname resolves to a private or reserved IP');
    }
  }

  return parsed;
}
