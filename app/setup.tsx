import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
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
  DEFAULT_LOCAL_URL,
  DEFAULT_REMOTE_URL,
  discoverMyFritzUrl,
  FritzAhaClient,
  normalizeBaseUrl,
  type FritzConnectionConfig,
} from '@/src/fritz';
import { useSessionStore } from '@/src/hooks/useHeating';
import { useConfigStore } from '@/src/store/configStore';
import { useAppTheme } from '@/src/theme/theme';

export default function SetupScreen() {
  const theme = useAppTheme();
  const setConfig = useSessionStore((s) => s.setConfig);
  const showToast = useConfigStore((s) => s.showToast);

  const [localUrl, setLocalUrl] = useState(DEFAULT_LOCAL_URL);
  const [remoteUrl, setRemoteUrl] = useState(DEFAULT_REMOTE_URL);
  const [preferRemote, setPreferRemote] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [detectingRemote, setDetectingRemote] = useState(false);
  const [testing, setTesting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleAutoDetect = async () => {
    setErrorMsg(null);
    setDetectingRemote(true);
    try {
      const res = await discoverMyFritzUrl(localUrl || DEFAULT_LOCAL_URL);
      if (res.ok && res.remoteUrl) {
        setRemoteUrl(res.remoteUrl);
        showToast(`Detected MyFRITZ! URL: ${res.remoteUrl}`, 'success');
      } else {
        setErrorMsg(res.reason || 'Could not auto-detect MyFRITZ! URL.');
      }
    } finally {
      setDetectingRemote(false);
    }
  };

  const handleConnect = async () => {
    setErrorMsg(null);
    if (!username.trim() || !password) {
      setErrorMsg('Enter your FRITZ!Box Smart Home username and password.');
      return;
    }

    const candidate: FritzConnectionConfig = {
      mode: 'live',
      localUrl: normalizeBaseUrl(localUrl, 'http'),
      remoteUrl: normalizeBaseUrl(remoteUrl, 'https'),
      preferRemote: preferRemote && Boolean(remoteUrl.trim()),
      username: username.trim(),
      password,
    };

    setTesting(true);
    try {
      const probe = new FritzAhaClient({ config: candidate });
      const result = await probe.testConnection();
      if (!result.ok) {
        setErrorMsg(result.error || 'Connection test failed.');
        return;
      }
      await setConfig(candidate);
      showToast(
        `Connected (${result.deviceCount ?? 0} thermostats found)`,
        'success'
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unexpected connection error');
    } finally {
      setTesting(false);
    }
  };

  const handleDemoMode = async () => {
    await setConfig({
      mode: 'mock',
      localUrl: DEFAULT_LOCAL_URL,
      remoteUrl: DEFAULT_REMOTE_URL,
      preferRemote: false,
      username: 'demo',
      password: '',
    });
    showToast('Demo Mode active — 5 simulated thermostats', 'info');
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.bg }]}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.hero}>
            <View style={[styles.logoCircle, { backgroundColor: theme.accentSoft }]}>
              <Ionicons name="flame" size={34} color={theme.accent} />
            </View>
            <Text style={[styles.title, { color: theme.text }]}>Warmraum</Text>
            <Text style={[styles.subtitle, { color: theme.textMuted }]}>
              Direct control for the smart thermostats on your FRITZ!Box — warm rooms
              together with custom groups and scenes.
            </Text>
          </View>

          <View
            style={[
              styles.card,
              { backgroundColor: theme.card, borderColor: theme.border },
            ]}
          >
            <Text style={[styles.sectionTitle, { color: theme.text }]}>
              Connect to FRITZ!Box
            </Text>

            <Text style={[styles.label, { color: theme.textMuted }]}>
              Smart Home Username
            </Text>
            <TextInput
              value={username}
              onChangeText={setUsername}
              placeholder="e.g. heating-app"
              placeholderTextColor={theme.textSubtle}
              autoCapitalize="none"
              autoCorrect={false}
              style={[
                styles.input,
                {
                  color: theme.text,
                  backgroundColor: theme.pillBg,
                  borderColor: theme.border,
                },
              ]}
            />

            <Text style={[styles.label, { color: theme.textMuted }]}>Password</Text>
            <View style={styles.passwordWrap}>
              <TextInput
                value={password}
                onChangeText={setPassword}
                placeholder="FRITZ!Box user password"
                placeholderTextColor={theme.textSubtle}
                secureTextEntry={!showPassword}
                autoCapitalize="none"
                autoCorrect={false}
                style={[
                  styles.input,
                  {
                    flex: 1,
                    color: theme.text,
                    backgroundColor: theme.pillBg,
                    borderColor: theme.border,
                  },
                ]}
              />
              <Pressable
                onPress={() => setShowPassword((v) => !v)}
                style={styles.eyeBtn}
                hitSlop={8}
              >
                <Ionicons
                  name={showPassword ? 'eye-off-outline' : 'eye-outline'}
                  size={20}
                  color={theme.textMuted}
                />
              </Pressable>
            </View>

            <Text style={[styles.label, { color: theme.textMuted }]}>
              Local Address (Home Wi-Fi / WireGuard)
            </Text>
            <TextInput
              value={localUrl}
              onChangeText={setLocalUrl}
              placeholder="http://fritz.box"
              placeholderTextColor={theme.textSubtle}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              style={[
                styles.input,
                {
                  color: theme.text,
                  backgroundColor: theme.pillBg,
                  borderColor: theme.border,
                },
              ]}
            />

            <View style={styles.remoteHeaderRow}>
              <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                Remote MyFRITZ! HTTPS Address
              </Text>
              <Pressable
                disabled={detectingRemote}
                onPress={() => void handleAutoDetect()}
                style={[styles.detectBtn, { backgroundColor: theme.coolSoft }]}
              >
                {detectingRemote ? (
                  <ActivityIndicator size="small" color={theme.cool} />
                ) : (
                  <>
                    <Ionicons name="wifi" size={12} color={theme.cool} />
                    <Text style={[styles.detectText, { color: theme.cool }]}>
                      Auto-Detect
                    </Text>
                  </>
                )}
              </Pressable>
            </View>
            <TextInput
              value={remoteUrl}
              onChangeText={setRemoteUrl}
              placeholder="https://....myfritz.net:49716 (for outside Wi-Fi)"
              placeholderTextColor={theme.textSubtle}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              style={[
                styles.input,
                {
                  color: theme.text,
                  backgroundColor: theme.pillBg,
                  borderColor: theme.border,
                },
              ]}
            />
            <Text style={[styles.remoteTip, { color: theme.textSubtle }]}>
              Find this in fritz.box → Internet → Permit Access → FRITZ!Box Services
              (enable HTTPS + Let&apos;s Encrypt, and allow internet access on your user).
            </Text>

            <View style={styles.switchRow}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.switchTitle, { color: theme.text }]}>
                  Prefer MyFRITZ! HTTPS
                </Text>
                <Text style={[styles.switchSub, { color: theme.textSubtle }]}>
                  Uses encrypted Let&apos;s Encrypt URL first (recommended outside home Wi-Fi)
                </Text>
              </View>
              <Switch
                value={preferRemote}
                onValueChange={setPreferRemote}
                trackColor={{ true: theme.accent }}
              />
            </View>

            {errorMsg && (
              <View style={[styles.errorBox, { backgroundColor: theme.dangerSoft }]}>
                <Ionicons name="alert-circle" size={16} color={theme.danger} />
                <Text style={[styles.errorText, { color: theme.danger }]}>{errorMsg}</Text>
              </View>
            )}

            <Pressable
              disabled={testing}
              onPress={handleConnect}
              style={({ pressed }) => [
                styles.primaryBtn,
                {
                  backgroundColor: theme.accent,
                  opacity: testing || pressed ? 0.8 : 1,
                },
              ]}
            >
              {testing ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <>
                  <Ionicons name="link" size={18} color="#FFFFFF" />
                  <Text style={styles.primaryBtnText}>Test &amp; Connect</Text>
                </>
              )}
            </Pressable>

            <Text style={[styles.hint, { color: theme.textSubtle }]}>
              Stored encrypted in device Keychain / Keystore. Tip: create a dedicated
              Smart Home user in FRITZ!Box → System → FRITZ!Box Users.
            </Text>
          </View>

          <Pressable
            onPress={handleDemoMode}
            style={({ pressed }) => [
              styles.demoBtn,
              {
                backgroundColor: theme.card,
                borderColor: theme.border,
                opacity: pressed ? 0.78 : 1,
              },
            ]}
          >
            <Ionicons name="flask-outline" size={18} color={theme.cool} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.demoTitle, { color: theme.text }]}>
                Try Demo Mode First
              </Text>
              <Text style={[styles.demoSub, { color: theme.textSubtle }]}>
                Simulates 5 thermostats, no FRITZ!Box needed
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={theme.textSubtle} />
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
  },
  scroll: {
    padding: 20,
    paddingBottom: 40,
  },
  hero: {
    alignItems: 'center',
    marginTop: 8,
    marginBottom: 20,
  },
  logoCircle: {
    width: 68,
    height: 68,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  title: {
    fontSize: 26,
    fontWeight: '800',
    letterSpacing: -0.5,
  },
  subtitle: {
    fontSize: 14,
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 20,
    maxWidth: 320,
  },
  card: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 18,
    marginBottom: 14,
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: '700',
    marginBottom: 12,
  },
  label: {
    fontSize: 12.5,
    fontWeight: '600',
    marginBottom: 6,
    marginTop: 10,
  },
  remoteHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 10,
    marginBottom: 6,
    gap: 8,
  },
  detectBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
  },
  detectText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  remoteTip: {
    fontSize: 11.5,
    lineHeight: 16,
    marginTop: 5,
  },
  input: {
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
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 16,
    marginBottom: 12,
  },
  switchTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  switchSub: {
    fontSize: 12,
    marginTop: 2,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 11,
    borderRadius: 12,
    marginBottom: 12,
  },
  errorText: {
    fontSize: 13,
    fontWeight: '600',
    flex: 1,
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    borderRadius: 14,
    marginTop: 4,
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
  hint: {
    fontSize: 12,
    lineHeight: 17,
    marginTop: 12,
    textAlign: 'center',
  },
  demoBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 15,
    borderRadius: 16,
    borderWidth: 1,
  },
  demoTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  demoSub: {
    fontSize: 12,
    marginTop: 2,
  },
});
