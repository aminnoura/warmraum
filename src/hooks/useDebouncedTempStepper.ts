import * as Haptics from 'expo-haptics';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { roundHalfDegree } from '@/src/fritz';

export interface UseDebouncedTempStepperOptions {
  /** Current synced temperature from FRITZ!Box / pending state */
  syncedTemp: number;
  minC: number;
  maxC: number;
  /** Delay after last tap/release before firing onCommit (ms) */
  debounceMs?: number;
  onCommit: (nextTempC: number) => void;
}

export interface DebouncedTempStepperResult {
  /** Value to display in UI (updates immediately on every tap) */
  displayTemp: number;
  /** True while user has tapped and commit debounce is pending */
  isPendingCommit: boolean;
  /** Step immediately by +0.5 or -0.5 and reset debounce timer */
  stepBy: (delta: number) => void;
  /** Start continuous stepping while button is held (wire to onLongPress) */
  startRepeat: (delta: number) => void;
  /** Stop continuous stepping when finger lifts (wire to onPressOut) */
  stopRepeat: () => void;
  /** Immediately send pending temperature without waiting for debounce */
  commitNow: () => void;
}

function lightTapHaptic() {
  if (Platform.OS === 'web') return;
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
}

/**
 * Allows rapid multi-tap and press-and-hold temperature adjustments without blocking
 * on FRITZ!Box AHA network round-trips. Commits once after the user pauses tapping.
 */
export function useDebouncedTempStepper({
  syncedTemp,
  minC,
  maxC,
  debounceMs = 750,
  onCommit,
}: UseDebouncedTempStepperOptions): DebouncedTempStepperResult {
  const [draft, setDraft] = useState<{ baseSynced: number; value: number } | null>(null);
  const [isPendingCommit, setIsPendingCommit] = useState(false);

  const activeDraftValue =
    draft &&
    (isPendingCommit || Math.abs(syncedTemp - draft.baseSynced) < 0.05)
      ? draft.value
      : null;

  const displayTemp = activeDraftValue ?? syncedTemp;

  // Refs keep rapid taps & hold intervals synchronous without stale closures
  const latestDisplayRef = useRef<number>(displayTemp);
  const latestSyncedRef = useRef<number>(syncedTemp);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fallbackClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const repeatIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const onCommitRef = useRef(onCommit);

  useEffect(() => {
    latestDisplayRef.current = displayTemp;
    latestSyncedRef.current = syncedTemp;
    onCommitRef.current = onCommit;
  });

  const stopRepeat = useCallback(() => {
    if (repeatIntervalRef.current) {
      clearInterval(repeatIntervalRef.current);
      repeatIntervalRef.current = null;
    }
  }, []);

  const clearTimers = useCallback(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    if (fallbackClearTimerRef.current) {
      clearTimeout(fallbackClearTimerRef.current);
      fallbackClearTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      stopRepeat();
      clearTimers();
    };
  }, [stopRepeat, clearTimers]);

  const executeCommit = useCallback(
    (valueToCommit: number) => {
      clearTimers();
      setIsPendingCommit(false);
      onCommitRef.current(valueToCommit);
      // Safety net: clear optimistic draft after 6s if command fails and syncedTemp never moves
      fallbackClearTimerRef.current = setTimeout(() => {
        fallbackClearTimerRef.current = null;
        setDraft(null);
      }, 6000);
    },
    [clearTimers]
  );

  const scheduleCommit = useCallback(
    (value: number) => {
      clearTimers();
      setIsPendingCommit(true);
      debounceTimerRef.current = setTimeout(() => {
        debounceTimerRef.current = null;
        executeCommit(value);
      }, debounceMs);
    },
    [clearTimers, debounceMs, executeCommit]
  );

  const stepBy = useCallback(
    (delta: number) => {
      const base = latestDisplayRef.current;
      const clamped = Math.min(maxC, Math.max(minC, roundHalfDegree(base + delta)));
      latestDisplayRef.current = clamped;
      setDraft((prev) => ({
        baseSynced: prev ? prev.baseSynced : latestSyncedRef.current,
        value: clamped,
      }));
      lightTapHaptic();
      scheduleCommit(clamped);
    },
    [minC, maxC, scheduleCommit]
  );

  const startRepeat = useCallback(
    (delta: number) => {
      stopRepeat();
      stepBy(delta);
      repeatIntervalRef.current = setInterval(() => {
        const next = Math.min(
          maxC,
          Math.max(minC, roundHalfDegree(latestDisplayRef.current + delta))
        );
        if (Math.abs(next - latestDisplayRef.current) < 0.001) {
          stopRepeat();
          return;
        }
        stepBy(delta);
      }, 130);
    },
    [maxC, minC, stepBy, stopRepeat]
  );

  const commitNow = useCallback(() => {
    if (!isPendingCommit) return;
    stopRepeat();
    executeCommit(latestDisplayRef.current);
  }, [isPendingCommit, stopRepeat, executeCommit]);

  return {
    displayTemp,
    isPendingCommit,
    stepBy,
    startRepeat,
    stopRepeat,
    commitNow,
  };
}
