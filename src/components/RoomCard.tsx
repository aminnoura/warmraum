import { Ionicons } from '@expo/vector-icons';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import {
  AHA_TEMP_MAX_C,
  AHA_TEMP_MIN_C,
  BOOST_PRESET_MINUTES,
  formatEndTimeWithRemaining,
  type PendingCommand,
  type Room,
  type RoomLimits,
} from '@/src/fritz';
import { useDebouncedTempStepper } from '@/src/hooks/useDebouncedTempStepper';
import { getRoomDisplayName, useConfigStore } from '@/src/store/configStore';
import { useAppTheme } from '@/src/theme/theme';

interface RoomCardProps {
  room: Room;
  limits?: RoomLimits;
  pending?: PendingCommand;
  onOpenDetail: () => void;
  onStepTemp: (nextTempC: number) => void;
  onToggleBoost: (minutes?: number) => void;
}

export function RoomCard({
  room,
  limits,
  pending,
  onOpenDetail,
  onStepTemp,
  onToggleBoost,
}: RoomCardProps) {
  const theme = useAppTheme();
  const defaultBoostMinutes = useConfigStore((s) => s.defaultBoostMinutes);
  const displayName = getRoomDisplayName(room, limits ? { [room.ain]: limits } : {});
  const effectiveLimits = limits ?? {
    minC: AHA_TEMP_MIN_C,
    maxC: AHA_TEMP_MAX_C,
  };

  const isSyncing = room.txBusy || Boolean(pending);
  const syncedTarget = pending?.expectedTargetC ?? room.targetC;
  const effectiveMode = pending?.expectedMode ?? room.mode;
  const boostEndsAt =
    room.boostEndsAt ??
    (pending?.expectedMode === 'boost' ? pending.expectedEndsAt ?? null : null);
  const windowEndsAt =
    room.windowOpenEndsAt ??
    (pending?.expectedMode === 'window-open' ? pending.expectedEndsAt ?? null : null);
  const boostLabel = formatEndTimeWithRemaining(boostEndsAt);
  const windowLabel = formatEndTimeWithRemaining(windowEndsAt);

  const stepper = useDebouncedTempStepper({
    syncedTemp: syncedTarget ?? 18.0,
    minC: effectiveLimits.minC,
    maxC: effectiveLimits.maxC,
    debounceMs: 650,
    onCommit: onStepTemp,
  });

  const shownTarget = stepper.isPendingCommit
    ? stepper.displayTemp
    : syncedTarget !== null
      ? stepper.displayTemp
      : null;

  const isHeating =
    effectiveMode === 'boost' ||
    effectiveMode === 'on' ||
    (effectiveMode === 'heat' &&
      room.currentC !== null &&
      shownTarget !== null &&
      shownTarget > room.currentC + 0.1);

  const lowBattery =
    room.batteryLow || (room.batteryPct !== null && room.batteryPct <= 20);

  const canStepDown = room.present && stepper.displayTemp > effectiveLimits.minC + 0.01;
  const canStepUp = room.present && stepper.displayTemp < effectiveLimits.maxC - 0.01;

  return (
    <Pressable
      onPress={onOpenDetail}
      style={({ pressed }) => [
        styles.card,
        {
          backgroundColor: theme.card,
          borderColor: stepper.isPendingCommit
            ? theme.accent + '88'
            : effectiveMode === 'boost'
              ? theme.boost + '66'
              : isHeating
                ? theme.accent + '55'
                : theme.border,
          opacity: !room.present ? 0.65 : pressed ? 0.94 : 1,
        },
      ]}
    >
      {/* Top row: Room name + badges */}
      <View style={styles.topRow}>
        <View style={styles.titleWrap}>
          <Text style={[styles.name, { color: theme.text }]} numberOfLines={1}>
            {displayName}
          </Text>
          {room.offsetC !== null && room.offsetC !== 0 && (
            <Text style={[styles.offsetTag, { color: theme.textSubtle }]}>
              offset {room.offsetC > 0 ? `+${room.offsetC}` : room.offsetC}°
            </Text>
          )}
        </View>

        <View style={styles.badges}>
          {isSyncing && (
            <View style={[styles.badge, { backgroundColor: theme.coolSoft }]}>
              <Ionicons name="radio" size={11} color={theme.cool} />
              <Text style={[styles.badgeText, { color: theme.cool }]}>Syncing</Text>
            </View>
          )}
          {!room.present && (
            <View style={[styles.badge, { backgroundColor: theme.dangerSoft }]}>
              <Text style={[styles.badgeText, { color: theme.danger }]}>Offline</Text>
            </View>
          )}
          {room.batteryPct !== null && (
            <View
              style={[
                styles.badge,
                { backgroundColor: lowBattery ? theme.dangerSoft : theme.pillBg },
              ]}
            >
              <Ionicons
                name={lowBattery ? 'battery-dead' : 'battery-half'}
                size={12}
                color={lowBattery ? theme.danger : theme.textMuted}
              />
              <Text
                style={[
                  styles.badgeText,
                  { color: lowBattery ? theme.danger : theme.textMuted },
                ]}
              >
                {room.batteryPct}%
              </Text>
            </View>
          )}
        </View>
      </View>

      {/* Middle row: Current temp + status & quick steppers */}
      <View style={styles.middleRow}>
        <View style={styles.tempBlock}>
          <Text style={[styles.actualTemp, { color: theme.text }]}>
            {room.currentC !== null ? `${room.currentC.toFixed(1)}°` : '--.-°'}
          </Text>
          <View style={styles.statusRow}>
            {stepper.isPendingCommit ? (
              <Text style={[styles.modeText, { color: theme.accent }]}>
                Setting {stepper.displayTemp.toFixed(1)}°C…
              </Text>
            ) : effectiveMode === 'boost' ? (
              <Text style={[styles.modeText, { color: theme.boost }]}>
                Boost {boostLabel ? `· ${boostLabel}` : 'active'}
              </Text>
            ) : effectiveMode === 'window-open' ? (
              <Text style={[styles.modeText, { color: theme.cool }]}>
                Window open {windowLabel ? `· ${windowLabel}` : ''}
              </Text>
            ) : effectiveMode === 'off' ? (
              <Text style={[styles.modeText, { color: theme.textSubtle }]}>
                Off (frost guard)
              </Text>
            ) : effectiveMode === 'on' ? (
              <Text style={[styles.modeText, { color: theme.boost }]}>Max / Valve open</Text>
            ) : (
              <Text
                style={[
                  styles.modeText,
                  { color: isHeating ? theme.accent : theme.textMuted },
                ]}
              >
                {isHeating ? 'Heating to ' : 'Target '}
                {shownTarget !== null ? `${shownTarget.toFixed(1)}°C` : '--'}
              </Text>
            )}
          </View>
        </View>

        <View style={styles.controls}>
          <Pressable
            delayLongPress={280}
            onPress={(e) => {
              e.stopPropagation();
              onToggleBoost();
            }}
            onLongPress={(e) => {
              e.stopPropagation();
              Alert.alert(`Boost ${displayName}`, 'Choose boost duration:', [
                ...BOOST_PRESET_MINUTES.map((mins) => ({
                  text: `${mins} minutes`,
                  onPress: () => onToggleBoost(mins),
                })),
                { text: 'Cancel', style: 'cancel' as const },
              ]);
            }}
            disabled={!room.present}
            style={({ pressed }) => [
              styles.iconBtn,
              {
                backgroundColor:
                  effectiveMode === 'boost' ? theme.boost : theme.boostSoft,
                opacity: pressed ? 0.75 : 1,
              },
            ]}
            accessibilityLabel={
              effectiveMode === 'boost'
                ? 'Cancel boost'
                : `Boost ${defaultBoostMinutes} minutes. Long press to pick duration.`
            }
          >
            <Ionicons
              name="flame"
              size={17}
              color={effectiveMode === 'boost' ? '#FFFFFF' : theme.boost}
            />
          </Pressable>

          <Pressable
            delayLongPress={280}
            onPress={(e) => {
              e.stopPropagation();
              stepper.stepBy(-0.5);
            }}
            onLongPress={(e) => {
              e.stopPropagation();
              stepper.startRepeat(-0.5);
            }}
            onPressOut={stepper.stopRepeat}
            disabled={!canStepDown}
            style={({ pressed }) => [
              styles.stepBtn,
              {
                backgroundColor: theme.pillBg,
                opacity: !canStepDown ? 0.35 : pressed ? 0.7 : 1,
              },
            ]}
            accessibilityLabel="Decrease target temperature by 0.5 degrees"
          >
            <Ionicons name="remove" size={18} color={theme.text} />
          </Pressable>

          <Pressable
            delayLongPress={280}
            onPress={(e) => {
              e.stopPropagation();
              stepper.stepBy(0.5);
            }}
            onLongPress={(e) => {
              e.stopPropagation();
              stepper.startRepeat(0.5);
            }}
            onPressOut={stepper.stopRepeat}
            disabled={!canStepUp}
            style={({ pressed }) => [
              styles.stepBtn,
              {
                backgroundColor: theme.accentSoft,
                opacity: !canStepUp ? 0.35 : pressed ? 0.7 : 1,
              },
            ]}
            accessibilityLabel="Increase target temperature by 0.5 degrees"
          >
            <Ionicons name="add" size={18} color={theme.accent} />
          </Pressable>
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 15,
    marginBottom: 11,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 8,
  },
  titleWrap: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
    flex: 1,
  },
  name: {
    fontSize: 16,
    fontWeight: '700',
    flexShrink: 1,
  },
  offsetTag: {
    fontSize: 11,
    fontWeight: '500',
  },
  badges: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 999,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  middleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  tempBlock: {
    flex: 1,
  },
  actualTemp: {
    fontSize: 30,
    fontWeight: '800',
    letterSpacing: -0.6,
  },
  statusRow: {
    marginTop: 2,
  },
  modeText: {
    fontSize: 13,
    fontWeight: '600',
  },
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
