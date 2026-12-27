import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ALL_ROOMS,
  captureRestorePoints,
  executeGroupAction,
  executeScene,
  MockFritzClient,
  resolveGroupAins,
} from '@/src/fritz';
import { DEFAULT_GROUPS, DEFAULT_SCENES, getRoomDisplayName, useConfigStore } from '../configStore';

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} },
}));

const setup = async () => {
  const client = new MockFritzClient({ simulatedDelayMs: 0, simulatedTxBusyMs: 0 });
  return { client, rooms: await client.listRooms() };
};

beforeEach(() => useConfigStore.getState().resetDefaults());

describe('defaults for a new user', () => {
  it('contain no thermostat IDs, so they work with any FRITZ!Box', () => {
    const defaults = JSON.stringify([DEFAULT_GROUPS, DEFAULT_SCENES, useConfigStore.getState().roomLimits]);
    expect(defaults).not.toMatch(/\d{11,}/);
  });

  it('Whole Home reaches every room', async () => {
    const { client, rooms } = await setup();
    const group = DEFAULT_GROUPS[0];
    expect(resolveGroupAins(group, rooms)).toEqual(rooms.map((r) => r.ain));
    expect(captureRestorePoints(rooms, resolveGroupAins(group, rooms))).toHaveLength(rooms.length);

    const report = await executeGroupAction(
      group,
      { type: 'target', tempC: 20 },
      { client, rooms, roomLimits: {}, interRequestDelayMs: 0 }
    );
    expect(report).toMatchObject({ total: rooms.length, succeeded: rooms.length, failed: 0 });
    for (const room of await client.listRooms()) expect(room.targetC).toBe(20);
  });

  it.each(DEFAULT_SCENES.map((s) => [s.name, s] as const))('scene "%s" reaches every room', async (_, scene) => {
    const { client, rooms } = await setup();
    const report = await executeScene(scene, { client, rooms, roomLimits: {}, interRequestDelayMs: 0 });
    expect(report).toMatchObject({ succeeded: rooms.length, failed: 0 });
  });

  it('rooms use the name from the FRITZ!Box until the user picks another', async () => {
    const { rooms } = await setup();
    expect(getRoomDisplayName(rooms[0], {})).toBe(rooms[0].name);
    useConfigStore.getState().updateRoomLimits(rooms[0].ain, { displayName: 'Den' });
    expect(getRoomDisplayName(rooms[0], useConfigStore.getState().roomLimits)).toBe('Den');
  });
});

describe('groups with chosen rooms', () => {
  it('reach only those rooms and report missing thermostats', async () => {
    const { client, rooms } = await setup();
    const group = { id: 'g', name: 'G', icon: 'home', color: '#000', ains: [rooms[1].ain, '099990000099'] };
    const report = await executeGroupAction(
      group,
      { type: 'target', tempC: 22 },
      { client, rooms, roomLimits: {}, interRequestDelayMs: 0 }
    );
    expect(report).toMatchObject({ total: 2, succeeded: 1, failed: 1 });
    const after = await client.listRooms();
    expect(after.filter((r) => r.targetC === 22).map((r) => r.ain)).toEqual([rooms[1].ain]);
  });
});

describe('backup', () => {
  it('exports and imports groups, scenes and room settings', () => {
    const store = useConfigStore.getState();
    store.upsertGroup({ id: 'g', name: 'Upstairs', icon: 'home', color: '#000', ains: ['099990000001'] });
    store.updateRoomLimits('099990000001', { displayName: 'Den', maxC: 22 });
    const backup = useConfigStore.getState().exportConfigJson();

    useConfigStore.getState().resetDefaults();
    expect(useConfigStore.getState().groups).toEqual([{ ...DEFAULT_GROUPS[0], ains: [ALL_ROOMS] }]);

    expect(useConfigStore.getState().importConfigJson(backup)).toEqual({ ok: true });
    expect(useConfigStore.getState().exportConfigJson()).toBe(backup);
  });
});
