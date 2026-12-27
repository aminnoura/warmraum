import { Ionicons } from '@expo/vector-icons';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import {
  AHA_TEMP_MAX_C,
  AHA_TEMP_MIN_C,
  BOOST_PRESET_MINUTES,
  formatEndTimeWithRemaining,
  resolveGroupAins,
  roundHalfDegree,
  type HeatingAction,
  type HeatingGroup,
  type Room,
  type RoomLimits,
} from '@/src/fritz';
import { useDebouncedTempStepper } from '@/src/hooks/useDebouncedTempStepper';
import { getRoomDisplayName, useConfigStore } from '@/src/store/configStore';
import { useAppTheme } from '@/src/theme/theme';

interface GroupCardProps {
  group: HeatingGroup;
  rooms: Room[];
  roomLimits: Record<string, RoomLimits>;
  busy?: boolean;
  onAction: (action: HeatingAction) => void;
  onEdit?: () => void;
}

export function GroupCard({
  group,
  rooms,
  roomLimits,
  busy = false,
  onAction,
  onEdit,
}: GroupCardProps) {
  const theme = useAppTheme();
  const pendingCommands = useConfigStore((s) => s.pendingCommands);
  const defaultBoostMinutes = useConfigStore((s) => s.defaultBoostMinutes);
  const memberAins = resolveGroupAins(group, rooms);
  const memberRooms = rooms.filter((r) => memberAins.includes(r.ain));

  const temps = memberRooms
    .map((r) => r.currentC)
    .filter((v): v is number => v !== null);
  const avgCurrent =
    temps.length > 0 ? temps.reduce((a, b) => a + b, 0) / temps.length : null;

  const targets = memberRooms
    .map((r) => pendingCommands[r.ain]?.expectedTargetC ?? r.targetC)
    .filter((v): v is number => v !== null);
  const avgTarget =
    targets.length > 0
      ? roundHalfDegree(targets.reduce((a, b) => a + b, 0) / targets.length)
      : 19.0;

  const stepper = useDebouncedTempStepper({
    syncedTemp: avgTarget,
    minC: AHA_TEMP_MIN_C,
    maxC: AHA_TEMP_MAX_C,
    debounceMs: 750,
    onCommit: (tempC) => onAction({ type: 'target', tempC }),
  });

  const boostEndTimes = memberRooms
    .map(
      (r) =>
        r.boostEndsAt ??
        (pendingCommands[r.ain]?.expectedMode === 'boost'
          ? pendingCommands[r.ain]?.expectedEndsAt ?? null
          : null)
    )
    .filter((v): v is number => v !== null && v > 0);
  const latestBoostEnd =
    boostEndTimes.length > 0 ? Math.max(...boostEndTimes) : null;
  const boostEndLabel = formatEndTimeWithRemaining(latestBoostEnd);
  const anyBoosting =
    memberRooms.some(
      (r) => r.boostActive || pendingCommands[r.ain]?.expectedMode === 'boost'
    );
  const memberNames = memberRooms.map((r) => getRoomDisplayName(r, roomLimits));
  const atMin = stepper.displayTemp <= AHA_TEMP_MIN_C + 0.01;
  const atMax = stepper.displayTemp >= AHA_TEMP_MAX_C - 0.01;

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: theme.card,
          borderColor: stepper.isPendingCommit
            ? theme.accent + '88'
            : anyBoosting
              ? theme.boost + '66'
              : theme.border,
        },
      ]}
    >
      <View style={styles.header}>
        <View style={[styles.iconBox, { backgroundColor: group.color + '20' }]}>
          <Ionicons
            name={(group.icon as keyof typeof Ionicons.glyphMap) || 'home'}
            size={20}
            color={group.color}
          />
        </View>
        <View style={styles.titleBlock}>
          <Text style={[styles.name, { color: theme.text }]} numberOfLines={1}>
            {group.name}
          </Text>
          {anyBoosting && boostEndLabel ? (
            <Text style={[styles.boostSub, { color: theme.boost }]} numberOfLines={1}>
              Boost {boostEndLabel}
            </Text>
          ) : (
            <Text style={[styles.members, { color: theme.textSubtle }]} numberOfLines={1}>
              {memberNames.length > 0
                ? memberNames.join(', ')
                : `${memberAins.length} devices`}
            </Text>
          )}
        </View>
        <View style={styles.rightHeader}>
          {avgCurrent !== null && (
            <Text style={[styles.avgTemp, { color: theme.text }]}>
              {avgCurrent.toFixed(1)}°
            </Text>
          )}
          {onEdit && (
            <Pressable onPress={onEdit} hitSlop={8} style={styles.editBtn}>
              <Ionicons name="create-outline" size={18} color={theme.textMuted} />
            </Pressable>
          )}
        </View>
      </View>

      {/* Rapid-tap & hold-to-repeat group temperature stepper */}
      <View style={[styles.stepperRow, { backgroundColor: theme.pillBg }]}>
        <Pressable
          disabled={atMin}
          delayLongPress={280}
          onPress={() => stepper.stepBy(-0.5)}
          onLongPress={() => stepper.startRepeat(-0.5)}
          onPressOut={stepper.stopRepeat}
          style={({ pressed }) => [
            styles.stepBtn,
            {
              backgroundColor: theme.card,
              opacity: atMin ? 0.35 : pressed ? 0.7 : 1,
            },
          ]}
          accessibilityLabel="Decrease group target by 0.5 degrees. Hold to repeat."
        >
          <Ionicons name="remove" size={20} color={theme.text} />
        </Pressable>

        <Pressable
          onPress={stepper.commitNow}
          disabled={!stepper.isPendingCommit}
          style={styles.targetCenter}
        >
          <View style={styles.targetLabelRow}>
            {busy && !stepper.isPendingCommit && (
              <ActivityIndicator
                size="small"
                color={theme.accent}
                style={{ marginRight: 5, transform: [{ scale: 0.7 }] }}
              />
            )}
            <Text
              style={[
                styles.targetLabel,
                { color: stepper.isPendingCommit ? theme.accent : theme.textSubtle },
              ]}
            >
              {stepper.isPendingCommit
                ? 'Tap to apply now'
                : busy
                  ? 'Sending…'
                  : 'Set group · hold ±'}
            </Text>
          </View>
          <Text
            style={[
              styles.targetVal,
              { color: stepper.isPendingCommit ? theme.accent : theme.text },
            ]}
          >
            {stepper.displayTemp.toFixed(1)} °C
          </Text>
        </Pressable>

        <Pressable
          disabled={atMax}
          delayLongPress={280}
          onPress={() => stepper.stepBy(0.5)}
          onLongPress={() => stepper.startRepeat(0.5)}
          onPressOut={stepper.stopRepeat}
          style={({ pressed }) => [
            styles.stepBtn,
            {
              backgroundColor: theme.card,
              opacity: atMax ? 0.35 : pressed ? 0.7 : 1,
            },
          ]}
          accessibilityLabel="Increase group target by 0.5 degrees. Hold to repeat."
        >
          <Ionicons name="add" size={20} color={theme.accent} />
        </Pressable>
      </View>

      {/* Quick one-tap group buttons */}
      <View style={styles.quickRow}>
        <Pressable
          disabled={busy}
          onPress={() => onAction({ type: 'comfort' })}
          style={({ pressed }) => [
            styles.quickBtn,
            { backgroundColor: theme.accentSoft, opacity: pressed ? 0.75 : 1 },
          ]}
        >
          <Ionicons name="sunny" size={14} color={theme.accent} />
          <Text style={[styles.quickText, { color: theme.accent }]}>Warm</Text>
        </Pressable>

        <Pressable
          disabled={busy}
          delayLongPress={280}
          onPress={() =>
            onAction(
              anyBoosting
                ? { type: 'cancel-boost' }
                : { type: 'boost', minutes: defaultBoostMinutes }
            )
          }
          onLongPress={() => {
            Alert.alert(`Boost ${group.name}`, 'Choose boost duration:', [
              ...BOOST_PRESET_MINUTES.map((mins) => ({
                text: `${mins} minutes`,
                onPress: () => onAction({ type: 'boost', minutes: mins }),
              })),
              { text: 'Cancel', style: 'cancel' as const },
            ]);
          }}
          style={({ pressed }) => [
            styles.quickBtn,
            {
              backgroundColor: anyBoosting ? theme.boost : theme.boostSoft,
              opacity: pressed ? 0.75 : 1,
            },
          ]}
        >
          <Ionicons
            name="flame"
            size={14}
            color={anyBoosting ? '#FFFFFF' : theme.boost}
          />
          <Text
            style={[
              styles.quickText,
              { color: anyBoosting ? '#FFFFFF' : theme.boost },
            ]}
          >
            {anyBoosting ? 'Stop Boost' : `Boost ${defaultBoostMinutes}m`}
          </Text>
        </Pressable>

        <Pressable
          disabled={busy}
          onPress={() => onAction({ type: 'eco' })}
          style={({ pressed }) => [
            styles.quickBtn,
            { backgroundColor: theme.ecoSoft, opacity: pressed ? 0.75 : 1 },
          ]}
        >
          <Ionicons name="leaf" size={14} color={theme.eco} />
          <Text style={[styles.quickText, { color: theme.eco }]}>Eco</Text>
        </Pressable>

        <Pressable
          disabled={busy}
          onPress={() => onAction({ type: 'off' })}
          style={({ pressed }) => [
            styles.quickBtn,
            { backgroundColor: theme.pillBg, opacity: pressed ? 0.75 : 1 },
          ]}
        >
          <Ionicons name="power" size={14} color={theme.textMuted} />
          <Text style={[styles.quickText, { color: theme.textMuted }]}>Off</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 15,
    marginBottom: 12,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    marginBottom: 12,
  },
  iconBox: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleBlock: {
    flex: 1,
  },
  name: {
    fontSize: 16.5,
    fontWeight: '700',
  },
  members: {
    fontSize: 12,
    marginTop: 2,
  },
  boostSub: {
    fontSize: 12,
    fontWeight: '700',
    marginTop: 2,
  },
  rightHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  avgTemp: {
    fontSize: 20,
    fontWeight: '800',
  },
  editBtn: {
    padding: 4,
  },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 6,
    borderRadius: 14,
    marginBottom: 10,
  },
  stepBtn: {
    width: 46,
    height: 42,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  targetCenter: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 38,
    paddingHorizontal: 10,
  },
  targetLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  targetLabel: {
    fontSize: 10.5,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  targetVal: {
    fontSize: 18,
    fontWeight: '800',
  },
  quickRow: {
    flexDirection: 'row',
    gap: 8,
  },
  quickBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 9,
    borderRadius: 11,
  },
  quickText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
});
