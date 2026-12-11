/**
 * Dering alarm di halaman (Web Audio; tanpa berkas suara). Browser hanya mengizinkan bunyi sesudah ada sentuhan pengguna, jadi `unlockAudio` dipanggil dari
 * sentuhan pertama di halaman (guard menekan Mulai sebelum waktu habis). Satu AudioContext dipakai bersama; dering = dua nada bergantian + getar,
 * diulang tiap `RING_PERIOD_MS` sampai `stopRing`.
 */
import { RING_MAX_MS, RING_PERIOD_MS } from "@/lib/rally/alarm";

let ctx: AudioContext | null = null;
let ringTimer: ReturnType<typeof setInterval> | null = null;
let ringStop: ReturnType<typeof setTimeout> | null = null;

function audio(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!ctx) {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    ctx = new Ctor();
  }
  return ctx;
}

/** Buka (resume) audio; aman dipanggil berulang dari penangan sentuhan. */
export function unlockAudio(): void {
  const c = audio();
  if (c && c.state === "suspended") void c.resume();
}

function tone(freq: number, startOffset: number, durationMs: number, volume = 0.5): void {
  const c = audio();
  if (!c || c.state !== "running") return;
  const t0 = c.currentTime + startOffset;
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = "square";
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(volume, t0 + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + durationMs / 1000);
  osc.connect(gain).connect(c.destination);
  osc.start(t0);
  osc.stop(t0 + durationMs / 1000 + 0.05);
}

function vibrate(pattern: number | number[]): void {
  if (typeof navigator !== "undefined" && "vibrate" in navigator) navigator.vibrate(pattern);
}

/** Bunyi pendek tunggal (peringatan awal). */
export function beepOnce(): void {
  tone(740, 0, 220, 0.4);
  vibrate(200);
}

export function isRinging(): boolean {
  return ringTimer !== null;
}

/** Mulai berdering sampai `stopRing` atau `RING_MAX_MS`. */
export function startRing(onAutoStop?: () => void): void {
  if (ringTimer) return;
  const once = () => {
    tone(880, 0, 260);
    tone(660, 0.32, 260);
    tone(880, 0.64, 260);
    vibrate([300, 150, 300, 150, 300]);
  };
  once();
  ringTimer = setInterval(once, RING_PERIOD_MS);
  ringStop = setTimeout(() => {
    stopRing();
    onAutoStop?.();
  }, RING_MAX_MS);
}

export function stopRing(): void {
  if (ringTimer) clearInterval(ringTimer);
  if (ringStop) clearTimeout(ringStop);
  ringTimer = null;
  ringStop = null;
  vibrate(0);
}
