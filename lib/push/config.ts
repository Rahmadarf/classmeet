/** Konfigurasi VAPID dari lingkungan; null bila kunci belum diisi (alarm push dimatikan, aplikasi tetap jalan). */
export type VapidConfig = { publicKey: string; privateKey: string; subject: string };

export function vapidFromEnv(env: Record<string, string | undefined> = process.env): VapidConfig | null {
  const publicKey = (env.VAPID_PUBLIC_KEY ?? env.NEXT_PUBLIC_VAPID_PUBLIC_KEY)?.trim();
  const privateKey = env.VAPID_PRIVATE_KEY?.trim();
  if (!publicKey || !privateKey) return null;
  return { publicKey, privateKey, subject: vapidSubject(env) };
}

/**
 * Subjek VAPID: `VAPID_SUBJECT` bila diisi (mailto: atau https://); selain itu alamat publik aplikasi (https://<host pertama CLASSMEET_PUBLIC_HOSTS>);
 * terakhir alamat generik. Subjek dikirim ke layanan push (Google/Apple), jadi JANGAN memakai alamat email pribadi tanpa sengaja.
 */
export function vapidSubject(env: Record<string, string | undefined> = process.env): string {
  const given = env.VAPID_SUBJECT?.trim();
  if (given && (given.startsWith("mailto:") || given.startsWith("https://"))) return given;
  const host = env.CLASSMEET_PUBLIC_HOSTS?.split(",")[0]?.trim();
  if (host && /^[a-z0-9.-]+$/i.test(host) && host.includes(".")) return `https://${host}`;
  return "mailto:noreply@classmeet.invalid";
}
