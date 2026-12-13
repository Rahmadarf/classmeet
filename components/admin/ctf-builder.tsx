"use client";

import { ArrowLeft, FlaskConical, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { runAdminTerminal, saveChallenge, testFlag } from "@/app/admin/ctf/actions";
import { CtfTerminal } from "@/components/ctf/ctf-terminal";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import {
  buildCue,
  cleanPath,
  emptyTerminal,
  formatTerminalSpec,
  parseTerminalSpec,
  specTree,
  TERMINAL_COMMANDS,
  TERMINAL_LIMITS,
  type TerminalConfig,
} from "@/lib/ctf/terminal";
import {
  CATEGORY_KEYS,
  CATEGORY_LABEL,
  DEFAULT_POINTS,
  DIFFICULTY_KEYS,
  DIFFICULTY_LABEL,
  dynamicPoints,
  firstBloodBonus,
  KIND_KEYS,
  KIND_LABEL,
  MIN_FLAG_LENGTH,
  shortFlags,
  STATUS_LABEL,
  type AdminChallengeDetail,
  type CtfCategory,
  type CtfDifficulty,
  type CtfKind,
  type CtfPhaseInfo,
  type CtfScoring,
  type CtfStatus,
} from "@/lib/ctf/view";

/** Challenge lain yang bisa dipilih sebagai prasyarat. */
export type PrerequisiteOption = { id: string; title: string; status: CtfStatus };

const field =
  "rounded-control border-line bg-field text-ink min-h-11 w-full border px-3 text-base focus:border-brand-text disabled:opacity-60";
const area =
  "rounded-control border-line bg-field text-ink w-full border px-3 py-2 text-base focus:border-brand-text";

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
  requires: [],
  terminal: null,
  solves: 0,
  pointsNow: 0,
};

const SPEC_PLACEHOLDER = [
  "=== /home/ctf/catatan.txt",
  "Petunjuk: admin menyembunyikan sesuatu.",
  "=== /home/ctf/.rahasia/pesan.b64",
  "RkxBR3tURVJNSU5BTF9PS30=",
  "=== $ nmap target :: Pindai port target",
  "22/tcp open ssh",
].join("\n");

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
  others,
  scoring,
}: {
  initial: AdminChallengeDetail | null;
  phases: CtfPhaseInfo[];
  /** Kompetisi sudah mulai (open/paused/finished): perubahan poin/flag/prasyarat butuh alasan. */
  started: boolean;
  /** Challenge lain (kandidat prasyarat). */
  others: PrerequisiteOption[];
  scoring: CtfScoring;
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
  const [hints, setHints] = useState<HintDraft[]>(
    base.hints.map((h) => ({ body: h.body, cost: String(h.cost) })),
  );
  const [attachments, setAttachments] = useState<AttachDraft[]>(base.attachments.map((a) => ({ ...a })));
  const [phaseId, setPhaseId] = useState<string>(base.phaseId ? String(base.phaseId) : "");
  const [position, setPosition] = useState(String(base.position));
  const [unlockMode, setUnlockMode] = useState<"open" | "phase">(base.unlockMode);
  const [requires, setRequires] = useState<string[]>(base.requires);
  const baseTerm = base.terminal ?? emptyTerminal();
  const [tIntro, setTIntro] = useState(baseTerm.intro);
  const [tStart, setTStart] = useState(baseTerm.startDir);
  const [tAllowed, setTAllowed] = useState<string[]>(baseTerm.allowed);
  const [tSpec, setTSpec] = useState(() => formatTerminalSpec(baseTerm.files, baseTerm.scripts));
  const spec = useMemo(() => parseTerminalSpec(tSpec), [tSpec]);
  const startClean = cleanPath(tStart);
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
        attachments: attachments
          .filter((a) => a.url.trim() !== "")
          .map((a) => ({ url: a.url.trim(), label: a.label.trim() })),
        phaseId: phaseId ? Number(phaseId) : null,
        position: Number(position) || 0,
        unlockMode,
        flags: lines(flags),
        requires,
        ...(kind === "terminal"
          ? {
              terminal: {
                intro: tIntro,
                startDir: startClean ?? tStart,
                user: baseTerm.user,
                host: baseTerm.host,
                allowed: [...tAllowed].sort(),
                files: spec.files,
                scripts: spec.scripts,
              },
            }
          : {}),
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

  const basePoints = Number(points) || 0;
  // Pratinjau skor dinamis: poin tim ke-1 (dengan First Blood), ke-2, ke-3, dan ke-8, sama dengan rumus database.
  const preview = [1, 2, 3, 8].map((n) => ({
    n,
    pts:
      dynamicPoints(basePoints, difficulty, n - 1, scoring) +
      (n === 1 ? firstBloodBonus(basePoints, scoring) : 0),
  }));
  const toggleRequire = (id: string) =>
    setRequires((cur) =>
      cur.includes(id) ? cur.filter((x) => x !== id) : cur.length >= 5 ? cur : [...cur, id],
    );

  const terminalOk =
    kind !== "terminal" || (spec.issues.length === 0 && spec.files.length > 0 && startClean !== null);
  const scriptCue = spec.scripts.filter((s) => s.cue !== "").map((s) => ({ cmd: s.line, desc: s.cue }));
  const cuePreview = buildCue({ allowed: tAllowed, cue: scriptCue });
  // Kotak coba memakai definisi TERSIMPAN (database menerjemahkan dari yang tersimpan), bukan isi form yang belum disimpan.
  const savedTerm = base.terminal;
  const sandboxConfig: TerminalConfig | null = savedTerm
    ? {
        intro: savedTerm.intro,
        startDir: savedTerm.startDir,
        user: savedTerm.user,
        host: savedTerm.host,
        allowed: savedTerm.allowed,
        cue: savedTerm.scripts.filter((s) => s.cue !== "").map((s) => ({ cmd: s.line, desc: s.cue })),
      }
    : null;
  const toggleCommand = (name: string) =>
    setTAllowed((cur) => (cur.includes(name) ? cur.filter((x) => x !== name) : [...cur, name]));

  const valid =
    terminalOk &&
    title.trim() !== "" &&
    Number.isInteger(Number(points)) &&
    Number(points) >= 0 &&
    (kind !== "choice" || lines(options).length >= 2);

  return (
    <div className="flex flex-col gap-6">
      <Link
        href="/admin/ctf/challenges"
        className="text-brand-text inline-flex items-center gap-2 text-base font-semibold underline-offset-4 hover:underline"
      >
        <ArrowLeft className="size-5" aria-hidden />
        Semua challenge
      </Link>

      <Card>
        <CardHeader
          eyebrow={isNew ? "Baru (draft)" : `Status: ${base.status}`}
          title={isNew ? "Challenge baru" : "Ubah challenge"}
        />
        <div className="grid gap-4 md:grid-cols-2">
          <div className="md:col-span-2">
            <label className="text-ink-muted text-base font-medium" htmlFor={`${uid}-title`}>
              Judul
            </label>
            <input
              id={`${uid}-title`}
              className={field}
              value={title}
              maxLength={120}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <div>
            <label className="text-ink-muted text-base font-medium" htmlFor={`${uid}-cat`}>
              Kategori
            </label>
            <select
              id={`${uid}-cat`}
              className={field}
              value={category}
              onChange={(e) => setCategory(e.target.value as CtfCategory)}
            >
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
              aria-describedby={`${uid}-pts-hint`}
            />
            <p id={`${uid}-pts-hint`} className="text-ink-muted mt-1 text-sm">
              Skor dinamis: {preview.map((p) => `tim ke-${p.n} ${p.pts}`).join(", ")}
              {difficulty === "final" ? ". Challenge Final tidak turun." : "."}
              {!isNew && base.solves > 0 ? ` Sekarang ${base.pointsNow} untuk solve berikutnya.` : ""}
            </p>
          </div>
          <div>
            <label className="text-ink-muted text-base font-medium" htmlFor={`${uid}-kind`}>
              Tipe jawaban
            </label>
            <select
              id={`${uid}-kind`}
              className={field}
              value={kind}
              onChange={(e) => setKind(e.target.value as CtfKind)}
            >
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
            <select
              id={`${uid}-phase`}
              className={field}
              value={phaseId}
              onChange={(e) => setPhaseId(e.target.value)}
            >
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
            <select
              id={`${uid}-unlock`}
              className={field}
              value={unlockMode}
              onChange={(e) => setUnlockMode(e.target.value as "open" | "phase")}
            >
              <option value="open">Terbuka sejak kompetisi mulai</option>
              <option value="phase">Terbuka saat fasenya tiba</option>
            </select>
          </div>
          <div>
            <label className="text-ink-muted text-base font-medium" htmlFor={`${uid}-pos`}>
              Urutan dalam fase
            </label>
            <input
              id={`${uid}-pos`}
              className={field}
              inputMode="numeric"
              value={position}
              onChange={(e) => setPosition(e.target.value.replace(/\D/g, ""))}
            />
          </div>
          <div className="md:col-span-2">
            <label className="text-ink-muted text-base font-medium" htmlFor={`${uid}-desc`}>
              Deskripsi (teks polos)
            </label>
            <textarea
              id={`${uid}-desc`}
              className={area}
              rows={6}
              maxLength={8000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          <div className="md:col-span-2">
            <label className="text-ink-muted text-base font-medium" htmlFor={`${uid}-ins`}>
              Instruksi dan format jawaban
            </label>
            <textarea
              id={`${uid}-ins`}
              className={area}
              rows={3}
              maxLength={4000}
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
            />
          </div>
          {kind === "choice" ? (
            <div className="md:col-span-2">
              <label className="text-ink-muted text-base font-medium" htmlFor={`${uid}-opts`}>
                Opsi pilihan ganda (satu per baris, 2 sampai 8). Flag benar harus sama dengan salah satu opsi.
              </label>
              <textarea
                id={`${uid}-opts`}
                className={area}
                rows={4}
                value={options}
                onChange={(e) => setOptions(e.target.value)}
              />
            </div>
          ) : null}
        </div>
      </Card>

      {kind === "terminal" ? (
        <Card>
          <CardHeader eyebrow="Peserta mengetik perintah" title="Terminal" />
          <p className="text-ink-muted mb-4 text-base">
            Peserta memakai terminal simulasi (tidak ada shell sungguhan) untuk menemukan flag, lalu
            menulisnya di form jawaban. Sistem file di bawah hanya bisa dibaca; kamu menentukan perintah mana
            yang boleh dipakai.
          </p>
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <label className="text-ink-muted text-base font-medium" htmlFor={`${uid}-tintro`}>
                Intro (tampil di atas terminal)
              </label>
              <input
                id={`${uid}-tintro`}
                className={field}
                maxLength={TERMINAL_LIMITS.intro}
                value={tIntro}
                onChange={(e) => setTIntro(e.target.value)}
              />
            </div>
            <div>
              <label className="text-ink-muted text-base font-medium" htmlFor={`${uid}-tstart`}>
                Folder awal
              </label>
              <input
                id={`${uid}-tstart`}
                className={`${field} font-mono`}
                value={tStart}
                onChange={(e) => setTStart(e.target.value)}
                aria-invalid={startClean === null ? true : undefined}
              />
              {startClean === null ? (
                <p className="text-bad-text mt-1 text-sm font-semibold">
                  Path absolut tanpa .., mis. /home/ctf
                </p>
              ) : null}
            </div>
          </div>

          <p className="text-ink-muted mt-5 text-base font-medium">
            Perintah yang diizinkan (muncul di perintah help peserta)
          </p>
          <ul className="mt-2 grid gap-1 md:grid-cols-2">
            {TERMINAL_COMMANDS.map((c) => (
              <li key={c.name}>
                <label className="rounded-control hover:bg-soft flex min-h-11 cursor-pointer items-start gap-3 px-3 py-2 text-base">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={tAllowed.includes(c.name)}
                    onChange={() => toggleCommand(c.name)}
                  />
                  <span className="min-w-0">
                    <span className="text-ink block font-mono text-sm font-semibold">{c.usage}</span>
                    <span className="text-ink-muted block text-sm">{c.desc}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>

          <label className="text-ink-muted mt-5 block text-base font-medium" htmlFor={`${uid}-tspec`}>
            File dan perintah skrip
          </label>
          <p className="text-ink-muted mb-2 text-sm">
            <code className="font-mono">=== /path/file</code> lalu isinya;{" "}
            <code className="font-mono">=== /path/folder/</code> untuk folder kosong;{" "}
            <code className="font-mono">=== $ perintah :: keterangan</code> lalu output tetap (perintah
            khusus, mis. nmap). Folder induk dibuat otomatis.
          </p>
          <textarea
            id={`${uid}-tspec`}
            className={`${area} font-mono`}
            rows={14}
            spellCheck={false}
            value={tSpec}
            placeholder={SPEC_PLACEHOLDER}
            onChange={(e) => setTSpec(e.target.value)}
            aria-describedby={`${uid}-tspec-info`}
          />
          <div id={`${uid}-tspec-info`} className="mt-2 flex flex-col gap-1">
            {spec.issues.length > 0 ? (
              <ul role="alert" className="flex flex-col gap-1">
                {spec.issues.map((i, k) => (
                  <li key={k} className="text-bad-text text-sm font-semibold">
                    Baris {i.line}: {i.message}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-ink-muted text-sm">
                {spec.files.filter((f) => !f.isDir).length} file, {spec.scripts.length} perintah skrip
                {spec.files.length === 0 ? ". Tambahkan minimal satu file." : "."}
              </p>
            )}
            {specTree(spec.files).length > 0 ? (
              <p className="text-ink-muted font-mono text-xs break-words">
                {specTree(spec.files).join("  ")}
              </p>
            ) : null}
          </div>

          <p className="text-ink-muted mt-5 text-base font-medium">Perintah yang muncul di help peserta</p>
          <ul className="mt-2 flex flex-wrap gap-2">
            {cuePreview.length === 0 ? (
              <li className="text-ink-muted text-sm">Belum ada perintah yang diizinkan.</li>
            ) : null}
            {cuePreview.map((c) => (
              <li
                key={c.cmd}
                className="bg-field border-line rounded-control border px-3 py-1.5 font-mono text-xs"
              >
                {c.cmd}
              </li>
            ))}
          </ul>

          <p className="text-ink-muted mt-5 text-base font-medium">Coba terminal</p>
          {initial && base.kind === "terminal" && sandboxConfig ? (
            <div className="mt-2">
              <CtfTerminal
                key={`${initial.id}-${base.solves}`}
                challengeId={initial.id}
                config={sandboxConfig}
                run={runAdminTerminal}
                persist={false}
              />
              <p className="text-ink-muted mt-2 text-sm">
                Kotak coba memakai versi yang SUDAH tersimpan. Simpan dulu bila baru mengubah file atau
                perintah.
              </p>
            </div>
          ) : (
            <p className="text-ink-muted mt-1 text-sm">
              Simpan challenge dulu, lalu kotak coba muncul di sini.
            </p>
          )}
        </Card>
      ) : null}

      <Card>
        <CardHeader eyebrow="Soal berantai (maks. 5)" title="Prasyarat" />
        <p className="text-ink-muted mb-3 text-base">
          Challenge ini baru terbuka bagi tim setelah <strong>semua</strong> prasyarat yang dipilih
          diselesaikan (berlaku di atas aturan fase). Prasyarat yang belum terbit diabaikan. Rantai yang
          berputar ditolak.
        </p>
        {others.length === 0 ? (
          <p className="text-ink-muted text-base">Belum ada challenge lain.</p>
        ) : (
          <ul className="grid max-h-72 gap-1 overflow-y-auto md:grid-cols-2" aria-label="Pilih prasyarat">
            {others.map((o) => {
              const on = requires.includes(o.id);
              return (
                <li key={o.id}>
                  <label className="rounded-control hover:bg-soft flex min-h-11 cursor-pointer items-center gap-3 px-3 text-base">
                    <input
                      type="checkbox"
                      checked={on}
                      disabled={!on && requires.length >= 5}
                      onChange={() => toggleRequire(o.id)}
                    />
                    <span className="text-ink min-w-0 flex-1 truncate">{o.title}</span>
                    <span className="text-ink-muted text-sm">{STATUS_LABEL[o.status]}</span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
        {requires.length > 0 ? (
          <p className="text-ink-muted mt-2 text-sm">{requires.length} prasyarat dipilih.</p>
        ) : null}
      </Card>

      <Card>
        <CardHeader eyebrow="Rahasia, tidak tampil ke peserta" title="Flag" />
        <label className="text-ink-muted text-base font-medium" htmlFor={`${uid}-flags`}>
          Satu per baris. Semua variasi yang ditulis dianggap benar; huruf besar/kecil dan pembungkus FLAG
          {"{ }"} diabaikan saat memeriksa.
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
        {kind !== "choice" && shortFlags(lines(flags)).length > 0 ? (
          <p role="status" className="text-warn-text mt-2 text-sm">
            Flag terlalu pendek ({shortFlags(lines(flags)).join(", ")}): mudah ditebak berulang-ulang. Pakai minimal{" "}
            {MIN_FLAG_LENGTH} karakter atau bentuk FLAG{"{...}"} yang panjang.
          </p>
        ) : null}
        {initial ? (
          <div className="mt-4 flex flex-col gap-2">
            <p className="text-ink-muted text-base font-medium">
              Uji flag tersimpan (tidak mencatat submission atau poin)
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <input
                aria-label="Jawaban uji"
                className={`${field} max-w-sm font-mono`}
                value={probe}
                onChange={(e) => setProbe(e.target.value)}
                autoComplete="off"
              />
              <Button
                variant="secondary"
                onClick={() => void runProbe()}
                loading={probing}
                loadingText="Menguji…"
                disabled={probe.trim() === ""}
              >
                <FlaskConical className="size-5" aria-hidden />
                Uji
              </Button>
              {probeResult !== null ? (
                <span
                  role="status"
                  className={probeResult ? "text-ok-text font-semibold" : "text-bad-text font-semibold"}
                >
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
                onChange={(e) =>
                  setHints((hs) => hs.map((x, j) => (j === i ? { ...x, body: e.target.value } : x)))
                }
              />
              <input
                aria-label={`Penalti hint ${i + 1} (poin)`}
                className={field}
                inputMode="numeric"
                value={h.cost}
                onChange={(e) =>
                  setHints((hs) =>
                    hs.map((x, j) => (j === i ? { ...x, cost: e.target.value.replace(/\D/g, "") } : x)),
                  )
                }
              />
              <Button
                variant="ghost"
                size="iconSm"
                aria-label={`Hapus hint ${i + 1}`}
                onClick={() => setHints((hs) => hs.filter((_, j) => j !== i))}
              >
                <Trash2 className="size-4" aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
        <p className="text-ink-muted mt-2 text-sm">
          Penalti = poin yang dikurangi bila tim membukanya. Di fase bertanda hint gratis, biayanya otomatis
          0.
        </p>
        <Button
          className="mt-3"
          variant="soft"
          disabled={hints.length >= 5}
          onClick={() => setHints((hs) => [...hs, { body: "", cost: "10" }])}
        >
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
                onChange={(e) =>
                  setAttachments((as) => as.map((x, j) => (j === i ? { ...x, url: e.target.value } : x)))
                }
              />
              <input
                aria-label={`Keterangan lampiran ${i + 1}`}
                className={field}
                value={a.label}
                placeholder="Keterangan gambar"
                onChange={(e) =>
                  setAttachments((as) => as.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))
                }
              />
              <Button
                variant="ghost"
                size="iconSm"
                aria-label={`Hapus lampiran ${i + 1}`}
                onClick={() => setAttachments((as) => as.filter((_, j) => j !== i))}
              >
                <Trash2 className="size-4" aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
        <p className="text-ink-muted mt-2 text-sm">
          Berkas lokal taruh di folder public/ctf/ lalu tulis /ctf/nama-berkas.png.
        </p>
        <Button
          className="mt-3"
          variant="soft"
          disabled={attachments.length >= 5}
          onClick={() => setAttachments((as) => [...as, { url: "", label: "" }])}
        >
          <Plus className="size-5" aria-hidden />
          Tambah lampiran
        </Button>
      </Card>

      <Card>
        {needsReason ? (
          <div className="mb-4">
            <label className="text-ink-muted text-base font-medium" htmlFor={`${uid}-reason`}>
              Alasan perubahan (wajib bila mengubah poin, flag, prasyarat, atau isi terminal setelah kompetisi
              mulai)
            </label>
            <input
              id={`${uid}-reason`}
              className={field}
              maxLength={300}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
        ) : null}
        {error ? (
          <p role="alert" className="text-bad-text mb-3 text-base font-semibold">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-ink-muted text-sm">
            {!isNew && base.solves > 0
              ? `${base.solves} tim sudah menyelesaikan challenge ini; flag dikunci.`
              : "Challenge baru berstatus Draft sampai diterbitkan."}
          </p>
          <Button
            size="lg"
            onClick={() => void save()}
            loading={busy}
            loadingText="Menyimpan…"
            disabled={!valid}
          >
            Simpan
          </Button>
        </div>
      </Card>
    </div>
  );
}
