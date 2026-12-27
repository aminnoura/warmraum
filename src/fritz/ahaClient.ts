import { FritzAuthError, FritzAuthManager, FritzBlockTimeError, isTlsLikeError } from './auth';
import {
  AHA_TEMP_OFF,
  AHA_TEMP_ON,
  encodeAhaTemp,
  MAX_BOOST_MINUTES,
  MAX_WINDOW_OPEN_MINUTES,
  minutesToUnixEndTime,
  normalizeAin,
} from './encoding';
import { parseDeviceListXml, parseSingleDeviceXml } from './parser';
import type {
  ConnectionTestResult,
  EndpointCheckResult,
  FritzConnectionConfig,
  HeatingClient,
  Room,
} from './types';

export interface AhaClientOptions {
  config: FritzConnectionConfig;
  fetchImpl?: typeof fetch;
  requestTimeoutMs?: number;
  localFailoverTimeoutMs?: number;
}

export class FritzAhaClient implements HeatingClient {
  readonly mode = 'live' as const;
  private readonly auth: FritzAuthManager;
  private readonly fetchImpl: typeof fetch;
  private readonly requestTimeoutMs: number;
  private readonly localFailoverTimeoutMs: number;

  constructor(opts: AhaClientOptions) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.requestTimeoutMs = opts.requestTimeoutMs ?? 12000;
    this.localFailoverTimeoutMs = opts.localFailoverTimeoutMs ?? 3000;
    this.auth = new FritzAuthManager({
      localUrl: opts.config.localUrl,
      remoteUrl: opts.config.remoteUrl,
      preferRemote: opts.config.preferRemote,
      username: opts.config.username,
      password: opts.config.password,
      fetchImpl: this.fetchImpl,
    });
  }

  getActiveBaseUrl(): string {
    return this.auth.getActiveBaseUrl();
  }

  resetSession(): void {
    this.auth.invalidateSession();
  }

  private async fetchAhaOnUrl(
    base: string,
    sid: string,
    cmd: string,
    ain?: string,
    extraParams?: Record<string, string | number>,
    timeoutMs?: number
  ): Promise<Response> {
    const params = new URLSearchParams();
    params.set('sid', sid);
    params.set('switchcmd', cmd);
    if (ain) params.set('ain', normalizeAin(ain));
    if (extraParams) {
      for (const [key, val] of Object.entries(extraParams)) {
        params.set(key, String(val));
      }
    }

    const effectiveTimeout = timeoutMs ?? this.requestTimeoutMs;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), effectiveTimeout);
    try {
      return await this.fetchImpl(`${base}/webservices/homeautoswitch.lua?${params.toString()}`, {
        method: 'GET',
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  private async aha(
    cmd: string,
    ain?: string,
    extraParams?: Record<string, string | number>
  ): Promise<string> {
    const runWithSid = async (sid: string): Promise<{ res: Response; base: string }> => {
      const base = this.auth.getActiveBaseUrl();
      // Fail fast on local Wi-Fi URL when a remote MyFRITZ! fallback is configured
      const timeoutMs =
        this.auth.isUsingLocalUrl() && this.auth.hasAlternateUrl()
          ? this.localFailoverTimeoutMs
          : this.requestTimeoutMs;
      const res = await this.fetchAhaOnUrl(base, sid, cmd, ain, extraParams, timeoutMs);
      return { res, base };
    };

    const executeAttempt = async (): Promise<Response> => {
      let sid = await this.auth.getSid(false);
      let { res } = await runWithSid(sid);

      // Session expired: re-authenticate once (single-flight locked) and retry
      if (res.status === 403) {
        this.auth.invalidateSession();
        sid = await this.auth.getSid(true);
        ({ res } = await runWithSid(sid));
      }
      return res;
    };

    let res: Response;
    const initialBase = this.auth.getActiveBaseUrl();
    try {
      res = await executeAttempt();
      // Retry once on transient FRITZ!Box 5xx hiccups during multi-room bursts
      if (res.status >= 500) {
        await new Promise((r) => setTimeout(r, 400));
        res = await executeAttempt();
      }
    } catch (err) {
      // Never swallow auth/blocktime errors
      if (err instanceof FritzAuthError) {
        throw err;
      }

      // Network / timeout error: if an alternate (remote <-> local) URL is configured,
      // invalidate cached SID and immediately fail over to the alternate URL!
      if (this.auth.hasAlternateUrl()) {
        const failedBase = this.auth.getActiveBaseUrl() || initialBase;
        const newSid = await this.auth.failoverAndGetSid(failedBase);
        ({ res } = await runWithSid(newSid));
      } else {
        // Single-URL mode: retry once after a short backoff
        await new Promise((r) => setTimeout(r, 400));
        this.auth.invalidateSession();
        try {
          res = await executeAttempt();
        } catch (retryErr) {
          throw retryErr instanceof Error ? retryErr : err;
        }
      }
    }

    if (!res.ok) {
      throw new Error(`AHA ${cmd} failed: HTTP ${res.status}`);
    }
    return res.text();
  }

  private async probeEndpoint(
    url: string,
    timeoutMs: number
  ): Promise<EndpointCheckResult> {
    try {
      const sid = await this.auth.authenticateUrl(url, timeoutMs, false);
      const res = await this.fetchAhaOnUrl(
        url,
        sid,
        'getdevicelistinfos',
        undefined,
        undefined,
        timeoutMs
      );
      if (!res.ok) {
        return { url, ok: false, error: `HTTP ${res.status}` };
      }
      const xml = await res.text();
      const rooms = parseDeviceListXml(xml);
      return { url, ok: true, deviceCount: rooms.length };
    } catch (err) {
      let msg = err instanceof Error ? err.message : String(err);
      if (url === this.auth.getRemoteUrl() && isTlsLikeError(err)) {
        msg = `${msg} (enable Let's Encrypt in FRITZ!Box → Permit Access → FRITZ!Box Services)`;
      }
      return { url, ok: false, error: msg };
    }
  }

  async testConnection(): Promise<ConnectionTestResult> {
    const localUrl = this.auth.getLocalUrl();
    const remoteUrl = this.auth.getRemoteUrl();

    try {
      this.auth.invalidateSession();
      const rooms = await this.listRooms();
      const usedUrl = this.auth.getActiveBaseUrl();

      let localCheck: EndpointCheckResult | undefined;
      let remoteCheck: EndpointCheckResult | undefined;

      if (localUrl) {
        localCheck =
          usedUrl === localUrl
            ? { url: localUrl, ok: true, deviceCount: rooms.length }
            : await this.probeEndpoint(localUrl, 2500);
      }
      if (remoteUrl) {
        remoteCheck =
          usedUrl === remoteUrl
            ? { url: remoteUrl, ok: true, deviceCount: rooms.length }
            : await this.probeEndpoint(remoteUrl, 8000);
      }

      return {
        ok: true,
        usedUrl,
        deviceCount: rooms.length,
        localCheck,
        remoteCheck,
      };
    } catch (err) {
      if (err instanceof FritzBlockTimeError) {
        return {
          ok: false,
          error: err.message,
          blockTimeSeconds: err.blockTimeSeconds,
        };
      }
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async listRooms(): Promise<Room[]> {
    const xml = await this.aha('getdevicelistinfos');
    return parseDeviceListXml(xml);
  }

  async getRoom(ain: string): Promise<Room | null> {
    const xml = await this.aha('getdeviceinfos', ain);
    return parseSingleDeviceXml(xml);
  }

  async setTargetCelsius(ain: string, celsius: number): Promise<void> {
    const encoded = encodeAhaTemp(celsius);
    await this.aha('sethkrtsoll', ain, { param: encoded });
  }

  async setOff(ain: string): Promise<void> {
    await this.aha('sethkrtsoll', ain, { param: AHA_TEMP_OFF });
  }

  async setOn(ain: string): Promise<void> {
    await this.aha('sethkrtsoll', ain, { param: AHA_TEMP_ON });
  }

  async setBoost(ain: string, minutes: number): Promise<void> {
    const endTime = minutesToUnixEndTime(minutes, MAX_BOOST_MINUTES);
    await this.aha('sethkrboost', ain, { endtimestamp: endTime });
  }

  async cancelBoost(ain: string): Promise<void> {
    await this.aha('sethkrboost', ain, { endtimestamp: 0 });
  }

  async setWindowOpen(ain: string, minutes: number): Promise<void> {
    const endTime = minutesToUnixEndTime(minutes, MAX_WINDOW_OPEN_MINUTES);
    await this.aha('sethkrwindowopen', ain, { endtimestamp: endTime });
  }

  async cancelWindowOpen(ain: string): Promise<void> {
    await this.aha('sethkrwindowopen', ain, { endtimestamp: 0 });
  }
}
