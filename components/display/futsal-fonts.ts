import localFont from "next/font/local";

// Font layar futsal (Figma): Outfit untuk teks dan Bebas Neue untuk judul besar. Dihosting sendiri (subset latin, lisensi OFL, lihat app/fonts/FUTSAL-FONTS-LICENSE.txt)
// seperti Inter, jadi layar tidak butuh internet.
export const outfit = localFont({
  src: "../../app/fonts/outfit-latin-wght-normal.woff2",
  variable: "--font-outfit",
  weight: "100 900",
  display: "swap",
});

export const bebasNeue = localFont({
  src: "../../app/fonts/bebas-neue-latin-400-normal.woff2",
  variable: "--font-bebas",
  weight: "400",
  display: "swap",
});
