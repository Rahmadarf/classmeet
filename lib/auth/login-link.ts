import { createHash, randomBytes } from "node:crypto";

/**
 * Link masuk guard/PIC (scripts/sql/staff-login-links.sql). Token = 32 byte acak (base64url, 43 karakter) di URL `/masuk/<token>`;
 * database hanya menyimpan HASH-nya (SHA-256 hex). Token adalah kredensial: jangan dicatat di log atau disimpan di tempat lain.
 */
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

export function generateLoginToken(): string {
  return randomBytes(32).toString("base64url");
}

export function isLoginTokenShape(value: unknown): value is string {
  return typeof value === "string" && TOKEN_RE.test(value);
}

export function hashLoginToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/**
 * Alamat publik aplikasi dari header permintaan (di belakang tunnel/proxy: `x-forwarded-host` + `x-forwarded-proto`). Dipakai membentuk link
 * yang ditampilkan ke admin dan tujuan pengalihan. Bukan batas keamanan (hanya admin yang melihat hasilnya).
 */
export function originFromHeaders(get: (name: string) => string | null | undefined): string {
  const host = (get("x-forwarded-host") ?? get("host") ?? "localhost:3000").split(",")[0].trim();
  const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
  const protoHeader = (get("x-forwarded-proto") ?? "").split(",")[0].trim();
  const proto = protoHeader === "http" || protoHeader === "https" ? protoHeader : isLocal ? "http" : "https";
  return `${proto}://${host}`;
}

export function loginLinkUrl(origin: string, token: string): string {
  return `${origin.replace(/\/+$/, "")}/masuk/${token}`;
}

/** Pratinjau tautan (WhatsApp, Telegram, dll.) dan perayap membuka link tanpa pengguna: tidak dihitung sebagai pemakaian. */
export function isLinkPreviewBot(userAgent: string | null | undefined): boolean {
  if (!userAgent) return false;
  return /bot|crawler|spider|preview|whatsapp|telegram|facebookexternalhit|slack|discord|skype|curl|wget|headless/i.test(userAgent);
}

/**
 * Pembatas laju sederhana di memori (satu proses aplikasi): maksimal `max` KEGAGALAN per kunci (mis. IP) dalam `windowMs`. Mencegah
 * menebak token; token 256 bit sebenarnya tak bisa ditebak, ini hanya pagar tambahan terhadap beban dan penyalahgunaan.
 */
export class FailureLimiter {
  private hits = new Map<string, number[]>();
  constructor(
    private readonly max: number,
    private readonly windowMs: number,
  ) {}

  private prune(key: string, now: number): number[] {
    const list = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (list.length) this.hits.set(key, list);
    else this.hits.delete(key);
    return list;
  }

  blocked(key: string, now = Date.now()): boolean {
    return this.prune(key, now).length >= this.max;
  }

  fail(key: string, now = Date.now()): void {
    const list = this.prune(key, now);
    list.push(now);
    this.hits.set(key, list);
    // jaga ukuran peta
    if (this.hits.size > 5000) {
      for (const k of this.hits.keys()) {
        if (this.prune(k, now).length === 0) this.hits.delete(k);
        if (this.hits.size <= 4000) break;
      }
    }
  }
}
