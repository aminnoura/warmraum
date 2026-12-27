export const AHA_TEMP_OFF = 253;
export const AHA_TEMP_ON = 254;
export const AHA_TEMP_MIN_C = 8.0;
export const AHA_TEMP_MAX_C = 28.0;
export const DEFAULT_BOOST_MINUTES = 15;
export const BOOST_PRESET_MINUTES = [5, 15, 30, 60] as const;
export const WINDOW_OPEN_PRESET_MINUTES = [5, 15, 30, 60] as const;
/** FRITZ!Box AHA sethkrboost & sethkrwindowopen support up to 24h (1440 min) ahead */
export const MAX_BOOST_MINUTES = 1440;
export const MAX_WINDOW_OPEN_MINUTES = 1440;

/**
 * Strip whitespace from an AIN while preserving leading zeros as a string.
 * Example: "09999 0000001" -> "099990000001"
 */
export function normalizeAin(ain: string): string {
  return ain.replace(/\s+/g, '').trim();
}

/**
 * Round a temperature to the nearest 0.5 C step.
 */
export function roundHalfDegree(celsius: number): number {
  return Math.round(celsius * 2) / 2;
}

/**
 * Clamp a temperature to the room's safe bounds (falling back to AHA 8.0-28.0 C)
 * and snap to 0.5 C steps.
 */
export function clampRoomTemp(
  celsius: number,
  limits?: { minC: number; maxC: number }
): { tempC: number; clamped: boolean } {
  const minC = Math.max(AHA_TEMP_MIN_C, limits?.minC ?? AHA_TEMP_MIN_C);
  const maxC = Math.min(AHA_TEMP_MAX_C, limits?.maxC ?? AHA_TEMP_MAX_C);
  const snapped = roundHalfDegree(celsius);
  const bounded = Math.min(maxC, Math.max(minC, snapped));
  return {
    tempC: bounded,
    clamped: Math.abs(bounded - snapped) > 0.001,
  };
}

/**
 * Encode Celsius (8.0..28.0 in 0.5 steps) to FRITZ!Box AHA sethkrtsoll parameter (16..56).
 */
export function encodeAhaTemp(celsius: number): number {
  const { tempC } = clampRoomTemp(celsius);
  return Math.round(tempC * 2);
}

export interface DecodedAhaTemp {
  mode: 'heat' | 'off' | 'on' | null;
  celsius: number | null;
}

/**
 * Decode AHA temperature field (hkr/tsoll, hkr/komfort, hkr/absenk, hkr/tchange).
 * 253 -> off, 254 -> on, 16..56 -> value / 2, empty/invalid/255 -> null.
 */
export function decodeAhaTemp(raw: unknown): DecodedAhaTemp {
  if (raw === null || raw === undefined || raw === '') {
    return { mode: null, celsius: null };
  }
  const n = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isFinite(n) || n === 255) {
    return { mode: null, celsius: null };
  }
  if (n === AHA_TEMP_OFF) {
    return { mode: 'off', celsius: null };
  }
  if (n === AHA_TEMP_ON) {
    return { mode: 'on', celsius: null };
  }
  if (n >= 16 && n <= 56) {
    return { mode: 'heat', celsius: n / 2 };
  }
  return { mode: null, celsius: null };
}

/**
 * Decode tenth-of-degree fields (temperature/celsius, temperature/offset).
 * Empty strings or non-numeric values strictly return null (never 0).
 */
export function decodeTenthCelsius(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') {
    return null;
  }
  const n = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isFinite(n)) {
    return null;
  }
  return n / 10;
}

/**
 * Convert minutes from now into a Unix timestamp in seconds for sethkrboost / sethkrwindowopen.
 * Returns 0 when minutes <= 0 (which cancels the mode on FRITZ!Box).
 */
export function minutesToUnixEndTime(
  minutes: number,
  maxMinutes: number = MAX_BOOST_MINUTES,
  nowMs: number = Date.now()
): number {
  if (minutes <= 0) return 0;
  const clampedMin = Math.min(maxMinutes, Math.max(1, Math.round(minutes)));
  return Math.floor(nowMs / 1000) + clampedMin * 60;
}

/**
 * Format remaining minutes until a Unix timestamp (seconds), or null if expired.
 */
export function formatRemainingMinutes(
  endTimeSec: number | null,
  nowMs: number = Date.now()
): string | null {
  if (!endTimeSec || endTimeSec <= 0) return null;
  const diffSec = endTimeSec - Math.floor(nowMs / 1000);
  if (diffSec <= 0) return null;
  const mins = Math.ceil(diffSec / 60);
  if (mins >= 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m > 0 ? `${h}h ${m}m` : `${h}h`;
  }
  return `${mins}m`;
}

/**
 * Format a Unix timestamp (seconds) as local 24-hour clock time (e.g. "22:55").
 */
export function formatEndClockTime(endTimeSec: number | null): string | null {
  if (!endTimeSec || endTimeSec <= 0) return null;
  const date = new Date(endTimeSec * 1000);
  if (Number.isNaN(date.getTime())) return null;
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * Format end time with remaining duration, e.g. "until 22:55 (14m)".
 */
export function formatEndTimeWithRemaining(
  endTimeSec: number | null,
  nowMs: number = Date.now()
): string | null {
  const clock = formatEndClockTime(endTimeSec);
  if (!clock) return null;
  const remaining = formatRemainingMinutes(endTimeSec, nowMs);
  return remaining ? `until ${clock} (${remaining})` : `until ${clock}`;
}
