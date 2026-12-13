"use client";

/**
 * Pemutar audio halaman suara (`/display/suara`): satu AudioContext, chime pembuka, dan pemutaran tiap bagian suara berita.
 * Browser mengunci audio sampai ada klik pengguna, jadi `unlock()` dipanggil dari tombol "Aktifkan suara".
 */

export type TtsFetchCode = "tts_off" | "tts_failed" | "forbidden" | "not_found" | "network";

export class TtsFetchError extends Error {
  constructor(
    readonly code: TtsFetchCode,
    readonly status: number,
  ) {
    super(`suara berita: ${code} (${status})`);
    this.name = "TtsFetchError";
  }
}

export type PartResult = { audio: ArrayBuffer; parts: number };

/** Ambil satu bagian suara berita dari server (`app/api/tts/news/[id]/route.ts`). */
export async function fetchSpeechPart(newsId: string, part: number): Promise<PartResult> {
  let res: Response;
  try {
    res = await fetch(`/api/tts/news/${encodeURIComponent(newsId)}?part=${part}`, { cache: "no-store" });
  } catch {
    throw new TtsFetchError("network", 0);
  }
  if (!res.ok || !(res.headers.get("content-type") ?? "").startsWith("audio/")) {
    let code: TtsFetchCode =
      res.status === 404 ? "not_found" : res.status === 403 ? "forbidden" : "tts_failed";
    try {
      const body = (await res.json()) as { code?: string };
      if (body.code === "tts_off" || body.code === "tts_failed") code = body.code;
    } catch {
      // bukan JSON (mis. dialihkan ke halaman login)
      if (res.redirected || res.status === 401) code = "forbidden";
    }
    throw new TtsFetchError(code, res.status);
  }
  return { audio: await res.arrayBuffer(), parts: Number(res.headers.get("x-tts-parts")) || 1 };
}

export class VoicePlayer {
  private ctx: AudioContext | null = null;
  private current: AudioBufferSourceNode | null = null;
  private listeners = new Set<() => void>();
  private _running = false;

  get supported(): boolean {
    return typeof window !== "undefined" && typeof window.AudioContext !== "undefined";
  }

  get running(): boolean {
    return this._running;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private setRunning(value: boolean) {
    if (this._running === value) return;
    this._running = value;
    this.listeners.forEach((l) => l());
  }

  /** Buka audio (harus dari klik pengguna). true bila sudah berjalan. */
  async unlock(): Promise<boolean> {
    if (!this.supported) return false;
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.ctx.onstatechange = () => this.setRunning(this.ctx?.state === "running");
    }
    try {
      await this.ctx.resume();
    } catch {
      // tetap terkunci
    }
    this.setRunning(this.ctx.state === "running");
    return this._running;
  }

  /** Dua nada naik pendek sebagai penanda berita baru. */
  async chime(): Promise<void> {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== "running") return;
    const start = ctx.currentTime + 0.02;
    [660, 880].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const t = start + i * 0.28;
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.35, t + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.55);
    });
    await new Promise((resolve) => setTimeout(resolve, 800));
  }

  async decode(data: ArrayBuffer): Promise<AudioBuffer> {
    if (!this.ctx) throw new Error("audio belum dibuka");
    return this.ctx.decodeAudioData(data);
  }

  /** Putar sampai selesai (atau `stop()`). */
  play(buffer: AudioBuffer): Promise<void> {
    const ctx = this.ctx;
    if (!ctx) return Promise.reject(new Error("audio belum dibuka"));
    return new Promise((resolve) => {
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(ctx.destination);
      src.onended = () => {
        if (this.current === src) this.current = null;
        resolve();
      };
      this.current = src;
      src.start();
    });
  }

  stop() {
    try {
      this.current?.stop();
    } catch {
      // sudah berhenti
    }
    this.current = null;
  }
}
