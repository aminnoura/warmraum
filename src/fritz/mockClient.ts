import {
  clampRoomTemp,
  MAX_BOOST_MINUTES,
  MAX_WINDOW_OPEN_MINUTES,
  minutesToUnixEndTime,
  normalizeAin,
} from './encoding';
import type { ConnectionTestResult, HeatingClient, Room } from './types';

function createInitialMockRooms(): Room[] {
  return [
    {
      ain: '099990000001',
      name: 'Living room',
      productName: 'FRITZ!Smart Thermo 302',
      fwVersion: '05.37',
      present: true,
      txBusy: false,
      currentC: 20.5,
      offsetC: 0.0,
      targetC: 16.0,
      mode: 'heat',
      comfortC: 19.5,
      ecoC: 16.0,
      batteryPct: 85,
      batteryLow: false,
      boostActive: false,
      boostEndsAt: null,
      windowOpenActive: false,
      windowOpenEndsAt: null,
      nextChangeAt: null,
      nextChangeC: null,
      holidayActive: false,
      summerActive: false,
      errorCode: 0,
      lock: false,
      deviceLock: false,
    },
    {
      ain: '099990000002',
      name: 'Bathroom',
      productName: 'FRITZ!Smart Thermo 302',
      fwVersion: '05.34',
      present: true,
      txBusy: false,
      currentC: 21.0,
      offsetC: 0.0,
      targetC: 16.0,
      mode: 'heat',
      comfortC: 19.5,
      ecoC: 12.0,
      batteryPct: 70,
      batteryLow: false,
      boostActive: false,
      boostEndsAt: null,
      windowOpenActive: false,
      windowOpenEndsAt: null,
      nextChangeAt: null,
      nextChangeC: null,
      holidayActive: false,
      summerActive: false,
      errorCode: 0,
      lock: false,
      deviceLock: false,
    },
    {
      ain: '099990000003',
      name: 'Kitchen',
      productName: 'FRITZ!Smart Thermo 302',
      fwVersion: '05.34',
      present: true,
      txBusy: false,
      currentC: 19.0,
      offsetC: 0.0,
      targetC: 16.0,
      mode: 'heat',
      comfortC: 19.5,
      ecoC: 16.0,
      batteryPct: 65,
      batteryLow: false,
      boostActive: false,
      boostEndsAt: null,
      windowOpenActive: false,
      windowOpenEndsAt: null,
      nextChangeAt: null,
      nextChangeC: null,
      holidayActive: false,
      summerActive: false,
      errorCode: 0,
      lock: false,
      deviceLock: false,
    },
    {
      ain: '099990000004',
      name: 'Bedroom',
      productName: 'FRITZ!Smart Thermo 302',
      fwVersion: '05.34',
      present: true,
      txBusy: false,
      currentC: 17.5,
      offsetC: 0.0,
      targetC: 16.0,
      mode: 'heat',
      comfortC: 12.0,
      ecoC: 12.0,
      batteryPct: 90,
      batteryLow: false,
      boostActive: false,
      boostEndsAt: null,
      windowOpenActive: false,
      windowOpenEndsAt: null,
      nextChangeAt: null,
      nextChangeC: null,
      holidayActive: false,
      summerActive: false,
      errorCode: 0,
      lock: false,
      deviceLock: false,
    },
    {
      ain: '099990000005',
      name: 'Study',
      productName: 'FRITZ!Smart Thermo 302',
      fwVersion: '05.34',
      present: true,
      txBusy: false,
      currentC: 18.0,
      offsetC: 0.0,
      targetC: 16.0,
      mode: 'heat',
      comfortC: 19.5,
      ecoC: 12.0,
      batteryPct: 15,
      batteryLow: true,
      boostActive: false,
      boostEndsAt: null,
      windowOpenActive: false,
      windowOpenEndsAt: null,
      nextChangeAt: null,
      nextChangeC: null,
      holidayActive: false,
      summerActive: false,
      errorCode: 0,
      lock: false,
      deviceLock: false,
    },
  ];
}

/**
 * In-memory simulator of 5 thermostats with made-up IDs.
 * Simulates brief DECT ULE radio transmission (txBusy) so the syncing UI can be tested offline.
 */
export class MockFritzClient implements HeatingClient {
  readonly mode = 'mock' as const;
  private rooms: Map<string, Room>;
  private txBusyUntil: Map<string, number> = new Map();
  private readonly simulatedDelayMs: number;
  private readonly simulatedTxBusyMs: number;

  constructor(opts?: { simulatedDelayMs?: number; simulatedTxBusyMs?: number }) {
    this.simulatedDelayMs = opts?.simulatedDelayMs ?? 120;
    this.simulatedTxBusyMs = opts?.simulatedTxBusyMs ?? 2500;
    this.rooms = new Map(createInitialMockRooms().map((r) => [r.ain, r]));
  }

  getActiveBaseUrl(): string {
    return 'mock://fritz.box (Demo Mode)';
  }

  resetSession(): void {
    // No-op in mock mode
  }

  private async delay(): Promise<void> {
    if (this.simulatedDelayMs > 0) {
      await new Promise((r) => setTimeout(r, this.simulatedDelayMs));
    }
  }

  private snapshotRoom(room: Room): Room {
    const now = Date.now();
    const nowSec = Math.floor(now / 1000);
    const txBusy = (this.txBusyUntil.get(room.ain) ?? 0) > now;
    const boostActive = room.boostActive && (room.boostEndsAt ?? 0) > nowSec;
    const windowOpenActive = room.windowOpenActive && (room.windowOpenEndsAt ?? 0) > nowSec;

    let mode = room.mode;
    if (windowOpenActive) mode = 'window-open';
    else if (boostActive) mode = 'boost';
    else if (room.mode === 'boost' || room.mode === 'window-open') {
      mode = room.targetC === null ? 'off' : 'heat';
    }

    return {
      ...room,
      txBusy,
      boostActive,
      boostEndsAt: boostActive ? room.boostEndsAt : null,
      windowOpenActive,
      windowOpenEndsAt: windowOpenActive ? room.windowOpenEndsAt : null,
      mode,
    };
  }

  private getMutableRoom(ain: string): Room {
    const key = normalizeAin(ain);
    const room = this.rooms.get(key);
    if (!room) throw new Error(`Mock thermostat not found: ${ain}`);
    return room;
  }

  private markTxBusy(ain: string): void {
    if (this.simulatedTxBusyMs > 0) {
      this.txBusyUntil.set(normalizeAin(ain), Date.now() + this.simulatedTxBusyMs);
    }
  }

  async testConnection(): Promise<ConnectionTestResult> {
    await this.delay();
    return {
      ok: true,
      usedUrl: this.getActiveBaseUrl(),
      deviceCount: this.rooms.size,
    };
  }

  async listRooms(): Promise<Room[]> {
    await this.delay();
    return Array.from(this.rooms.values()).map((r) => this.snapshotRoom(r));
  }

  async getRoom(ain: string): Promise<Room | null> {
    await this.delay();
    const room = this.rooms.get(normalizeAin(ain));
    return room ? this.snapshotRoom(room) : null;
  }

  async setTargetCelsius(ain: string, celsius: number): Promise<void> {
    await this.delay();
    const room = this.getMutableRoom(ain);
    const { tempC } = clampRoomTemp(celsius);
    room.targetC = tempC;
    room.mode = 'heat';
    room.boostActive = false;
    room.boostEndsAt = null;
    this.markTxBusy(ain);
  }

  async setOff(ain: string): Promise<void> {
    await this.delay();
    const room = this.getMutableRoom(ain);
    room.targetC = null;
    room.mode = 'off';
    room.boostActive = false;
    room.boostEndsAt = null;
    this.markTxBusy(ain);
  }

  async setOn(ain: string): Promise<void> {
    await this.delay();
    const room = this.getMutableRoom(ain);
    room.targetC = null;
    room.mode = 'on';
    this.markTxBusy(ain);
  }

  async setBoost(ain: string, minutes: number): Promise<void> {
    await this.delay();
    const room = this.getMutableRoom(ain);
    const endTime = minutesToUnixEndTime(minutes, MAX_BOOST_MINUTES);
    room.boostActive = endTime > 0;
    room.boostEndsAt = endTime > 0 ? endTime : null;
    room.mode = endTime > 0 ? 'boost' : room.targetC === null ? 'off' : 'heat';
    this.markTxBusy(ain);
  }

  async cancelBoost(ain: string): Promise<void> {
    await this.setBoost(ain, 0);
  }

  async setWindowOpen(ain: string, minutes: number): Promise<void> {
    await this.delay();
    const room = this.getMutableRoom(ain);
    const endTime = minutesToUnixEndTime(minutes, MAX_WINDOW_OPEN_MINUTES);
    room.windowOpenActive = endTime > 0;
    room.windowOpenEndsAt = endTime > 0 ? endTime : null;
    room.mode = endTime > 0 ? 'window-open' : room.targetC === null ? 'off' : 'heat';
    this.markTxBusy(ain);
  }

  async cancelWindowOpen(ain: string): Promise<void> {
    await this.setWindowOpen(ain, 0);
  }
}
