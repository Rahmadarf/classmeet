"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { CardDefs, PlayingCard } from "@/components/display/playing-card";
import { ScaledStage } from "@/components/display/scaled-stage";
import { useTick } from "@/lib/hooks/use-tick";
import { formatClock, remainingMs } from "@/lib/judi/cards";
import { fetchJudiDisplay, mapDisplay } from "@/lib/judi/data";
import { createJudiSounds, type JudiSounds, type SoundState } from "@/lib/judi/sounds";
import { LOOP_SECONDS, burstKeyframes, loopKeyframes, waveDelay } from "@/lib/judi/shuffle-motion";
import { isAttract, isMemorizing, isNewShuffle, type JudiDisplay } from "@/lib/judi/view";
import { qk } from "@/lib/query/keys";
import { must, pollOptions, seedMaybe } from "@/lib/query/options";
import { useRealtime } from "@/lib/query/use-realtime";
import { createClient } from "@/lib/supabase/client";

/** Sinyal realtime memicu ambil ulang seketika; polling ini hanya cadangan dan penjaga jam server. */
const POLL_MS = 1_500;

// Tata letak di panggung 1920×1080: 13 kolom × 4 baris (urutan nomor 1..52 dari kiri ke kanan, atas ke bawah).
const COLS = 13;
const CARD_W = 132;
const CARD_H = 185;
const GAP_X = 12;
const GAP_Y = 20;
const GRID_W = COLS * CARD_W + (COLS - 1) * GAP_X;
const GRID_H = 4 * CARD_H + 3 * GAP_Y;
const LEFT = (1920 - GRID_W) / 2;
const TOP = (1080 - GRID_H) / 2 - 24;

const REST = { x: 0, y: 0, rotate: 0 };

const cellX = (i: number) => LEFT + (i % COLS) * (CARD_W + GAP_X);
const cellY = (i: number) => TOP + Math.floor(i / COLS) * (CARD_H + GAP_Y);

/**
 * Layar publik kartu `/display/remember-card` (peran display; hanya baca): 52 kartu saja, tanpa judul, skor, tombol, atau nama tim. Satu-satunya
 * teks selain nomor kartu adalah sisa waktu kecil di bawah tengah selama ronde berjalan. Semuanya ditentukan server (`gamble_display`):
 *   menunggu     : belum ada tim (tanpa ronde, atau lobi kosong): animasi kartu diacak berulang
 *   lobi + tim   : kartu tertutup rapi, tanpa nomor      mengocok  : animasi satu kali (kocokan baru)
 *   mengingat    : semua terbuka selama Waktu Mengingat, lalu menutup otomatis (jam kecil menghitung mundur)   berjalan : tertutup bernomor 1..52
 *   tebakan      : dua kartu terbuka sebentar, lalu menutup lagi bila salah
 *   pasangan     : tetap terbuka, dipudarkan             habis/selesai : semua terbuka
 * Wajah kartu tidak pernah sampai ke browser kecuali memang boleh terlihat. `live=false`: pratinjau dari data contoh.
 */
export function JudiCardsScreen({
  initial,
  live = true,
  debug = false,
}: {
  initial: JudiDisplay | null;
  live?: boolean;
  /** `?debug=1`: kotak kecil berisi keadaan layar, untuk mendiagnosis di mesin display. Mati secara bawaan (layar tanpa teks). */
  debug?: boolean;
}) {
  const supabase = useMemo(() => createClient(), []);
  const queryClient = useQueryClient();
  const key = qk.judi.display;
  const q = useQuery({
    queryKey: key,
    queryFn: () => must(fetchJudiDisplay(supabase), "layar kartu"),
    ...pollOptions(POLL_MS),
    ...seedMaybe(initial),
    enabled: live,
  });
  useRealtime(
    "judi-display",
    [{ event: "*", table: "gamble", onEvent: () => void queryClient.invalidateQueries({ queryKey: key }) }],
    live,
  );

  const fallback = useMemo(() => mapDisplay({}), []);
  const display = q.data ?? initial ?? fallback;
  const fetchedAt = q.dataUpdatedAt || 0;

  // Animasi mengocok: dipicu saat kocokan (roundId, shuffleSeq) berubah dibanding yang terakhir terlihat, bukan saat halaman baru dibuka.
  // Layar ini dipasang di ruang publik, bukan perangkat pribadi, jadi gerak TIDAK mengikuti setelan "kurangi gerak" milik mesin layarnya.
  const [seen, setSeen] = useState({ roundId: display.roundId, shuffleSeq: display.shuffleSeq });
  const [shuffleToken, setShuffleToken] = useState(0);
  const [burstActive, setBurstActive] = useState(false);
  if (seen.roundId !== display.roundId || seen.shuffleSeq !== display.shuffleSeq) {
    setSeen({ roundId: display.roundId, shuffleSeq: display.shuffleSeq });
    if (isNewShuffle(seen, display)) {
      setShuffleToken((t) => t + 1);
      setBurstActive(true);
    }
  }
  // Kocokan satu kali berlangsung ±2,4 dtk; sesudahnya kartu dianggap diam di grid.
  useEffect(() => {
    if (shuffleToken === 0) return;
    const id = window.setTimeout(() => setBurstActive(false), 2800);
    return () => window.clearTimeout(id);
  }, [shuffleToken]);

  // Animasi menunggu berulang selama belum ada tim; tim masuk → kartu kembali ke grid dengan halus.
  const attract = isAttract(display);
  const motionMode: "loop" | "burst" | "rest" = attract ? "loop" : burstActive ? "burst" : "rest";

  // Kunci gerak per kartu dihitung sekali (posisi grid tetap), supaya objek `animate` tidak berganti tiap render.
  const motions = useMemo(
    () =>
      Array.from({ length: 52 }, (_, i) => {
        const dx = 960 - (cellX(i) + CARD_W / 2);
        const dy = 540 - 24 - (cellY(i) + CARD_H / 2);
        return { burst: burstKeyframes(i, dx, dy), loop: loopKeyframes(i, dx, dy) };
      }),
    [],
  );

  // Waktu Mengingat: server mengirim wajah kartu selama fase ini. Di klien, kartu ditutup TEPAT saat waktunya habis (tanpa menunggu polling),
  // lalu data diambil ulang agar wajah kartu benar-benar hilang dari browser.
  const memorizeEndsAt = display.phase === "lobby" ? display.memorizeEndsAt : null;
  const memTick = useTick(250, Boolean(memorizeEndsAt));
  const memNow = memTick ?? fetchedAt;
  const memorizing = isMemorizing(memorizeEndsAt, display.serverNowMs, fetchedAt, memNow);
  const memorizeMs = memorizing ? remainingMs(memorizeEndsAt, display.serverNowMs, fetchedAt, memNow) : null;
  const memorizeOver = Boolean(memorizeEndsAt) && !memorizing;
  const slotsView = useMemo(
    () =>
      memorizeOver ? display.slots.map((s) => (s.card === null ? s : { ...s, card: null })) : display.slots,
    [display.slots, memorizeOver],
  );
  useEffect(() => {
    if (!memorizeOver || !live) return;
    void queryClient.invalidateQueries({ queryKey: key });
  }, [memorizeOver, live, queryClient, key]);

  // ---------- suara ----------
  // Peramban menahan suara sampai ada interaksi: gestur pertama (klik/tekan tombol/sentuh) di halaman ini membukanya. Sebelum itu semua
  // panggilan diam saja. Mesin layar yang ingin otomatis bisa menjalankan Chrome dengan `--autoplay-policy=no-user-gesture-required`.
  const soundsRef = useRef<JudiSounds | null>(null);
  const [soundState, setSoundState] = useState<SoundState>("locked");
  useEffect(() => {
    const sounds = createJudiSounds();
    soundsRef.current = sounds;
    const refresh = () => window.setTimeout(() => setSoundState(sounds.state()), 150);
    const unlock = () => {
      sounds.unlock();
      refresh();
    };
    const events = ["pointerdown", "keydown", "touchstart", "click"] as const;
    for (const e of events) window.addEventListener(e, unlock, { passive: true });
    unlock(); // bila kebijakan peramban mengizinkan (mis. sudah pernah berinteraksi dengan situs ini), langsung terbuka
    return () => {
      for (const e of events) window.removeEventListener(e, unlock);
      soundsRef.current = null;
      sounds.dispose();
    };
  }, []);

  // Flip: bunyi tiap kali ada kartu yang berganti terbuka/tertutup (satu kartu = satu "fwip"; banyak sekaligus = rentetan singkat).
  const openBits = slotsView.map((s) => (s.card !== null ? "1" : "0")).join("");
  const prevBits = useRef<string | null>(null);
  useEffect(() => {
    const prev = prevBits.current;
    prevBits.current = openBits;
    if (prev === null || prev === openBits) return; // keadaan awal tidak dibunyikan
    let changed = 0;
    for (let i = 0; i < openBits.length; i++) if (prev[i] !== openBits[i]) changed++;
    if (changed > 0) soundsRef.current?.flip(changed);
  }, [openBits]);

  // Check: hanya untuk pasangan BENAR (tebakan salah tidak bersuara), sedikit setelah kartunya terbuka.
  const pickId = display.pick?.id ?? null;
  const pickIsPair = display.pick?.isPair ?? false;
  const lastPickId = useRef<number | null | undefined>(undefined);
  useEffect(() => {
    const prev = lastPickId.current;
    lastPickId.current = pickId;
    if (prev === undefined || pickId === null || pickId === prev || !pickIsPair) return;
    const id = window.setTimeout(() => soundsRef.current?.check(), 450);
    return () => window.clearTimeout(id);
  }, [pickId, pickIsPair]);

  const running = display.phase === "running";
  const numbered = display.phase === "running" || display.phase === "ended";
  const now = useTick(250, running);
  const debugNow = useTick(1000, debug);
  const ms = running ? remainingMs(display.endsAt, display.serverNowMs, fetchedAt, now ?? fetchedAt) : null;
  const pickSlots: readonly number[] = display.pick?.slots ?? [];

  return (
    <ScaledStage>
      <CardDefs />
      <div className="relative h-full w-full">
        {slotsView.map((s, i) => {
          const card = (
            <PlayingCard
              card={s.card}
              number={numbered ? s.slot : null}
              dim={s.matched}
              highlight={pickSlots.includes(s.slot)}
              className="size-full"
            />
          );
          const kf =
            motionMode === "loop" ? motions[i].loop : motionMode === "burst" ? motions[i].burst : null;
          return (
            <div
              key={s.slot}
              className="absolute"
              style={{ left: cellX(i), top: cellY(i), width: CARD_W, height: CARD_H, zIndex: i }}
            >
              <motion.div
                // burst: remount tiap kocokan supaya animasi mulai dari awal; loop dan rest memakai satu elemen
                key={motionMode === "burst" ? `burst-${shuffleToken}` : "card"}
                className="size-full will-change-transform"
                // `initial` HARUS eksplisit (bukan `false`): `initial={false}` menahan animasi saat elemen baru dipasang. Di mode dev
                // (StrictMode memasang dua kali) animasinya tetap jalan, tetapi di build PRODUKSI tidak: kartu diam walau mode `loop`/`burst`.
                initial={REST}
                animate={kf ? { x: kf.x, y: kf.y, rotate: kf.rotate } : REST}
                transition={
                  kf
                    ? {
                        duration: motionMode === "loop" ? LOOP_SECONDS : 2.4,
                        delay: waveDelay(i),
                        times: kf.times,
                        ease: "easeInOut",
                        ...(motionMode === "loop" ? { repeat: Infinity } : {}),
                      }
                    : { type: "spring", stiffness: 90, damping: 16, delay: waveDelay(i, 0.01) }
                }
              >
                {card}
              </motion.div>
            </div>
          );
        })}

        {memorizeMs !== null ? (
          <p
            role="timer"
            aria-label="Sisa waktu mengingat"
            className="text-ink-muted tnum absolute inset-x-0 text-center font-mono text-[30px] font-semibold"
            style={{ bottom: 36 }}
          >
            {formatClock(memorizeMs)}
          </p>
        ) : null}

        {ms !== null ? (
          <p
            role="timer"
            aria-label="Sisa waktu"
            className="text-ink-muted tnum absolute inset-x-0 text-center font-mono text-[30px] font-semibold"
            style={{ bottom: 36 }}
          >
            {formatClock(ms)}
          </p>
        ) : null}

        {debug ? (
          <pre className="absolute top-3 left-3 rounded bg-black/70 px-3 py-2 font-mono text-[22px] leading-snug text-white">
            {`fase: ${display.phase}  mode: ${motionMode}
ronde: ${display.roundId?.slice(0, 8) ?? "-"}  tim: ${display.teams}
shuffle_seq: ${display.shuffleSeq}  kocokan terdeteksi: ${shuffleToken}
terbuka: ${display.cardsOpen ? "ya" : "tidak"}  mengingat: ${memorizing ? "ya" : "tidak"}  waktu habis: ${display.timeUp ? "ya" : "tidak"}
suara: ${soundState === "ready" ? "aktif" : soundState === "locked" ? "terkunci (klik halaman sekali)" : "tidak didukung"}
data: ${live ? "hidup" : "contoh"}  umur data: ${fetchedAt && debugNow ? Math.round((debugNow - fetchedAt) / 1000) : "-"}s`}
          </pre>
        ) : null}
      </div>
    </ScaledStage>
  );
}
