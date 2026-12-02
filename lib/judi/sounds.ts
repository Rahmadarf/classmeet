/**
 * Suara layar kartu `/display/remember-card`, disintesis dengan Web Audio (tanpa berkas audio, jadi tidak ada yang perlu diunduh atau dicetak):
 *   flip  : "fwip" pendek kartu dibalik (derau disaring + ketukan rendah). Banyak kartu sekaligus (mis. Buka kartu) = rentetan singkat.
 *   check : dua nada naik yang cerah ("ting-ting") saat pasangan benar. Tebakan salah TIDAK bersuara (selain bunyi flip kartunya).
 * Peramban menahan suara sebelum ada interaksi pengguna: `unlock()` dipanggil dari gestur pertama (klik/tekan tombol) di halaman layar.
 * Sebelum terbuka, `flip`/`check` diam saja (tidak melempar). Pabrik AudioContext bisa disuntik untuk tes.
 */
export type SoundState = "unsupported" | "locked" | "ready";

export type JudiSounds = {
  state: () => SoundState;
  /** Coba membuka kunci suara; panggil dari gestur pengguna. Aman dipanggil berulang. */
  unlock: () => void;
  flip: (count?: number) => void;
  check: () => void;
  dispose: () => void;
};

type CtxFactory = () => AudioContext;

const MASTER = 0.9;
/** Batas kartu yang dibunyikan satu per satu; di atasnya jadi satu rentetan. */
export const MAX_SINGLE_FLIPS = 4;
export const FLURRY_FLIPS = 9;

function defaultFactory(): AudioContext {
  const w = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  const Ctor = w.AudioContext ?? w.webkitAudioContext;
  if (!Ctor) throw new Error("AudioContext tidak tersedia");
  return new Ctor();
}

/** Jadwal bunyi flip untuk `count` kartu: detik sejak sekarang dan tinggi nada relatif. Murni, untuk tes. */
export function flipSchedule(count: number): { at: number; pitch: number }[] {
  const n = Math.max(0, Math.floor(count));
  if (n === 0) return [];
  if (n <= MAX_SINGLE_FLIPS)
    return Array.from({ length: n }, (_, i) => ({ at: i * 0.07, pitch: 1 + ((i * 7) % 5) * 0.04 }));
  return Array.from({ length: FLURRY_FLIPS }, (_, i) => ({
    at: i * 0.055,
    pitch: 0.9 + ((i * 7) % 6) * 0.05,
  }));
}

export function createJudiSounds(factory: CtxFactory = defaultFactory): JudiSounds {
  let ctx: AudioContext | null = null;
  let broken = false;
  let noise: AudioBuffer | null = null;

  const ensure = (): AudioContext | null => {
    if (broken) return null;
    if (!ctx) {
      try {
        ctx = factory();
      } catch {
        broken = true;
        return null;
      }
    }
    return ctx;
  };
  const ready = (): AudioContext | null => {
    const c = ensure();
    return c && c.state === "running" ? c : null;
  };

  const noiseBuffer = (c: AudioContext): AudioBuffer => {
    if (noise) return noise;
    const len = Math.floor(c.sampleRate * 0.12);
    const buf = c.createBuffer(1, len, c.sampleRate);
    const data = buf.getChannelData(0);
    // derau putih yang meredup, supaya "fwip" tidak berbunyi seperti desis panjang
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    noise = buf;
    return buf;
  };

  const flipOne = (c: AudioContext, when: number, pitch: number) => {
    const src = c.createBufferSource();
    src.buffer = noiseBuffer(c);
    const band = c.createBiquadFilter();
    band.type = "bandpass";
    band.frequency.setValueAtTime(2600 * pitch, when);
    band.frequency.exponentialRampToValueAtTime(1500 * pitch, when + 0.09);
    band.Q.value = 0.9;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(0.5 * MASTER, when + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, when + 0.1);
    src.connect(band);
    band.connect(g);
    g.connect(c.destination);
    src.start(when);
    src.stop(when + 0.12);
    // ketukan rendah singkat saat kartu mendarat
    const o = c.createOscillator();
    o.type = "sine";
    o.frequency.setValueAtTime(190 * pitch, when + 0.045);
    const og = c.createGain();
    og.gain.setValueAtTime(0.0001, when + 0.045);
    og.gain.exponentialRampToValueAtTime(0.28 * MASTER, when + 0.052);
    og.gain.exponentialRampToValueAtTime(0.0001, when + 0.1);
    o.connect(og);
    og.connect(c.destination);
    o.start(when + 0.045);
    o.stop(when + 0.11);
  };

  const tone = (c: AudioContext, when: number, freq: number, peak: number, dur: number) => {
    // nada dasar + harmonik kedua yang halus: terdengar seperti bel kecil, bukan bip
    for (const [mult, level] of [
      [1, 1],
      [2, 0.28],
    ] as const) {
      const o = c.createOscillator();
      o.type = "sine";
      o.frequency.setValueAtTime(freq * mult, when);
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, when);
      g.gain.exponentialRampToValueAtTime(peak * level * MASTER, when + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
      o.connect(g);
      g.connect(c.destination);
      o.start(when);
      o.stop(when + dur + 0.02);
    }
  };

  return {
    state: () => {
      const c = ensure();
      return !c ? "unsupported" : c.state === "running" ? "ready" : "locked";
    },
    unlock: () => {
      const c = ensure();
      if (c && c.state !== "running") void c.resume().catch(() => undefined);
    },
    flip: (count = 1) => {
      const c = ready();
      if (!c) return;
      const t = c.currentTime + 0.01;
      for (const s of flipSchedule(count)) flipOne(c, t + s.at, s.pitch);
    },
    check: () => {
      const c = ready();
      if (!c) return;
      const t = c.currentTime + 0.01;
      tone(c, t, 880, 0.32, 0.42); // A5
      tone(c, t + 0.12, 1318.5, 0.34, 0.6); // E6, naik: "benar"
    },
    dispose: () => {
      const c = ctx;
      ctx = null;
      noise = null;
      if (c && c.state !== "closed") void c.close().catch(() => undefined);
    },
  };
}
