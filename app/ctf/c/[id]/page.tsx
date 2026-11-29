import type { Metadata } from "next";
import { redirect } from "next/navigation";

export const metadata: Metadata = { title: "Challenge" };

/** Soal kini window di workspace /ctf; tautan lama ke satu soal diteruskan ke sana (`/ctf?open=<id>`). */
export default async function CtfChallengePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(/^[0-9a-f-]{36}$/i.test(id) ? `/ctf?open=${id}` : "/ctf");
}
