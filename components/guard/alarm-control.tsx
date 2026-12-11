"use client";

import { Bell } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { removePushSubscription, savePushSubscription, sendTestPush } from "@/app/guard/push-actions";
import { Button } from "@/components/ui/button";
import { unlockAudio } from "@/lib/guard/alarm-audio";
import {
  plainSub,
  pushSupport,
  registerAlarmWorker,
  subscribePush,
  type PushSupport,
} from "@/lib/push/client";

const PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "";

type State = "checking" | PushSupport | "no-key" | "denied" | "off" | "on";

/**
 * Kontrol kecil alarm timer pos (satu baris, tanpa banner): "Aktifkan alarm" mendaftarkan HP ini untuk push saat waktu pos habis (browser mewajibkan
 * ketukan pengguna untuk izin notifikasi); sesudah aktif tampil "Alarm aktif · Tes · Matikan". iPhone harus memasang situs ke Layar Utama dulu (syarat iOS).
 * Alarm itu sendiri (push dan dering di halaman) ada di server/service worker dan `useRoundAlarm`.
 */
export function AlarmControl() {
  const [state, setState] = useState<State>("checking");
  const [busy, setBusy] = useState(false);

  // Periksa keadaan awal; bila sudah diizinkan dan berlangganan, daftarkan ulang diam-diam (endpoint bisa berganti).
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const support = pushSupport();
      if (support !== "ready") return void (!cancelled && setState(support));
      if (!PUBLIC_KEY) return void (!cancelled && setState("no-key"));
      if (Notification.permission === "denied") return void (!cancelled && setState("denied"));
      if (Notification.permission !== "granted") return void (!cancelled && setState("off"));
      try {
        const reg = await registerAlarmWorker();
        const existing = await reg.pushManager.getSubscription();
        const sub = existing ? plainSub(existing) : null;
        if (sub) {
          void savePushSubscription(sub);
          if (!cancelled) setState("on");
        } else if (!cancelled) setState("off");
      } catch {
        if (!cancelled) setState("off");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const enable = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    unlockAudio();
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setState(permission === "denied" ? "denied" : "off");
        return;
      }
      const reg = await registerAlarmWorker();
      const sub = await subscribePush(reg, PUBLIC_KEY);
      if (!sub) throw new Error("langganan kosong");
      const res = await savePushSubscription(sub);
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      setState("on");
      toast.success("Alarm aktif di HP ini.");
    } catch {
      toast.error("Alarm gagal diaktifkan. Coba lagi.");
    } finally {
      setBusy(false);
    }
  }, [busy]);

  const test = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await sendTestPush();
      if (!res.ok) toast.error(res.message);
      else if (res.data.total === 0) toast.error("Belum ada HP yang terdaftar. Aktifkan alarm dulu.");
      else if (res.data.sent === 0) toast.error("Push tes gagal terkirim. Coba aktifkan ulang alarm.");
      else toast.success("Push tes dikirim. Periksa notifikasi HP.");
    } catch {
      toast.error("Koneksi bermasalah. Coba lagi.");
    } finally {
      setBusy(false);
    }
  }, [busy]);

  const disable = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.getRegistration("/");
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        await removePushSubscription({ endpoint: sub.endpoint });
        await sub.unsubscribe();
      }
      setState("off");
      toast.success("Alarm dimatikan di HP ini.");
    } catch {
      toast.error("Gagal mematikan alarm. Coba lagi.");
    } finally {
      setBusy(false);
    }
  }, [busy]);

  if (state === "checking" || state === "no-key") return null;
  if (state === "unsupported")
    return <p className="text-ink-muted text-sm">Browser ini tidak mendukung alarm notifikasi.</p>;
  if (state === "needs-install")
    return (
      <p className="text-ink-muted text-sm">
        Alarm di iPhone: buka menu Bagikan, pilih Tambahkan ke Layar Utama, lalu buka lewat ikon itu dan aktifkan alarm.
      </p>
    );
  if (state === "denied")
    return <p className="text-ink-muted text-sm">Notifikasi diblokir. Izinkan di pengaturan situs browser agar alarm bisa berbunyi.</p>;
  if (state === "off")
    return (
      <div>
        <Button variant="soft" size="sm" loading={busy} loadingText="Mengaktifkan…" onClick={() => void enable()}>
          <Bell className="size-4" aria-hidden /> Aktifkan alarm waktu habis
        </Button>
      </div>
    );
  return (
    <p className="text-ink-muted flex flex-wrap items-center gap-x-1 text-sm">
      <Bell className="text-ok-text size-4" aria-hidden />
      <span className="text-ink font-semibold">Alarm aktif</span>
      <span aria-hidden>·</span>
      <button type="button" disabled={busy} onClick={() => void test()} className="text-brand-text min-h-8 font-semibold underline-offset-2 hover:underline disabled:opacity-60">
        Tes
      </button>
      <span aria-hidden>·</span>
      <button type="button" disabled={busy} onClick={() => void disable()} className="min-h-8 underline-offset-2 hover:underline disabled:opacity-60">
        Matikan
      </button>
    </p>
  );
}
