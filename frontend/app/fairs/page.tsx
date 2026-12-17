import { redirect } from "next/navigation";

/** Fairs now live in Settings. */
export default function FairsRedirect() {
  redirect("/settings#fairs");
}
