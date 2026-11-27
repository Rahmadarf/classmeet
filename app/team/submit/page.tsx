import { redirect } from "next/navigation";

/** /team/submit tidak punya isi sendiri: arahkan ke lomba pertama. */
export default function SubmitIndexPage() {
  redirect("/team/submit/scratch");
}
