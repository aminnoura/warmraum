import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  AHA_TEMP_MAX_C,
  AHA_TEMP_MIN_C,
  BOOST_PRESET_MINUTES,
  roundHalfDegree,
  type HeatingAction,
  type HeatingScene,
  type Room,
  type RoomLimits,
} from '@/src/fritz';
import { useRooms, useSceneAction } from '@/src/hooks/useHeating';
import { getRoomDisplayName, useConfigStore } from '@/src/store/configStore';
import { GROUP_COLORS, GROUP_ICONS, useAppTheme } from '@/src/theme/theme';

function summarizeAction(action: HeatingAction): string {
  switch (action.type) {
    case 'target':
      return `${action.tempC.toFixed(1)} °C`;
    case 'comfort':
      return 'Comfort';
    case 'eco':
      return 'Eco';
    case 'boost':
      return `Boost ${action.minutes}m`;
    case 'cancel-boost':
      return 'Cancel Boost';
    case 'window-open':
      return `Pause ${action.minutes}m`;
    case 'cancel-window-open':
      return 'Resume';
    case 'off':
      return 'Off';
  }
}

function summarizeScene(
  scene: HeatingScene,
  rooms: Room[],
  roomLimits: Record<string, RoomLimits>
): string {
  if (scene.description) return scene.description;
  const wildcard = scene.actions['*'];
  if (wildcard && Object.keys(scene.actions).length === 1) {
    return `All rooms → ${summarizeAction(wildcard)}`;
  }
  const byAin = new Map(rooms.map((r) => [r.ain, r]));
  const parts: string[] = [];
  for (const [ain, act] of Object.entries(scene.actions)) {
    if (ain === '*') continue;
    const room = byAin.get(ain);
    const label = room
      ? getRoomDisplayName(room, roomLimits)
      : roomLimits[ain]?.displayName || ain;
    parts.push(`${label}: ${summarizeAction(act)}`);
  }
  return parts.join(' · ') || 'No rooms configured';
}

type DraftRoomMode = 'skip' | 'target' | 'comfort' | 'eco' | 'boost' | 'off';

interface DraftRoomConfig {
  mode: DraftRoomMode;
  tempC: number;
  boostMinutes: number;
}

export default function ScenesScreen() {
  const theme = useAppTheme();
  const { data: rooms = [] } = useRooms();
  const sceneAction = useSceneAction();

  const scenes = useConfigStore((s) => s.scenes);
  const roomLimits = useConfigStore((s) => s.roomLimits);
  const defaultBoostMinutes = useConfigStore((s) => s.defaultBoostMinutes);
  const upsertScene = useConfigStore((s) => s.upsertScene);
  const deleteScene = useConfigStore((s) => s.deleteScene);
  const showToast = useConfigStore((s) => s.showToast);

  const [busySceneId, setBusySceneId] = useState<string | null>(null);
  const [modalVisible, setModalVisible] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [icon, setIcon] = useState<string>('flame');
  const [color, setColor] = useState<string>(GROUP_COLORS[0]);
  const [drafts, setDrafts] = useState<Record<string, DraftRoomConfig>>({});

  const openCreate = () => {
    setEditingId(null);
    setName('');
    setIcon('flame');
    setColor(GROUP_COLORS[scenes.length % GROUP_COLORS.length]);
    const initial: Record<string, DraftRoomConfig> = {};
    for (const r of rooms) {
      initial[r.ain] = { mode: 'target', tempC: 20.0, boostMinutes: defaultBoostMinutes };
    }
    setDrafts(initial);
    setModalVisible(true);
  };

  const openEdit = (scene: HeatingScene) => {
    setEditingId(scene.id);
    setName(scene.name);
    setIcon(scene.icon);
    setColor(scene.color);
    const wildcard = scene.actions['*'];
    const initial: Record<string, DraftRoomConfig> = {};
    for (const r of rooms) {
      const act = scene.actions[r.ain] ?? wildcard;
      if (!act) {
        initial[r.ain] = { mode: 'skip', tempC: 20.0, boostMinutes: defaultBoostMinutes };
      } else if (act.type === 'target') {
        initial[r.ain] = { mode: 'target', tempC: act.tempC, boostMinutes: defaultBoostMinutes };
      } else if (act.type === 'comfort' || act.type === 'eco' || act.type === 'off') {
        initial[r.ain] = { mode: act.type, tempC: 20.0, boostMinutes: defaultBoostMinutes };
      } else if (act.type === 'boost') {
        initial[r.ain] = { mode: 'boost', tempC: 20.0, boostMinutes: act.minutes };
      } else {
        initial[r.ain] = { mode: 'skip', tempC: 20.0, boostMinutes: defaultBoostMinutes };
      }
    }
    setDrafts(initial);
    setModalVisible(true);
  };

  const updateDraft = (ain: string, patch: Partial<DraftRoomConfig>) => {
    setDrafts((prev) => ({
      ...prev,
      [ain]: {
        ...(prev[ain] ?? { mode: 'skip', tempC: 20.0, boostMinutes: defaultBoostMinutes }),
        ...patch,
      },
    }));
  };

  const handleSave = () => {
    const trimmed = name.trim();
    if (!trimmed) {
      Alert.alert('Scene Name Required', 'Please name your scene.');
      return;
    }

    const actions: Record<string, HeatingAction> = {};
    for (const [ain, cfg] of Object.entries(drafts)) {
      if (cfg.mode === 'skip') continue;
      if (cfg.mode === 'target') actions[ain] = { type: 'target', tempC: cfg.tempC };
      else if (cfg.mode === 'comfort') actions[ain] = { type: 'comfort' };
      else if (cfg.mode === 'eco') actions[ain] = { type: 'eco' };
      else if (cfg.mode === 'boost')
        actions[ain] = { type: 'boost', minutes: cfg.boostMinutes };
      else if (cfg.mode === 'off') actions[ain] = { type: 'off' };
    }

    if (Object.keys(actions).length === 0) {
      Alert.alert('No Rooms Selected', 'Configure an action for at least one room.');
      return;
    }

    upsertScene({
      id: editingId ?? `scene-${Date.now()}`,
      name: trimmed,
      icon,
      color,
      actions,
    });
    setModalVisible(false);
    showToast(editingId ? `Updated "${trimmed}"` : `Created scene "${trimmed}"`, 'success');
  };

  const handleDelete = () => {
    if (!editingId) return;
    Alert.alert('Delete Scene?', `Remove "${name}"?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          deleteScene(editingId);
          setModalVisible(false);
          showToast('Scene deleted', 'info');
        },
      },
    ]);
  };

  const triggerScene = (scene: HeatingScene) => {
    const isAllOff = scene.actions['*']?.type === 'off';
    const run = () => {
      setBusySceneId(scene.id);
      sceneAction.mutate(
        { scene, rooms },
        { onSettled: () => setBusySceneId(null) }
      );
    };
    if (isAllOff) {
      Alert.alert(
        'Turn Off All Radiators?',
        'Frost protection remains active in each thermostat.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Turn All Off', style: 'destructive', onPress: run },
        ]
      );
      return;
    }
    run();
  };

  const MODE_CHIPS: { key: DraftRoomMode; label: string }[] = [
    { key: 'skip', label: 'Skip' },
    { key: 'target', label: 'Temp' },
    { key: 'comfort', label: 'Warm' },
    { key: 'boost', label: 'Boost' },
    { key: 'eco', label: 'Eco' },
    { key: 'off', label: 'Off' },
  ];

  return (
    <View style={[styles.screen, { backgroundColor: theme.bg }]}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.introRow}>
          <Text style={[styles.introText, { color: theme.textMuted }]}>
            Trigger multi-room heating presets with one tap — each room can have its own
            temperature, Boost, or stay untouched.
          </Text>
          <Pressable
            onPress={openCreate}
            style={({ pressed }) => [
              styles.addBtn,
              { backgroundColor: theme.accent, opacity: pressed ? 0.8 : 1 },
            ]}
          >
            <Ionicons name="add" size={18} color="#FFFFFF" />
            <Text style={styles.addBtnText}>New</Text>
          </Pressable>
        </View>

        {scenes.map((scene) => {
          const busy = busySceneId === scene.id;
          return (
            <View
              key={scene.id}
              style={[
                styles.sceneCard,
                { backgroundColor: theme.card, borderColor: theme.border },
              ]}
            >
              <View style={styles.sceneTop}>
                <View style={[styles.iconBox, { backgroundColor: scene.color + '20' }]}>
                  <Ionicons
                    name={(scene.icon as keyof typeof Ionicons.glyphMap) || 'sparkles'}
                    size={21}
                    color={scene.color}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.sceneName, { color: theme.text }]}>
                    {scene.name}
                  </Text>
                  <Text
                    style={[styles.sceneDesc, { color: theme.textSubtle }]}
                    numberOfLines={2}
                  >
                    {summarizeScene(scene, rooms, roomLimits)}
                  </Text>
                </View>
                <Pressable onPress={() => openEdit(scene)} hitSlop={8} style={{ padding: 4 }}>
                  <Ionicons name="create-outline" size={18} color={theme.textMuted} />
                </Pressable>
              </View>

              <Pressable
                disabled={busy || rooms.length === 0}
                onPress={() => triggerScene(scene)}
                style={({ pressed }) => [
                  styles.runBtn,
                  {
                    backgroundColor: scene.color,
                    opacity: busy || pressed ? 0.8 : 1,
                  },
                ]}
              >
                {busy ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <>
                    <Ionicons name="play" size={14} color="#FFFFFF" />
                    <Text style={styles.runBtnText}>Apply Scene</Text>
                  </>
                )}
              </Pressable>
            </View>
          );
        })}
      </ScrollView>

      {/* Create / Edit Scene Modal */}
      <Modal
        visible={modalVisible}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setModalVisible(false)}
      >
        <SafeAreaView style={[styles.modalSafe, { backgroundColor: theme.bg }]}>
          <View style={[styles.modalHeader, { borderBottomColor: theme.border }]}>
            <Pressable onPress={() => setModalVisible(false)}>
              <Text style={[styles.modalCancel, { color: theme.textMuted }]}>Cancel</Text>
            </Pressable>
            <Text style={[styles.modalTitle, { color: theme.text }]}>
              {editingId ? 'Edit Scene' : 'New Scene'}
            </Text>
            <Pressable onPress={handleSave}>
              <Text style={[styles.modalSave, { color: theme.accent }]}>Save</Text>
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={styles.modalBody}>
            <Text style={[styles.label, { color: theme.textMuted }]}>Scene Name</Text>
            <TextInput
              value={name}
              onChangeText={setName}
              placeholder="e.g. Movie Night, Coming Home"
              placeholderTextColor={theme.textSubtle}
              style={[
                styles.input,
                {
                  color: theme.text,
                  backgroundColor: theme.card,
                  borderColor: theme.border,
                },
              ]}
            />

            <Text style={[styles.label, { color: theme.textMuted }]}>Icon &amp; Color</Text>
            <View style={styles.paletteRow}>
              {GROUP_ICONS.map((ic) => (
                <Pressable
                  key={ic}
                  onPress={() => setIcon(ic)}
                  style={[
                    styles.iconChoice,
                    {
                      backgroundColor: icon === ic ? color + '25' : theme.card,
                      borderColor: icon === ic ? color : theme.border,
                    },
                  ]}
                >
                  <Ionicons
                    name={ic as keyof typeof Ionicons.glyphMap}
                    size={19}
                    color={icon === ic ? color : theme.textMuted}
                  />
                </Pressable>
              ))}
            </View>
            <View style={[styles.paletteRow, { marginTop: 10 }]}>
              {GROUP_COLORS.map((c) => (
                <Pressable
                  key={c}
                  onPress={() => setColor(c)}
                  style={[
                    styles.colorDot,
                    {
                      backgroundColor: c,
                      borderWidth: color === c ? 3 : 0,
                      borderColor: theme.text,
                    },
                  ]}
                />
              ))}
            </View>

            <Text style={[styles.label, { color: theme.textMuted }]}>
              Per-Room Actions
            </Text>
            {rooms.map((room) => {
              const cfg = drafts[room.ain] ?? {
                mode: 'skip',
                tempC: 20.0,
                boostMinutes: defaultBoostMinutes,
              };
              const lim = roomLimits[room.ain] ?? {
                minC: AHA_TEMP_MIN_C,
                maxC: AHA_TEMP_MAX_C,
              };
              return (
                <View
                  key={room.ain}
                  style={[
                    styles.roomDraftCard,
                    { backgroundColor: theme.card, borderColor: theme.border },
                  ]}
                >
                  <View style={styles.roomDraftHeader}>
                    <Text style={[styles.roomDraftName, { color: theme.text }]}>
                      {getRoomDisplayName(room, roomLimits)}
                    </Text>
                    {cfg.mode === 'target' && (
                      <View style={styles.miniStepper}>
                        <Pressable
                          onPress={() =>
                            updateDraft(room.ain, {
                              tempC: Math.max(lim.minC, roundHalfDegree(cfg.tempC - 0.5)),
                            })
                          }
                          style={[styles.miniBtn, { backgroundColor: theme.pillBg }]}
                        >
                          <Ionicons name="remove" size={16} color={theme.text} />
                        </Pressable>
                        <Text style={[styles.miniTemp, { color: theme.text }]}>
                          {cfg.tempC.toFixed(1)}°
                        </Text>
                        <Pressable
                          onPress={() =>
                            updateDraft(room.ain, {
                              tempC: Math.min(lim.maxC, roundHalfDegree(cfg.tempC + 0.5)),
                            })
                          }
                          style={[styles.miniBtn, { backgroundColor: theme.accentSoft }]}
                        >
                          <Ionicons name="add" size={16} color={theme.accent} />
                        </Pressable>
                      </View>
                    )}
                    {cfg.mode === 'boost' && (
                      <View style={styles.boostDurRow}>
                        {BOOST_PRESET_MINUTES.map((mins) => {
                          const selected = cfg.boostMinutes === mins;
                          return (
                            <Pressable
                              key={mins}
                              onPress={() => updateDraft(room.ain, { boostMinutes: mins })}
                              style={[
                                styles.boostDurPill,
                                {
                                  backgroundColor: selected ? theme.boost : theme.boostSoft,
                                },
                              ]}
                            >
                              <Text
                                style={[
                                  styles.boostDurText,
                                  { color: selected ? '#FFFFFF' : theme.boost },
                                ]}
                              >
                                {mins}m
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    )}
                  </View>

                  <View style={styles.modeChipRow}>
                    {MODE_CHIPS.map((m) => {
                      const active = cfg.mode === m.key;
                      return (
                        <Pressable
                          key={m.key}
                          onPress={() => updateDraft(room.ain, { mode: m.key })}
                          style={[
                            styles.modeChip,
                            {
                              backgroundColor: active ? color : theme.pillBg,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.modeChipText,
                              { color: active ? '#FFFFFF' : theme.textMuted },
                            ]}
                          >
                            {m.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              );
            })}

            {editingId && (
              <Pressable
                onPress={handleDelete}
                style={[styles.deleteBtn, { backgroundColor: theme.dangerSoft }]}
              >
                <Ionicons name="trash-outline" size={18} color={theme.danger} />
                <Text style={[styles.deleteText, { color: theme.danger }]}>
                  Delete Scene
                </Text>
              </Pressable>
            )}
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  content: {
    padding: 16,
    paddingBottom: 32,
  },
  introRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 14,
  },
  introText: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 17,
  },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderRadius: 12,
  },
  addBtnText: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '700',
  },
  sceneCard: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 15,
    marginBottom: 12,
  },
  sceneTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 12,
  },
  iconBox: {
    width: 42,
    height: 42,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sceneName: {
    fontSize: 16.5,
    fontWeight: '700',
  },
  sceneDesc: {
    fontSize: 12.5,
    marginTop: 2,
    lineHeight: 17,
  },
  runBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 11,
    borderRadius: 12,
  },
  runBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  modalSafe: {
    flex: 1,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '800',
  },
  modalCancel: {
    fontSize: 15,
    fontWeight: '600',
  },
  modalSave: {
    fontSize: 15,
    fontWeight: '800',
  },
  modalBody: {
    padding: 18,
    paddingBottom: 40,
  },
  label: {
    fontSize: 12.5,
    fontWeight: '700',
    marginTop: 14,
    marginBottom: 8,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  input: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingVertical: 12,
    fontSize: 15,
  },
  paletteRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 9,
  },
  iconChoice: {
    width: 42,
    height: 42,
    borderRadius: 12,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  colorDot: {
    width: 32,
    height: 32,
    borderRadius: 16,
  },
  roomDraftCard: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    marginBottom: 10,
  },
  roomDraftHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 9,
  },
  roomDraftName: {
    fontSize: 14.5,
    fontWeight: '700',
  },
  miniStepper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  miniBtn: {
    width: 28,
    height: 28,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniTemp: {
    fontSize: 14.5,
    fontWeight: '800',
    minWidth: 42,
    textAlign: 'center',
  },
  boostDurRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  boostDurPill: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 7,
  },
  boostDurText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  modeChipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  modeChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  modeChipText: {
    fontSize: 12,
    fontWeight: '700',
  },
  deleteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 13,
    borderRadius: 14,
    marginTop: 20,
  },
  deleteText: {
    fontSize: 14.5,
    fontWeight: '700',
  },
});
