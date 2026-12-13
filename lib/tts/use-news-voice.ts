"use client";

import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { pollOptions } from "@/lib/query/options";
import { gameQuery, newsBoardQuery } from "@/lib/query/queries";
import { useRealtime } from "@/lib/query/use-realtime";
import { createClient } from "@/lib/supabase/client";
import { fetchSpeechPart, TtsFetchError, VoicePlayer, type PartResult } from "@/lib/tts/player";
import { enqueue, takeNext, unseen, type Announcement } from "@/lib/tts/queue";

const POLL_MS = 5_000;
/** Berita yang diambil tiap polling; cukup untuk mengejar beberapa berita yang terbit berdekatan. */
const FETCH_LIMIT = 6;

const subscribeNone = () => () => {};

export type VoiceProblem = "tts_off" | "tts_failed" | "forbidden" | "network" | null;

/**
 * Otak halaman pemutar `/display/suara` (docs/27-tts-berita.md): mengikuti berita baru (WebSocket `news_feed` + polling 5 dtk sebagai cadangan),
 * mengantre (lib/tts/queue.ts), lalu membunyikan chime dan membacakan judul + isi lewat `/api/tts/news/<id>`.
 *
 *  - Berita yang SUDAH ada saat halaman dibuka tidak dibacakan (patokan awal); hanya yang terbit sesudahnya.
 *  - Hanya selama game `open`; di luar itu berita dianggap sudah terlihat tanpa dibacakan. Tombol "Matikan suara" di halaman sama.
 *  - Selama audio terkunci kebijakan autoplay, antrean menunggu (berita yang basi dibuang); tombol "Aktifkan suara" membukanya.
 */
export function useNewsVoice() {
  const supabase = useMemo(() => createClient(), []);
  const player = useMemo(() => new VoicePlayer(), []);
  // Di server (SSR) `window` tidak ada: anggap didukung supaya HTML server dan klien sama; klien lalu membaca keadaan sebenarnya.
  const supported = useSyncExternalStore(
    subscribeNone,
    () => player.supported,
    () => true,
  );
  const running = useSyncExternalStore(
    player.subscribe,
    () => player.running,
    () => false,
  );

  const newsQ = useQuery({ ...newsBoardQuery(supabase, FETCH_LIMIT), ...pollOptions(POLL_MS) });
  const gameQ = useQuery({ ...gameQuery(supabase), ...pollOptions(POLL_MS) });
  const gameState = gameQ.data?.state ?? null;
  const [muted, setMuted] = useState(false);
  const live = gameState === "open" && !muted;
  const liveRef = useRef(live);
  useEffect(() => {
    liveRef.current = live;
  });

  const seen = useRef(new Set<string>());
  const baselined = useRef(false);
  const queueRef = useRef<Announcement[]>([]);
  const busy = useRef(false);
  const alive = useRef(true);
  const [queued, setQueued] = useState<Announcement[]>([]);
  const [speaking, setSpeaking] = useState<Announcement | null>(null);
  const [last, setLast] = useState<{ id: string; title: string; at: number } | null>(null);
  const [problem, setProblem] = useState<VoiceProblem>(null);

  const announce = useCallback(
    async (item: Announcement) => {
      // Mulai mengambil suara bagian pertama SEBELUM chime, supaya jeda sintesis tertutup chime.
      let pending: Promise<PartResult> = fetchSpeechPart(item.id, 0);
      pending.catch(() => undefined);
      await player.chime();
      let total = 1;
      for (let i = 0; i < total && alive.current; i += 1) {
        let res: PartResult;
        try {
          res = await pending;
        } catch (e) {
          if (e instanceof TtsFetchError)
            setProblem(
              e.code === "tts_off"
                ? "tts_off"
                : e.code === "forbidden"
                  ? "forbidden"
                  : e.code === "network"
                    ? "network"
                    : "tts_failed",
            );
          else setProblem("network");
          return;
        }
        if (i === 0) total = res.parts;
        if (i + 1 < total) {
          pending = fetchSpeechPart(item.id, i + 1);
          pending.catch(() => undefined);
        }
        try {
          await player.play(await player.decode(res.audio));
        } catch {
          setProblem("tts_failed");
          return;
        }
      }
      setProblem(null);
    },
    [player],
  );

  const pump = useCallback(async () => {
    if (busy.current || !alive.current || !player.running) return;
    busy.current = true;
    try {
      while (alive.current) {
        const next = takeNext(queueRef.current, Date.now());
        queueRef.current = next ? next.rest : [];
        setQueued([...queueRef.current]);
        if (!next) break;
        setSpeaking(next.item);
        await announce(next.item);
        setLast({ id: next.item.id, title: next.item.title, at: Date.now() });
      }
    } finally {
      busy.current = false;
      setSpeaking(null);
    }
  }, [announce, player]);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      player.stop();
    };
  }, [player]);

  const push = useCallback(
    (item: Announcement) => {
      queueRef.current = enqueue(queueRef.current, item);
      setQueued([...queueRef.current]);
      void pump();
    },
    [pump],
  );

  // Berita baru: yang belum pernah terlihat. Patokan awal = semua yang sudah ada saat pertama dimuat.
  const items = newsQ.data?.news;
  useEffect(() => {
    if (!items) return;
    if (!baselined.current) {
      items.forEach((i) => seen.current.add(i.id));
      baselined.current = true;
      return;
    }
    for (const it of unseen(items, seen.current)) {
      seen.current.add(it.id);
      if (liveRef.current) push({ id: it.id, title: it.title, body: it.body, publishedAt: it.publishedAt });
    }
  }, [items, push]);

  // Audio baru dibuka (klik "Aktifkan suara") atau game mulai: jalankan antrean yang menunggu.
  useEffect(() => {
    if (running) void pump();
  }, [running, pump]);

  // WebSocket: berita baru terbit → ambil ulang segera (polling tetap jadi cadangan).
  useRealtime("suara-berita", [{ table: "news_feed", event: "INSERT", onEvent: () => void newsQ.refetch() }]);

  const unlock = useCallback(() => player.unlock(), [player]);

  /** Uji seluruh rantai: bacakan berita terakhir yang ada (ditandai `forced`: tidak dibuang karena basi atau game belum `open`). */
  const test = useCallback(async () => {
    if (!(await player.unlock())) return;
    const latest = items?.[0];
    if (!latest) {
      await player.chime();
      return;
    }
    push({
      id: latest.id,
      title: latest.title,
      body: latest.body,
      publishedAt: latest.publishedAt,
      forced: true,
    });
  }, [items, player, push]);

  return {
    supported,
    running,
    gameState,
    muted,
    setMuted,
    live,
    offline: newsQ.isError,
    speaking,
    queued,
    last,
    problem,
    unlock,
    test,
  };
}
