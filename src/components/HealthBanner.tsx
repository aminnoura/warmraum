import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, Text, View } from 'react-native';
import type { Room, RoomLimits } from '@/src/fritz';
import { getRoomDisplayName } from '@/src/store/configStore';
import { useAppTheme } from '@/src/theme/theme';

interface HealthBannerProps {
  rooms: Room[];
  roomLimits: Record<string, RoomLimits>;
}

export function HealthBanner({ rooms, roomLimits }: HealthBannerProps) {
  const theme = useAppTheme();

  const offline = rooms.filter((r) => !r.present);
  const errors = rooms.filter((r) => r.errorCode !== 0);
  const lowBattery = rooms.filter(
    (r) => r.batteryLow || (r.batteryPct !== null && r.batteryPct <= 20)
  );

  if (offline.length === 0 && errors.length === 0 && lowBattery.length === 0) {
    return null;
  }

  const isCritical =
    offline.length > 0 ||
    errors.length > 0 ||
    lowBattery.some((r) => (r.batteryPct ?? 100) <= 10);

  const bg = isCritical ? theme.dangerSoft : theme.warnSoft;
  const fg = isCritical ? theme.danger : theme.warn;

  return (
    <View style={[styles.container, { backgroundColor: bg, borderColor: fg + '40' }]}>
      <Ionicons
        name={isCritical ? 'warning' : 'battery-dead'}
        size={19}
        color={fg}
        style={{ marginTop: 1 }}
      />
      <View style={styles.body}>
        {offline.length > 0 && (
          <Text style={[styles.line, { color: fg }]}>
            Offline: {offline.map((r) => getRoomDisplayName(r, roomLimits)).join(', ')}
          </Text>
        )}
        {errors.length > 0 && (
          <Text style={[styles.line, { color: fg }]}>
            Device error:{' '}
            {errors
              .map((r) => `${getRoomDisplayName(r, roomLimits)} (#${r.errorCode})`)
              .join(', ')}
          </Text>
        )}
        {lowBattery.length > 0 && (
          <Text style={[styles.line, { color: fg }]}>
            Low battery ({lowBattery.length}× — AA 1.5V alkaline):{' '}
            {lowBattery
              .map((r) => `${getRoomDisplayName(r, roomLimits)} ${r.batteryPct ?? '?'}%`)
              .join(', ')}
          </Text>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 14,
  },
  body: {
    flex: 1,
    gap: 3,
  },
  line: {
    fontSize: 12.5,
    fontWeight: '600',
    lineHeight: 17,
  },
});
