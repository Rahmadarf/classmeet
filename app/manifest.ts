import type { MetadataRoute } from "next";

/**
 * Manifest PWA: supaya guard di iPhone bisa menambahkan situs ke Layar Utama (syarat iOS 16.4+ untuk menerima push alarm timer pos) dan Android
 * membukanya tanpa bilah alamat. Halaman awal = halaman pos guard.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Classmeet",
    short_name: "Classmeet",
    description: "Classmeet: papan pos untuk penjaga, dengan alarm saat waktu pos habis.",
    start_url: "/guard/scan",
    scope: "/",
    display: "standalone",
    background_color: "#F3F6FF",
    theme_color: "#F3F6FF",
    lang: "id",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
