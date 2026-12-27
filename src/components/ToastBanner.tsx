import { Ionicons } from '@expo/vector-icons';
import { useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useConfigStore } from '@/src/store/configStore';
import { useAppTheme } from '@/src/theme/theme';

export function ToastBanner() {
  const toast = useConfigStore((s) => s.toast);
  const clearToast = useConfigStore((s) => s.clearToast);
  const theme = useAppTheme();
  const insets = useSafeAreaInsets();

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => {
      clearToast();
    }, 4500);
    return () => clearTimeout(timer);
  }, [toast, clearToast]);

  if (!toast) return null;

  const bg =
    toast.tone === 'error'
      ? theme.danger
      : toast.tone === 'warn'
        ? theme.warn
        : toast.tone === 'success'
          ? theme.eco
          : theme.isDark
            ? '#272E3B'
            : '#111827';

  const icon: keyof typeof Ionicons.glyphMap =
    toast.tone === 'error'
      ? 'alert-circle'
      : toast.tone === 'warn'
        ? 'warning'
        : toast.tone === 'success'
          ? 'checkmark-circle'
          : 'information-circle';

  return (
    <View pointerEvents="box-none" style={[styles.wrap, { top: insets.top + 8 }]}>
      <Pressable onPress={clearToast} style={[styles.pill, { backgroundColor: bg }]}>
        <Ionicons name={icon} size={18} color="#FFFFFF" style={{ marginRight: 8 }} />
        <Text style={styles.text} numberOfLines={3}>
          {toast.text}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 16,
    right: 16,
    zIndex: 1000,
    alignItems: 'center',
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 14,
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
    maxWidth: 500,
  },
  text: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
    flexShrink: 1,
    lineHeight: 18,
  },
});
