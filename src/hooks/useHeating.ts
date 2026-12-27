import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { useEffect, useRef } from 'react';
import { AppState, type AppStateStatus, Platform } from 'react-native';
import { create } from 'zustand';
import {
  cancelWarmupAndRestore,
  captureRestorePoints,
  clampRoomTemp,
  executeGroupAction,
  executeScene,
  formatBulkReportMessage,
  formatEndClockTime,
  FritzAhaClient,
  resolveGroupAins,
  MAX_BOOST_MINUTES,
  MAX_WINDOW_OPEN_MINUTES,
  minutesToUnixEndTime,
  MockFritzClient,
  normalizeBaseUrl,
  resolvePresetTemp,
  type BulkExecutionReport,
  type FritzConnectionConfig,
  type HeatingAction,
  type HeatingClient,
  type HeatingGroup,
  type HeatingScene,
  type Room,
} from '@/src/fritz';
import { useConfigStore } from '@/src/store/configStore';
import {
  clearConnectionConfig,
  loadConnectionConfig,
  saveConnectionConfig,
} from '@/src/store/credentials';

interface SessionState {
  initialized: boolean;
  config: FritzConnectionConfig | null;
  client: HeatingClient | null;
  hydrate: () => Promise<void>;
  setConfig: (config: FritzConnectionConfig) => Promise<void>;
  disconnect: () => Promise<void>;
}

function createClientFromConfig(config: FritzConnectionConfig): HeatingClient {
  if (config.mode === 'mock') {
    return new MockFritzClient();
  }
  return new FritzAhaClient({ config });
}

export const useSessionStore = create<SessionState>((set, get) => ({
  initialized: false,
  config: null,
  client: null,

  hydrate: async () => {
    if (get().initialized) return;
    const saved = await loadConnectionConfig();
    if (saved) {
      set({
        initialized: true,
        config: saved,
        client: createClientFromConfig(saved),
      });
    } else {
      set({ initialized: true, config: null, client: null });
    }
  },

  setConfig: async (config) => {
    const normalized: FritzConnectionConfig = {
      ...config,
      localUrl: normalizeBaseUrl(config.localUrl, 'http'),
      remoteUrl: normalizeBaseUrl(config.remoteUrl, 'https'),
    };
    await saveConnectionConfig(normalized);
    set({
      initialized: true,
      config: normalized,
      client: createClientFromConfig(normalized),
    });
  },

  disconnect: async () => {
    await clearConnectionConfig();
    set({ config: null, client: null });
  },
}));

export const ROOMS_QUERY_KEY = ['fritz', 'rooms'] as const;

let activeBulkController: AbortController | null = null;

function beginBulkAbortController(): AbortController {
  if (activeBulkController) {
    activeBulkController.abort();
  }
  activeBulkController = new AbortController();
  return activeBulkController;
}

function isWarmupScene(scene: HeatingScene): boolean {
  const actions = Object.values(scene.actions);
  if (actions.length === 0) return false;
  return actions.some(
    (a) =>
      a.type === 'comfort' ||
      a.type === 'boost' ||
      (a.type === 'target' && a.tempC >= 18.0)
  );
}

function triggerHaptic(kind: 'light' | 'medium' | 'success' | 'error' = 'light') {
  if (Platform.OS === 'web') return;
  if (kind === 'success') {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  } else if (kind === 'error') {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
  } else if (kind === 'medium') {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
  } else {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  }
}

/**
 * Polls getdevicelistinfos every 30s ONLY while the app is in the foreground.
 */
export function useRooms() {
  const client = useSessionStore((s) => s.client);
  const reconcile = useConfigStore((s) => s.reconcilePendingWithRooms);
  const appStateRef = useRef<AppStateStatus>(
    (AppState.currentState as AppStateStatus | null | undefined) ?? 'active'
  );
  const queryClient = useQueryClient();

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      const wasBackground = appStateRef.current !== 'active';
      appStateRef.current = nextState;
      if (wasBackground && nextState === 'active') {
        void queryClient.invalidateQueries({ queryKey: ROOMS_QUERY_KEY });
      }
    });
    return () => sub.remove();
  }, [queryClient]);

  const query = useQuery<Room[]>({
    queryKey: ROOMS_QUERY_KEY,
    enabled: Boolean(client),
    queryFn: async () => {
      if (!client) return [];
      const rooms = await client.listRooms();
      reconcile(rooms);
      return rooms;
    },
    refetchInterval: () => (appStateRef.current === 'active' ? 30_000 : false),
    staleTime: 10_000,
    retry: 1,
  });

  return query;
}

/**
 * Schedule an immediate poll + a follow-up confirmation poll 4s later so DECT ULE txBusy clears smoothly.
 */
function scheduleConfirmationPoll(queryClient: ReturnType<typeof useQueryClient>) {
  void queryClient.invalidateQueries({ queryKey: ROOMS_QUERY_KEY });
  setTimeout(() => {
    void queryClient.invalidateQueries({ queryKey: ROOMS_QUERY_KEY });
  }, 4000);
}

export function useSingleRoomAction() {
  const client = useSessionStore((s) => s.client);
  const queryClient = useQueryClient();
  const roomLimits = useConfigStore((s) => s.roomLimits);
  const markPending = useConfigStore((s) => s.markPending);
  const showToast = useConfigStore((s) => s.showToast);

  return useMutation({
    mutationFn: async (vars: {
      room: Room;
      action: HeatingAction | { type: 'on' };
    }) => {
      if (!client) throw new Error('Not connected to FRITZ!Box');
      const { room, action } = vars;
      const limits = roomLimits[room.ain];

      triggerHaptic('light');

      switch (action.type) {
        case 'target': {
          const { tempC, clamped } = clampRoomTemp(action.tempC, limits);
          await client.setTargetCelsius(room.ain, tempC);
          markPending({
            ain: room.ain,
            expectedTargetC: tempC,
            expectedMode: 'heat',
            sentAt: Date.now(),
          });
          if (clamped) {
            showToast(
              `${limits?.displayName || room.name} limited to ${tempC.toFixed(1)} °C`,
              'warn'
            );
          }
          break;
        }
        case 'comfort': {
          const desired = resolvePresetTemp(room, 'comfort', limits ?? { minC: 8, maxC: 28 });
          const { tempC } = clampRoomTemp(desired, limits);
          await client.setTargetCelsius(room.ain, tempC);
          markPending({
            ain: room.ain,
            expectedTargetC: tempC,
            expectedMode: 'heat',
            sentAt: Date.now(),
          });
          break;
        }
        case 'eco': {
          const desired = resolvePresetTemp(room, 'eco', limits ?? { minC: 8, maxC: 28 });
          const { tempC } = clampRoomTemp(desired, limits);
          await client.setTargetCelsius(room.ain, tempC);
          markPending({
            ain: room.ain,
            expectedTargetC: tempC,
            expectedMode: 'heat',
            sentAt: Date.now(),
          });
          break;
        }
        case 'boost': {
          const endsAt = minutesToUnixEndTime(action.minutes, MAX_BOOST_MINUTES);
          await client.setBoost(room.ain, action.minutes);
          markPending({
            ain: room.ain,
            expectedMode: 'boost',
            expectedEndsAt: endsAt,
            sentAt: Date.now(),
          });
          const untilClock = formatEndClockTime(endsAt);
          showToast(
            untilClock
              ? `Boost active until ${untilClock} (${action.minutes}m)`
              : `Boost active for ${action.minutes} min`,
            'success'
          );
          break;
        }
        case 'cancel-boost':
          await client.cancelBoost(room.ain);
          markPending({ ain: room.ain, expectedMode: 'heat', sentAt: Date.now() });
          showToast('Boost cancelled', 'info');
          break;
        case 'window-open': {
          const endsAt = minutesToUnixEndTime(action.minutes, MAX_WINDOW_OPEN_MINUTES);
          await client.setWindowOpen(room.ain, action.minutes);
          markPending({
            ain: room.ain,
            expectedMode: 'window-open',
            expectedEndsAt: endsAt,
            sentAt: Date.now(),
          });
          const untilClock = formatEndClockTime(endsAt);
          showToast(
            untilClock
              ? `Window-open pause until ${untilClock} (${action.minutes}m)`
              : `Window-open pause: ${action.minutes} min`,
            'info'
          );
          break;
        }
        case 'cancel-window-open':
          await client.cancelWindowOpen(room.ain);
          markPending({ ain: room.ain, expectedMode: 'heat', sentAt: Date.now() });
          showToast('Window-open pause cancelled', 'info');
          break;
        case 'off':
          await client.setOff(room.ain);
          markPending({ ain: room.ain, expectedMode: 'off', sentAt: Date.now() });
          break;
        case 'on':
          await client.setOn(room.ain);
          markPending({ ain: room.ain, expectedMode: 'on', sentAt: Date.now() });
          break;
      }
    },
    onSuccess: () => {
      scheduleConfirmationPoll(queryClient);
    },
    onError: (err) => {
      triggerHaptic('error');
      showToast(err instanceof Error ? err.message : 'Command failed', 'error');
    },
  });
}

export function useGroupAction() {
  const client = useSessionStore((s) => s.client);
  const queryClient = useQueryClient();
  const roomLimits = useConfigStore((s) => s.roomLimits);
  const markPending = useConfigStore((s) => s.markPending);
  const setActiveWarmup = useConfigStore((s) => s.setActiveWarmup);
  const clearActiveWarmup = useConfigStore((s) => s.clearActiveWarmup);
  const showToast = useConfigStore((s) => s.showToast);

  return useMutation<
    BulkExecutionReport,
    Error,
    { group: HeatingGroup; action: HeatingAction; rooms: Room[] }
  >({
    mutationFn: async ({ group, action, rooms }) => {
      if (!client) throw new Error('Not connected to FRITZ!Box');
      triggerHaptic('medium');

      const controller = beginBulkAbortController();
      const isWarmup =
        action.type === 'comfort' ||
        action.type === 'boost' ||
        (action.type === 'target' && action.tempC >= 18.0);
      const restorePoints = isWarmup ? captureRestorePoints(rooms, resolveGroupAins(group, rooms)) : null;

      if (
        action.type === 'off' ||
        action.type === 'eco' ||
        action.type === 'cancel-boost'
      ) {
        clearActiveWarmup();
      }

      const report = await executeGroupAction(group, action, {
        client,
        rooms,
        roomLimits,
        signal: controller.signal,
      });

      if (isWarmup && report.succeeded > 0 && restorePoints) {
        const existing = useConfigStore.getState().activeWarmup;
        setActiveWarmup({
          label:
            action.type === 'boost'
              ? `${group.name} Boost (${action.minutes}m)`
              : `${group.name} Warm Up`,
          kind: action.type === 'boost' ? 'boost' : 'heat',
          startedAt: Date.now(),
          restorePoints: existing?.restorePoints ?? restorePoints,
        });
      }

      const now = Date.now();
      const expectedEndsAt =
        action.type === 'boost'
          ? minutesToUnixEndTime(action.minutes, MAX_BOOST_MINUTES, now)
          : action.type === 'window-open'
            ? minutesToUnixEndTime(action.minutes, MAX_WINDOW_OPEN_MINUTES, now)
            : undefined;
      for (const outcome of report.outcomes) {
        if (!outcome.ok) continue;
        markPending({
          ain: outcome.ain,
          expectedTargetC: outcome.appliedTempC,
          expectedMode:
            outcome.appliedAction === 'boost'
              ? 'boost'
              : outcome.appliedAction === 'off'
                ? 'off'
                : outcome.appliedAction === 'window-open'
                  ? 'window-open'
                  : 'heat',
          expectedEndsAt,
          sentAt: now,
        });
      }

      return report;
    },
    onSuccess: (report, vars) => {
      if (report.total === 0) return;
      const msg = formatBulkReportMessage(vars.group.name, report);
      triggerHaptic(report.failed > 0 ? 'error' : 'success');
      showToast(
        msg,
        report.failed > 0 ? 'error' : report.clampedCount > 0 ? 'warn' : 'success'
      );
      scheduleConfirmationPoll(queryClient);
    },
    onError: (err) => {
      triggerHaptic('error');
      showToast(err.message, 'error');
    },
  });
}

export function useSceneAction() {
  const client = useSessionStore((s) => s.client);
  const queryClient = useQueryClient();
  const roomLimits = useConfigStore((s) => s.roomLimits);
  const markPending = useConfigStore((s) => s.markPending);
  const setActiveWarmup = useConfigStore((s) => s.setActiveWarmup);
  const clearActiveWarmup = useConfigStore((s) => s.clearActiveWarmup);
  const showToast = useConfigStore((s) => s.showToast);

  return useMutation<BulkExecutionReport, Error, { scene: HeatingScene; rooms: Room[] }>({
    mutationFn: async ({ scene, rooms }) => {
      if (!client) throw new Error('Not connected to FRITZ!Box');
      triggerHaptic('medium');

      const controller = beginBulkAbortController();
      const warmupScene = isWarmupScene(scene);
      const isBoostScene = Object.values(scene.actions).some((a) => a.type === 'boost');
      const targetAins = scene.actions['*'] ? undefined : Object.keys(scene.actions);
      const restorePoints = warmupScene
        ? captureRestorePoints(rooms, targetAins)
        : null;

      if (!warmupScene) {
        clearActiveWarmup();
      }

      const report = await executeScene(scene, {
        client,
        rooms,
        roomLimits,
        signal: controller.signal,
      });

      if (warmupScene && report.succeeded > 0 && restorePoints) {
        const existing = useConfigStore.getState().activeWarmup;
        setActiveWarmup({
          label: scene.name,
          kind: isBoostScene ? 'boost' : 'heat',
          startedAt: Date.now(),
          restorePoints: existing?.restorePoints ?? restorePoints,
        });
      }

      const now = Date.now();
      const wildcard = scene.actions['*'];
      for (const outcome of report.outcomes) {
        if (!outcome.ok) continue;
        const matchedAction = scene.actions[outcome.ain] ?? wildcard;
        const expectedEndsAt =
          matchedAction?.type === 'boost'
            ? minutesToUnixEndTime(matchedAction.minutes, MAX_BOOST_MINUTES, now)
            : matchedAction?.type === 'window-open'
              ? minutesToUnixEndTime(matchedAction.minutes, MAX_WINDOW_OPEN_MINUTES, now)
              : undefined;
        markPending({
          ain: outcome.ain,
          expectedTargetC: outcome.appliedTempC,
          expectedMode:
            outcome.appliedAction === 'boost'
              ? 'boost'
              : outcome.appliedAction === 'off'
                ? 'off'
                : outcome.appliedAction === 'window-open'
                  ? 'window-open'
                  : 'heat',
          expectedEndsAt,
          sentAt: now,
        });
      }

      return report;
    },
    onSuccess: (report, vars) => {
      if (report.total === 0) return;
      const msg = formatBulkReportMessage(vars.scene.name, report);
      triggerHaptic(report.failed > 0 ? 'error' : 'success');
      showToast(
        msg,
        report.failed > 0 ? 'error' : report.clampedCount > 0 ? 'warn' : 'success'
      );
      scheduleConfirmationPoll(queryClient);
    },
    onError: (err) => {
      triggerHaptic('error');
      showToast(err.message, 'error');
    },
  });
}

export function useCancelWarmup() {
  const client = useSessionStore((s) => s.client);
  const queryClient = useQueryClient();
  const roomLimits = useConfigStore((s) => s.roomLimits);
  const markPending = useConfigStore((s) => s.markPending);
  const clearActiveWarmup = useConfigStore((s) => s.clearActiveWarmup);
  const showToast = useConfigStore((s) => s.showToast);

  return useMutation<BulkExecutionReport, Error, { rooms: Room[] }>({
    mutationFn: async ({ rooms }) => {
      if (!client) throw new Error('Not connected to FRITZ!Box');
      triggerHaptic('medium');

      // Abort any in-flight warm-up dispatch immediately
      if (activeBulkController) {
        activeBulkController.abort();
        activeBulkController = null;
      }

      const snapshot = useConfigStore.getState().activeWarmup;
      clearActiveWarmup();

      const report = await cancelWarmupAndRestore(
        snapshot?.restorePoints ?? null,
        {
          client,
          rooms,
          roomLimits,
        }
      );

      const now = Date.now();
      for (const outcome of report.outcomes) {
        if (!outcome.ok) continue;
        markPending({
          ain: outcome.ain,
          expectedTargetC: outcome.appliedTempC,
          expectedMode: outcome.appliedAction === 'off' ? 'off' : 'heat',
          sentAt: now,
        });
      }

      return report;
    },
    onSuccess: (report) => {
      triggerHaptic(report.failed > 0 ? 'error' : 'success');
      if (report.total === 0) {
        showToast('No active warm-up to cancel', 'info');
      } else {
        showToast(
          `Warm-up cancelled · restored ${report.succeeded}/${report.total} rooms`,
          report.failed > 0 ? 'error' : 'success'
        );
      }
      scheduleConfirmationPoll(queryClient);
    },
    onError: (err) => {
      triggerHaptic('error');
      showToast(err.message, 'error');
    },
  });
}
