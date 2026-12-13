"use client";

import { Megaphone, Volume2, VolumeX } from "lucide-react";
import { BigTitle, DisplayStage, GLASS, LIME } from "@/components/display/display-stage";
import { useNewsVoice, type VoiceProblem } from "@/lib/tts/use-news-voice";
import { cn } from "@/lib/utils";

const PROBLEM_TEXT: Record<Exclude<VoiceProblem, null>, string> = {
  tts_off:
    "Mesin suara (edge-tts) belum terpasang di server. Berita hanya ditandai chime; lihat docs/27-tts-berita.md.",
  tts_failed:
    "Layanan suara tidak menjawab (butuh internet). Berita terakhir hanya ditandai chime; akan dicoba lagi pada berita berikutnya.",
  forbidden: "Akun layar ini tidak boleh memakai suara berita. Buka lewat akun display atau admin.",
  network: "Koneksi ke server terputus. Mencoba lagi pada berita berikutnya.",
};

/**
 * Halaman pemutar `/display/suara` (docs/27-tts-berita.md): dibuka di SATU komputer yang tersambung ke mixer/PA sekolah. Membacakan tiap berita yang
 * baru terbit lewat speaker; interaksi hanya "Aktifkan suara" (kebijakan autoplay browser), "Tes suara", dan saklar matikan. Sengaja halaman terpisah dari
 * layar publik bergilir: layar TV lain yang membuka /display tidak ikut bersuara (gema/dobel).
 */
export function VoiceScreen() {
  const v = useNewsVoice();

  const status = !v.supported
    ? { text: "Browser ini tidak mendukung audio", tone: "bad" as const }
    : !v.running
      ? { text: "Audio terkunci: tekan Aktifkan suara", tone: "warn" as const }
      : v.muted
        ? { text: "Dimatikan: berita tidak dibacakan", tone: "warn" as const }
        : v.gameState !== "open"
          ? { text: "Menunggu game dibuka: berita belum dibacakan", tone: "warn" as const }
          : { text: "Siap: berita baru akan dibacakan otomatis", tone: "ok" as const };

  return (
    <DisplayStage>
      <BigTitle size={110} top={14}>
        SUARA BERITA
      </BigTitle>
      <section
        aria-label="Status suara berita"
        className={cn("absolute flex flex-col gap-8 rounded-[20px] p-14", GLASS)}
        style={{ left: 40, top: 150, width: 1840, height: 890 }}
      >
        <div className="flex items-center gap-6">
          <span className="grid size-24 place-items-center rounded-full bg-white/15">
            {v.running && !v.muted ? (
              <Volume2 className="size-12" aria-hidden />
            ) : (
              <VolumeX className="size-12" aria-hidden />
            )}
          </span>
          <p
            role="status"
            className="text-[46px] leading-tight font-bold"
            style={{ color: status.tone === "ok" ? LIME : status.tone === "bad" ? "#ff8f8f" : "#fa9f1f" }}
          >
            {status.text}
          </p>
        </div>

        {!v.running && v.supported ? (
          <button
            type="button"
            onClick={() => void v.unlock()}
            className="self-start rounded-full bg-[#befe74] px-12 py-6 text-[40px] font-bold text-[#0b1437] hover:brightness-95 focus-visible:outline-4 focus-visible:outline-white"
          >
            Aktifkan suara
          </button>
        ) : null}

        <div className="flex min-h-0 flex-1 flex-col gap-6 text-[30px]">
          <div>
            <p className="text-[20px] font-semibold tracking-[0.12em] uppercase" style={{ color: LIME }}>
              Sedang dibacakan
            </p>
            <p className="mt-2 flex items-center gap-4 [overflow-wrap:anywhere]">
              {v.speaking ? (
                <>
                  <Megaphone className="size-9 shrink-0" aria-hidden />
                  <span className="line-clamp-2 font-semibold">{v.speaking.title}</span>
                </>
              ) : (
                <span className="opacity-70">Tidak ada</span>
              )}
            </p>
          </div>
          <div>
            <p className="text-[20px] font-semibold tracking-[0.12em] uppercase" style={{ color: LIME }}>
              Antrean
            </p>
            <p className="mt-2 opacity-90">
              {v.queued.length === 0 ? "Kosong" : `${v.queued.length} berita menunggu`}
            </p>
          </div>
          <div>
            <p className="text-[20px] font-semibold tracking-[0.12em] uppercase" style={{ color: LIME }}>
              Terakhir dibacakan
            </p>
            <p className="mt-2 line-clamp-2 [overflow-wrap:anywhere] opacity-90">
              {v.last ? v.last.title : <span className="opacity-70">Belum ada sejak halaman ini dibuka</span>}
            </p>
          </div>
          {v.problem ? (
            <p role="alert" className="rounded-[14px] bg-[#ff8f8f]/20 px-6 py-4 text-[26px] font-medium">
              {PROBLEM_TEXT[v.problem]}
            </p>
          ) : null}
          {v.offline ? (
            <p role="alert" className="rounded-[14px] bg-[#fa9f1f]/20 px-6 py-4 text-[26px] font-medium">
              Data berita belum bisa diperbarui; mencoba lagi…
            </p>
          ) : null}
        </div>

        <div className="flex items-center gap-6">
          <button
            type="button"
            onClick={() => void v.test()}
            className="rounded-full border-2 border-white/60 px-10 py-4 text-[28px] font-semibold hover:bg-white/10 focus-visible:outline-4 focus-visible:outline-white"
          >
            Tes suara (bacakan berita terakhir)
          </button>
          <button
            type="button"
            aria-pressed={v.muted}
            onClick={() => v.setMuted(!v.muted)}
            className="rounded-full border-2 border-white/60 px-10 py-4 text-[28px] font-semibold hover:bg-white/10 focus-visible:outline-4 focus-visible:outline-white"
          >
            {v.muted ? "Nyalakan pembacaan" : "Matikan pembacaan"}
          </button>
          <p className="text-[22px] opacity-75">
            Biarkan halaman ini terbuka. Atur volume di mixer; pilih output audio komputer ke mixer/PA.
          </p>
        </div>
      </section>
    </DisplayStage>
  );
}
