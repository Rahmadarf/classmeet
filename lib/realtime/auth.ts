import type { Identity } from "./hub";
import type { Role } from "./protocol";

const ROLES: readonly Role[] = ["admin", "guard", "pic", "team", "display"];

export type AuthenticatorOptions = {
  /** Alamat GoTrue/PostgREST yang terjangkau server (SUPABASE_INTERNAL_URL, atau URL publik). */
  url: string;
  anonKey: string;
  /** Kunci service role: hanya untuk membaca `profiles.role`; tidak pernah dikirim ke browser. */
  serviceKey: string;
  fetchImpl?: typeof fetch;
  /** Lama hasil disimpan per token (ms); token yang sama tidak divalidasi berulang saat browser menyambung ulang. */
  cacheMs?: number;
  now?: () => number;
};

/**
 * Memvalidasi token akses Supabase milik browser: GoTrue (`/auth/v1/user`) memastikan token sah dan belum kedaluwarsa, lalu peran dibaca
 * dari `profiles` (PostgREST dengan kunci service). Tanpa JWT_SECRET di aplikasi. Mengembalikan null untuk token tidak sah, tanpa melempar.
 */
export function createAuthenticator(o: AuthenticatorOptions): (token: string) => Promise<Identity | null> {
  const f = o.fetchImpl ?? fetch;
  const now = o.now ?? Date.now;
  const cacheMs = o.cacheMs ?? 60_000;
  const base = o.url.replace(/\/+$/, "");
  const cache = new Map<string, { identity: Identity; at: number }>();

  return async (token) => {
    const hit = cache.get(token);
    if (hit && now() - hit.at < cacheMs) return hit.identity;
    try {
      const u = await f(`${base}/auth/v1/user`, {
        headers: { apikey: o.anonKey, Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(5000),
      });
      if (!u.ok) return null;
      const user = (await u.json()) as { id?: unknown };
      if (typeof user.id !== "string" || !/^[0-9a-f-]{36}$/i.test(user.id)) return null;
      const p = await f(`${base}/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}&select=role`, {
        headers: { apikey: o.serviceKey, Authorization: `Bearer ${o.serviceKey}` },
        signal: AbortSignal.timeout(5000),
      });
      if (!p.ok) return null;
      const rows = (await p.json()) as { role?: unknown }[];
      const role = rows[0]?.role;
      if (typeof role !== "string" || !(ROLES as readonly string[]).includes(role)) return null;
      const identity: Identity = { userId: user.id.toLowerCase(), role: role as Role };
      cache.set(token, { identity, at: now() });
      if (cache.size > 5000)
        for (const k of cache.keys()) {
          cache.delete(k);
          if (cache.size <= 4000) break;
        }
      return identity;
    } catch {
      return null;
    }
  };
}
