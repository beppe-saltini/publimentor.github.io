"use client";

/** Ethics checks for one journal; its editors and admins see the saved reports. */
import { useParams } from "next/navigation";
import { EthicsCheckContent } from "@/components/ethics";

export default function JournalEthicsChecksPage() {
  const params = useParams();
  const slug = typeof params?.slug === "string" ? params.slug : "";
  // Keyed on the slug so switching journals resets the run state.
  return <EthicsCheckContent key={slug} journalSlug={slug} />;
}
