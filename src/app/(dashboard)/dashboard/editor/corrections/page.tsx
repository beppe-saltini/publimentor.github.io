"use client";

/** Correction Desk in the editor workspace; the Ethics checks button stays inside the workspace. */
import { CorrectionDesk } from "@/components/corrections";

export default function EditorCorrectionDeskPage() {
  return <CorrectionDesk ethicsHref="/dashboard/editor/ethics" />;
}
