"use client";

/** Ethics checks in the editor workspace; reports are filed under the editor's journal when there is one. */
import { Loader2 } from "lucide-react";
import { EthicsCheckContent } from "@/components/ethics";
import { useEditorContext } from "@/hooks/use-editor-context";

export default function EditorEthicsChecksPage() {
  const { journalSlug, loading } = useEditorContext();
  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-gray-400" aria-label="Loading" />
      </div>
    );
  }
  return <EthicsCheckContent key={journalSlug ?? "none"} journalSlug={journalSlug ?? undefined} />;
}
