import type { Metadata } from "next";
import { SubmitPage } from "@/components/submit/submit-page";
import { CONTESTS } from "@/lib/submit/view";

export const metadata: Metadata = { title: CONTESTS.website.title };

export default function SubmitWebsitePage() {
  return <SubmitPage contest="website" />;
}
