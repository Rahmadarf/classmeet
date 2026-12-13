"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ctfHeartbeat, reportCtfEvent } from "@/app/ctf/actions";
import { AwayScreen, GateScreen } from "@/components/ctf/ctf-guard-screens";
import {
  awayKind,
  guardEnabled,
  isBulkInsert,
  isTeleportClick,
  KIND_LABEL,
  logoutLocked,
  monitoring,
  newEventKey,
  stepEpisode,
  violationMessage,
  type GuardSnapshot,
  type IntegrityState,
  type LogKind,
  type ReportKind,
  type ReportOutcome,
  type ViolationKind,
} from "@/lib/ctf/integrity";

/**
 * Penjaga integritas halaman CTF tim (scripts/sql/ctf-integrity.sql). Peramban TIDAK bisa melarang peserta pindah tab atau window;
 * yang dilakukan di sini adalah mendeteksi dan melapor, sedangkan pemotongan poin diputuskan database. Selama mode `log` atau
 * `strict` dan kompetisi belum selesai:
 *   - layar masuk "Mode ujian" menutup halaman sampai peserta menekan Mulai (gestur untuk meminta layar penuh);
 *   - satu kepergian (tab disembunyikan, window kehilangan fokus >1,5 dtk, atau keluar layar penuh) = satu laporan, lalu layar
 *     penghalang menampilkan hasilnya dan tombol kembali;
 *   - tab kedua (BroadcastChannel), salin/tempel, offline, dan sinyal otomatisasi (teks masuk sekaligus, klik tanpa gerak mouse, webdriver) dicatat; menu klik kanan dan pintasan devtools dinonaktifkan;
 *   - tombol Keluar disembunyikan (mode ketat) lewat `useLogoutLocked`.
 * Detak ±20 detik mendaftarkan perangkat utama dan memperbarui mode/jadwal dari server. Mode `off` membuat semuanya tidak aktif.
 */
const ENTERED_KEY = "ctf-exam-entered";
const DEVICE_KEY = "ctf-device";
const HEARTBEAT_MS = 20_000;
const BLUR_GRACE_MS = 1_500;
const SECOND_TAB_WAIT_MS = 1_200;
const LOG_THROTTLE_MS = 10_000;
const FULLSCREEN_WAIT_MS = 3_000;
const MAX_PENDING = 20;

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

const GuardContext = createContext<{ locked: boolean }>({ locked: false });
/** True bila tombol Keluar harus disembunyikan (mode ketat, kompetisi berjalan atau dijeda). */
export const useLogoutLocked = (): boolean => useContext(GuardContext).locked;

type KeyboardApi = { lock?: (keys: string[]) => Promise<void>; unlock?: () => void };
const keyboard = (): KeyboardApi | undefined =>
  (navigator as Navigator & { keyboard?: KeyboardApi }).keyboard;

function readFlag(key: string): boolean {
  try {
    return window.sessionStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}
function writeFlag(key: string, on: boolean) {
  try {
    if (on) window.sessionStorage.setItem(key, "1");
    else window.sessionStorage.removeItem(key);
  } catch {
    // abaikan: penyimpanan tidak tersedia
  }
}

let memoryDevice: string | null = null;
function deviceId(): string {
  try {
    let d = window.localStorage.getItem(DEVICE_KEY);
    if (!d || d.length < 8) {
      d = newEventKey().replace(/^e-/, "").replace(/-/g, "").slice(0, 32);
      window.localStorage.setItem(DEVICE_KEY, d);
    }
    return d;
  } catch {
    memoryDevice ??= newEventKey().replace(/^e-/, "").replace(/-/g, "").slice(0, 32);
    return memoryDevice;
  }
}

async function enterFullscreen(): Promise<boolean> {
  try {
    // Beberapa peramban/penampil tidak pernah menyelesaikan janji ini (tertanam, izin ditahan): jangan menahan peserta di layar masuk.
    await Promise.race([
      document.documentElement.requestFullscreen({ navigationUI: "hide" }),
      new Promise<never>((_, reject) =>
        window.setTimeout(() => reject(new Error("fullscreen timeout")), FULLSCREEN_WAIT_MS),
      ),
    ]);
  } catch {
    return false;
  }
  try {
    await keyboard()?.lock?.(["Escape"]); // Chromium: Esc tidak langsung keluar dari layar penuh (tahan 2 detik)
  } catch {
    // tidak didukung: abaikan
  }
  return true;
}

async function leaveFullscreen() {
  try {
    keyboard()?.unlock?.();
    if (document.fullscreenElement) await document.exitFullscreen();
  } catch {
    // abaikan
  }
}

export function CtfGuard({
  initial,
  children,
}: {
  initial: IntegrityState | null;
  children: React.ReactNode;
}) {
  const [integ, setInteg] = useState<IntegrityState | null>(initial);
  const [armed, setArmed] = useState(false);
  const [resuming, setResuming] = useState(false);
  const [fs, setFs] = useState(false);
  const [fsDenied, setFsDenied] = useState(false); // peramban menolak layar penuh: tidak dituntut lagi
  const [away, setAway] = useState<{ message: string; detail: string | null } | null>(null);

  const awayRef = useRef(false);
  const focusedRef = useRef(true);
  const fsRequiredRef = useRef(true);
  const blurTimer = useRef<number | undefined>(undefined);
  const pending = useRef<{ key: string; kind: ReportKind }[]>([]);
  const lastLog = useRef<Partial<Record<LogKind, number>>>({});
  const reloadPending = useRef(false);

  const mode = integ?.mode ?? "off";
  const state = integ?.state ?? "setup";
  const enabled = integ !== null && guardEnabled(mode, state);
  const mon = integ !== null && monitoring(mode, state);
  const locked = integ !== null && logoutLocked(mode, state);

  // Pada pemuatan: sudah masuk (mis. pindah halaman CTF atau muat ulang)? Layar penuh yang masih aktif berarti langsung siaga.
  useIsoLayoutEffect(() => {
    const supported = document.fullscreenEnabled === true;
    const entered = readFlag(ENTERED_KEY);
    setFs(supported);
    setResuming(entered);
    if (entered && (!supported || document.fullscreenElement)) setArmed(true);
    if (entered) {
      const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
      reloadPending.current = nav?.type === "reload";
    }
  }, []);

  const report = useCallback(
    async (kind: ReportKind, key: string = newEventKey()): Promise<ReportOutcome | null> => {
      const res = await reportCtfEvent({ key, kind }).catch(() => null);
      if (!res || (!res.ok && res.retryable)) {
        pending.current = [...pending.current, { key, kind }].slice(-MAX_PENDING); // dikirim ulang dengan kunci yang sama (idempoten)
        return null;
      }
      if (!res.ok) return null;
      const o = res.data;
      if (o.recorded)
        setInteg((p) => (p ? { ...p, violations: o.violations, nextPenalty: o.nextPenalty } : p));
      return o;
    },
    [],
  );

  // Detak: mendaftarkan perangkat, menyegarkan mode/jadwal/hitungan, dan mengirim ulang laporan yang tertunda.
  useEffect(() => {
    if (initial === null) return; // ctf-integrity.sql belum dimuat: penjaga tidak tersedia
    let stop = false;
    const tick = async () => {
      const queued = pending.current;
      pending.current = [];
      for (const q of queued) await report(q.kind, q.key);
      const res = await ctfHeartbeat({ device: deviceId() }).catch(() => null);
      if (!stop && res?.ok) setInteg(res.data);
    };
    void tick();
    const id = window.setInterval(() => void tick(), HEARTBEAT_MS);
    const onVisible = () => {
      if (!document.hidden) void tick();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stop = true;
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [initial, report]);

  const handleAway = useCallback(
    async (kind: ViolationKind) => {
      setAway({ message: "Kamu meninggalkan halaman ujian.", detail: KIND_LABEL[kind] });
      const o = await report(kind);
      if (o?.recorded) setAway({ message: violationMessage(o), detail: KIND_LABEL[kind] });
      else if (!o)
        setAway({
          message: "Kamu meninggalkan halaman ujian.",
          detail: `${KIND_LABEL[kind]} · tercatat saat koneksi kembali`,
        });
    },
    [report],
  );

  const evaluate = useCallback(() => {
    const supported = document.fullscreenEnabled === true && fsRequiredRef.current;
    const snap: GuardSnapshot = {
      hidden: document.hidden,
      focused: focusedRef.current,
      fullscreen: supported ? Boolean(document.fullscreenElement) : null,
    };
    const step = stepEpisode(awayRef.current, awayKind(snap));
    awayRef.current = step.away;
    if (step.report) void handleAway(step.report);
  }, [handleAway]);

  // Pemantauan kepergian: tab, window, layar penuh.
  useEffect(() => {
    if (!mon || !armed) return;
    awayRef.current = false;
    focusedRef.current = true;
    const onBlur = () => {
      window.clearTimeout(blurTimer.current);
      blurTimer.current = window.setTimeout(() => {
        if (!document.hasFocus()) {
          focusedRef.current = false;
          evaluate();
        }
      }, BLUR_GRACE_MS);
    };
    const onFocus = () => {
      window.clearTimeout(blurTimer.current);
      focusedRef.current = true;
      evaluate();
    };
    const onVisibility = () => {
      if (!document.hidden) focusedRef.current = document.hasFocus();
      evaluate();
    };
    document.addEventListener("visibilitychange", onVisibility);
    document.addEventListener("fullscreenchange", evaluate);
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearTimeout(blurTimer.current);
      document.removeEventListener("visibilitychange", onVisibility);
      document.removeEventListener("fullscreenchange", evaluate);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
    };
  }, [mon, armed, evaluate]);

  // Tab kedua: tab baru yang mendapat jawaban dari tab lain melapor dirinya sebagai tab kedua.
  useEffect(() => {
    if (!mon || !armed || typeof BroadcastChannel === "undefined") return;
    const me = newEventKey();
    const channel = new BroadcastChannel("ctf-guard");
    const helloAt = Date.now();
    let reported = false;
    channel.onmessage = (ev: MessageEvent<{ type?: string; id?: string }>) => {
      const m = ev.data;
      if (!m || m.id === me) return;
      if (m.type === "hello") channel.postMessage({ type: "here", id: me });
      else if (m.type === "here" && !reported && Date.now() - helloAt < SECOND_TAB_WAIT_MS) {
        reported = true;
        void handleAway("second_tab");
      }
    };
    channel.postMessage({ type: "hello", id: me });
    return () => channel.close();
  }, [mon, armed, handleAway]);

  // Pengerasan ringan: klik kanan dan pintasan devtools dimatikan; salin, tempel, offline, dan muat ulang dicatat.
  useEffect(() => {
    if (!mon || !armed) return;
    const logOnce = (kind: LogKind) => {
      const now = Date.now();
      if (now - (lastLog.current[kind] ?? 0) < LOG_THROTTLE_MS) return;
      lastLog.current[kind] = now;
      void report(kind);
    };
    if (reloadPending.current) {
      reloadPending.current = false;
      logOnce("reload");
    }
    const onContext = (e: Event) => e.preventDefault();
    const onKey = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      const mod = e.ctrlKey || e.metaKey;
      if (
        k === "f12" ||
        (mod && e.shiftKey && ["i", "j", "c"].includes(k)) ||
        (mod && k === "u") ||
        (e.metaKey && e.altKey && k === "i")
      )
        e.preventDefault();
    };
    const onCopy = () => logOnce("copy");
    const onPaste = () => logOnce("paste");
    const onOffline = () => logOnce("offline");
    // Sinyal otomatisasi (hanya dicatat): teks panjang masuk sekaligus, klik yang melompat tanpa gerak mouse, peramban webdriver.
    if (navigator.webdriver === true) logOnce("webdriver");
    let lastPointer: { x: number; y: number } | null = null;
    const onPointerMove = (e: PointerEvent) => {
      lastPointer = { x: e.clientX, y: e.clientY };
    };
    const onPointerDown = (e: PointerEvent) => {
      if (isTeleportClick(lastPointer, { x: e.clientX, y: e.clientY }, e.pointerType)) logOnce("bot_click");
      lastPointer = { x: e.clientX, y: e.clientY };
    };
    const onInput = (e: Event) => {
      const ie = e as InputEvent;
      if (isBulkInsert(ie.inputType, ie.data)) logOnce("bot_input");
    };
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!locked) return;
      e.preventDefault();
      e.returnValue = "";
    };
    document.addEventListener("contextmenu", onContext);
    document.addEventListener("keydown", onKey);
    document.addEventListener("copy", onCopy);
    document.addEventListener("paste", onPaste);
    document.addEventListener("pointermove", onPointerMove, true);
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("input", onInput, true);
    window.addEventListener("offline", onOffline);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      document.removeEventListener("contextmenu", onContext);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("paste", onPaste);
      document.removeEventListener("pointermove", onPointerMove, true);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("input", onInput, true);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [mon, armed, locked, report]);

  // Selesai atau mode dimatikan: lepaskan layar penuh dan layar masuk, Keluar kembali.
  const released = integ !== null && !enabled;
  const [wasReleased, setWasReleased] = useState(false);
  if (released !== wasReleased) {
    // Pola "ubah state saat render" (bukan di efek): kembali ke keadaan awal begitu penjaga dilepas.
    setWasReleased(released);
    if (released) {
      setArmed(false);
      setAway(null);
    }
  }
  useEffect(() => {
    if (!released) return;
    writeFlag(ENTERED_KEY, false);
    void leaveFullscreen();
  }, [released]);

  const start = useCallback(async () => {
    if (fs && !(await enterFullscreen())) {
      fsRequiredRef.current = false; // layar penuh ditolak peramban: jangan dituntut
      setFsDenied(true);
    }
    writeFlag(ENTERED_KEY, true);
    setResuming(true);
    setArmed(true);
  }, [fs]);

  const back = useCallback(async () => {
    if (document.fullscreenEnabled && fsRequiredRef.current && !document.fullscreenElement)
      await enterFullscreen();
    setAway(null);
    evaluate();
  }, [evaluate]);

  const ctx = useMemo(() => ({ locked }), [locked]);
  const fullscreenSupported = fs && !fsDenied;

  return (
    <GuardContext.Provider value={ctx}>
      {children}
      {enabled && integ && !armed ? (
        <GateScreen
          integrity={integ}
          resuming={resuming}
          fullscreenSupported={fullscreenSupported}
          onStart={() => void start()}
        />
      ) : null}
      {enabled && integ && armed && away ? (
        <AwayScreen
          message={away.message}
          detail={away.detail}
          fullscreenSupported={fullscreenSupported}
          onBack={() => void back()}
        />
      ) : null}
    </GuardContext.Provider>
  );
}
