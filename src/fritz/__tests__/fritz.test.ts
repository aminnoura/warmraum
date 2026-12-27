import { pbkdf2Sync } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  AHA_TEMP_MAX_C,
  AHA_TEMP_MIN_C,
  AHA_TEMP_OFF,
  AHA_TEMP_ON,
  BOOST_PRESET_MINUTES,
  cancelWarmupAndRestore,
  captureRestorePoints,
  clampRoomTemp,
  computePbkdf2Response,
  DEFAULT_BOOST_MINUTES,
  decodeAhaTemp,
  decodeTenthCelsius,
  discoverMyFritzUrl,
  encodeAhaTemp,
  executeGroupAction,
  executeScene,
  formatBulkReportMessage,
  formatEndClockTime,
  formatEndTimeWithRemaining,
  FritzAhaClient,
  FritzAuthError,
  FritzAuthManager,
  FritzBlockTimeError,
  MockFritzClient,
  normalizeAin,
  normalizeBaseUrl,
  parseDeviceListXml,
  type RoomLimits,
} from '../index';

// Demo rooms with the user's own comfort and eco temperatures.
const ROOM_LIMITS: Record<string, RoomLimits> = Object.fromEntries(
  [20.5, 21.0, 19.5, 19.0, 19.0].map((preferredComfortC, i) => [
    `09999000000${i + 1}`,
    { minC: AHA_TEMP_MIN_C, maxC: AHA_TEMP_MAX_C, preferredComfortC, preferredEcoC: 16.0 },
  ])
);

describe('AHA temperature & AIN encoding', () => {
  it('normalizes AINs preserving leading zeros', () => {
    expect(normalizeAin('09999 0000001')).toBe('099990000001');
    expect(normalizeAin(' 00123 4567890 ')).toBe('001234567890');
  });

  it('encodes temperatures to AHA 0.5 C steps (16..56)', () => {
    expect(encodeAhaTemp(21.5)).toBe(43);
    expect(encodeAhaTemp(16.0)).toBe(32);
    expect(encodeAhaTemp(8.0)).toBe(16);
    expect(encodeAhaTemp(28.0)).toBe(56);
    // Out of bounds clamped
    expect(encodeAhaTemp(4.0)).toBe(16);
    expect(encodeAhaTemp(35.0)).toBe(56);
    // Rounds to nearest 0.5
    expect(encodeAhaTemp(20.3)).toBe(41);
  });

  it('decodes AHA temperatures including 253 (off), 254 (on), and empty strings as null', () => {
    expect(decodeAhaTemp('43')).toEqual({ mode: 'heat', celsius: 21.5 });
    expect(decodeAhaTemp(AHA_TEMP_OFF)).toEqual({ mode: 'off', celsius: null });
    expect(decodeAhaTemp(AHA_TEMP_ON)).toEqual({ mode: 'on', celsius: null });
    expect(decodeAhaTemp('')).toEqual({ mode: null, celsius: null });
    expect(decodeAhaTemp(null)).toEqual({ mode: null, celsius: null });
    expect(decodeAhaTemp('255')).toEqual({ mode: null, celsius: null });
  });

  it('decodes tenth-of-degree fields strictly returning null for empty strings', () => {
    expect(decodeTenthCelsius('215')).toBe(21.5);
    expect(decodeTenthCelsius('-15')).toBe(-1.5);
    expect(decodeTenthCelsius('0')).toBe(0);
    expect(decodeTenthCelsius('')).toBeNull();
    expect(decodeTenthCelsius(undefined)).toBeNull();
  });

  it('allows full FRITZ!Box 8–28 C range by default and clamps when custom limits are set', () => {
    // Default room limits allow temperatures above 20 C (up to 28 C) just like FRITZ!Box
    for (const lim of Object.values(ROOM_LIMITS)) {
      expect(lim.minC).toBe(AHA_TEMP_MIN_C);
      expect(lim.maxC).toBe(AHA_TEMP_MAX_C);
    }
    expect(clampRoomTemp(24.5, ROOM_LIMITS['099990000003'])).toEqual({
      tempC: 24.5,
      clamped: false,
    });
    expect(clampRoomTemp(28.0, ROOM_LIMITS['099990000005'])).toEqual({
      tempC: 28.0,
      clamped: false,
    });
    // Explicit custom limits still clamp cleanly
    expect(clampRoomTemp(21.5, { minC: 12.0, maxC: 20.0 })).toEqual({
      tempC: 20.0,
      clamped: true,
    });
    expect(clampRoomTemp(14.0, { minC: 16.0, maxC: 23.0 })).toEqual({
      tempC: 16.0,
      clamped: true,
    });
  });

  it('includes 5-minute boost preset and normalizes local/remote URLs', () => {
    expect(BOOST_PRESET_MINUTES).toContain(5);
    expect(normalizeBaseUrl('fritz.box', 'http')).toBe('http://fritz.box');
    expect(normalizeBaseUrl('abc123.myfritz.net:49716', 'https')).toBe(
      'https://abc123.myfritz.net:49716'
    );
    expect(normalizeBaseUrl('https://abc123.myfritz.net:49716/myfritz/', 'https')).toBe(
      'https://abc123.myfritz.net:49716'
    );
    expect(normalizeBaseUrl('   ', 'https')).toBe('');
  });

  it('formats boost end clock time and remaining minutes', () => {
    const baseMs = new Date(2026, 11, 13, 22, 40, 0).getTime();
    const endSec = Math.floor(baseMs / 1000) + 15 * 60;
    expect(formatEndClockTime(endSec)).toBe('22:55');
    expect(formatEndTimeWithRemaining(endSec, baseMs)).toBe('until 22:55 (15m)');
    expect(formatEndClockTime(null)).toBeNull();
  });
});

describe('FRITZ!OS v2 PBKDF2-HMAC-SHA256 auth', () => {
  it('matches Node crypto.pbkdf2Sync reference implementation bit-for-bit', async () => {
    const password = 's3cr3t-heating-password!';
    const iter1 = 100;
    const salt1 = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
    const iter2 = 50;
    const salt2 = '0f1e2d3c4b5a69788796a5b4c3d2e1f0';
    const challenge = `2$${iter1}$${salt1}$${iter2}$${salt2}`;

    const h1 = pbkdf2Sync(password, Buffer.from(salt1, 'hex'), iter1, 32, 'sha256');
    const h2 = pbkdf2Sync(h1, Buffer.from(salt2, 'hex'), iter2, 32, 'sha256');
    const expected = `${salt2}$${h2.toString('hex')}`;

    const actual = await computePbkdf2Response(password, challenge);
    expect(actual).toBe(expected);
  });

  it('deduplicates concurrent login calls via single-flight lock and retries on 403', async () => {
    let loginPosts = 0;
    let firstAhaCall = true;
    const challenge = '2$10$aabbccdd$10$11223344';

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('login_sid.lua')) {
        if (init?.method === 'POST') {
          loginPosts++;
          const sid = loginPosts === 1 ? '1111222233334444' : '5555666677778888';
          return new Response(
            `<SessionInfo><SID>${sid}</SID><Challenge>${challenge}</Challenge><BlockTime>0</BlockTime></SessionInfo>`,
            { status: 200 }
          );
        }
        return new Response(
          `<SessionInfo><SID>0000000000000000</SID><Challenge>${challenge}</Challenge><BlockTime>0</BlockTime></SessionInfo>`,
          { status: 200 }
        );
      }

      if (url.includes('homeautoswitch.lua')) {
        if (firstAhaCall) {
          firstAhaCall = false;
          return new Response('Forbidden', { status: 403 });
        }
        return new Response('<devicelist version="1"></devicelist>', { status: 200 });
      }

      return new Response('Not Found', { status: 404 });
    });

    const auth = new FritzAuthManager({
      localUrl: 'http://fritz.box',
      remoteUrl: 'https://example.myfritz.net:49716',
      preferRemote: false,
      username: 'heating-app',
      password: 'pw',
      fetchImpl: mockFetch as unknown as typeof fetch,
    });

    // Two concurrent getSid() calls must produce exactly ONE POST login
    const [s1, s2] = await Promise.all([auth.getSid(), auth.getSid()]);
    expect(s1).toBe('1111222233334444');
    expect(s2).toBe('1111222233334444');
    expect(loginPosts).toBe(1);

    // Client retries automatically on 403
    const client = new FritzAhaClient({
      config: {
        mode: 'live',
        localUrl: 'http://fritz.box',
        remoteUrl: '',
        preferRemote: false,
        username: 'heating-app',
        password: 'pw',
      },
      fetchImpl: mockFetch as unknown as typeof fetch,
    });
    const rooms = await client.listRooms();
    expect(rooms).toEqual([]);
    expect(loginPosts).toBe(3); // 1 from auth test + 1 initial client login + 1 retry after 403
  });

  it('throws FritzBlockTimeError when BlockTime > 0', async () => {
    const mockFetch = vi.fn(async () =>
      new Response(
        '<SessionInfo><SID>0000000000000000</SID><Challenge>2$10$aa$10$bb</Challenge><BlockTime>15</BlockTime></SessionInfo>',
        { status: 200 }
      )
    );
    const auth = new FritzAuthManager({
      localUrl: 'http://fritz.box',
      remoteUrl: '',
      preferRemote: false,
      username: 'heating-app',
      password: 'pw',
      fetchImpl: mockFetch as unknown as typeof fetch,
    });
    await expect(auth.getSid()).rejects.toThrow(FritzBlockTimeError);
  });

  it('throws FritzAuthError on all-zero SID reply', async () => {
    const mockFetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'POST') {
        return new Response(
          '<SessionInfo><SID>0000000000000000</SID><Challenge>2$10$aabb$10$ccdd</Challenge><BlockTime>0</BlockTime></SessionInfo>',
          { status: 200 }
        );
      }
      return new Response(
        '<SessionInfo><SID>0000000000000000</SID><Challenge>2$10$aabb$10$ccdd</Challenge><BlockTime>0</BlockTime></SessionInfo>',
        { status: 200 }
      );
    });
    const auth = new FritzAuthManager({
      localUrl: 'http://fritz.box',
      remoteUrl: '',
      preferRemote: false,
      username: 'heating-app',
      password: 'wrong',
      fetchImpl: mockFetch as unknown as typeof fetch,
    });
    await expect(auth.getSid()).rejects.toThrow(FritzAuthError);
  });

  it('uses endtimestamp (not param) for sethkrboost and sethkrwindowopen, and retries transient 500s', async () => {
    const requestedUrls: URL[] = [];
    let boostAttempts = 0;

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname.includes('login_sid.lua')) {
        if (init?.method === 'POST') {
          return new Response(
            '<SessionInfo><SID>abcdef0123456789</SID><Challenge>2$10$aabb$10$ccdd</Challenge><BlockTime>0</BlockTime></SessionInfo>',
            { status: 200 }
          );
        }
        return new Response(
          '<SessionInfo><SID>0000000000000000</SID><Challenge>2$10$aabb$10$ccdd</Challenge><BlockTime>0</BlockTime></SessionInfo>',
          { status: 200 }
        );
      }

      requestedUrls.push(url);
      if (url.searchParams.get('switchcmd') === 'sethkrboost' && url.searchParams.get('endtimestamp') !== '0') {
        boostAttempts++;
        if (boostAttempts === 1) {
          return new Response('Internal Server Error', { status: 500 });
        }
      }
      return new Response('0', { status: 200 });
    });

    const client = new FritzAhaClient({
      config: {
        mode: 'live',
        localUrl: 'http://fritz.box',
        remoteUrl: '',
        preferRemote: false,
        username: 'heating-app',
        password: 'pw',
      },
      fetchImpl: mockFetch as unknown as typeof fetch,
    });

    await client.setTargetCelsius('09999 0000001', 21.5);
    await client.setBoost('099990000001', 15);
    await client.cancelBoost('099990000001');
    await client.setWindowOpen('099990000001', 15);
    await client.cancelWindowOpen('099990000001');

    const tsoll = requestedUrls.find((u) => u.searchParams.get('switchcmd') === 'sethkrtsoll')!;
    expect(tsoll.searchParams.get('param')).toBe('43');
    expect(tsoll.searchParams.get('endtimestamp')).toBeNull();

    const boostCalls = requestedUrls.filter(
      (u) => u.searchParams.get('switchcmd') === 'sethkrboost' && u.searchParams.get('endtimestamp') !== '0'
    );
    expect(boostCalls).toHaveLength(2); // 1 failed 500 + 1 retry succeeded
    expect(boostCalls[0].searchParams.get('param')).toBeNull();
    expect(Number(boostCalls[0].searchParams.get('endtimestamp'))).toBeGreaterThan(
      Math.floor(Date.now() / 1000) + 14 * 60
    );

    const cancelBoost = requestedUrls.find(
      (u) => u.searchParams.get('switchcmd') === 'sethkrboost' && u.searchParams.get('endtimestamp') === '0'
    )!;
    expect(cancelBoost.searchParams.get('param')).toBeNull();

    const winOpen = requestedUrls.find(
      (u) => u.searchParams.get('switchcmd') === 'sethkrwindowopen' && u.searchParams.get('endtimestamp') !== '0'
    )!;
    expect(winOpen.searchParams.get('param')).toBeNull();
    expect(Number(winOpen.searchParams.get('endtimestamp'))).toBeGreaterThan(
      Math.floor(Date.now() / 1000) + 14 * 60
    );

    const cancelWin = requestedUrls.find(
      (u) => u.searchParams.get('switchcmd') === 'sethkrwindowopen' && u.searchParams.get('endtimestamp') === '0'
    )!;
    expect(cancelWin.searchParams.get('param')).toBeNull();
  });

  it('automatically fails over from cached local Wi-Fi session to remote MyFRITZ! URL when leaving Wi-Fi', async () => {
    let wifiAvailable = true;
    const challenge = '2$10$aabb$10$ccdd';

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.host === 'fritz.box' && !wifiAvailable) {
        throw new TypeError('Network request failed');
      }
      if (url.pathname.includes('login_sid.lua')) {
        if (init?.method === 'POST') {
          const sid = url.host === 'fritz.box' ? '1111111111111111' : '2222222222222222';
          return new Response(
            `<SessionInfo><SID>${sid}</SID><Challenge>${challenge}</Challenge><BlockTime>0</BlockTime></SessionInfo>`,
            { status: 200 }
          );
        }
        return new Response(
          `<SessionInfo><SID>0000000000000000</SID><Challenge>${challenge}</Challenge><BlockTime>0</BlockTime></SessionInfo>`,
          { status: 200 }
        );
      }
      return new Response('<devicelist version="1"></devicelist>', { status: 200 });
    });

    const client = new FritzAhaClient({
      config: {
        mode: 'live',
        localUrl: 'http://fritz.box',
        remoteUrl: 'https://demo123.myfritz.net:49716',
        preferRemote: false,
        username: 'heating-app',
        password: 'pw',
      },
      fetchImpl: mockFetch as unknown as typeof fetch,
      localFailoverTimeoutMs: 500,
    });

    // 1. At home on Wi-Fi: connects locally and caches SID
    await client.listRooms();
    expect(client.getActiveBaseUrl()).toBe('http://fritz.box');

    // 2. Leave apartment: Wi-Fi is gone, cached SID is still in memory -> must fail over to MyFRITZ!
    wifiAvailable = false;
    const roomsAway = await client.listRooms();
    expect(roomsAway).toEqual([]);
    expect(client.getActiveBaseUrl()).toBe('https://demo123.myfritz.net:49716');

    // 3. Supports 5-minute boost over remote URL
    await client.setBoost('099990000001', 5);
    const lastUrl = new URL(String(mockFetch.mock.calls.at(-1)?.[0]));
    expect(lastUrl.host).toBe('demo123.myfritz.net:49716');
    expect(lastUrl.searchParams.get('switchcmd')).toBe('sethkrboost');
    const diffSec = Number(lastUrl.searchParams.get('endtimestamp')) - Math.floor(Date.now() / 1000);
    expect(diffSec).toBeGreaterThanOrEqual(290);
    expect(diffSec).toBeLessThanOrEqual(310);
  });

  it('discovers MyFRITZ! remote URL from local TR-064 GetInfo response', async () => {
    const soapReply = `<?xml version="1.0"?>
      <s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/">
        <s:Body>
          <u:GetInfoResponse xmlns:u="urn:dslforum-org:service:X_AVM-DE_MyFritz:1">
            <NewEnabled>1</NewEnabled>
            <NewDynDNSName>xyz987.myfritz.net</NewDynDNSName>
            <NewPort>49716</NewPort>
          </u:GetInfoResponse>
        </s:Body>
      </s:Envelope>`;

    const mockFetch = vi.fn(async () => new Response(soapReply, { status: 200 }));
    const res = await discoverMyFritzUrl(
      'http://fritz.box',
      mockFetch as unknown as typeof fetch
    );
    expect(res.ok).toBe(true);
    expect(res.remoteUrl).toBe('https://xyz987.myfritz.net:49716');
  });
});

describe('AHA XML device list parser', () => {
  const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
<devicelist version="1" fwversion="8.26">
  <device identifier="09999 0000005" id="20" productname="FRITZ!Smart Thermo 302" fwversion="05.34">
    <present>1</present>
    <txbusy>1</txbusy>
    <name>Study</name>
    <battery>10</battery>
    <batterylow>1</batterylow>
    <temperature>
      <celsius>165</celsius>
      <offset>-15</offset>
    </temperature>
    <hkr>
      <tist>33</tist>
      <tsoll>32</tsoll>
      <absenk>24</absenk>
      <komfort>39</komfort>
      <lock>0</lock>
      <devicelock>0</devicelock>
      <errorcode>0</errorcode>
      <windowopenactiv>1</windowopenactiv>
      <windowopenactiveendtime>1797080000</windowopenactiveendtime>
      <boostactive>0</boostactive>
      <boostactiveendtime>0</boostactiveendtime>
      <nextchange>
        <endperiod>0</endperiod>
        <tchange>255</tchange>
      </nextchange>
      <summeractive>0</summeractive>
      <holidayactive>0</holidayactive>
    </hkr>
  </device>
  <device identifier="00012 3456789" id="21" productname="FRITZ!Smart Thermo 302" fwversion="05.37">
    <present>1</present>
    <txbusy>0</txbusy>
    <name>Leading Zero Room</name>
    <temperature>
      <celsius></celsius>
      <offset>0</offset>
    </temperature>
    <hkr>
      <tist></tist>
      <tsoll>253</tsoll>
      <absenk>32</absenk>
      <komfort>39</komfort>
      <battery>80</battery>
      <batterylow>0</batterylow>
      <errorcode>0</errorcode>
      <windowopenactiv>0</windowopenactiv>
      <boostactive>0</boostactive>
    </hkr>
  </device>
</devicelist>`;

  it('parses offset-adjusted temperature, windowopenactiv spelling, txbusy, and preserves leading zeros + empty nulls', () => {
    const rooms = parseDeviceListXml(sampleXml);
    expect(rooms).toHaveLength(2);

    const sz2 = rooms[0];
    expect(sz2.ain).toBe('099990000005');
    expect(sz2.currentC).toBe(16.5);
    expect(sz2.offsetC).toBe(-1.5);
    expect(sz2.targetC).toBe(16.0);
    expect(sz2.comfortC).toBe(19.5);
    expect(sz2.ecoC).toBe(12.0);
    expect(sz2.batteryPct).toBe(10);
    expect(sz2.batteryLow).toBe(true);
    expect(sz2.txBusy).toBe(true);
    expect(sz2.windowOpenActive).toBe(true);
    expect(sz2.windowOpenEndsAt).toBe(1797080000);
    expect(sz2.mode).toBe('window-open');
    expect(sz2.nextChangeAt).toBeNull();
    expect(sz2.nextChangeC).toBeNull();

    const lz = rooms[1];
    expect(lz.ain).toBe('000123456789');
    expect(lz.currentC).toBeNull(); // Empty tag must be null, never 0
    expect(lz.targetC).toBeNull();
    expect(lz.mode).toBe('off');
    expect(lz.batteryPct).toBe(80);
  });
});

describe('Bulk group & scene execution', () => {
  it('warms all rooms to 21.5 C without artificial caps by default, and respects custom per-room limits', async () => {
    const client = new MockFritzClient({ simulatedDelayMs: 0, simulatedTxBusyMs: 0 });
    const rooms = await client.listRooms();

    // These room settings allow all rooms up to 28 C
    const unlockedReport = await executeGroupAction(
      {
        id: 'all',
        name: 'Whole Home',
        icon: 'home',
        color: '#EA580C',
        ains: rooms.map((r) => r.ain),
      },
      { type: 'target', tempC: 23.0 },
      {
        client,
        rooms,
        roomLimits: ROOM_LIMITS,
        interRequestDelayMs: 0,
      }
    );
    expect(unlockedReport.succeeded).toBe(5);
    expect(unlockedReport.clampedCount).toBe(0);
    const unlockedRooms = await client.listRooms();
    for (const r of unlockedRooms) {
      expect(r.targetC).toBe(23.0);
    }

    // Optional custom user limits still clamp cleanly
    const customLimits = {
      ...ROOM_LIMITS,
      '099990000003': { ...ROOM_LIMITS['099990000003'], maxC: 20.0 },
      '099990000005': { ...ROOM_LIMITS['099990000005'], maxC: 20.0 },
    };
    const report = await executeGroupAction(
      {
        id: 'all',
        name: 'Whole Home',
        icon: 'home',
        color: '#EA580C',
        ains: rooms.map((r) => r.ain),
      },
      { type: 'target', tempC: 21.5 },
      {
        client,
        rooms,
        roomLimits: customLimits,
        interRequestDelayMs: 0,
      }
    );

    expect(report.total).toBe(5);
    expect(report.succeeded).toBe(5);
    expect(report.failed).toBe(0);
    expect(report.clampedCount).toBe(2);

    const updated = await client.listRooms();
    const byAin = new Map(updated.map((r) => [r.ain, r]));
    expect(byAin.get('099990000001')?.targetC).toBe(21.5); // Living room
    expect(byAin.get('099990000003')?.targetC).toBe(20.0); // Kitchen custom limit
    expect(byAin.get('099990000005')?.targetC).toBe(20.0); // Study custom limit

    const msg = formatBulkReportMessage('Whole Home', report);
    expect(msg).toContain('5/5 rooms');
    expect(msg).toContain('Kitchen capped at 20.0°C');
    expect(msg).toContain('Study capped at 20.0°C');
  });

  it('executes wildcard + per-room override scenes and boosts all rooms', async () => {
    const client = new MockFritzClient({ simulatedDelayMs: 0, simulatedTxBusyMs: 0 });
    const rooms = await client.listRooms();

    const report = await executeScene(
      {
        id: 'warm-all',
        name: 'Warm Up All',
        icon: 'flame',
        color: '#EA580C',
        actions: {
          '*': { type: 'comfort' },
          '099990000002': { type: 'boost', minutes: 30 },
        },
      },
      {
        client,
        rooms,
        roomLimits: ROOM_LIMITS,
        interRequestDelayMs: 0,
      }
    );

    expect(report.succeeded).toBe(5);
    const updated = await client.listRooms();
    const byAin = new Map(updated.map((r) => [r.ain, r]));
    // Bedroom gets sensible 19.0 C instead of box's broken 12.0 C comfort
    expect(byAin.get('099990000004')?.targetC).toBe(19.0);
    expect(byAin.get('099990000002')?.mode).toBe('boost');
    expect(byAin.get('099990000002')?.boostActive).toBe(true);
  });

  it('defaults boost to 15 minutes and cancels warm-up restoring exact previous states', async () => {
    expect(DEFAULT_BOOST_MINUTES).toBe(15);

    const client = new MockFritzClient({ simulatedDelayMs: 0, simulatedTxBusyMs: 0 });
    // Put Bathroom into OFF and Living room at 17.5 C before warm-up
    await client.setOff('099990000002');
    await client.setTargetCelsius('099990000001', 17.5);
    const beforeRooms = await client.listRooms();
    const snapshot = captureRestorePoints(beforeRooms);

    // Warm Up All + Boost on all rooms
    await executeScene(
      {
        id: 'warm',
        name: 'Warm Up All',
        icon: 'flame',
        color: '#EA580C',
        actions: { '*': { type: 'comfort' } },
      },
      { client, rooms: beforeRooms, roomLimits: ROOM_LIMITS, interRequestDelayMs: 0 }
    );
    await client.setBoost('099990000001', DEFAULT_BOOST_MINUTES);

    const warmingRooms = await client.listRooms();
    expect(warmingRooms.find((r) => r.ain === '099990000001')?.boostActive).toBe(true);
    expect(warmingRooms.find((r) => r.ain === '099990000002')?.targetC).toBe(21.0);

    // Cancel warm-up -> restores previous temps & cancels boosts
    const report = await cancelWarmupAndRestore(snapshot, {
      client,
      rooms: warmingRooms,
      roomLimits: ROOM_LIMITS,
      interRequestDelayMs: 0,
    });
    expect(report.succeeded).toBe(5);
    expect(report.failed).toBe(0);

    const restored = await client.listRooms();
    const byAin = new Map(restored.map((r) => [r.ain, r]));
    expect(byAin.get('099990000001')?.boostActive).toBe(false);
    expect(byAin.get('099990000001')?.targetC).toBe(17.5);
    expect(byAin.get('099990000002')?.mode).toBe('off');
    expect(byAin.get('099990000003')?.targetC).toBe(16.0);
  });
});
