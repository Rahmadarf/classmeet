/**
 * Pembantu sisi browser untuk alarm timer pos: dukungan, kunci VAPID → Uint8Array, daftar service worker, dan langganan push.
 * Dipanggil hanya dari komponen klien (butuh `navigator`/`window`).
 */
export type PushSupport = "unsupported" | "needs-install" | "ready";

export const isIos = (ua = typeof navigator === "undefined" ? "" : navigator.userAgent): boolean =>
  /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && typeof document !== "undefined" && "ontouchend" in document);

export function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  return window.matchMedia?.("(display-mode: standalone)").matches === true || nav.standalone === true;
}

/** `needs-install`: iPhone/iPad yang belum menambahkan situs ke Layar Utama (iOS hanya mengizinkan push untuk PWA terpasang). */
export function pushSupport(): PushSupport {
  if (typeof window === "undefined") return "unsupported";
  if (isIos() && !isStandalone()) return "needs-install";
  const ok = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  return ok ? "ready" : "unsupported";
}

/** Kunci publik VAPID (base64url) → bytes untuk `pushManager.subscribe`. */
export function urlBase64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export async function registerAlarmWorker(): Promise<ServiceWorkerRegistration> {
  const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  await navigator.serviceWorker.ready;
  return reg;
}

export type PlainSub = { endpoint: string; p256dh: string; auth: string };

/** PushSubscription → bentuk polos untuk dikirim ke server (kunci base64url). */
export function plainSub(sub: PushSubscription): PlainSub | null {
  const json = sub.toJSON();
  const p256dh = json.keys?.p256dh;
  const auth = json.keys?.auth;
  return json.endpoint && p256dh && auth ? { endpoint: json.endpoint, p256dh, auth } : null;
}

export async function subscribePush(reg: ServiceWorkerRegistration, publicKey: string): Promise<PlainSub | null> {
  const existing = await reg.pushManager.getSubscription();
  const sub =
    existing ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToBytes(publicKey) }));
  return plainSub(sub);
}
