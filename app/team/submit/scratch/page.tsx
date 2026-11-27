import type { Metadata } from "next";
import { SubmitPage } from "@/components/submit/submit-page";
import { CONTESTS } from "@/lib/submit/view";

export const metadata: Metadata = { title: CONTESTS.scratch.title };

export default function SubmitScratchPage() {
  return <SubmitPage contest="scratch" />;
}
