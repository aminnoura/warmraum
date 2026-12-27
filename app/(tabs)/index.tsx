import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { GroupCard } from '@/src/components/GroupCard';
import { HealthBanner } from '@/src/components/HealthBanner';
import { QuickScenesRow } from '@/src/components/QuickScenesRow';
import { RoomCard } from '@/src/components/RoomCard';
import {
  formatEndTimeWithRemaining,
  type HeatingAction,
  type HeatingGroup,
  type HeatingScene,
} from '@/src/fritz';
import {
  useCancelWarmup,
  useGroupAction,
  useRooms,
  useSceneAction,
  useSessionStore,
  useSingleRoomAction,
} from '@/src/hooks/useHeating';
import { useConfigStore } from '@/src/store/configStore';
import { useAppTheme } from '@/src/theme/theme';

export default function HomeScreen() {
  const theme = useAppTheme();
  const router = useRouter();
  const client = useSessionStore((s) => s.client);
  const config = useSessionStore((s) => s.config);

  const { data: rooms = [], isLoading, isFetching, error, refetch } = useRooms();
  const singleAction = useSingleRoomAction();
  const groupAction = useGroupAction();
  const sceneAction = useSceneAction();
  const cancelWarmup = useCancelWarmup();

  const groups = useConfigStore((s) => s.groups);
  const scenes = useConfigStore((s) => s.scenes);
  const roomLimits = useConfigStore((s) => s.roomLimits);
  const defaultBoostMinutes = useConfigStore((s) => s.defaultBoostMinutes);
  const pendingCommands = useConfigStore((s) => s.pendingCommands);
  const activeWarmup = useConfigStore((s) => s.activeWarmup);

  const activeUrl = client?.getActiveBaseUrl() || '';
  const isRemoteActive = Boolean(
    config?.mode === 'live' && config.remoteUrl && activeUrl === config.remoteUrl
  );
  const connectionHost = activeUrl.replace(/^https?:\/\//i, '');
  const missingRemoteUrl = Boolean(config?.mode === 'live' && !config.remoteUrl);

  const [busySceneId, setBusySceneId] = useState<string | null>(null);
  const [busyGroupId, setBusyGroupId] = useState<string | null>(null);

  const primaryGroup = groups[0] ?? null;
  const anyBoostActive = rooms.some(
    (r) => r.boostActive || pendingCommands[r.ain]?.expectedMode === 'boost'
  );
  const boostEndTimes = rooms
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
  const boostBannerEndLabel = formatEndTimeWithRemaining(latestBoostEnd);
  const anyHeatingActive = rooms.some((r) => {
    const target = pendingCommands[r.ain]?.expectedTargetC ?? r.targetC;
    const mode = pendingCommands[r.ain]?.expectedMode ?? r.mode;
    return (
      mode === 'boost' ||
      mode === 'on' ||
      (mode === 'heat' &&
        r.currentC !== null &&
        target !== null &&
        target > r.currentC + 0.1)
    );
  });
  const showCancelWarmupBar =
    Boolean(activeWarmup) ||
    anyBoostActive ||
    anyHeatingActive ||
    busySceneId !== null ||
    busyGroupId !== null;

  const handleSceneTrigger = (scene: HeatingScene) => {
    setBusySceneId(scene.id);
    sceneAction.mutate(
      { scene, rooms },
      { onSettled: () => setBusySceneId(null) }
    );
  };

  const handleGroupTrigger = (group: HeatingGroup, action: HeatingAction) => {
    setBusyGroupId(group.id);
    groupAction.mutate(
      { group, action, rooms },
      { onSettled: () => setBusyGroupId(null) }
    );
  };

  const handleCancelWarmup = () => {
    cancelWarmup.mutate({ rooms });
  };

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: theme.bg }]}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={isFetching && !isLoading}
          onRefresh={() => void refetch()}
          tintColor={theme.accent}
        />
      }
    >
      {/* Connection status bar */}
      <View style={styles.statusHeader}>
        <View style={[styles.connPill, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <View
            style={[
              styles.dot,
              {
                backgroundColor: error
                  ? theme.danger
                  : client?.mode === 'mock'
                    ? theme.cool
                    : isRemoteActive
                      ? theme.cool
                      : theme.eco,
              },
            ]}
          />
          <Text style={[styles.connText, { color: theme.textMuted }]} numberOfLines={1}>
            {client?.mode === 'mock'
              ? 'Demo Mode · 5 simulated thermostats'
              : isRemoteActive
                ? `Remote · ${connectionHost}`
                : connectionHost
                  ? `Wi-Fi · ${connectionHost}`
                  : 'Connecting…'}
          </Text>
        </View>
        {missingRemoteUrl && (
          <Pressable
            onPress={() => router.push('/(tabs)/settings')}
            style={[
              styles.remoteHintPill,
              { backgroundColor: theme.warnSoft, borderColor: theme.warn + '55' },
            ]}
          >
            <Ionicons name="globe-outline" size={12} color={theme.warn} />
            <Text style={[styles.remoteHintText, { color: theme.warn }]}>Wi-Fi only</Text>
          </Pressable>
        )}
      </View>

      {/* Active Warm-Up / Boost Cancel Banner */}
      {showCancelWarmupBar && (
        <View
          style={[
            styles.warmupBanner,
            {
              backgroundColor: anyBoostActive ? theme.boostSoft : theme.accentSoft,
              borderColor: (anyBoostActive ? theme.boost : theme.accent) + '55',
            },
          ]}
        >
          <Ionicons
            name="flame"
            size={18}
            color={anyBoostActive ? theme.boost : theme.accent}
          />
          <View style={{ flex: 1 }}>
            <Text
              style={[
                styles.warmupTitle,
                { color: anyBoostActive ? theme.boost : theme.accent },
              ]}
              numberOfLines={1}
            >
              {anyBoostActive
                ? boostBannerEndLabel
                  ? `Boost ${boostBannerEndLabel}`
                  : activeWarmup?.kind === 'boost'
                    ? `${activeWarmup.label} active`
                    : 'Boost active'
                : activeWarmup?.kind === 'heat'
                  ? `${activeWarmup.label} active`
                  : 'Heating active'}
            </Text>
            <Text style={[styles.warmupSub, { color: theme.textMuted }]} numberOfLines={1}>
              {activeWarmup
                ? 'Cancel to stop boosts & restore previous temps'
                : 'Cancel to stop boosts & return rooms to Eco'}
            </Text>
          </View>
          <Pressable
            disabled={cancelWarmup.isPending}
            onPress={handleCancelWarmup}
            style={({ pressed }) => [
              styles.cancelWarmupBtn,
              {
                backgroundColor: anyBoostActive ? theme.boost : theme.accent,
                opacity: cancelWarmup.isPending || pressed ? 0.75 : 1,
              },
            ]}
          >
            {cancelWarmup.isPending ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <>
                <Ionicons name="close-circle" size={15} color="#FFFFFF" />
                <Text style={styles.cancelWarmupBtnText}>Cancel</Text>
              </>
            )}
          </Pressable>
        </View>
      )}

      {/* Error banner */}
      {error && (
        <View style={[styles.errorCard, { backgroundColor: theme.dangerSoft }]}>
          <Pressable onPress={() => void refetch()} style={styles.errorTopRow}>
            <Ionicons name="cloud-offline" size={18} color={theme.danger} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.errorTitle, { color: theme.danger }]}>
                Could not reach FRITZ!Box
              </Text>
              <Text style={[styles.errorSub, { color: theme.danger }]}>
                {error instanceof Error ? error.message : 'Tap to retry'}
              </Text>
            </View>
            <Ionicons name="refresh" size={18} color={theme.danger} />
          </Pressable>
          {missingRemoteUrl && (
            <Pressable
              onPress={() => router.push('/(tabs)/settings')}
              style={[styles.setupRemoteBtn, { backgroundColor: theme.danger }]}
            >
              <Ionicons name="globe-outline" size={14} color="#FFFFFF" />
              <Text style={styles.setupRemoteBtnText}>
                Set Up Remote Access in Settings
              </Text>
            </Pressable>
          )}
        </View>
      )}

      {/* Battery / Offline / Error Health Banner */}
      <HealthBanner rooms={rooms} roomLimits={roomLimits} />

      {/* Quick Scenes Strip ("Warm Up All", "Boost All 30m", "Eco / Away", ...) */}
      <View style={styles.sectionHeader}>
        <Text style={[styles.sectionTitle, { color: theme.text }]}>Quick Actions</Text>
        <Pressable onPress={() => router.push('/(tabs)/scenes')}>
          <Text style={[styles.sectionLink, { color: theme.accent }]}>All scenes</Text>
        </Pressable>
      </View>
      <QuickScenesRow
        scenes={scenes}
        rooms={rooms}
        activeSceneId={busySceneId}
        onTrigger={handleSceneTrigger}
      />

      {/* Primary Group Control ("Whole Home") */}
      {primaryGroup && (
        <View style={styles.sectionBlock}>
          <View style={styles.sectionHeader}>
            <Text style={[styles.sectionTitle, { color: theme.text }]}>
              Control Together
            </Text>
            <Pressable onPress={() => router.push('/(tabs)/groups')}>
              <Text style={[styles.sectionLink, { color: theme.accent }]}>
                All groups ({groups.length})
              </Text>
            </Pressable>
          </View>
          <GroupCard
            group={primaryGroup}
            rooms={rooms}
            roomLimits={roomLimits}
            busy={busyGroupId === primaryGroup.id}
            onAction={(action) => handleGroupTrigger(primaryGroup, action)}
          />
        </View>
      )}

      {/* Individual Rooms */}
      <View style={styles.sectionBlock}>
        <View style={styles.sectionHeader}>
          <Text style={[styles.sectionTitle, { color: theme.text }]}>
            Rooms ({rooms.length})
          </Text>
          <Text style={[styles.sectionHint, { color: theme.textSubtle }]}>
            Tap a room for Boost &amp; details
          </Text>
        </View>

        {isLoading && rooms.length === 0 ? (
          <View style={styles.loaderWrap}>
            <ActivityIndicator size="large" color={theme.accent} />
            <Text style={[styles.loaderText, { color: theme.textMuted }]}>
              Reading thermostats from FRITZ!Box…
            </Text>
          </View>
        ) : (
          rooms.map((room) => (
            <RoomCard
              key={room.ain}
              room={room}
              limits={roomLimits[room.ain]}
              pending={pendingCommands[room.ain]}
              onOpenDetail={() =>
                router.push({ pathname: '/room/[ain]', params: { ain: room.ain } })
              }
              onStepTemp={(nextTempC) =>
                singleAction.mutate({
                  room,
                  action: { type: 'target', tempC: nextTempC },
                })
              }
              onToggleBoost={(overrideMinutes) => {
                const isBoosting =
                  room.boostActive || pendingCommands[room.ain]?.expectedMode === 'boost';
                singleAction.mutate({
                  room,
                  action:
                    overrideMinutes !== undefined
                      ? { type: 'boost', minutes: overrideMinutes }
                      : isBoosting
                        ? { type: 'cancel-boost' }
                        : { type: 'boost', minutes: defaultBoostMinutes },
                });
              }}
            />
          ))
        )}
      </View>
    </ScrollView>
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
  statusHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 12,
  },
  connPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    flexShrink: 1,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  connText: {
    fontSize: 12,
    fontWeight: '600',
    flexShrink: 1,
  },
  remoteHintPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  remoteHintText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  warmupBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 12,
  },
  warmupTitle: {
    fontSize: 13.5,
    fontWeight: '800',
  },
  warmupSub: {
    fontSize: 11.5,
    marginTop: 1,
  },
  cancelWarmupBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  cancelWarmupBtnText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '700',
  },
  errorCard: {
    gap: 10,
    padding: 12,
    borderRadius: 14,
    marginBottom: 12,
  },
  errorTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  setupRemoteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderRadius: 10,
  },
  setupRemoteBtnText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '700',
  },
  errorTitle: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  errorSub: {
    fontSize: 12,
    marginTop: 2,
  },
  sectionBlock: {
    marginTop: 18,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    marginBottom: 9,
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: '800',
  },
  sectionLink: {
    fontSize: 13,
    fontWeight: '700',
  },
  sectionHint: {
    fontSize: 12,
  },
  loaderWrap: {
    paddingVertical: 40,
    alignItems: 'center',
    gap: 10,
  },
  loaderText: {
    fontSize: 13.5,
  },
});
