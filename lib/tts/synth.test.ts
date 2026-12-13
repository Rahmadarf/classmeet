import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cacheKey,
  DEFAULT_VOICE,
  synthesize,
  TtsError,
  ttsConfig,
  type Runner,
  type TtsConfig,
} from "./synth";

const audio = (n = 1000) => Buffer.alloc(n, 1);

describe("ttsConfig", () => {
  it("bawaan: suara Indonesia laki-laki, kecepatan normal", () => {
    const c = ttsConfig({});
    expect(c.voice).toBe(DEFAULT_VOICE);
    expect(c.voice).toBe("id-ID-ArdiNeural");
    expect(c.rate).toBe("+0%");
    expect(c.bin).toBe("edge-tts");
  });
  it("membaca env dan menolak nilai aneh", () => {
    expect(
      ttsConfig({ TTS_VOICE: "id-ID-GadisNeural", TTS_RATE: "-10%", EDGE_TTS_BIN: "/opt/e/bin/edge-tts" }),
    ).toMatchObject({
      voice: "id-ID-GadisNeural",
      rate: "-10%",
      bin: "/opt/e/bin/edge-tts",
    });
    expect(ttsConfig({ TTS_VOICE: "x; rm -rf /", TTS_RATE: "cepat" })).toMatchObject({
      voice: DEFAULT_VOICE,
      rate: "+0%",
    });
  });
  it("batas waktu minimal 5 dtk", () => {
    expect(ttsConfig({ TTS_TIMEOUT_MS: "100" }).timeoutMs).toBe(40_000);
    expect(ttsConfig({ TTS_TIMEOUT_MS: "9000" }).timeoutMs).toBe(9_000);
  });
});

describe("synthesize", () => {
  let dir: string;
  let cfg: TtsConfig;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "tts-test-"));
    cfg = { ...ttsConfig({}), cacheDir: dir };
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("menyimpan hasil ke cache dan memakainya lagi", async () => {
    const run = vi.fn<Runner>(async () => audio());
    const a = await synthesize("Halo dunia.", cfg, run);
    const b = await synthesize("Halo dunia.", cfg, run);
    expect(a.equals(b)).toBe(true);
    expect(run).toHaveBeenCalledTimes(1);
    expect(await readdir(dir)).toEqual([`${cacheKey("Halo dunia.", cfg)}.mp3`]);
  });

  it("kunci cache berbeda untuk suara/kecepatan/teks berbeda", () => {
    const k = cacheKey("a", cfg);
    expect(cacheKey("b", cfg)).not.toBe(k);
    expect(cacheKey("a", { ...cfg, voice: "id-ID-GadisNeural" })).not.toBe(k);
    expect(cacheKey("a", { ...cfg, rate: "-10%" })).not.toBe(k);
  });

  it("permintaan kembar yang bersamaan berbagi satu panggilan", async () => {
    let calls = 0;
    const run: Runner = async () => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 20));
      return audio();
    };
    await Promise.all([
      synthesize("Sama.", cfg, run),
      synthesize("Sama.", cfg, run),
      synthesize("Sama.", cfg, run),
    ]);
    expect(calls).toBe(1);
  });

  it("mengulang sekali bila gagal, lalu berhasil", async () => {
    const run = vi
      .fn<Runner>()
      .mockRejectedValueOnce(new TtsError("tts_failed", "putus"))
      .mockResolvedValueOnce(audio());
    await expect(synthesize("Coba.", cfg, run)).resolves.toHaveLength(1000);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("gagal dua kali = TtsError tts_failed dan tidak di-cache", async () => {
    const run = vi.fn<Runner>(async () => {
      throw new TtsError("tts_failed", "putus");
    });
    await expect(synthesize("Gagal.", cfg, run)).rejects.toMatchObject({ code: "tts_failed" });
    expect(run).toHaveBeenCalledTimes(2);
    expect(await readdir(dir).catch(() => [])).toEqual([]);
  });

  it("perintah tidak ada (tts_off) tidak diulang", async () => {
    const run = vi.fn<Runner>(async () => {
      throw new TtsError("tts_off", "tidak ada");
    });
    await expect(synthesize("Mati.", cfg, run)).rejects.toMatchObject({ code: "tts_off" });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("audio terlalu kecil dianggap gagal", async () => {
    const run = vi.fn<Runner>(async () => audio(10));
    await expect(synthesize("Kosong.", cfg, run)).rejects.toMatchObject({ code: "tts_failed" });
  });

  it("teks kosong ditolak tanpa memanggil mesin", async () => {
    const run = vi.fn<Runner>(async () => audio());
    await expect(synthesize("   ", cfg, run)).rejects.toBeInstanceOf(TtsError);
    expect(run).not.toHaveBeenCalled();
  });
});
