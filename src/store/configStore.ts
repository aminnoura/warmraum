import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import {
  AHA_TEMP_MAX_C,
  ALL_ROOMS,
  AHA_TEMP_MIN_C,
  DEFAULT_BOOST_MINUTES,
  type ActiveWarmupSession,
  type HeatingGroup,
  type HeatingScene,
  type PendingCommand,
  type Room,
  type RoomLimits,
} from '@/src/fritz';

export const DEFAULT_GROUPS: HeatingGroup[] = [
  {
    id: 'group-all',
    name: 'Whole Home',
    icon: 'home',
    color: '#EA580C',
    ains: [ALL_ROOMS],
  },
];

export const BOOST_ALL_5M_SCENE: HeatingScene = {
  id: 'scene-boost-all-5m',
  name: 'Boost All 5m',
  icon: 'flash',
  color: '#EF4444',
  description: 'Open all valves fully for 5 minutes for a quick warm-up',
  actions: {
    '*': { type: 'boost', minutes: 5 },
  },
};

export const DEFAULT_SCENES: HeatingScene[] = [
  {
    id: 'scene-warm-all',
    name: 'Warm Up All',
    icon: 'flame',
    color: '#EA580C',
    description: 'Set every room to its preferred comfort temperature',
    actions: {
      '*': { type: 'comfort' },
    },
  },
  BOOST_ALL_5M_SCENE,
  {
    id: 'scene-boost-all',
    name: `Boost All ${DEFAULT_BOOST_MINUTES}m`,
    icon: 'flash',
    color: '#DC2626',
    description: `Open all valves fully for ${DEFAULT_BOOST_MINUTES} minutes for fast warm-up`,
    actions: {
      '*': { type: 'boost', minutes: DEFAULT_BOOST_MINUTES },
    },
  },
  {
    id: 'scene-eco-all',
    name: 'Eco / Away',
    icon: 'leaf',
    color: '#059669',
    description: 'Drop every room to its energy-saving temperature',
    actions: {
      '*': { type: 'eco' },
    },
  },
  {
    id: 'scene-all-off',
    name: 'All Off',
    icon: 'power',
    color: '#4B5563',
    description: 'Turn off all radiators (frost protection remains active)',
    actions: {
      '*': { type: 'off' },
    },
  },
];

export interface ToastMessage {
  id: number;
  text: string;
  tone: 'info' | 'success' | 'warn' | 'error';
}

interface ConfigStoreState {
  groups: HeatingGroup[];
  scenes: HeatingScene[];
  roomLimits: Record<string, RoomLimits>;
  defaultBoostMinutes: number;
  pendingCommands: Record<string, PendingCommand>;
  activeWarmup: ActiveWarmupSession | null;
  toast: ToastMessage | null;

  // Group CRUD
  upsertGroup: (group: HeatingGroup) => void;
  deleteGroup: (id: string) => void;

  // Scene CRUD
  upsertScene: (scene: HeatingScene) => void;
  deleteScene: (id: string) => void;

  // Room config & preferences
  updateRoomLimits: (ain: string, limits: Partial<RoomLimits>) => void;
  setDefaultBoostMinutes: (minutes: number) => void;

  // Pending DECT ULE sync tracking
  markPending: (cmd: PendingCommand) => void;
  reconcilePendingWithRooms: (rooms: Room[]) => void;

  // Active warm-up session (enables 1-tap Cancel & Restore)
  setActiveWarmup: (session: ActiveWarmupSession) => void;
  clearActiveWarmup: () => void;

  // Toast notifications
  showToast: (text: string, tone?: ToastMessage['tone']) => void;
  clearToast: () => void;

  // Share / backup
  exportConfigJson: () => string;
  importConfigJson: (raw: string) => { ok: boolean; error?: string };
  resetDefaults: () => void;
}

const PENDING_MATCH_GRACE_MS = 15 * 1000; // If FRITZ!Box reports txBusy=0 and disagrees after 15s, trust the box
const PENDING_MAX_AGE_MS = 90 * 1000; // Hard cap on optimistic pending overrides
const WARMUP_RECONCILE_GRACE_MS = 15 * 1000;

export const useConfigStore = create<ConfigStoreState>()(
  persist(
    (set, get) => ({
      groups: DEFAULT_GROUPS,
      scenes: DEFAULT_SCENES,
      roomLimits: {},
      defaultBoostMinutes: DEFAULT_BOOST_MINUTES,
      pendingCommands: {},
      activeWarmup: null,
      toast: null,

      upsertGroup: (group) =>
        set((state) => {
          const idx = state.groups.findIndex((g) => g.id === group.id);
          if (idx >= 0) {
            const next = [...state.groups];
            next[idx] = group;
            return { groups: next };
          }
          return { groups: [...state.groups, group] };
        }),

      deleteGroup: (id) =>
        set((state) => ({
          groups: state.groups.filter((g) => g.id !== id),
        })),

      upsertScene: (scene) =>
        set((state) => {
          const idx = state.scenes.findIndex((s) => s.id === scene.id);
          if (idx >= 0) {
            const next = [...state.scenes];
            next[idx] = scene;
            return { scenes: next };
          }
          return { scenes: [...state.scenes, scene] };
        }),

      deleteScene: (id) =>
        set((state) => ({
          scenes: state.scenes.filter((s) => s.id !== id),
        })),

      updateRoomLimits: (ain, patch) =>
        set((state) => {
          const current = state.roomLimits[ain] ?? {
            minC: AHA_TEMP_MIN_C,
            maxC: AHA_TEMP_MAX_C,
          };
          return {
            roomLimits: {
              ...state.roomLimits,
              [ain]: { ...current, ...patch },
            },
          };
        }),

      setDefaultBoostMinutes: (minutes) =>
        set({ defaultBoostMinutes: Math.max(1, Math.round(minutes)) }),

      markPending: (cmd) =>
        set((state) => ({
          pendingCommands: {
            ...state.pendingCommands,
            [cmd.ain]: cmd,
          },
        })),

      reconcilePendingWithRooms: (rooms) =>
        set((state) => {
          const now = Date.now();
          const byAin = new Map(rooms.map((r) => [r.ain, r]));

          // 1. Reconcile pendingCommands against live FRITZ!Box state
          const entries = Object.entries(state.pendingCommands);
          const nextPending: Record<string, PendingCommand> = {};
          let pendingChanged = false;

          for (const [ain, cmd] of entries) {
            const ageMs = now - cmd.sentAt;
            if (ageMs > PENDING_MAX_AGE_MS) {
              pendingChanged = true;
              continue;
            }
            const room = byAin.get(ain);
            if (!room) {
              nextPending[ain] = cmd;
              continue;
            }
            const targetMatches =
              cmd.expectedTargetC === undefined ||
              (room.targetC !== null && Math.abs(room.targetC - cmd.expectedTargetC) < 0.05);
            const modeMatches =
              cmd.expectedMode === undefined || room.mode === cmd.expectedMode;

            // Clear once box confirms, OR if box is idle (txBusy=false) past grace period
            if (
              (!room.txBusy && targetMatches && modeMatches) ||
              (!room.txBusy && ageMs > PENDING_MATCH_GRACE_MS)
            ) {
              pendingChanged = true;
            } else {
              nextPending[ain] = cmd;
            }
          }

          // 2. Reconcile activeWarmup so it never claims Boost/Warm-Up is active when box says otherwise
          let nextWarmup = state.activeWarmup;
          if (nextWarmup && now - nextWarmup.startedAt > WARMUP_RECONCILE_GRACE_MS) {
            const hasPendingBoost = Object.values(nextPending).some(
              (p) => p.expectedMode === 'boost'
            );
            const anyBoxBoost = rooms.some((r) => r.boostActive);
            const anyBoxHeating = rooms.some(
              (r) =>
                r.boostActive ||
                r.mode === 'on' ||
                (r.mode === 'heat' &&
                  r.currentC !== null &&
                  r.targetC !== null &&
                  r.targetC > r.currentC + 0.1)
            );

            if (nextWarmup.kind === 'boost' && !anyBoxBoost && !hasPendingBoost) {
              nextWarmup = null;
            } else if (nextWarmup.kind === 'heat' && !anyBoxHeating && !anyBoxBoost) {
              nextWarmup = null;
            }
          }

          const warmupChanged = nextWarmup !== state.activeWarmup;
          if (!pendingChanged && !warmupChanged) return state;

          return {
            ...(pendingChanged ? { pendingCommands: nextPending } : {}),
            ...(warmupChanged ? { activeWarmup: nextWarmup } : {}),
          };
        }),

      setActiveWarmup: (session) => set({ activeWarmup: session }),

      clearActiveWarmup: () => set({ activeWarmup: null }),

      showToast: (text, tone = 'info') =>
        set({
          toast: { id: Date.now(), text, tone },
        }),

      clearToast: () => set({ toast: null }),

      exportConfigJson: () => {
        const { groups, scenes, roomLimits } = get();
        return JSON.stringify({ version: 1, groups, scenes, roomLimits }, null, 2);
      },

      importConfigJson: (raw) => {
        try {
          const parsed = JSON.parse(raw) as {
            groups?: HeatingGroup[];
            scenes?: HeatingScene[];
            roomLimits?: Record<string, RoomLimits>;
          };
          if (!Array.isArray(parsed.groups) && !Array.isArray(parsed.scenes)) {
            return { ok: false, error: 'JSON must include groups or scenes arrays.' };
          }
          set((state) => ({
            groups: Array.isArray(parsed.groups) ? parsed.groups : state.groups,
            scenes: Array.isArray(parsed.scenes) ? parsed.scenes : state.scenes,
            roomLimits:
              parsed.roomLimits && typeof parsed.roomLimits === 'object'
                ? { ...state.roomLimits, ...parsed.roomLimits }
                : state.roomLimits,
          }));
          return { ok: true };
        } catch (err) {
          return {
            ok: false,
            error: err instanceof Error ? err.message : 'Invalid JSON',
          };
        }
      },

      resetDefaults: () =>
        set({
          groups: DEFAULT_GROUPS,
          scenes: DEFAULT_SCENES,
          roomLimits: {},
          defaultBoostMinutes: DEFAULT_BOOST_MINUTES,
        }),
    }),
    {
      name: 'fritz-heating-config-v1',
      version: 4,
      storage: createJSONStorage(() => AsyncStorage),
      migrate: (persistedState: unknown, version: number) => {
        const state = (persistedState ?? {}) as Partial<ConfigStoreState>;
        if (version < 2 && Array.isArray(state.scenes)) {
          state.scenes = state.scenes.map((scene) => {
            if (
              scene.id === 'scene-boost-all' &&
              scene.actions['*']?.type === 'boost' &&
              scene.actions['*'].minutes === 30
            ) {
              return {
                ...scene,
                name: `Boost All ${DEFAULT_BOOST_MINUTES}m`,
                description: `Open all valves fully for ${DEFAULT_BOOST_MINUTES} minutes for fast warm-up`,
                actions: {
                  '*': { type: 'boost', minutes: DEFAULT_BOOST_MINUTES },
                },
              };
            }
            return scene;
          });
        }
        if (version < 3) {
          // Clear any stale persisted activeWarmup from earlier versions
          state.activeWarmup = null;
        }
        if (version < 4) {
          // Unlock artificial per-room 20/22/23 °C caps to full FRITZ!Box 8–28 °C range
          if (state.roomLimits && typeof state.roomLimits === 'object') {
            const unlocked: Record<string, RoomLimits> = {};
            for (const [ain, lim] of Object.entries(state.roomLimits)) {
              unlocked[ain] = {
                ...lim,
                minC: AHA_TEMP_MIN_C,
                maxC: AHA_TEMP_MAX_C,
              };
            }
            state.roomLimits = unlocked;
          }
          // Add built-in "Boost All 5m" quick scene if not already present
          if (Array.isArray(state.scenes)) {
            const has5m = state.scenes.some((s) => s.id === BOOST_ALL_5M_SCENE.id);
            if (!has5m) {
              const boostIdx = state.scenes.findIndex((s) => s.id === 'scene-boost-all');
              const insertAt = boostIdx >= 0 ? boostIdx : Math.min(1, state.scenes.length);
              state.scenes = [
                ...state.scenes.slice(0, insertAt),
                BOOST_ALL_5M_SCENE,
                ...state.scenes.slice(insertAt),
              ];
            }
          }
          if (typeof state.defaultBoostMinutes !== 'number') {
            state.defaultBoostMinutes = DEFAULT_BOOST_MINUTES;
          }
        }
        return state as ConfigStoreState;
      },
      partialize: (state) => ({
        groups: state.groups,
        scenes: state.scenes,
        roomLimits: state.roomLimits,
        defaultBoostMinutes: state.defaultBoostMinutes,
      }),
    }
  )
);

/**
 * Helper to resolve a friendly room label from custom limits or raw FRITZ!Box name.
 */
export function getRoomDisplayName(
  room: Pick<Room, 'ain' | 'name'>,
  roomLimits: Record<string, RoomLimits>
): string {
  return roomLimits[room.ain]?.displayName || room.name;
}
