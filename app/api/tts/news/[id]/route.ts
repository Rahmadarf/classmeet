import { speechParts } from "@/lib/tts/prepare";
import { synthesize, ttsConfig, TtsError } from "@/lib/tts/synth";
import { uuidSchema } from "@/lib/schemas/common";
import { createClient } from "@/lib/supabase/server";

/**
 * Suara satu bagian berita: GET /api/tts/news/<id>?part=<n> → MP3 (docs/27-tts-berita.md). Hanya akun `display` dan `admin`
 * (halaman `/display/suara`); isi berita dibaca lewat sesi pemanggil, jadi RLS tetap berlaku (hanya berita yang sudah tayang).
 * Header `X-Tts-Parts` = jumlah bagian berita itu. Galat berupa JSON `{ code }`.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const json = (code: string, status: number) => Response.json({ code }, { status });

  const { id } = await params;
  if (!uuidSchema.safeParse(id).success) return json("not_found", 404);
  const partParam = Number(new URL(request.url).searchParams.get("part") ?? "0");
  if (!Number.isInteger(partParam) || partParam < 0) return json("not_found", 404);

  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return json("forbidden", 403);
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", userId).maybeSingle();
  if (profile?.role !== "display" && profile?.role !== "admin") return json("forbidden", 403);

  const { data: news } = await supabase
    .from("news_feed")
    .select("title,body")
    .eq("news_id", id)
    .maybeSingle();
  if (!news) return json("not_found", 404);
  const parts = speechParts(news.title, news.body);
  if (partParam >= parts.length) return json("not_found", 404);

  try {
    const audio = await synthesize(parts[partParam], ttsConfig());
    return new Response(new Uint8Array(audio), {
      headers: {
        "Content-Type": "audio/mpeg",
        "Cache-Control": "private, max-age=3600",
        "X-Tts-Parts": String(parts.length),
      },
    });
  } catch (e) {
    const code = e instanceof TtsError ? e.code : "tts_failed";
    console.error("[tts] sintesis gagal:", e instanceof Error ? e.message : e);
    return json(code, code === "tts_off" ? 503 : 502);
  }
}
