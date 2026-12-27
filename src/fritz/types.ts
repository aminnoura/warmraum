export type RoomMode = 'heat' | 'off' | 'on' | 'boost' | 'window-open';

export interface Room {
  ain: string;
  name: string;
  productName: string;
  fwVersion: string;
  present: boolean;
  txBusy: boolean;
  currentC: number | null;
  offsetC: number | null;
  targetC: number | null;
  mode: RoomMode;
  comfortC: number | null;
  ecoC: number | null;
  batteryPct: number | null;
  batteryLow: boolean;
  boostActive: boolean;
  boostEndsAt: number | null; // Unix timestamp in seconds
  windowOpenActive: boolean;
  windowOpenEndsAt: number | null; // Unix timestamp in seconds
  nextChangeAt: number | null; // Unix timestamp in seconds
  nextChangeC: number | null;
  holidayActive: boolean;
  summerActive: boolean;
  errorCode: number;
  lock: boolean;
  deviceLock: boolean;
}

export interface RoomLimits {
  minC: number;
  maxC: number;
  displayName?: string;
  preferredComfortC?: number;
  preferredEcoC?: number;
}

/** Stands for every thermostat on the FRITZ!Box, in groups and scenes. */
export const ALL_ROOMS = '*';

export interface HeatingGroup {
  id: string;
  name: string;
  icon: string;
  color: string;
  /** AINs of the member thermostats, or [ALL_ROOMS] */
  ains: string[];
}

export type HeatingAction =
  | { type: 'target'; tempC: number }
  | { type: 'comfort' }
  | { type: 'eco' }
  | { type: 'boost'; minutes: number }
  | { type: 'cancel-boost' }
  | { type: 'window-open'; minutes: number }
  | { type: 'cancel-window-open' }
  | { type: 'off' };

export interface HeatingScene {
  id: string;
  name: string;
  icon: string;
  color: string;
  description?: string;
  /** Map of normalized AIN (or '*' for all rooms) -> action */
  actions: Record<string, HeatingAction>;
}

export interface BulkRoomOutcome {
  ain: string;
  roomName: string;
  ok: boolean;
  clampedFrom?: number;
  appliedTempC?: number;
  appliedAction: HeatingAction['type'];
  skippedReason?: string;
  error?: string;
}

export interface BulkExecutionReport {
  total: number;
  succeeded: number;
  failed: number;
  clampedCount: number;
  outcomes: BulkRoomOutcome[];
}

export interface PendingCommand {
  ain: string;
  expectedTargetC?: number;
  expectedMode?: RoomMode;
  expectedEndsAt?: number; // Unix timestamp in seconds for boost / window-open
  sentAt: number;
}

export interface RoomRestorePoint {
  ain: string;
  mode: RoomMode;
  targetC: number | null;
  wasBoosting: boolean;
}

export interface ActiveWarmupSession {
  label: string;
  kind: 'boost' | 'heat';
  startedAt: number;
  restorePoints: RoomRestorePoint[];
}

export interface FritzConnectionConfig {
  mode: 'live' | 'mock';
  localUrl: string;
  remoteUrl: string;
  preferRemote: boolean;
  username: string;
  password: string;
}

export interface EndpointCheckResult {
  url: string;
  ok: boolean;
  deviceCount?: number;
  error?: string;
}

export interface ConnectionTestResult {
  ok: boolean;
  usedUrl?: string;
  deviceCount?: number;
  error?: string;
  blockTimeSeconds?: number;
  localCheck?: EndpointCheckResult;
  remoteCheck?: EndpointCheckResult;
}

export interface HeatingClient {
  readonly mode: 'live' | 'mock';
  getActiveBaseUrl(): string;
  testConnection(): Promise<ConnectionTestResult>;
  listRooms(): Promise<Room[]>;
  getRoom(ain: string): Promise<Room | null>;
  setTargetCelsius(ain: string, celsius: number): Promise<void>;
  setOff(ain: string): Promise<void>;
  setOn(ain: string): Promise<void>;
  setBoost(ain: string, minutes: number): Promise<void>;
  cancelBoost(ain: string): Promise<void>;
  setWindowOpen(ain: string, minutes: number): Promise<void>;
  cancelWindowOpen(ain: string): Promise<void>;
  resetSession(): void;
}

export const DEFAULT_LOCAL_URL =
  process.env.EXPO_PUBLIC_FRITZ_LOCAL_URL ?? 'http://fritz.box';
export const DEFAULT_REMOTE_URL =
  process.env.EXPO_PUBLIC_FRITZ_REMOTE_URL ?? '';
