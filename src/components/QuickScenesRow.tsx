import { Ionicons } from '@expo/vector-icons';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { HeatingScene, Room } from '@/src/fritz';
import { useAppTheme } from '@/src/theme/theme';

interface QuickScenesRowProps {
  scenes: HeatingScene[];
  rooms: Room[];
  activeSceneId: string | null;
  onTrigger: (scene: HeatingScene) => void;
}

export function QuickScenesRow({
  scenes,
  rooms,
  activeSceneId,
  onTrigger,
}: QuickScenesRowProps) {
  const theme = useAppTheme();

  const handlePress = (scene: HeatingScene) => {
    const isAllOff = scene.actions['*']?.type === 'off';
    if (isAllOff) {
      Alert.alert(
        'Turn Off All Radiators?',
        'Frost protection remains active in each thermostat.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Turn All Off', style: 'destructive', onPress: () => onTrigger(scene) },
        ]
      );
      return;
    }
    onTrigger(scene);
  };

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.row}
    >
      {scenes.map((scene) => {
        const busy = activeSceneId === scene.id;
        return (
          <Pressable
            key={scene.id}
            disabled={busy || rooms.length === 0}
            onPress={() => handlePress(scene)}
            style={({ pressed }) => [
              styles.pill,
              {
                backgroundColor: theme.card,
                borderColor: theme.border,
                opacity: pressed ? 0.78 : 1,
              },
            ]}
          >
            <View style={[styles.iconCircle, { backgroundColor: scene.color + '20' }]}>
              {busy ? (
                <ActivityIndicator size="small" color={scene.color} />
              ) : (
                <Ionicons
                  name={(scene.icon as keyof typeof Ionicons.glyphMap) || 'sparkles'}
                  size={17}
                  color={scene.color}
                />
              )}
            </View>
            <Text style={[styles.label, { color: theme.text }]} numberOfLines={1}>
              {scene.name}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: {
    gap: 10,
    paddingVertical: 2,
    paddingRight: 16,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 9,
    paddingLeft: 9,
    paddingRight: 14,
    borderRadius: 999,
    borderWidth: 1,
  },
  iconCircle: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    fontSize: 13.5,
    fontWeight: '600',
  },
});
