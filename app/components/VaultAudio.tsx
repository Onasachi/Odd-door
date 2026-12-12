"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react";

type SoundEffect = "menu" | "select" | "seal" | "reveal" | "enter";

type Tone = {
  frequency: number;
  endFrequency?: number;
  duration: number;
  volume: number;
  offset?: number;
  wave?: OscillatorType;
};

const effects: Record<SoundEffect, readonly Tone[]> = {
  menu: [
    { frequency: 215, endFrequency: 95, duration: 0.076, volume: 0.075, wave: "triangle" },
  ],
  select: [
    { frequency: 146, endFrequency: 68, duration: 0.16, volume: 0.18, wave: "triangle" },
    { frequency: 690, endFrequency: 380, duration: 0.065, volume: 0.045, offset: 0.022 },
  ],
  seal: [
    { frequency: 94, endFrequency: 46, duration: 0.24, volume: 0.21, wave: "triangle" },
    { frequency: 282, endFrequency: 145, duration: 0.15, volume: 0.085, offset: 0.075, wave: "triangle" },
    { frequency: 570, endFrequency: 490, duration: 0.12, volume: 0.055, offset: 0.09 },
  ],
  reveal: [
    { frequency: 110, endFrequency: 82, duration: 0.48, volume: 0.16, wave: "triangle" },
    { frequency: 440, duration: 0.47, volume: 0.095, offset: 0.065 },
    { frequency: 660, duration: 0.44, volume: 0.055, offset: 0.12 },
    { frequency: 880, duration: 0.34, volume: 0.038, offset: 0.19 },
  ],
  enter: [
    { frequency: 72, endFrequency: 54, duration: 0.34, volume: 0.17, wave: "triangle" },
    { frequency: 144, endFrequency: 78, duration: 0.3, volume: 0.065, offset: 0.04 },
  ],
};

const preferenceKey = "odd-door:sound-effects";
const preferenceEvent = "odd-door:sound-effects-changed";
let preferenceFallback: boolean | undefined;

function readPreference() {
  if (preferenceFallback !== undefined) return preferenceFallback;
  try {
    return window.localStorage.getItem(preferenceKey) === "on";
  } catch {
    return false;
  }
}

function writePreference(enabled: boolean) {
  try {
    window.localStorage.setItem(preferenceKey, enabled ? "on" : "off");
    preferenceFallback = undefined;
  } catch {
    preferenceFallback = enabled;
  }
  window.dispatchEvent(new Event(preferenceEvent));
}

function subscribePreference(change: () => void) {
  function syncStorage(event: StorageEvent) {
    if (event.key === preferenceKey || event.key === null) change();
  }
  window.addEventListener(preferenceEvent, change);
  window.addEventListener("storage", syncStorage);
  return () => {
    window.removeEventListener(preferenceEvent, change);
    window.removeEventListener("storage", syncStorage);
  };
}

function playTone(context: AudioContext, output: GainNode, start: number, tone: Tone) {
  const onset = start + (tone.offset ?? 0);
  const end = onset + tone.duration;
  const oscillator = context.createOscillator();
  const envelope = context.createGain();

  oscillator.type = tone.wave ?? "sine";
  oscillator.frequency.setValueAtTime(tone.frequency, onset);
  if (tone.endFrequency) oscillator.frequency.exponentialRampToValueAtTime(tone.endFrequency, end);
  envelope.gain.setValueAtTime(0.0001, onset);
  envelope.gain.exponentialRampToValueAtTime(tone.volume, onset + 0.012);
  envelope.gain.exponentialRampToValueAtTime(0.0001, end);
  oscillator.connect(envelope);
  envelope.connect(output);

  oscillator.onended = () => {
    oscillator.disconnect();
    envelope.disconnect();
  };
  oscillator.start(onset);
  oscillator.stop(end + 0.015);
}

type SoundOutput = { context: AudioContext; volume: GainNode; lastEffectAt: number };
type VaultAudio = {
  enabled: boolean;
  available: boolean;
  toggle: () => void;
  play: (effect: SoundEffect) => void;
};

const disabledAudio: VaultAudio = { enabled: false, available: false, toggle: () => {}, play: () => {} };
const AudioSettings = createContext<VaultAudio>(disabledAudio);
const unavailableOnServer = () => false;
const hasAudio = () => typeof window.AudioContext === "function";
const subscribeAvailability = () => () => {};

export function VaultAudioProvider({ children }: { children: ReactNode }) {
  const available = useSyncExternalStore(subscribeAvailability, hasAudio, unavailableOnServer);
  const enabled = useSyncExternalStore(subscribePreference, readPreference, unavailableOnServer) && available;
  const outputRef = useRef<SoundOutput | null>(null);

  const closeOutput = useCallback(() => {
    const output = outputRef.current;
    if (!output) return;

    outputRef.current = null;
    output.volume.disconnect();
    void output.context.close().catch(() => {});
  }, []);

  const play = useCallback((effect: SoundEffect) => {
    if (!hasAudio() || !readPreference()) return;

    if (!outputRef.current) {
      // A remembered preference does not bypass the browser's gesture requirement.
      if (navigator.userActivation?.isActive === false) return;
      try {
        const context = new AudioContext();
        const volume = context.createGain();
        volume.gain.value = 0.55;
        volume.connect(context.destination);
        outputRef.current = { context, volume, lastEffectAt: -1 };
      } catch {
        return;
      }
    }

    const output = outputRef.current;
    const { context, volume } = output;
    function schedule() {
      if (outputRef.current !== output || context.state !== "running" || !readPreference()) return;
      const now = context.currentTime;
      if ((effect === "menu" || effect === "select") && now - output.lastEffectAt < 0.055) return;

      output.lastEffectAt = now;
      for (const tone of effects[effect]) playTone(context, volume, now + 0.008, tone);
    }

    if (context.state === "running") schedule();
    else if (navigator.userActivation?.isActive !== false) void context.resume().then(schedule).catch(() => {});
  }, []);

  const toggle = useCallback(() => {
    if (!hasAudio()) return;
    const next = !readPreference();
    writePreference(next);
    if (next) play("menu");
    else closeOutput();
  }, [closeOutput, play]);

  useEffect(() => {
    if (!enabled) closeOutput();
  }, [closeOutput, enabled]);
  useEffect(() => closeOutput, [closeOutput]);

  const settings = useMemo(() => ({ enabled, available, toggle, play }), [enabled, available, toggle, play]);
  return <AudioSettings.Provider value={settings}>{children}</AudioSettings.Provider>;
}

export function useVaultAudio() {
  return useContext(AudioSettings);
}
