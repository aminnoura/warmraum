import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  AHA_TEMP_MAX_C,
  AHA_TEMP_MIN_C,
  BOOST_PRESET_MINUTES,
  discoverMyFritzUrl,
  FritzAhaClient,
  resolvePresetTemp,
  normalizeBaseUrl,
  roundHalfDegree,
  type ConnectionTestResult,
  type FritzConnectionConfig,
} from '@/src/fritz';
import { ROOMS_QUERY_KEY, useRooms, useSessionStore } from '@/src/hooks/useHeating';
import { getRoomDisplayName, useConfigStore } from '@/src/store/configStore';
import { useAppTheme } from '@/src/theme/theme';

export default function SettingsScreen() {
  const theme = useAppTheme();
  const queryClient = useQueryClient();
  const config = useSessionStore((s) => s.config);
  const client = useSessionStore((s) => s.client);
  const setConfig = useSessionStore((s) => s.setConfig);
  const disconnect = useSessionStore((s) => s.disconnect);

  const { data: rooms = [] } = useRooms();
  const roomLimits = useConfigStore((s) => s.roomLimits);
  const updateRoomLimits = useConfigStore((s) => s.updateRoomLimits);
  const defaultBoostMinutes = useConfigStore((s) => s.defaultBoostMinutes);
  const setDefaultBoostMinutes = useConfigStore((s) => s.setDefaultBoostMinutes);
  const exportConfigJson = useConfigStore((s) => s.exportConfigJson);
  const importConfigJson = useConfigStore((s) => s.importConfigJson);
  const resetDefaults = useConfigStore((s) => s.resetDefaults);
  const showToast = useConfigStore((s) => s.showToast);

  const [testing, setTesting] = useState(false);
  const [lastTest, setLastTest] = useState<ConnectionTestResult | null>(null);
  const [expandedRoomAin, setExpandedRoomAin] = useState<string | null>(null);

  // Edit connection modal state
  const [connModalVisible, setConnModalVisible] = useState(false);
  const [draftLocalUrl, setDraftLocalUrl] = useState('');
  const [draftRemoteUrl, setDraftRemoteUrl] = useState('');
  const [draftPreferRemote, setDraftPreferRemote] = useState(false);
  const [draftUsername, setDraftUsername] = useState('');
  const [draftPassword, setDraftPassword] = useState('');
  const [showDraftPassword, setShowDraftPassword] = useState(false);
  const [detectingRemote, setDetectingRemote] = useState(false);
  const [savingConn, setSavingConn] = useState(false);
  const [connError, setConnError] = useState<string | null>(null);

  // Import JSON modal state
  const [importModalVisible, setImportModalVisible] = useState(false);
  const [importText, setImportText] = useState('');

  const openEditConnection = () => {
    setDraftLocalUrl(config?.localUrl || 'http://fritz.box');
    setDraftRemoteUrl(config?.remoteUrl || '');
    setDraftPreferRemote(Boolean(config?.preferRemote));
    setDraftUsername(config?.username || '');
    setDraftPassword('');
    setShowDraftPassword(false);
    setConnError(null);
    setConnModalVisible(true);
  };

  const handleAutoDetectRemote = async () => {
    setDetectingRemote(true);
    setConnError(null);
    try {
      const res = await discoverMyFritzUrl(draftLocalUrl || 'http://fritz.box');
      if (res.ok && res.remoteUrl) {
        setDraftRemoteUrl(res.remoteUrl);
        showToast(`Detected MyFRITZ! URL: ${res.remoteUrl}`, 'success');
      } else {
        setConnError(res.reason || 'Could not auto-detect MyFRITZ! URL.');
      }
    } finally {
      setDetectingRemote(false);
    }
  };

  const handleSaveConnection = async () => {
    setConnError(null);
    const username = draftUsername.trim();
    const password = draftPassword || config?.password || '';
    const localUrl = normalizeBaseUrl(draftLocalUrl, 'http');
    const remoteUrl = normalizeBaseUrl(draftRemoteUrl, 'https');

    if (!username || !password) {
      setConnError('Username and password are required.');
      return;
    }
    if (!localUrl && !remoteUrl) {
      setConnError('Enter at least a local or remote FRITZ!Box address.');
      return;
    }

    const nextConfig: FritzConnectionConfig = {
      mode: 'live',
      localUrl,
      remoteUrl,
      preferRemote: draftPreferRemote && Boolean(remoteUrl),
      username,
      password,
    };

    setSavingConn(true);
    try {
      const probe = new FritzAhaClient({ config: nextConfig });
      const result = await probe.testConnection();
      setLastTest(result);
      if (!result.ok) {
        setConnError(result.error || 'Connection test failed.');
        return;
      }
      await setConfig(nextConfig);
      await queryClient.invalidateQueries({ queryKey: ROOMS_QUERY_KEY });
      setConnModalVisible(false);
      if (result.remoteCheck && !result.remoteCheck.ok) {
        showToast(
          `Saved (Wi-Fi OK, but Remote check failed — see Connection status)`,
          'warn'
        );
      } else {
        showToast(
          `Saved & connected via ${result.usedUrl} (${result.deviceCount ?? 0} devices)`,
          'success'
        );
      }
    } catch (err) {
      setConnError(err instanceof Error ? err.message : 'Failed to save connection');
    } finally {
      setSavingConn(false);
    }
  };

  const handleTest = async () => {
    if (!client) return;
    setTesting(true);
    try {
      const res = await client.testConnection();
      setLastTest(res);
      if (res.ok) {
        if (res.remoteCheck && !res.remoteCheck.ok) {
          showToast(
            `Wi-Fi connected, but Remote HTTPS failed (${res.remoteCheck.error || 'unreachable'})`,
            'warn'
          );
        } else {
          showToast(
            `Connected via ${res.usedUrl} (${res.deviceCount} devices)`,
            'success'
          );
        }
      } else {
        showToast(res.error || 'Connection test failed', 'error');
      }
    } finally {
      setTesting(false);
    }
  };

  const handleTogglePreferRemote = async (val: boolean) => {
    if (!config) return;
    if (val && !config.remoteUrl) {
      openEditConnection();
      showToast('Add your MyFRITZ! HTTPS URL first', 'info');
      return;
    }
    await setConfig({ ...config, preferRemote: val });
    await queryClient.invalidateQueries({ queryKey: ROOMS_QUERY_KEY });
    showToast(
      val ? 'Preferring MyFRITZ! HTTPS first' : 'Preferring local Wi-Fi first',
      'info'
    );
  };

  const handleExport = async () => {
    const json = exportConfigJson();
    await Clipboard.setStringAsync(json);
    showToast('Groups & scenes JSON copied to clipboard', 'success');
  };

  const handleImport = () => {
    const res = importConfigJson(importText);
    if (!res.ok) {
      Alert.alert('Import Failed', res.error || 'Could not parse JSON.');
      return;
    }
    setImportModalVisible(false);
    setImportText('');
    showToast('Imported groups & scenes', 'success');
  };

  const handleResetDefaults = () => {
    Alert.alert(
      'Reset Groups, Scenes & Limits?',
      'Restores default groups, scenes, 15m default boost, and full 8–28 °C room bounds.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Reset',
          style: 'destructive',
          onPress: () => {
            resetDefaults();
            showToast('Defaults restored', 'info');
          },
        },
      ]
    );
  };

  const handleDisconnect = () => {
    Alert.alert(
      'Disconnect FRITZ!Box?',
      'Clears stored credentials and returns to the setup screen.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Disconnect',
          style: 'destructive',
          onPress: () => void disconnect(),
        },
      ]
    );
  };

  const missingRemote = config?.mode === 'live' && !config.remoteUrl;

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: theme.bg }]}
      contentContainerStyle={styles.content}
    >
      {/* Connection Card */}
      <View
        style={[
          styles.card,
          { backgroundColor: theme.card, borderColor: theme.border },
        ]}
      >
        <View style={styles.cardHeaderRow}>
          <Text style={[styles.cardTitle, { color: theme.text, marginBottom: 0 }]}>
            FRITZ!Box Connection
          </Text>
          {config?.mode === 'live' && (
            <Pressable
              onPress={openEditConnection}
              style={[styles.inlineEditBtn, { backgroundColor: theme.accentSoft }]}
            >
              <Ionicons name="create-outline" size={14} color={theme.accent} />
              <Text style={[styles.inlineEditText, { color: theme.accent }]}>Edit</Text>
            </Pressable>
          )}
        </View>

        <InfoRow
          label="Mode"
          value={config?.mode === 'mock' ? 'Demo Simulator' : 'Live FRITZ!Box AHA'}
          theme={theme}
        />
        {config?.mode === 'live' && (
          <>
            <InfoRow label="User" value={config.username} theme={theme} />
            <InfoRow label="Local Wi-Fi" value={config.localUrl || '—'} theme={theme} />
            <InfoRow
              label="Remote MyFRITZ!"
              value={config.remoteUrl || 'Not configured'}
              theme={theme}
            />

            {missingRemote && (
              <Pressable
                onPress={openEditConnection}
                style={[
                  styles.remoteCallout,
                  { backgroundColor: theme.warnSoft, borderColor: theme.warn + '55' },
                ]}
              >
                <Ionicons
                  name="globe-outline"
                  size={18}
                  color={theme.warn}
                  style={{ marginTop: 1 }}
                />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.remoteCalloutTitle, { color: theme.warn }]}>
                    Wi-Fi only right now
                  </Text>
                  <Text style={[styles.remoteCalloutText, { color: theme.textMuted }]}>
                    Add your MyFRITZ! HTTPS address to control heating outside your
                    apartment with automatic Wi-Fi ↔ cellular failover.
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={theme.warn} />
              </Pressable>
            )}

            <View style={styles.switchRow}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.switchLabel, { color: theme.text }]}>
                  Prefer MyFRITZ! HTTPS
                </Text>
                <Text style={[styles.switchSub, { color: theme.textSubtle }]}>
                  Try remote HTTPS first (otherwise Wi-Fi fails over to remote in ~3s)
                </Text>
              </View>
              <Switch
                value={config.preferRemote}
                onValueChange={(v) => void handleTogglePreferRemote(v)}
                trackColor={{ true: theme.accent }}
              />
            </View>
          </>
        )}

        {/* Per-endpoint test diagnostic results */}
        {lastTest && (lastTest.localCheck || lastTest.remoteCheck) && (
          <View
            style={[
              styles.diagBox,
              { backgroundColor: theme.pillBg, borderColor: theme.border },
            ]}
          >
            {lastTest.localCheck && (
              <View style={styles.diagCheckRow}>
                <Ionicons
                  name={lastTest.localCheck.ok ? 'checkmark-circle' : 'close-circle'}
                  size={16}
                  color={lastTest.localCheck.ok ? theme.eco : theme.textSubtle}
                />
                <Text style={[styles.diagCheckText, { color: theme.text }]}>
                  Wi-Fi:{' '}
                  {lastTest.localCheck.ok
                    ? `OK (${lastTest.localCheck.deviceCount} devices)`
                    : lastTest.localCheck.error || 'Unreachable (normal away from home)'}
                </Text>
              </View>
            )}
            {lastTest.remoteCheck && (
              <View style={styles.diagCheckRow}>
                <Ionicons
                  name={lastTest.remoteCheck.ok ? 'checkmark-circle' : 'alert-circle'}
                  size={16}
                  color={lastTest.remoteCheck.ok ? theme.eco : theme.danger}
                />
                <Text
                  style={[
                    styles.diagCheckText,
                    { color: lastTest.remoteCheck.ok ? theme.text : theme.danger },
                  ]}
                >
                  Remote HTTPS:{' '}
                  {lastTest.remoteCheck.ok
                    ? `OK (${lastTest.remoteCheck.deviceCount} devices)`
                    : lastTest.remoteCheck.error || 'Unreachable'}
                </Text>
              </View>
            )}
          </View>
        )}

        <View style={styles.btnRow}>
          <Pressable
            disabled={testing}
            onPress={() => void handleTest()}
            style={[styles.actionBtn, { backgroundColor: theme.accentSoft }]}
          >
            {testing ? (
              <ActivityIndicator size="small" color={theme.accent} />
            ) : (
              <>
                <Ionicons name="pulse-outline" size={16} color={theme.accent} />
                <Text style={[styles.actionBtnText, { color: theme.accent }]}>
                  Test Connection
                </Text>
              </>
            )}
          </Pressable>

          <Pressable
            onPress={handleDisconnect}
            style={[styles.actionBtn, { backgroundColor: theme.dangerSoft }]}
          >
            <Ionicons name="log-out-outline" size={16} color={theme.danger} />
            <Text style={[styles.actionBtnText, { color: theme.danger }]}>
              {config?.mode === 'mock' ? 'Switch to Live' : 'Disconnect'}
            </Text>
          </Pressable>
        </View>
      </View>

      {/* Default Quick-Boost Duration */}
      <View
        style={[
          styles.card,
          { backgroundColor: theme.card, borderColor: theme.border },
        ]}
      >
        <Text style={[styles.cardTitle, { color: theme.text }]}>
          Default Quick-Boost Duration
        </Text>
        <Text style={[styles.cardSub, { color: theme.textSubtle }]}>
          Used by the 1-tap Boost button on room and group cards. Long-press any Boost
          button to choose another duration anytime.
        </Text>
        <View style={styles.boostChipRow}>
          {BOOST_PRESET_MINUTES.map((mins) => {
            const selected = defaultBoostMinutes === mins;
            return (
              <Pressable
                key={mins}
                onPress={() => {
                  setDefaultBoostMinutes(mins);
                  showToast(`Default quick-boost set to ${mins} min`, 'info');
                }}
                style={[
                  styles.boostChip,
                  {
                    backgroundColor: selected ? theme.boost : theme.boostSoft,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.boostChipText,
                    { color: selected ? '#FFFFFF' : theme.boost },
                  ]}
                >
                  {mins} min
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* Per-room comfort & optional temperature limits */}
      <View
        style={[
          styles.card,
          { backgroundColor: theme.card, borderColor: theme.border },
        ]}
      >
        <Text style={[styles.cardTitle, { color: theme.text }]}>
          Room Comfort Targets &amp; Range
        </Text>
        <Text style={[styles.cardSub, { color: theme.textSubtle }]}>
          All rooms support the full FRITZ!Box range (8–28 °C) by default. Tap a room&apos;s
          range to set optional custom min/max bounds.
        </Text>

        {rooms.map((room, idx) => {
          const lim = roomLimits[room.ain] ?? {
            minC: AHA_TEMP_MIN_C,
            maxC: AHA_TEMP_MAX_C,
          };
          const comfort = resolvePresetTemp(room, 'comfort', lim);
          const isExpanded = expandedRoomAin === room.ain;
          const isRestricted =
            lim.minC > AHA_TEMP_MIN_C + 0.01 || lim.maxC < AHA_TEMP_MAX_C - 0.01;
          return (
            <View
              key={room.ain}
              style={[
                styles.roomBlock,
                idx < rooms.length - 1 && {
                  borderBottomWidth: StyleSheet.hairlineWidth,
                  borderBottomColor: theme.border,
                },
              ]}
            >
              <View style={styles.roomLimitRow}>
                <Pressable
                  onPress={() =>
                    setExpandedRoomAin(isExpanded ? null : room.ain)
                  }
                  style={{ flex: 1 }}
                >
                  <Text style={[styles.roomLimitName, { color: theme.text }]}>
                    {getRoomDisplayName(room, roomLimits)}
                  </Text>
                  <View style={styles.boundsTapRow}>
                    <Text
                      style={[
                        styles.roomLimitBounds,
                        { color: isRestricted ? theme.warn : theme.textSubtle },
                      ]}
                    >
                      Range {lim.minC.toFixed(0)}–{lim.maxC.toFixed(0)} °C
                    </Text>
                    <Ionicons
                      name={isExpanded ? 'chevron-up' : 'chevron-down'}
                      size={13}
                      color={theme.textSubtle}
                    />
                  </View>
                </Pressable>
                <View style={styles.comfortStep}>
                  <Pressable
                    onPress={() =>
                      updateRoomLimits(room.ain, {
                        preferredComfortC: Math.max(
                          lim.minC,
                          roundHalfDegree(comfort - 0.5)
                        ),
                      })
                    }
                    style={[styles.miniBtn, { backgroundColor: theme.pillBg }]}
                  >
                    <Ionicons name="remove" size={16} color={theme.text} />
                  </Pressable>
                  <Text style={[styles.comfortVal, { color: theme.text }]}>
                    {comfort.toFixed(1)}°
                  </Text>
                  <Pressable
                    onPress={() =>
                      updateRoomLimits(room.ain, {
                        preferredComfortC: Math.min(
                          lim.maxC,
                          roundHalfDegree(comfort + 0.5)
                        ),
                      })
                    }
                    style={[styles.miniBtn, { backgroundColor: theme.accentSoft }]}
                  >
                    <Ionicons name="add" size={16} color={theme.accent} />
                  </Pressable>
                </View>
              </View>

              {isExpanded && (
                <View style={[styles.boundsEditor, { backgroundColor: theme.pillBg }]}>
                  <View style={styles.boundControlRow}>
                    <Text style={[styles.boundLabel, { color: theme.textMuted }]}>
                      Min °C
                    </Text>
                    <View style={styles.comfortStep}>
                      <Pressable
                        onPress={() =>
                          updateRoomLimits(room.ain, {
                            minC: Math.max(AHA_TEMP_MIN_C, roundHalfDegree(lim.minC - 0.5)),
                          })
                        }
                        style={[styles.miniBtn, { backgroundColor: theme.card }]}
                      >
                        <Ionicons name="remove" size={15} color={theme.text} />
                      </Pressable>
                      <Text style={[styles.comfortVal, { color: theme.text }]}>
                        {lim.minC.toFixed(1)}°
                      </Text>
                      <Pressable
                        onPress={() =>
                          updateRoomLimits(room.ain, {
                            minC: Math.min(lim.maxC - 1, roundHalfDegree(lim.minC + 0.5)),
                          })
                        }
                        style={[styles.miniBtn, { backgroundColor: theme.card }]}
                      >
                        <Ionicons name="add" size={15} color={theme.text} />
                      </Pressable>
                    </View>
                  </View>

                  <View style={styles.boundControlRow}>
                    <Text style={[styles.boundLabel, { color: theme.textMuted }]}>
                      Max °C
                    </Text>
                    <View style={styles.comfortStep}>
                      <Pressable
                        onPress={() =>
                          updateRoomLimits(room.ain, {
                            maxC: Math.max(lim.minC + 1, roundHalfDegree(lim.maxC - 0.5)),
                          })
                        }
                        style={[styles.miniBtn, { backgroundColor: theme.card }]}
                      >
                        <Ionicons name="remove" size={15} color={theme.text} />
                      </Pressable>
                      <Text style={[styles.comfortVal, { color: theme.text }]}>
                        {lim.maxC.toFixed(1)}°
                      </Text>
                      <Pressable
                        onPress={() =>
                          updateRoomLimits(room.ain, {
                            maxC: Math.min(AHA_TEMP_MAX_C, roundHalfDegree(lim.maxC + 0.5)),
                          })
                        }
                        style={[styles.miniBtn, { backgroundColor: theme.card }]}
                      >
                        <Ionicons name="add" size={15} color={theme.text} />
                      </Pressable>
                    </View>
                  </View>

                  {isRestricted && (
                    <Pressable
                      onPress={() =>
                        updateRoomLimits(room.ain, {
                          minC: AHA_TEMP_MIN_C,
                          maxC: AHA_TEMP_MAX_C,
                        })
                      }
                      style={[styles.resetBoundsBtn, { backgroundColor: theme.accentSoft }]}
                    >
                      <Text style={[styles.resetBoundsText, { color: theme.accent }]}>
                        Unlock full FRITZ!Box range (8–28 °C)
                      </Text>
                    </Pressable>
                  )}
                </View>
              )}
            </View>
          );
        })}
      </View>

      {/* Sync Groups & Scenes across phones */}
      <View
        style={[
          styles.card,
          { backgroundColor: theme.card, borderColor: theme.border },
        ]}
      >
        <Text style={[styles.cardTitle, { color: theme.text }]}>
          Share Groups &amp; Scenes
        </Text>
        <Text style={[styles.cardSub, { color: theme.textSubtle }]}>
          Copy your groups, scenes, and room preferences as JSON to paste on another
          phone (iPhone / Android).
        </Text>
        <View style={styles.btnRow}>
          <Pressable
            onPress={() => void handleExport()}
            style={[styles.actionBtn, { backgroundColor: theme.coolSoft }]}
          >
            <Ionicons name="copy-outline" size={16} color={theme.cool} />
            <Text style={[styles.actionBtnText, { color: theme.cool }]}>
              Copy JSON
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setImportModalVisible(true)}
            style={[styles.actionBtn, { backgroundColor: theme.pillBg }]}
          >
            <Ionicons name="download-outline" size={16} color={theme.text} />
            <Text style={[styles.actionBtnText, { color: theme.text }]}>
              Import JSON
            </Text>
          </Pressable>
        </View>

        <Pressable onPress={handleResetDefaults} style={styles.resetLink}>
          <Text style={[styles.resetLinkText, { color: theme.textSubtle }]}>
            Restore default groups, scenes &amp; limits
          </Text>
        </Pressable>
      </View>

      {/* Edit Connection & Remote Access Modal */}
      <Modal
        visible={connModalVisible}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setConnModalVisible(false)}
      >
        <SafeAreaView style={[styles.modalSafe, { backgroundColor: theme.bg }]}>
          <KeyboardAvoidingView
            style={{ flex: 1 }}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          >
            <View style={[styles.modalHeader, { borderBottomColor: theme.border }]}>
              <Pressable onPress={() => setConnModalVisible(false)}>
                <Text style={{ color: theme.textMuted, fontWeight: '600', fontSize: 15 }}>
                  Cancel
                </Text>
              </Pressable>
              <Text style={{ color: theme.text, fontWeight: '800', fontSize: 16 }}>
                Connection &amp; Remote Access
              </Text>
              <Pressable
                disabled={savingConn}
                onPress={() => void handleSaveConnection()}
              >
                {savingConn ? (
                  <ActivityIndicator size="small" color={theme.accent} />
                ) : (
                  <Text style={{ color: theme.accent, fontWeight: '800', fontSize: 15 }}>
                    Save
                  </Text>
                )}
              </Pressable>
            </View>

            <ScrollView
              contentContainerStyle={styles.modalBody}
              keyboardShouldPersistTaps="handled"
            >
              <View style={styles.fieldHeaderRow}>
                <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>
                  Remote MyFRITZ! HTTPS Address
                </Text>
                <Pressable
                  disabled={detectingRemote}
                  onPress={() => void handleAutoDetectRemote()}
                  style={[styles.detectBtn, { backgroundColor: theme.coolSoft }]}
                >
                  {detectingRemote ? (
                    <ActivityIndicator size="small" color={theme.cool} />
                  ) : (
                    <>
                      <Ionicons name="wifi" size={13} color={theme.cool} />
                      <Text style={[styles.detectBtnText, { color: theme.cool }]}>
                        Auto-Detect on Wi-Fi
                      </Text>
                    </>
                  )}
                </Pressable>
              </View>
              <TextInput
                value={draftRemoteUrl}
                onChangeText={setDraftRemoteUrl}
                placeholder="https://xxxxxxxx.myfritz.net:49716"
                placeholderTextColor={theme.textSubtle}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                style={[
                  styles.textInput,
                  {
                    color: theme.text,
                    backgroundColor: theme.card,
                    borderColor: theme.border,
                  },
                ]}
              />

              <Text style={[styles.fieldLabel, { color: theme.textMuted, marginTop: 14 }]}>
                Local Wi-Fi Address
              </Text>
              <TextInput
                value={draftLocalUrl}
                onChangeText={setDraftLocalUrl}
                placeholder="http://fritz.box"
                placeholderTextColor={theme.textSubtle}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                style={[
                  styles.textInput,
                  {
                    color: theme.text,
                    backgroundColor: theme.card,
                    borderColor: theme.border,
                  },
                ]}
              />

              <View style={[styles.switchRow, { marginTop: 8 }]}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.switchLabel, { color: theme.text }]}>
                    Prefer MyFRITZ! HTTPS
                  </Text>
                  <Text style={[styles.switchSub, { color: theme.textSubtle }]}>
                    Even when off, the app auto-switches to MyFRITZ! when away from Wi-Fi
                  </Text>
                </View>
                <Switch
                  value={draftPreferRemote}
                  onValueChange={setDraftPreferRemote}
                  trackColor={{ true: theme.accent }}
                />
              </View>

              <Text style={[styles.fieldLabel, { color: theme.textMuted, marginTop: 10 }]}>
                FRITZ!Box Username
              </Text>
              <TextInput
                value={draftUsername}
                onChangeText={setDraftUsername}
                placeholder="Smart Home username"
                placeholderTextColor={theme.textSubtle}
                autoCapitalize="none"
                autoCorrect={false}
                style={[
                  styles.textInput,
                  {
                    color: theme.text,
                    backgroundColor: theme.card,
                    borderColor: theme.border,
                  },
                ]}
              />

              <Text style={[styles.fieldLabel, { color: theme.textMuted, marginTop: 14 }]}>
                Password (leave blank to keep current)
              </Text>
              <View style={styles.passwordWrap}>
                <TextInput
                  value={draftPassword}
                  onChangeText={setDraftPassword}
                  placeholder="••••••••"
                  placeholderTextColor={theme.textSubtle}
                  secureTextEntry={!showDraftPassword}
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={[
                    styles.textInput,
                    {
                      flex: 1,
                      color: theme.text,
                      backgroundColor: theme.card,
                      borderColor: theme.border,
                    },
                  ]}
                />
                <Pressable
                  onPress={() => setShowDraftPassword((v) => !v)}
                  style={styles.eyeBtn}
                  hitSlop={8}
                >
                  <Ionicons
                    name={showDraftPassword ? 'eye-off-outline' : 'eye-outline'}
                    size={20}
                    color={theme.textMuted}
                  />
                </Pressable>
              </View>

              {connError && (
                <View style={[styles.errorBox, { backgroundColor: theme.dangerSoft }]}>
                  <Ionicons name="alert-circle" size={16} color={theme.danger} />
                  <Text style={[styles.errorText, { color: theme.danger }]}>
                    {connError}
                  </Text>
                </View>
              )}

              {/* 3-step remote access guide */}
              <View
                style={[
                  styles.guideCard,
                  { backgroundColor: theme.card, borderColor: theme.border },
                ]}
              >
                <Text style={[styles.guideTitle, { color: theme.text }]}>
                  How to reach your FRITZ!Box outside your apartment
                </Text>
                <Text style={[styles.guideStep, { color: theme.textMuted }]}>
                  1. Open <Text style={{ fontWeight: '700' }}>http://fritz.box</Text> →
                  Internet → <Text style={{ fontWeight: '700' }}>MyFRITZ! Account</Text> and
                  make sure it is active.
                </Text>
                <Text style={[styles.guideStep, { color: theme.textMuted }]}>
                  2. Go to Internet → Permit Access →{' '}
                  <Text style={{ fontWeight: '700' }}>FRITZ!Box Services</Text>: enable{' '}
                  <Text style={{ fontWeight: '700' }}>
                    Internet access via HTTPS
                  </Text>{' '}
                  and{' '}
                  <Text style={{ fontWeight: '700' }}>
                    Certificate from letsencrypt.org
                  </Text>
                  , then copy the Internet Address (https://….myfritz.net:port).
                </Text>
                <Text style={[styles.guideStep, { color: theme.textMuted }]}>
                  3. Go to System → FRITZ!Box Users → edit your user → check{' '}
                  <Text style={{ fontWeight: '700' }}>
                    Access from the internet allowed
                  </Text>{' '}
                  and <Text style={{ fontWeight: '700' }}>Smart Home</Text>.
                </Text>
                <Text style={[styles.guideNote, { color: theme.textSubtle }]}>
                  Alternative: enable FRITZ!Box WireGuard VPN on your phone — then your
                  local address works from anywhere without exposing HTTPS.
                </Text>
              </View>
            </ScrollView>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </Modal>

      {/* Import Modal */}
      <Modal
        visible={importModalVisible}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setImportModalVisible(false)}
      >
        <SafeAreaView style={[styles.modalSafe, { backgroundColor: theme.bg }]}>
          <View style={[styles.modalHeader, { borderBottomColor: theme.border }]}>
            <Pressable onPress={() => setImportModalVisible(false)}>
              <Text style={{ color: theme.textMuted, fontWeight: '600', fontSize: 15 }}>
                Cancel
              </Text>
            </Pressable>
            <Text style={{ color: theme.text, fontWeight: '800', fontSize: 16 }}>
              Import Config JSON
            </Text>
            <Pressable onPress={handleImport}>
              <Text style={{ color: theme.accent, fontWeight: '800', fontSize: 15 }}>
                Import
              </Text>
            </Pressable>
          </View>
          <View style={{ padding: 16, flex: 1 }}>
            <TextInput
              value={importText}
              onChangeText={setImportText}
              multiline
              placeholder="Paste exported JSON here…"
              placeholderTextColor={theme.textSubtle}
              style={[
                styles.jsonInput,
                {
                  color: theme.text,
                  backgroundColor: theme.card,
                  borderColor: theme.border,
                },
              ]}
            />
          </View>
        </SafeAreaView>
      </Modal>
    </ScrollView>
  );
}

function InfoRow({
  label,
  value,
  theme,
}: {
  label: string;
  value: string;
  theme: ReturnType<typeof useAppTheme>;
}) {
  return (
    <View style={[styles.infoRow, { borderBottomColor: theme.border }]}>
      <Text style={[styles.infoLabel, { color: theme.textSubtle }]}>{label}</Text>
      <Text style={[styles.infoVal, { color: theme.text }]} numberOfLines={1}>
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
  card: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 16,
    marginBottom: 14,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '800',
    marginBottom: 6,
  },
  cardSub: {
    fontSize: 12.5,
    lineHeight: 17,
    marginBottom: 12,
  },
  inlineEditBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 9,
  },
  inlineEditText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 9,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 12,
  },
  infoLabel: {
    fontSize: 13,
  },
  infoVal: {
    fontSize: 13,
    fontWeight: '600',
    flexShrink: 1,
    textAlign: 'right',
  },
  remoteCallout: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    padding: 12,
    borderRadius: 13,
    borderWidth: 1,
    marginTop: 12,
  },
  remoteCalloutTitle: {
    fontSize: 13,
    fontWeight: '800',
  },
  remoteCalloutText: {
    fontSize: 12,
    lineHeight: 16.5,
    marginTop: 2,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
  },
  switchLabel: {
    fontSize: 14,
    fontWeight: '600',
  },
  switchSub: {
    fontSize: 12,
    marginTop: 2,
  },
  diagBox: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 10,
    gap: 6,
    marginTop: 4,
  },
  diagCheckRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 7,
  },
  diagCheckText: {
    fontSize: 12,
    fontWeight: '600',
    flex: 1,
    lineHeight: 16,
  },
  btnRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 12,
  },
  actionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 11,
    borderRadius: 12,
  },
  actionBtnText: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  boostChipRow: {
    flexDirection: 'row',
    gap: 8,
  },
  boostChip: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  boostChipText: {
    fontSize: 13,
    fontWeight: '700',
  },
  roomBlock: {
    paddingVertical: 10,
  },
  roomLimitRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  roomLimitName: {
    fontSize: 14.5,
    fontWeight: '700',
  },
  boundsTapRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 2,
  },
  roomLimitBounds: {
    fontSize: 12,
    fontWeight: '600',
  },
  comfortStep: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  miniBtn: {
    width: 30,
    height: 30,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  comfortVal: {
    fontSize: 14.5,
    fontWeight: '800',
    minWidth: 44,
    textAlign: 'center',
  },
  boundsEditor: {
    marginTop: 10,
    padding: 11,
    borderRadius: 12,
    gap: 8,
  },
  boundControlRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  boundLabel: {
    fontSize: 13,
    fontWeight: '700',
  },
  resetBoundsBtn: {
    marginTop: 4,
    paddingVertical: 8,
    borderRadius: 9,
    alignItems: 'center',
  },
  resetBoundsText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  resetLink: {
    alignItems: 'center',
    marginTop: 14,
  },
  resetLinkText: {
    fontSize: 12.5,
    fontWeight: '600',
    textDecorationLine: 'underline',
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
  modalBody: {
    padding: 18,
    paddingBottom: 40,
  },
  fieldHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
    gap: 8,
  },
  fieldLabel: {
    fontSize: 12.5,
    fontWeight: '700',
    marginBottom: 6,
  },
  detectBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
    marginBottom: 4,
  },
  detectBtnText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  textInput: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingVertical: 11,
    fontSize: 15,
  },
  passwordWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    position: 'relative',
  },
  eyeBtn: {
    position: 'absolute',
    right: 12,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 11,
    borderRadius: 12,
    marginTop: 14,
  },
  errorText: {
    fontSize: 12.5,
    fontWeight: '600',
    flex: 1,
    lineHeight: 17,
  },
  guideCard: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
    marginTop: 18,
    gap: 8,
  },
  guideTitle: {
    fontSize: 13.5,
    fontWeight: '800',
  },
  guideStep: {
    fontSize: 12.5,
    lineHeight: 18,
  },
  guideNote: {
    fontSize: 12,
    lineHeight: 17,
    marginTop: 2,
  },
  jsonInput: {
    flex: 1,
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    fontSize: 13,
    textAlignVertical: 'top',
  },
});
