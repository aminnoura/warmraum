import { pbkdf2Async } from '@noble/hashes/pbkdf2.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';

export class FritzAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FritzAuthError';
  }
}

export class FritzBlockTimeError extends FritzAuthError {
  readonly blockTimeSeconds: number;

  constructor(seconds: number) {
    super(`FRITZ!Box login temporarily blocked for ${seconds}s after failed attempts.`);
    this.name = 'FritzBlockTimeError';
    this.blockTimeSeconds = seconds;
  }
}

export function extractXmlTag(xml: string, tag: string): string {
  const match = xml.match(new RegExp(`<${tag}>([^<]*)</${tag}>`));
  if (!match) {
    throw new FritzAuthError(`Missing <${tag}> in FRITZ!Box login reply`);
  }
  return match[1].trim();
}

/**
 * Compute FRITZ!OS v2 PBKDF2-HMAC-SHA256 challenge response.
 * Challenge format: "2$iter1$salt1Hex$iter2$salt2Hex"
 * Response format:  "salt2Hex$hex(PBKDF2(PBKDF2(password, salt1, iter1), salt2, iter2))"
 */
export async function computePbkdf2Response(
  password: string,
  challenge: string
): Promise<string> {
  if (!challenge.startsWith('2$')) {
    throw new FritzAuthError(
      'Unsupported legacy MD5 challenge from FRITZ!Box. Expected FRITZ!OS PBKDF2 (2$) challenge.'
    );
  }
  const parts = challenge.split('$');
  if (parts.length !== 5) {
    throw new FritzAuthError(`Malformed PBKDF2 challenge: ${challenge}`);
  }
  const [, iter1Str, salt1Hex, iter2Str, salt2Hex] = parts;
  const iter1 = Number(iter1Str);
  const iter2 = Number(iter2Str);
  if (!Number.isFinite(iter1) || !Number.isFinite(iter2) || iter1 <= 0 || iter2 <= 0) {
    throw new FritzAuthError(`Invalid PBKDF2 iteration counts in challenge`);
  }

  const hash1 = await pbkdf2Async(sha256, utf8ToBytes(password), hexToBytes(salt1Hex), {
    c: iter1,
    dkLen: 32,
    asyncTick: 10,
  });
  const hash2 = await pbkdf2Async(sha256, hash1, hexToBytes(salt2Hex), {
    c: iter2,
    dkLen: 32,
    asyncTick: 10,
  });

  return `${salt2Hex}$${bytesToHex(hash2)}`;
}

export interface AuthManagerOptions {
  localUrl: string;
  remoteUrl: string;
  preferRemote: boolean;
  username: string;
  password: string;
  fetchImpl?: typeof fetch;
  localTimeoutMs?: number;
}

export function normalizeBaseUrl(
  raw: string,
  defaultProtocol: 'http' | 'https' = 'http'
): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const withScheme = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : `${defaultProtocol}://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return withScheme.replace(/\/+$/, '');
  }
}

export function isTlsLikeError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('ssl') ||
    msg.includes('tls') ||
    msg.includes('cert') ||
    msg.includes('trust') ||
    msg.includes('secure connection') ||
    msg.includes('nsurlerrordomain')
  );
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit | undefined,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Manages FRITZ!Box SID caching, local/remote base URL selection, automatic failover,
 * and single-flight login concurrency so parallel requests never trigger BlockTime.
 */
export class FritzAuthManager {
  private sid: string | null = null;
  private activeBaseUrl: string;
  private inFlightLogin: Promise<string> | null = null;
  private readonly fetchImpl: typeof fetch;
  private readonly localTimeoutMs: number;
  private readonly opts: AuthManagerOptions;

  constructor(opts: AuthManagerOptions) {
    this.opts = {
      ...opts,
      localUrl: normalizeBaseUrl(opts.localUrl, 'http'),
      remoteUrl: normalizeBaseUrl(opts.remoteUrl, 'https'),
    };
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.localTimeoutMs = opts.localTimeoutMs ?? 2500;
    this.activeBaseUrl = opts.preferRemote
      ? this.opts.remoteUrl || this.opts.localUrl
      : this.opts.localUrl || this.opts.remoteUrl;
  }

  getActiveBaseUrl(): string {
    return this.activeBaseUrl;
  }

  getLocalUrl(): string {
    return this.opts.localUrl;
  }

  getRemoteUrl(): string {
    return this.opts.remoteUrl;
  }

  hasAlternateUrl(): boolean {
    return Boolean(
      this.opts.localUrl &&
        this.opts.remoteUrl &&
        this.opts.localUrl !== this.opts.remoteUrl
    );
  }

  isUsingLocalUrl(): boolean {
    return Boolean(this.opts.localUrl && this.activeBaseUrl === this.opts.localUrl);
  }

  isUsingRemoteUrl(): boolean {
    return Boolean(this.opts.remoteUrl && this.activeBaseUrl === this.opts.remoteUrl);
  }

  getCachedSid(): string | null {
    return this.sid;
  }

  invalidateSession(): void {
    this.sid = null;
  }

  /**
   * Returns a cached SID or runs a single-flight login.
   * If forceRefresh is true, discards current SID and authenticates once across concurrent callers.
   */
  async getSid(forceRefresh = false): Promise<string> {
    if (!forceRefresh && this.sid) {
      return this.sid;
    }
    if (this.inFlightLogin) {
      return this.inFlightLogin;
    }

    this.inFlightLogin = this.performLogin().finally(() => {
      this.inFlightLogin = null;
    });
    return this.inFlightLogin;
  }

  /**
   * Called when an AHA request to `failedUrl` fails with a network/timeout error.
   * Deduplicates concurrent failovers via single-flight lock and prioritizes the alternate URL.
   */
  async failoverAndGetSid(failedUrl: string): Promise<string> {
    // Another concurrent caller already failed over to a working URL
    if (this.sid && this.activeBaseUrl !== failedUrl) {
      return this.sid;
    }
    if (this.inFlightLogin) {
      return this.inFlightLogin;
    }

    this.sid = null;
    this.inFlightLogin = this.performLogin(failedUrl).finally(() => {
      this.inFlightLogin = null;
    });
    return this.inFlightLogin;
  }

  private getCandidateUrls(deprioritizeUrl?: string): string[] {
    const primary = this.opts.preferRemote ? this.opts.remoteUrl : this.opts.localUrl;
    const fallback = this.opts.preferRemote ? this.opts.localUrl : this.opts.remoteUrl;
    const urls: string[] = [];
    if (primary) urls.push(primary);
    if (fallback && fallback !== primary) urls.push(fallback);
    if (urls.length === 0) {
      throw new FritzAuthError('No FRITZ!Box URL configured.');
    }
    if (deprioritizeUrl && urls.length > 1 && urls[0] === deprioritizeUrl) {
      return [...urls.slice(1), urls[0]];
    }
    return urls;
  }

  /**
   * Authenticate against a single specific FRITZ!Box base URL.
   * Does not mutate activeBaseUrl/sid unless commitSession is true.
   */
  async authenticateUrl(
    baseUrl: string,
    timeoutMs = 12000,
    commitSession = false
  ): Promise<string> {
    if (!this.opts.username || !this.opts.password) {
      throw new FritzAuthError('FRITZ!Box username and password are required.');
    }

    const isRemote = Boolean(this.opts.remoteUrl && baseUrl === this.opts.remoteUrl);

    const challengeRes = await fetchWithTimeout(
      this.fetchImpl,
      `${baseUrl}/login_sid.lua?version=2`,
      { method: 'GET' },
      timeoutMs
    );
    if (!challengeRes.ok) {
      throw new Error(`HTTP ${challengeRes.status} requesting login challenge`);
    }
    const challengeXml = await challengeRes.text();
    const blockTime = Number(extractXmlTag(challengeXml, 'BlockTime') || '0');
    if (blockTime > 0) {
      throw new FritzBlockTimeError(blockTime);
    }

    const existingSid = extractXmlTag(challengeXml, 'SID');
    if (existingSid && !/^0+$/.test(existingSid)) {
      if (commitSession) {
        this.activeBaseUrl = baseUrl;
        this.sid = existingSid;
      }
      return existingSid;
    }

    const challenge = extractXmlTag(challengeXml, 'Challenge');
    const response = await computePbkdf2Response(this.opts.password, challenge);

    const formBody = `username=${encodeURIComponent(this.opts.username)}&response=${encodeURIComponent(response)}`;
    const loginRes = await fetchWithTimeout(
      this.fetchImpl,
      `${baseUrl}/login_sid.lua?version=2`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: formBody,
      },
      12000
    );
    if (!loginRes.ok) {
      throw new Error(`HTTP ${loginRes.status} submitting login response`);
    }

    const replyXml = await loginRes.text();
    const postBlockTime = Number(extractXmlTag(replyXml, 'BlockTime') || '0');
    const newSid = extractXmlTag(replyXml, 'SID');

    if (!newSid || /^0+$/.test(newSid)) {
      if (isRemote) {
        throw new FritzAuthError(
          `Remote login rejected by FRITZ!Box${postBlockTime > 0 ? ` (wait ${postBlockTime}s)` : ''}: enable "Access from the internet allowed" and "Smart Home" for user "${this.opts.username}" in FRITZ!Box → System → FRITZ!Box Users.`
        );
      }
      if (postBlockTime > 0) {
        throw new FritzBlockTimeError(postBlockTime);
      }
      throw new FritzAuthError(
        'FRITZ!Box login failed: check username, password, and Smart Home permission.'
      );
    }

    if (commitSession) {
      this.activeBaseUrl = baseUrl;
      this.sid = newSid;
    }
    return newSid;
  }

  private async performLogin(deprioritizeUrl?: string): Promise<string> {
    if (!this.opts.username || !this.opts.password) {
      throw new FritzAuthError('FRITZ!Box username and password are required.');
    }

    const candidates = this.getCandidateUrls(deprioritizeUrl);
    let lastNetworkError: Error | null = null;
    let tlsErrorSeen = false;

    for (let i = 0; i < candidates.length; i++) {
      const baseUrl = candidates[i];
      const isLocalCandidate =
        baseUrl === this.opts.localUrl && candidates.length > 1 && i === 0;
      const timeoutMs = isLocalCandidate ? this.localTimeoutMs : 12000;

      try {
        return await this.authenticateUrl(baseUrl, timeoutMs, true);
      } catch (err) {
        // Never silently swallow auth/blocktime failures by trying another URL with bad credentials
        if (err instanceof FritzAuthError) {
          throw err;
        }
        if (baseUrl === this.opts.remoteUrl && isTlsLikeError(err)) {
          tlsErrorSeen = true;
        }
        lastNetworkError = err instanceof Error ? err : new Error(String(err));
      }
    }

    const baseMsg = `Could not reach FRITZ!Box (${candidates.join(' or ')}): ${lastNetworkError?.message ?? 'network error'}`;
    if (tlsErrorSeen) {
      throw new Error(
        `${baseMsg}. HTTPS certificate error — enable Let's Encrypt in FRITZ!Box → Internet → Permit Access → FRITZ!Box Services.`
      );
    }
    if (!this.opts.remoteUrl) {
      throw new Error(
        `${baseMsg}. Away from home Wi-Fi? Add your MyFRITZ! HTTPS address in Settings for remote access.`
      );
    }
    throw new Error(baseMsg);
  }
}
