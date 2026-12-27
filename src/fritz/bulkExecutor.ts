import { clampRoomTemp, normalizeAin } from './encoding';
import type {
  BulkExecutionReport,
  BulkRoomOutcome,
  HeatingAction,
  HeatingClient,
  HeatingGroup,
  HeatingScene,
  Room,
  RoomLimits,
  RoomRestorePoint,
} from './types';
import { ALL_ROOMS } from './types';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface BulkDispatchOptions {
  client: HeatingClient;
  rooms: Room[];
  roomLimits: Record<string, RoomLimits>;
  /** Delay between sequential AHA requests to stay gentle on the FRITZ!Box */
  interRequestDelayMs?: number;
  /** Optional abort signal to stop a bulk fan-out early if the user cancels */
  signal?: AbortSignal;
}

function getEffectiveLimits(ain: string, roomLimits: Record<string, RoomLimits>): RoomLimits {
  const custom = roomLimits[ain];
  return {
    minC: custom?.minC ?? 8.0,
    maxC: custom?.maxC ?? 28.0,
    displayName: custom?.displayName,
    preferredComfortC: custom?.preferredComfortC,
    preferredEcoC: custom?.preferredEcoC,
  };
}

/**
 * Resolve the target Celsius for 'comfort' or 'eco' actions using user preference -> box value -> sensible default.
 */
export function resolvePresetTemp(
  room: Room,
  preset: 'comfort' | 'eco',
  limits: RoomLimits
): number {
  if (preset === 'comfort') {
    if (limits.preferredComfortC !== undefined) return limits.preferredComfortC;
    // Ignore the box's comfort value when it isn't above eco (both set to 12.0 °C, for example)
    if (room.comfortC !== null && (room.ecoC === null || room.comfortC > room.ecoC)) {
      return room.comfortC;
    }
    return 19.5;
  }

  if (limits.preferredEcoC !== undefined) return limits.preferredEcoC;
  if (room.ecoC !== null) return room.ecoC;
  return 16.0;
}

async function executeSingleRoomAction(
  client: HeatingClient,
  room: Room,
  action: HeatingAction,
  limits: RoomLimits
): Promise<BulkRoomOutcome> {
  const roomName = limits.displayName || room.name;

  if (!room.present) {
    return {
      ain: room.ain,
      roomName,
      ok: false,
      appliedAction: action.type,
      skippedReason: 'Thermostat unreachable (check battery)',
    };
  }

  try {
    switch (action.type) {
      case 'target': {
        const { tempC, clamped } = clampRoomTemp(action.tempC, limits);
        await client.setTargetCelsius(room.ain, tempC);
        return {
          ain: room.ain,
          roomName,
          ok: true,
          appliedAction: 'target',
          appliedTempC: tempC,
          clampedFrom: clamped ? action.tempC : undefined,
        };
      }
      case 'comfort': {
        const desired = resolvePresetTemp(room, 'comfort', limits);
        const { tempC, clamped } = clampRoomTemp(desired, limits);
        await client.setTargetCelsius(room.ain, tempC);
        return {
          ain: room.ain,
          roomName,
          ok: true,
          appliedAction: 'comfort',
          appliedTempC: tempC,
          clampedFrom: clamped ? desired : undefined,
        };
      }
      case 'eco': {
        const desired = resolvePresetTemp(room, 'eco', limits);
        const { tempC, clamped } = clampRoomTemp(desired, limits);
        await client.setTargetCelsius(room.ain, tempC);
        return {
          ain: room.ain,
          roomName,
          ok: true,
          appliedAction: 'eco',
          appliedTempC: tempC,
          clampedFrom: clamped ? desired : undefined,
        };
      }
      case 'boost': {
        await client.setBoost(room.ain, action.minutes);
        return {
          ain: room.ain,
          roomName,
          ok: true,
          appliedAction: 'boost',
        };
      }
      case 'cancel-boost': {
        await client.cancelBoost(room.ain);
        return {
          ain: room.ain,
          roomName,
          ok: true,
          appliedAction: 'cancel-boost',
        };
      }
      case 'window-open': {
        await client.setWindowOpen(room.ain, action.minutes);
        return {
          ain: room.ain,
          roomName,
          ok: true,
          appliedAction: 'window-open',
        };
      }
      case 'cancel-window-open': {
        await client.cancelWindowOpen(room.ain);
        return {
          ain: room.ain,
          roomName,
          ok: true,
          appliedAction: 'cancel-window-open',
        };
      }
      case 'off': {
        await client.setOff(room.ain);
        return {
          ain: room.ain,
          roomName,
          ok: true,
          appliedAction: 'off',
        };
      }
    }
  } catch (err) {
    return {
      ain: room.ain,
      roomName,
      ok: false,
      appliedAction: action.type,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function summarizeOutcomes(outcomes: BulkRoomOutcome[]): BulkExecutionReport {
  let succeeded = 0;
  let failed = 0;
  let clampedCount = 0;
  for (const o of outcomes) {
    if (o.ok) succeeded++;
    else failed++;
    if (o.clampedFrom !== undefined) clampedCount++;
  }
  return {
    total: outcomes.length,
    succeeded,
    failed,
    clampedCount,
    outcomes,
  };
}

/**
 * The thermostats a group applies to. ALL_ROOMS ('*') stands for every room on the FRITZ!Box.
 */
export function resolveGroupAins(group: Pick<HeatingGroup, 'ains'>, rooms: Room[]): string[] {
  return group.ains.includes(ALL_ROOMS) ? rooms.map((r) => r.ain) : group.ains;
}

/**
 * Execute one HeatingAction across all member rooms of a group sequentially.
 */
export async function executeGroupAction(
  group: HeatingGroup,
  action: HeatingAction,
  opts: BulkDispatchOptions
): Promise<BulkExecutionReport> {
  const delayMs = opts.interRequestDelayMs ?? 250;
  const roomsByAin = new Map(opts.rooms.map((r) => [normalizeAin(r.ain), r]));
  const outcomes: BulkRoomOutcome[] = [];
  const ains = resolveGroupAins(group, opts.rooms);

  for (let i = 0; i < ains.length; i++) {
    if (opts.signal?.aborted) break;
    const ain = normalizeAin(ains[i]);
    const room = roomsByAin.get(ain);
    if (!room) {
      outcomes.push({
        ain,
        roomName: opts.roomLimits[ain]?.displayName || ain,
        ok: false,
        appliedAction: action.type,
        skippedReason: 'Device not found on FRITZ!Box',
      });
      continue;
    }

    const limits = getEffectiveLimits(ain, opts.roomLimits);
    const outcome = await executeSingleRoomAction(opts.client, room, action, limits);
    outcomes.push(outcome);

    if (delayMs > 0 && i < ains.length - 1) {
      await sleep(delayMs);
    }
  }

  return summarizeOutcomes(outcomes);
}

/**
 * Execute a HeatingScene across all targeted rooms (supports wildcard '*' + per-AIN overrides).
 */
export async function executeScene(
  scene: HeatingScene,
  opts: BulkDispatchOptions
): Promise<BulkExecutionReport> {
  const delayMs = opts.interRequestDelayMs ?? 250;
  const wildcardAction = scene.actions['*'];

  // Build ordered list of (room, action) pairs
  const pairs: { room: Room; action: HeatingAction }[] = [];
  for (const room of opts.rooms) {
    const ain = normalizeAin(room.ain);
    const action = scene.actions[ain] ?? wildcardAction;
    if (action) {
      pairs.push({ room, action });
    }
  }

  const outcomes: BulkRoomOutcome[] = [];
  for (let i = 0; i < pairs.length; i++) {
    if (opts.signal?.aborted) break;
    const { room, action } = pairs[i];
    const limits = getEffectiveLimits(room.ain, opts.roomLimits);
    const outcome = await executeSingleRoomAction(opts.client, room, action, limits);
    outcomes.push(outcome);

    if (delayMs > 0 && i < pairs.length - 1) {
      await sleep(delayMs);
    }
  }

  return summarizeOutcomes(outcomes);
}

/**
 * Capture a snapshot of rooms before starting a warm-up so it can be cancelled & restored.
 */
export function captureRestorePoints(
  rooms: Room[],
  targetAins?: string[]
): RoomRestorePoint[] {
  const filter = targetAins ? new Set(targetAins.map(normalizeAin)) : null;
  return rooms
    .filter((r) => !filter || filter.has(normalizeAin(r.ain)))
    .map((r) => ({
      ain: normalizeAin(r.ain),
      mode: r.mode,
      targetC: r.targetC,
      wasBoosting: r.boostActive,
    }));
}

/**
 * Cancel an active warm-up: stops any boosts and restores previous targets (or falls back to eco).
 */
export async function cancelWarmupAndRestore(
  restorePoints: RoomRestorePoint[] | null,
  opts: BulkDispatchOptions
): Promise<BulkExecutionReport> {
  const delayMs = opts.interRequestDelayMs ?? 250;
  const roomsByAin = new Map(opts.rooms.map((r) => [normalizeAin(r.ain), r]));
  const outcomes: BulkRoomOutcome[] = [];

  const targets: {
    room: Room;
    prev?: RoomRestorePoint;
  }[] = restorePoints && restorePoints.length > 0
    ? restorePoints
        .map((prev) => {
          const room = roomsByAin.get(normalizeAin(prev.ain));
          return room ? { room, prev } : null;
        })
        .filter((x): x is { room: Room; prev: RoomRestorePoint } => x !== null)
    : opts.rooms
        .filter(
          (r) =>
            r.boostActive ||
            r.mode === 'on' ||
            (r.mode === 'heat' &&
              r.currentC !== null &&
              r.targetC !== null &&
              r.targetC > r.currentC + 0.1)
        )
        .map((room) => ({ room }));

  for (let i = 0; i < targets.length; i++) {
    const { room, prev } = targets[i];
    const limits = getEffectiveLimits(room.ain, opts.roomLimits);
    const roomName = limits.displayName || room.name;

    if (!room.present) {
      outcomes.push({
        ain: room.ain,
        roomName,
        ok: false,
        appliedAction: 'cancel-boost',
        skippedReason: 'Thermostat unreachable (check battery)',
      });
      continue;
    }

    try {
      // Always try cancelling boost first, but don't block restoring target if box rejects idle cancel
      if (room.boostActive || prev) {
        try {
          await opts.client.cancelBoost(room.ain);
        } catch {
          if (room.boostActive) {
            throw new Error('Failed to cancel active boost');
          }
        }
      }

      if (prev) {
        if (prev.mode === 'off') {
          await opts.client.setOff(room.ain);
          outcomes.push({
            ain: room.ain,
            roomName,
            ok: true,
            appliedAction: 'off',
          });
        } else if (prev.targetC !== null) {
          const { tempC } = clampRoomTemp(prev.targetC, limits);
          await opts.client.setTargetCelsius(room.ain, tempC);
          outcomes.push({
            ain: room.ain,
            roomName,
            ok: true,
            appliedAction: 'target',
            appliedTempC: tempC,
          });
        } else {
          outcomes.push({
            ain: room.ain,
            roomName,
            ok: true,
            appliedAction: 'cancel-boost',
          });
        }
      } else {
        // No saved snapshot (e.g. app reopened mid-warmup): drop heating rooms back to eco
        const ecoDesired = resolvePresetTemp(room, 'eco', limits);
        const { tempC } = clampRoomTemp(ecoDesired, limits);
        await opts.client.setTargetCelsius(room.ain, tempC);
        outcomes.push({
          ain: room.ain,
          roomName,
          ok: true,
          appliedAction: 'eco',
          appliedTempC: tempC,
        });
      }
    } catch (err) {
      outcomes.push({
        ain: room.ain,
        roomName,
        ok: false,
        appliedAction: 'cancel-boost',
        error: err instanceof Error ? err.message : String(err),
      });
    }

    if (delayMs > 0 && i < targets.length - 1) {
      await sleep(delayMs);
    }
  }

  return summarizeOutcomes(outcomes);
}

/**
 * Format a compact human-readable toast message summarizing a bulk execution.
 */
export function formatBulkReportMessage(
  label: string,
  report: BulkExecutionReport
): string {
  const parts: string[] = [];
  if (report.failed === 0) {
    parts.push(`${label}: sent to ${report.succeeded}/${report.total} rooms`);
  } else {
    const firstErr = report.outcomes.find((o) => !o.ok);
    const reason = firstErr?.error || firstErr?.skippedReason;
    parts.push(
      `${label}: ${report.succeeded}/${report.total} sent (${report.failed} failed${
        reason ? ` · ${reason}` : ''
      })`
    );
  }

  const clamped = report.outcomes.filter((o) => o.clampedFrom !== undefined);
  if (clamped.length > 0) {
    const detail = clamped
      .map((o) => `${o.roomName} capped at ${o.appliedTempC?.toFixed(1)}°C`)
      .join(', ');
    parts.push(detail);
  }

  return parts.join(' • ');
}
