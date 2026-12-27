import { useColorScheme } from 'react-native';

export interface AppTheme {
  isDark: boolean;
  bg: string;
  card: string;
  cardElevated: string;
  border: string;
  text: string;
  textMuted: string;
  textSubtle: string;
  accent: string; // Warm terracotta/orange for active heating
  accentSoft: string;
  boost: string; // Bright flame red-orange
  boostSoft: string;
  cool: string; // Ice blue for window-open / eco
  coolSoft: string;
  eco: string; // Emerald green
  ecoSoft: string;
  warn: string; // Amber warning
  warnSoft: string;
  danger: string; // Critical red
  dangerSoft: string;
  pillBg: string;
}

export const LightTheme: AppTheme = {
  isDark: false,
  bg: '#F4F5F7',
  card: '#FFFFFF',
  cardElevated: '#FFFFFF',
  border: '#E5E7EB',
  text: '#111827',
  textMuted: '#4B5563',
  textSubtle: '#6B7280',
  accent: '#EA580C',
  accentSoft: '#FFF7ED',
  boost: '#DC2626',
  boostSoft: '#FEF2F2',
  cool: '#0284C7',
  coolSoft: '#F0F9FF',
  eco: '#059669',
  ecoSoft: '#ECFDF5',
  warn: '#D97706',
  warnSoft: '#FFFBEB',
  danger: '#DC2626',
  dangerSoft: '#FEF2F2',
  pillBg: '#F3F4F6',
};

export const DarkThemePalette: AppTheme = {
  isDark: true,
  bg: '#0C0E12',
  card: '#161A22',
  cardElevated: '#1E2430',
  border: '#272E3B',
  text: '#F9FAFB',
  textMuted: '#9CA3AF',
  textSubtle: '#6B7280',
  accent: '#FB923C',
  accentSoft: 'rgba(251, 146, 60, 0.14)',
  boost: '#F87171',
  boostSoft: 'rgba(248, 113, 113, 0.15)',
  cool: '#38BDF8',
  coolSoft: 'rgba(56, 189, 248, 0.14)',
  eco: '#34D399',
  ecoSoft: 'rgba(52, 211, 153, 0.14)',
  warn: '#FBBF24',
  warnSoft: 'rgba(251, 191, 36, 0.15)',
  danger: '#F87171',
  dangerSoft: 'rgba(248, 113, 113, 0.15)',
  pillBg: '#1F2633',
};

export function useAppTheme(): AppTheme {
  const scheme = useColorScheme();
  return scheme === 'dark' ? DarkThemePalette : LightTheme;
}

export const GROUP_COLORS = [
  '#EA580C',
  '#0284C7',
  '#7C3AED',
  '#059669',
  '#DB2777',
  '#D97706',
];

export const GROUP_ICONS = [
  'home',
  'flame',
  'bed',
  'water',
  'cafe',
  'sunny',
  'moon',
  'snow',
] as const;
