import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import {
  DEFAULT_LOCAL_URL,
  DEFAULT_REMOTE_URL,
  normalizeBaseUrl,
  type FritzConnectionConfig,
} from '@/src/fritz';

const CREDENTIALS_KEY = 'fritz_heating_connection_v1';

export const DEFAULT_CONNECTION_CONFIG: FritzConnectionConfig = {
  mode: 'live',
  localUrl: DEFAULT_LOCAL_URL,
  remoteUrl: DEFAULT_REMOTE_URL,
  preferRemote: false,
  username: '',
  password: '',
};

async function getRawItem(key: string): Promise<string | null> {
  if (Platform.OS === 'web') {
    try {
      return typeof window !== 'undefined' ? window.localStorage.getItem(key) : null;
    } catch {
      return null;
    }
  }
  return SecureStore.getItemAsync(key);
}

async function setRawItem(key: string, value: string): Promise<void> {
  if (Platform.OS === 'web') {
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(key, value);
      }
    } catch {
      // Ignore web storage errors
    }
    return;
  }
  await SecureStore.setItemAsync(key, value, {
    keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK,
  });
}

async function deleteRawItem(key: string): Promise<void> {
  if (Platform.OS === 'web') {
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.removeItem(key);
      }
    } catch {
      // Ignore
    }
    return;
  }
  await SecureStore.deleteItemAsync(key);
}

export async function loadConnectionConfig(): Promise<FritzConnectionConfig | null> {
  const raw = await getRawItem(CREDENTIALS_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<FritzConnectionConfig>;
    return {
      mode: parsed.mode === 'mock' ? 'mock' : 'live',
      localUrl: normalizeBaseUrl(parsed.localUrl ?? DEFAULT_LOCAL_URL, 'http'),
      remoteUrl: normalizeBaseUrl(parsed.remoteUrl ?? DEFAULT_REMOTE_URL, 'https'),
      preferRemote: Boolean(parsed.preferRemote),
      username: parsed.username ?? '',
      password: parsed.password ?? '',
    };
  } catch {
    return null;
  }
}

export async function saveConnectionConfig(config: FritzConnectionConfig): Promise<void> {
  const normalized: FritzConnectionConfig = {
    ...config,
    localUrl: normalizeBaseUrl(config.localUrl, 'http'),
    remoteUrl: normalizeBaseUrl(config.remoteUrl, 'https'),
  };
  await setRawItem(CREDENTIALS_KEY, JSON.stringify(normalized));
}

export async function clearConnectionConfig(): Promise<void> {
  await deleteRawItem(CREDENTIALS_KEY);
}
