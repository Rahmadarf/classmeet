/**
 * Sintesis suara berita lewat `edge-tts` (layanan suara Microsoft Edge, tanpa kunci API, tanpa model lokal; docs/27-tts-berita.md).
 * Server hanya memanggil perintah `edge-tts` (paket Python) dan menyimpan hasilnya (MP3) di cache disk per teks, jadi bagian yang sama tidak
 * diminta dua kali dan berita yang sudah pernah dibacakan tetap bisa diputar walau internet putus.
 *
 * Catatan: ini layanan TIDAK RESMI (tidak ada jaminan dari Microsoft; protokolnya pernah berubah dan memutus pustaka lama). Sebab itu mesinnya
 * dipisah dari sisanya (`Runner`) dan hasilnya di-cache: kalau suatu hari berhenti jalan, cukup ganti `edgeRunner` dengan mesin lain.
 */
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export type TtsErrorCode = "tts_off" | "tts_failed";

export class TtsError extends Error {
  constructor(
    readonly code: TtsErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "TtsError";
  }
}

export type TtsConfig = {
  /** Perintah `edge-tts` (path venv atau nama di PATH). */
  bin: string;
  voice: string;
  /** Kecepatan bicara, mis. "+0%", "-10%". */
  rate: string;
  cacheDir: string;
  timeoutMs: number;
};

export const DEFAULT_VOICE = "id-ID-ArdiNeural";
const MIN_AUDIO_BYTES = 200;
/** Permintaan ke layanan yang berjalan bersamaan (sopan terhadap layanan; bagian lain mengantre). */
const MAX_PARALLEL = 2;

export function ttsConfig(env: Record<string, string | undefined> = process.env): TtsConfig {
  const voice = env.TTS_VOICE?.trim();
  const rate = env.TTS_RATE?.trim();
  const timeout = Number(env.TTS_TIMEOUT_MS);
  return {
    bin: env.EDGE_TTS_BIN?.trim() || "edge-tts",
    voice: voice && /^[A-Za-z0-9-]{3,60}$/.test(voice) ? voice : DEFAULT_VOICE,
    rate: rate && /^[+-]\d{1,3}%$/.test(rate) ? rate : "+0%",
    cacheDir: path.resolve(env.TTS_CACHE_DIR?.trim() || ".tts-cache"),
    timeoutMs: Number.isFinite(timeout) && timeout >= 5_000 ? timeout : 40_000,
  };
}

/** Satu kali panggilan ke mesin: teks → byte MP3. Dilempar `TtsError` bila gagal. */
export type Runner = (text: string, cfg: TtsConfig) => Promise<Buffer>;

export const edgeRunner: Runner = async (text, cfg) => {
  const base = path.join(os.tmpdir(), `classmeet-tts-${randomUUID()}`);
  const textFile = `${base}.txt`;
  const mediaFile = `${base}.mp3`;
  try {
    await writeFile(textFile, text, "utf8");
    await new Promise<void>((resolve, reject) => {
      execFile(
        cfg.bin,
        [
          "--voice",
          cfg.voice,
          "--rate",
          cfg.rate,
          "--file",
          textFile,
          "--write-media",
          mediaFile,
          "--no-progress",
        ],
        { timeout: cfg.timeoutMs, maxBuffer: 1 << 20 },
        (err, _stdout, stderr) => {
          if (!err) return resolve();
          const code = (err as NodeJS.ErrnoException).code;
          if (code === "ENOENT")
            return reject(
              new TtsError(
                "tts_off",
                `perintah edge-tts tidak ditemukan (${cfg.bin}); lihat docs/27-tts-berita.md`,
              ),
            );
          reject(
            new TtsError("tts_failed", `edge-tts gagal: ${(stderr || err.message).trim().split("\n").pop()}`),
          );
        },
      );
    });
    return await readFile(mediaFile);
  } finally {
    await Promise.all([rm(textFile, { force: true }), rm(mediaFile, { force: true })]);
  }
};

export const cacheKey = (text: string, cfg: Pick<TtsConfig, "voice" | "rate">) =>
  createHash("sha256").update(`${cfg.voice}|${cfg.rate}|${text}`).digest("hex").slice(0, 40);

const inflight = new Map<string, Promise<Buffer>>();
let active = 0;
const waiting: (() => void)[] = [];

async function withSlot<T>(task: () => Promise<T>): Promise<T> {
  if (active >= MAX_PARALLEL) await new Promise<void>((resolve) => waiting.push(resolve));
  active += 1;
  try {
    return await task();
  } finally {
    active -= 1;
    waiting.shift()?.();
  }
}

/** Teks → MP3, dari cache disk bila sudah ada. Permintaan kembar untuk teks yang sama berbagi satu panggilan. Satu kali ulang bila gagal. */
export function synthesize(text: string, cfg: TtsConfig, run: Runner = edgeRunner): Promise<Buffer> {
  const clean = text.trim();
  if (!clean) return Promise.reject(new TtsError("tts_failed", "teks kosong"));
  const key = cacheKey(clean, cfg);
  const existing = inflight.get(key);
  if (existing) return existing;
  const file = path.join(cfg.cacheDir, `${key}.mp3`);
  const job = (async () => {
    try {
      const hit = await readFile(file);
      if (hit.length >= MIN_AUDIO_BYTES) return hit;
    } catch {
      // belum ada di cache
    }
    const audio = await withSlot(async () => {
      let last: unknown;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const out = await run(clean, cfg);
          if (out.length < MIN_AUDIO_BYTES) throw new TtsError("tts_failed", "audio kosong");
          return out;
        } catch (e) {
          last = e;
          if (e instanceof TtsError && e.code === "tts_off") break;
        }
      }
      throw last instanceof TtsError ? last : new TtsError("tts_failed", String(last));
    });
    try {
      await mkdir(cfg.cacheDir, { recursive: true });
      const tmp = `${file}.${randomUUID()}.tmp`;
      await writeFile(tmp, audio);
      await rename(tmp, file);
    } catch {
      // cache gagal ditulis: audio tetap dikembalikan
    }
    return audio;
  })().finally(() => inflight.delete(key));
  inflight.set(key, job);
  return job;
}
