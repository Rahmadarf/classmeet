"use client";

import { ArrowLeft, FlaskConical, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { toast } from "sonner";
import { saveChallenge, testFlag } from "@/app/admin/ctf/actions";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import {
  CATEGORY_KEYS,
  CATEGORY_LABEL,
  DEFAULT_POINTS,
  DIFFICULTY_KEYS,
  DIFFICULTY_LABEL,
  KIND_KEYS,
  KIND_LABEL,
  type AdminChallengeDetail,
  type CtfCategory,
  type CtfDifficulty,
  type CtfKind,
  type CtfPhaseInfo,
} from "@/lib/ctf/view";

const field =
  "rounded-control border-line bg-field text-ink min-h-11 w-full border px-3 text-base focus:border-brand-text disabled:opacity-60";
const area = "rounded-control border-line bg-field text-ink w-full border px-3 py-2 text-base focus:border-brand-text";

type HintDraft = { body: string; cost: string };
type AttachDraft = { url: string; label: string };

const BLANK: AdminChallengeDetail = {
  id: "",
  title: "",
  category: "logic",
  difficulty: "easy",
  points: DEFAULT_POINTS.easy,
  description: "",
  instructions: "Format jawaban: FLAG{...}",
  kind: "text",
  options: [],
  attachments: [],
  phaseId: null,
  position: 0,
  unlockMode: "open",
  status: "draft",
  flags: [],
  hints: [],
  solves: 0,
};

const lines = (s: string) =>
  s
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

/**
 * Form challenge (buat dan ubah). Flag dan hint tersimpan satu transaksi bersama challenge-nya. Challenge baru berstatus
 * Draft; terbitkan dari daftar. Setelah kompetisi mulai, mengubah poin atau flag challenge terbit meminta alasan (dicatat di audit).
 * Isi dikirim sebagai teks polos: tidak ada HTML dari admin yang dirender ke peserta.
 */
export function CtfBuilder({
  initial,
  phases,
  started,
}: {
  initial: AdminChallengeDetail | null;
  phases: CtfPhaseInfo[];
  /** Kompetisi sudah mulai (open/paused/finished): perubahan poin/flag butuh alasan. */
  started: boolean;
}) {
  const router = useRouter();
  const uid = useId();
  const base = initial ?? BLANK;
  const isNew = initial === null;

  const [title, setTitle] = useState(base.title);
  const [category, setCategory] = useState<CtfCategory>(base.category);
  const [difficulty, setDifficulty] = useState<CtfDifficulty>(base.difficulty);
  const [points, setPoints] = useState(String(base.points));
  const [pointsTouched, setPointsTouched] = useState(!isNew);
  const [kind, setKind] = useState<CtfKind>(base.kind);
  const [description, setDescription] = useState(base.description);
  const [instructions, setInstructions] = useState(base.instructions);
  const [options, setOptions] = useState(base.options.join("\n"));
  const [flags, setFlags] = useState(base.flags.join("\n"));
  const [hints, setHints] = useState<HintDraft[]>(base.hints.map((h) => ({ body: h.body, cost: String(h.cost) })));
  const [attachments, setAttachments] = useState<AttachDraft[]>(base.attachments.map((a) => ({ ...a })));
  const [phaseId, setPhaseId] = useState<string>(base.phaseId ? String(base.phaseId) : "");
  const [position, setPosition] = useState(String(base.position));
  const [unlockMode, setUnlockMode] = useState<"open" | "phase">(base.unlockMode);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [probe, setProbe] = useState("");
  const [probeResult, setProbeResult] = useState<boolean | null>(null);
  const [probing, setProbing] = useState(false);

  const needsReason = started && base.status === "published" && !isNew;

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const res = await saveChallenge({
        ...(initial ? { id: initial.id } : {}),
        title,
        category,
        difficulty,
        points: Number(points),
        description,
        instructions,
        kind,
        options: lines(options),
        attachments: attachments.filter((a) => a.url.trim() !== "").map((a) => ({ url: a.url.trim(), label: a.label.trim() })),
        phaseId: phaseId ? Number(phaseId) : null,
        position: Number(position) || 0,
        unlockMode,
        flags: lines(flags),
        hints: hints
          .map((h, i) => ({ level: i + 1, body: h.body.trim(), cost: Number(h.cost) || 0 }))
          .filter((h) => h.body !== ""),
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      });
      if (!res.ok) {
        setError(res.message);
        return;
      }
      toast.success(isNew ? "Challenge dibuat sebagai draft." : "Challenge disimpan.");
      setReason("");
      if (isNew) router.replace(`/admin/ctf/challenges/${res.data}`);
      else router.refresh();
    } catch {
      setError("Koneksi bermasalah. Coba lagi.");
    } finally {
      setBusy(false);
    }
  }

  async function runProbe() {
    if (!initial) return;
    setProbing(true);
    setProbeResult(null);
    try {
      const res = await testFlag({ id: initial.id, answer: probe });
      if (res.ok) setProbeResult(res.data);
      else toast.error(res.message);
    } catch {
      toast.error("Koneksi bermasalah. Coba lagi.");
    } finally {
      setProbing(false);
    }
  }

  const valid = title.trim() !== "" && Number.isInteger(Number(points)) && Number(points) >= 0 && (kind !== "choice" || lines(options).length >= 2);

  return (
    <div className="flex flex-col gap-6">
      <Link href="/admin/ctf/challenges" className="text-brand-text inline-flex items-center gap-2 text-base font-semibold underline-offset-4 hover:underline">
        <ArrowLeft className="size-5" aria-hidden />
        Semua challenge
      </Link>

      <Card>
        <CardHeader eyebrow={isNew ? "Baru (draft)" : `Status: ${base.status}`} title={isNew ? "Challenge baru" : "Ubah challenge"} />
        <div className="grid gap-4 md:grid-cols-2">
          <div className="md:col-span-2">
            <label className="text-ink-muted text-base font-medium" htmlFor={`${uid}-title`}>
              Judul
            </label>
            <input id={`${uid}-title`} className={field} value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div>
            <label className="text-ink-muted text-base font-medium" htmlFor={`${uid}-cat`}>
              Kategori
            </label>
            <select id={`${uid}-cat`} className={field} value={category} onChange={(e) => setCategory(e.target.value as CtfCategory)}>
              {CATEGORY_KEYS.map((k) => (
                <option key={k} value={k}>
                  {CATEGORY_LABEL[k]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-ink-muted text-base font-medium" htmlFor={`${uid}-diff`}>
              Kesulitan
            </label>
            <select
              id={`${uid}-diff`}
              className={field}
              value={difficulty}
              onChange={(e) => {
                const d = e.target.value as CtfDifficulty;
                setDifficulty(d);
                if (!pointsTouched) setPoints(String(DEFAULT_POINTS[d]));
              }}
            >
              {DIFFICULTY_KEYS.map((k) => (
                <option key={k} value={k}>
                  {DIFFICULTY_LABEL[k]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-ink-muted text-base font-medium" htmlFor={`${uid}-pts`}>
              Poin
            </label>
            <input
              id={`${uid}-pts`}
              className={field}
              inputMode="numeric"
              value={points}
              onChange={(e) => {
                setPoints(e.target.value.replace(/\D/g, ""));
                setPointsTouched(true);
              }}
            />
          </div>
          <div>
            <label className="text-ink-muted text-base font-medium" htmlFor={`${uid}-kind`}>
              Tipe jawaban
            </label>
            <select id={`${uid}-kind`} className={field} value={kind} onChange={(e) => setKind(e.target.value as CtfKind)}>
              {KIND_KEYS.map((k) => (
                <option key={k} value={k}>
                  {KIND_LABEL[k]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-ink-muted text-base font-medium" htmlFor={`${uid}-phase`}>
              Fase
            </label>
            <select id={`${uid}-phase`} className={field} value={phaseId} onChange={(e) => setPhaseId(e.target.value)}>
              <option value="">Tanpa fase</option>
              {phases.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-ink-muted text-base font-medium" htmlFor={`${uid}-unlock`}>
              Kapan terbuka
            </label>
            <select id={`${uid}-unlock`} className={field} value={unlockMode} onChange={(e) => setUnlockMode(e.target.value as "open" | "phase")}>
              <option value="open">Terbuka sejak kompetisi mulai</option>
              <option value="phase">Terbuka saat fasenya tiba</option>
            </select>
          </div>
          <div>
            <label className="text-ink-muted text-base font-medium" htmlFor={`${uid}-pos`}>
              Urutan dalam fase
            </label>
            <input id={`${uid}-pos`} className={field} inputMode="numeric" value={position} onChange={(e) => setPosition(e.target.value.replace(/\D/g, ""))} />
          </div>
          <div className="md:col-span-2">
            <label className="text-ink-muted text-base font-medium" htmlFor={`${uid}-desc`}>
              Deskripsi (teks polos)
            </label>
            <textarea id={`${uid}-desc`} className={area} rows={6} maxLength={8000} value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <div className="md:col-span-2">
            <label className="text-ink-muted text-base font-medium" htmlFor={`${uid}-ins`}>
              Instruksi dan format jawaban
            </label>
            <textarea id={`${uid}-ins`} className={area} rows={3} maxLength={4000} value={instructions} onChange={(e) => setInstructions(e.target.value)} />
          </div>
          {kind === "choice" ? (
            <div className="md:col-span-2">
              <label className="text-ink-muted text-base font-medium" htmlFor={`${uid}-opts`}>
                Opsi pilihan ganda (satu per baris, 2 sampai 8). Flag benar harus sama dengan salah satu opsi.
              </label>
              <textarea id={`${uid}-opts`} className={area} rows={4} value={options} onChange={(e) => setOptions(e.target.value)} />
            </div>
          ) : null}
        </div>
      </Card>

      <Card>
        <CardHeader eyebrow="Rahasia, tidak tampil ke peserta" title="Flag" />
        <label className="text-ink-muted text-base font-medium" htmlFor={`${uid}-flags`}>
          Satu per baris. Semua variasi yang ditulis dianggap benar; huruf besar/kecil dan pembungkus FLAG{"{ }"} diabaikan saat memeriksa.
        </label>
        <textarea
          id={`${uid}-flags`}
          className={`${area} font-mono`}
          rows={3}
          value={flags}
          onChange={(e) => setFlags(e.target.value)}
          placeholder="FLAG{NUMBER_32}"
          autoComplete="off"
          spellCheck={false}
        />
        {initial ? (
          <div className="mt-4 flex flex-col gap-2">
            <p className="text-ink-muted text-base font-medium">Uji flag tersimpan (tidak mencatat submission atau poin)</p>
            <div className="flex flex-wrap items-center gap-3">
              <input aria-label="Jawaban uji" className={`${field} max-w-sm font-mono`} value={probe} onChange={(e) => setProbe(e.target.value)} autoComplete="off" />
              <Button variant="secondary" onClick={() => void runProbe()} loading={probing} loadingText="Menguji…" disabled={probe.trim() === ""}>
                <FlaskConical className="size-5" aria-hidden />
                Uji
              </Button>
              {probeResult !== null ? (
                <span role="status" className={probeResult ? "text-ok-text font-semibold" : "text-bad-text font-semibold"}>
                  {probeResult ? "Benar" : "Salah"}
                </span>
              ) : null}
            </div>
            <p className="text-ink-muted text-sm">Simpan perubahan flag dulu sebelum menguji.</p>
          </div>
        ) : null}
      </Card>

      <Card>
        <CardHeader eyebrow="Bantuan bertahap (maks. 5)" title="Hint" />
        <ul className="flex flex-col gap-3">
          {hints.map((h, i) => (
            <li key={i} className="grid grid-cols-[auto_1fr_110px_auto] items-start gap-3">
              <span className="text-ink-muted pt-3 text-base font-semibold">#{i + 1}</span>
              <textarea
                aria-label={`Isi hint ${i + 1}`}
                className={area}
                rows={2}
                maxLength={1000}
                value={h.body}
                onChange={(e) => setHints((hs) => hs.map((x, j) => (j === i ? { ...x, body: e.target.value } : x)))}
              />
              <input
                aria-label={`Penalti hint ${i + 1} (poin)`}
                className={field}
                inputMode="numeric"
                value={h.cost}
                onChange={(e) => setHints((hs) => hs.map((x, j) => (j === i ? { ...x, cost: e.target.value.replace(/\D/g, "") } : x)))}
              />
              <Button variant="ghost" size="iconSm" aria-label={`Hapus hint ${i + 1}`} onClick={() => setHints((hs) => hs.filter((_, j) => j !== i))}>
                <Trash2 className="size-4" aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
        <p className="text-ink-muted mt-2 text-sm">Penalti = poin yang dikurangi bila tim membukanya. Di fase bertanda hint gratis, biayanya otomatis 0.</p>
        <Button className="mt-3" variant="soft" disabled={hints.length >= 5} onClick={() => setHints((hs) => [...hs, { body: "", cost: "10" }])}>
          <Plus className="size-5" aria-hidden />
          Tambah hint
        </Button>
      </Card>

      <Card>
        <CardHeader eyebrow="Gambar (maks. 5)" title="Lampiran" />
        <ul className="flex flex-col gap-3">
          {attachments.map((a, i) => (
            <li key={i} className="grid grid-cols-[1fr_1fr_auto] items-center gap-3">
              <input
                aria-label={`URL lampiran ${i + 1}`}
                className={field}
                value={a.url}
                placeholder="/ctf/soal-1.png atau https://…"
                onChange={(e) => setAttachments((as) => as.map((x, j) => (j === i ? { ...x, url: e.target.value } : x)))}
              />
              <input
                aria-label={`Keterangan lampiran ${i + 1}`}
                className={field}
                value={a.label}
                placeholder="Keterangan gambar"
                onChange={(e) => setAttachments((as) => as.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))}
              />
              <Button variant="ghost" size="iconSm" aria-label={`Hapus lampiran ${i + 1}`} onClick={() => setAttachments((as) => as.filter((_, j) => j !== i))}>
                <Trash2 className="size-4" aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
        <p className="text-ink-muted mt-2 text-sm">Berkas lokal taruh di folder public/ctf/ lalu tulis /ctf/nama-berkas.png.</p>
        <Button className="mt-3" variant="soft" disabled={attachments.length >= 5} onClick={() => setAttachments((as) => [...as, { url: "", label: "" }])}>
          <Plus className="size-5" aria-hidden />
          Tambah lampiran
        </Button>
      </Card>

      <Card>
        {needsReason ? (
          <div className="mb-4">
            <label className="text-ink-muted text-base font-medium" htmlFor={`${uid}-reason`}>
              Alasan perubahan (wajib bila mengubah poin atau flag setelah kompetisi mulai)
            </label>
            <input id={`${uid}-reason`} className={field} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
        ) : null}
        {error ? (
          <p role="alert" className="text-bad-text mb-3 text-base font-semibold">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-ink-muted text-sm">
            {!isNew && base.solves > 0 ? `${base.solves} tim sudah menyelesaikan challenge ini; flag dikunci.` : "Challenge baru berstatus Draft sampai diterbitkan."}
          </p>
          <Button size="lg" onClick={() => void save()} loading={busy} loadingText="Menyimpan…" disabled={!valid}>
            Simpan
          </Button>
        </div>
      </Card>
    </div>
  );
}
