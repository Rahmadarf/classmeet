import type { NextConfig } from "next";
import path from "node:path";

const nextConfig: NextConfig = {
  /* config options here */
  experimental: {
    agentFeedback: true,
  },
  // Akses dev lewat IP LAN (mis. http://192.192.2.246:3000) diblokir Next secara bawaan: tanpa entri ini JS halaman
  // tidak termuat (403). Hanya berlaku di `next dev`. Pola `*` = satu bagian alamat IP, jadi
  // IP laptop yang berubah (DHCP) di subnet ini tetap diizinkan; tambahkan subnet lain bila perlu.
  // CLASSMEET_PUBLIC_HOSTS = nama host publik (dipisah koma), mis. app.contoh.com untuk Cloudflare Tunnel.
  allowedDevOrigins: [
    "192.192.2.*",
    "192.168.*.*",
    ...(process.env.CLASSMEET_PUBLIC_HOSTS ?? "")
      .split(",")
      .map((h) => h.trim())
      .filter(Boolean),
  ],
  // Pengumpulan lomba hari pertama ada di /submit (di luar /team, masuk lewat scan QR). Alamat lama di bawah /team dialihkan
  // supaya tautan yang sudah tersebar tidak mati. Sementara (307), bukan permanen. Redirect config berjalan sebelum proxy.ts.
  redirects() {
    return [
      { source: "/team/submit", destination: "/submit", permanent: false },
      { source: "/team/submit/:contest(scratch|website)", destination: "/submit/:contest", permanent: false },
      // Fitur kartu dinamai Remember Card (slug remember-card): alamat lama dialihkan supaya tautan dan layar yang sudah terpasang tidak mati.
      { source: "/guard/judi", destination: "/guard/remember-card", permanent: false },
      { source: "/admin/judi", destination: "/admin/remember-card", permanent: false },
      { source: "/display/judi", destination: "/display/remember-card", permanent: false },
      { source: "/dev/display-judi", destination: "/dev/display-remember-card", permanent: false },
    ];
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    // Ada package-lock.json di folder home; kunci root ke proyek ini.
    root: path.resolve(__dirname),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
