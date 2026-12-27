import { Ionicons } from '@expo/vector-icons';
import { Stack, useLocalSearchParams } from 'expo-router';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  AHA_TEMP_MAX_C,
  AHA_TEMP_MIN_C,
  BOOST_PRESET_MINUTES,
  formatEndTimeWithRemaining,
  WINDOW_OPEN_PRESET_MINUTES,
} from '@/src/fritz';
import { useDebouncedTempStepper } from '@/src/hooks/useDebouncedTempStepper';
import { useRooms, useSingleRoomAction } from '@/src/hooks/useHeating';
import { getRoomDisplayName, useConfigStore } from '@/src/store/configStore';
import { useAppTheme } from '@/src/theme/theme';

export default function RoomDetailScreen() {
  const { ain } = useLocalSearchParams<{ ain: string }>();
  const theme = useAppTheme();
  const { data: rooms = [] } = useRooms();
  const roomAction = useSingleRoomAction();
  const roomLimits = useConfigStore((s) => s.roomLimits);
  const pendingCommands = useConfigStore((s) => s.pendingCommands);
  const defaultBoostMinutes = useConfigStore((s) => s.defaultBoostMinutes);

  const room = rooms.find((r) => r.ain === ain);
  const limits =
    (room && roomLimits[room.ain]) ?? {
      minC: AHA_TEMP_MIN_C,
      maxC: AHA_TEMP_MAX_C,
    };
  const pending = room ? pendingCommands[room.ain] : undefined;
  const effectiveTarget = pending?.expectedTargetC ?? room?.targetC ?? null;

  const stepper = useDebouncedTempStepper({
    syncedTemp: effectiveTarget ?? 18.0,
    minC: limits.minC,
    maxC: limits.maxC,
    debounceMs: 650,
    onCommit: (tempC) => {
      if (!room) return;
      roomAction.mutate({ room, action: { type: 'target', tempC } });
    },
  });

  if (!room) {
    return (
      <View style={[styles.empty, { backgroundColor: theme.bg }]}>
        <Text style={{ color: theme.textMuted }}>Thermostat not found.</Text>
      </View>
    );
  }

  const displayName = getRoomDisplayName(room, roomLimits);
  const isSyncing = room.txBusy || Boolean(pending);
  const effectiveMode = pending?.expectedMode ?? room.mode;

  const boostEndsAt =
    room.boostEndsAt ??
    (pending?.expectedMode === 'boost' ? pending.expectedEndsAt ?? null : null);
  const windowEndsAt =
    room.windowOpenEndsAt ??
    (pending?.expectedMode === 'window-open' ? pending.expectedEndsAt ?? null : null);
  const boostLabel = formatEndTimeWithRemaining(boostEndsAt);
  const windowLabel = formatEndTimeWithRemaining(windowEndsAt);

  const handleMaxOn = () => {
    Alert.alert(
      'Open Valve Continuously (Max)?',
      'This keeps the radiator valve fully open with no timer. Timed Boost is usually safer.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: `Use Boost ${defaultBoostMinutes}m Instead`,
          onPress: () =>
            roomAction.mutate({
              room,
              action: { type: 'boost', minutes: defaultBoostMinutes },
            }),
        },
        {
          text: 'Set Max On',
          style: 'destructive',
          onPress: () => roomAction.mutate({ room, action: { type: 'on' } }),
        },
      ]
    );
  };

  return (
    <>
      <Stack.Screen options={{ title: displayName }} />
      <ScrollView
        style={[styles.screen, { backgroundColor: theme.bg }]}
        contentContainerStyle={styles.content}
      >
        {/* Hero temperature card */}
        <View
          style={[
            styles.heroCard,
            { backgroundColor: theme.card, borderColor: theme.border },
          ]}
        >
          <View style={styles.heroTopRow}>
            <Text style={[styles.heroLabel, { color: theme.textSubtle }]}>
              CURRENT ROOM TEMP
            </Text>
            {isSyncing && (
              <View style={[styles.syncBadge, { backgroundColor: theme.coolSoft }]}>
                <Ionicons name="radio" size={12} color={theme.cool} />
                <Text style={[styles.syncText, { color: theme.cool }]}>
                  Syncing to valve…
                </Text>
              </View>
            )}
          </View>

          <Text style={[styles.bigTemp, { color: theme.text }]}>
            {room.currentC !== null ? `${room.currentC.toFixed(1)} °C` : '--.- °C'}
          </Text>

          <Text style={[styles.subStatus, { color: theme.textMuted }]}>
            {effectiveMode === 'boost'
              ? `Boost active${boostLabel ? ` · ${boostLabel}` : ''}`
              : effectiveMode === 'window-open'
                ? `Window-open pause${windowLabel ? ` · ${windowLabel}` : ''}`
                : effectiveMode === 'off'
                  ? 'Radiator off (frost protection active)'
                  : effectiveMode === 'on'
                    ? 'Valve fully open (Max)'
                    : `Target ${effectiveTarget !== null ? `${effectiveTarget.toFixed(1)} °C` : '--'}`}
          </Text>

          {/* Precision rapid-tap & hold stepper */}
          <View style={[styles.stepper, { backgroundColor: theme.pillBg }]}>
            <Pressable
              disabled={!room.present || stepper.displayTemp <= limits.minC + 0.01}
              delayLongPress={280}
              onPress={() => stepper.stepBy(-0.5)}
              onLongPress={() => stepper.startRepeat(-0.5)}
              onPressOut={stepper.stopRepeat}
              style={({ pressed }) => [
                styles.bigStepBtn,
                {
                  backgroundColor: theme.card,
                  opacity:
                    !room.present || stepper.displayTemp <= limits.minC + 0.01
                      ? 0.35
                      : pressed
                        ? 0.7
                        : 1,
                },
              ]}
            >
              <Ionicons name="remove" size={26} color={theme.text} />
            </Pressable>

            <Pressable
              onPress={stepper.commitNow}
              disabled={!stepper.isPendingCommit}
              style={styles.stepperCenter}
            >
              <Text
                style={[
                  styles.stepperVal,
                  { color: stepper.isPendingCommit ? theme.accent : theme.text },
                ]}
              >
                {!stepper.isPendingCommit && effectiveMode === 'off'
                  ? 'OFF'
                  : !stepper.isPendingCommit && effectiveMode === 'on'
                    ? 'MAX'
                    : `${stepper.displayTemp.toFixed(1)}°`}
              </Text>
              <Text
                style={[
                  styles.boundsText,
                  { color: stepper.isPendingCommit ? theme.accent : theme.textSubtle },
                ]}
              >
                {stepper.isPendingCommit
                  ? 'Tap to apply now'
                  : `Range ${limits.minC.toFixed(0)}–${limits.maxC.toFixed(0)} °C`}
              </Text>
            </Pressable>

            <Pressable
              disabled={!room.present || stepper.displayTemp >= limits.maxC - 0.01}
              delayLongPress={280}
              onPress={() => stepper.stepBy(0.5)}
              onLongPress={() => stepper.startRepeat(0.5)}
              onPressOut={stepper.stopRepeat}
              style={({ pressed }) => [
                styles.bigStepBtn,
                {
                  backgroundColor: theme.accentSoft,
                  opacity:
                    !room.present || stepper.displayTemp >= limits.maxC - 0.01
                      ? 0.35
                      : pressed
                        ? 0.7
                        : 1,
                },
              ]}
            >
              <Ionicons name="add" size={26} color={theme.accent} />
            </Pressable>
          </View>

          {/* Presets */}
          <View style={styles.presetRow}>
            <Pressable
              onPress={() => roomAction.mutate({ room, action: { type: 'comfort' } })}
              style={[styles.presetBtn, { backgroundColor: theme.accentSoft }]}
            >
              <Ionicons name="sunny" size={15} color={theme.accent} />
              <Text style={[styles.presetText, { color: theme.accent }]}>Comfort</Text>
            </Pressable>
            <Pressable
              onPress={() => roomAction.mutate({ room, action: { type: 'eco' } })}
              style={[styles.presetBtn, { backgroundColor: theme.ecoSoft }]}
            >
              <Ionicons name="leaf" size={15} color={theme.eco} />
              <Text style={[styles.presetText, { color: theme.eco }]}>Eco</Text>
            </Pressable>
            <Pressable
              onPress={() => roomAction.mutate({ room, action: { type: 'off' } })}
              style={[styles.presetBtn, { backgroundColor: theme.pillBg }]}
            >
              <Ionicons name="power" size={15} color={theme.textMuted} />
              <Text style={[styles.presetText, { color: theme.textMuted }]}>Off</Text>
            </Pressable>
            <Pressable
              onPress={handleMaxOn}
              style={[styles.presetBtn, { backgroundColor: theme.dangerSoft }]}
            >
              <Ionicons name="warning-outline" size={15} color={theme.danger} />
              <Text style={[styles.presetText, { color: theme.danger }]}>Max</Text>
            </Pressable>
          </View>
        </View>

        {/* Timed Boost */}
        <View
          style={[
            styles.card,
            { backgroundColor: theme.card, borderColor: theme.border },
          ]}
        >
          <View style={styles.cardHeader}>
            <Ionicons name="flame" size={18} color={theme.boost} />
            <Text style={[styles.cardTitle, { color: theme.text }]}>Timed Boost</Text>
          </View>
          <Text style={[styles.cardSub, { color: theme.textSubtle }]}>
            Opens the valve fully for a fixed duration, then returns to your target.
          </Text>
          <View style={styles.chipRow}>
            {BOOST_PRESET_MINUTES.map((mins) => (
              <Pressable
                key={mins}
                onPress={() =>
                  roomAction.mutate({ room, action: { type: 'boost', minutes: mins } })
                }
                style={[styles.chip, { backgroundColor: theme.boostSoft }]}
              >
                <Text style={[styles.chipText, { color: theme.boost }]}>{mins} min</Text>
              </Pressable>
            ))}
            {(room.boostActive || effectiveMode === 'boost') && (
              <Pressable
                onPress={() =>
                  roomAction.mutate({ room, action: { type: 'cancel-boost' } })
                }
                style={[styles.chip, { backgroundColor: theme.boost }]}
              >
                <Text style={[styles.chipText, { color: '#FFFFFF' }]}>Cancel</Text>
              </Pressable>
            )}
          </View>
        </View>

        {/* Window-Open Pause */}
        <View
          style={[
            styles.card,
            { backgroundColor: theme.card, borderColor: theme.border },
          ]}
        >
          <View style={styles.cardHeader}>
            <Ionicons name="snow-outline" size={18} color={theme.cool} />
            <Text style={[styles.cardTitle, { color: theme.text }]}>
              Window-Open Pause
            </Text>
          </View>
          <Text style={[styles.cardSub, { color: theme.textSubtle }]}>
            Temporarily closes the radiator valve while airing out the room.
          </Text>
          <View style={styles.chipRow}>
            {WINDOW_OPEN_PRESET_MINUTES.map((mins) => (
              <Pressable
                key={mins}
                onPress={() =>
                  roomAction.mutate({
                    room,
                    action: { type: 'window-open', minutes: mins },
                  })
                }
                style={[styles.chip, { backgroundColor: theme.coolSoft }]}
              >
                <Text style={[styles.chipText, { color: theme.cool }]}>{mins} min</Text>
              </Pressable>
            ))}
            {(room.windowOpenActive || effectiveMode === 'window-open') && (
              <Pressable
                onPress={() =>
                  roomAction.mutate({ room, action: { type: 'cancel-window-open' } })
                }
                style={[styles.chip, { backgroundColor: theme.cool }]}
              >
                <Text style={[styles.chipText, { color: '#FFFFFF' }]}>Resume</Text>
              </Pressable>
            )}
          </View>
        </View>

        {/* Diagnostics */}
        <View
          style={[
            styles.card,
            { backgroundColor: theme.card, borderColor: theme.border },
          ]}
        >
          <Text style={[styles.cardTitle, { color: theme.text, marginBottom: 10 }]}>
            Thermostat Diagnostics
          </Text>
          <DiagRow label="AIN" value={room.ain} theme={theme} />
          <DiagRow label="FRITZ!Box Name" value={room.name} theme={theme} />
          <DiagRow
            label="Model / Firmware"
            value={`${room.productName}${room.fwVersion ? ` · v${room.fwVersion}` : ''}`}
            theme={theme}
          />
          <DiagRow
            label="Battery"
            value={
              room.batteryPct !== null
                ? `${room.batteryPct}%${room.batteryLow ? ' (LOW — replace 3× AA 1.5V)' : ''}`
                : 'Unknown'
            }
            theme={theme}
          />
          <DiagRow
            label="Sensor Offset"
            value={
              room.offsetC !== null
                ? `${room.offsetC > 0 ? '+' : ''}${room.offsetC.toFixed(1)} °C`
                : '0.0 °C'
            }
            theme={theme}
          />
          <DiagRow
            label="DECT Radio Status"
            value={
              !room.present
                ? 'Unreachable'
                : room.txBusy
                  ? 'Transmitting command (txbusy)'
                  : 'Idle / In sync'
            }
            theme={theme}
          />
          <DiagRow
            label="Box Comfort / Setback"
            value={`${room.comfortC?.toFixed(1) ?? '--'} °C / ${room.ecoC?.toFixed(1) ?? '--'} °C`}
            theme={theme}
          />
          <DiagRow
            label="Error Code"
            value={room.errorCode === 0 ? '0 (Healthy)' : `Error #${room.errorCode}`}
            theme={theme}
          />
        </View>
      </ScrollView>
    </>
  );
}

function DiagRow({
  label,
  value,
  theme,
}: {
  label: string;
  value: string;
  theme: ReturnType<typeof useAppTheme>;
}) {
  return (
    <View style={[styles.diagRow, { borderBottomColor: theme.border }]}>
      <Text style={[styles.diagLabel, { color: theme.textSubtle }]}>{label}</Text>
      <Text style={[styles.diagVal, { color: theme.text }]} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  content: {
    padding: 16,
    paddingBottom: 40,
  },
  empty: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroCard: {
    borderRadius: 22,
    borderWidth: 1,
    padding: 18,
    marginBottom: 14,
  },
  heroTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  heroLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.7,
  },
  syncBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
  },
  syncText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  bigTemp: {
    fontSize: 46,
    fontWeight: '800',
    letterSpacing: -1,
    marginTop: 6,
  },
  subStatus: {
    fontSize: 14,
    fontWeight: '600',
    marginTop: 2,
    marginBottom: 16,
  },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 8,
    borderRadius: 16,
    marginBottom: 14,
  },
  bigStepBtn: {
    width: 52,
    height: 50,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperCenter: {
    alignItems: 'center',
  },
  stepperVal: {
    fontSize: 24,
    fontWeight: '800',
  },
  boundsText: {
    fontSize: 11.5,
    marginTop: 2,
  },
  presetRow: {
    flexDirection: 'row',
    gap: 8,
  },
  presetBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 10,
    borderRadius: 12,
  },
  presetText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  card: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 16,
    marginBottom: 14,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 4,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  cardSub: {
    fontSize: 12.5,
    lineHeight: 17,
    marginBottom: 12,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 12,
  },
  chipText: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  diagRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 9,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 12,
  },
  diagLabel: {
    fontSize: 13,
  },
  diagVal: {
    fontSize: 13,
    fontWeight: '600',
    flexShrink: 1,
    textAlign: 'right',
  },
});
