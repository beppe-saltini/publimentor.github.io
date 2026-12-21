"use client";

/**
 * Correction Desk: post-publication corrections from both sides. Publishers
 * sort an incoming report into a handling level; authors see where they stand
 * and build the letter to the editor. Both lead to the Ethics checks.
 * Fixed, readable rules with no AI behind them; the case stays in the browser.
 */
import { useEffect, useState } from "react";
import { FilePenLine } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AuthorGuide } from "./author-guide";
import { TriagePanel } from "./triage-panel";
import { useDeskState } from "./use-desk-state";

export type DeskView = "publishers" | "authors";

export interface CorrectionDeskProps {
  /** The tab shown first; a link ending in #authors or #publishers wins. */
  initialView?: DeskView;
  /** Where the Ethics checks live for this part of the app. */
  ethicsHref?: string;
}

const viewFromHash = (hash: string): DeskView | null => (hash === "#authors" ? "authors" : hash === "#publishers" ? "publishers" : null);

export function CorrectionDesk({ initialView = "publishers", ethicsHref = "/dashboard/tools/ethics" }: CorrectionDeskProps) {
  const store = useDeskState();
  const [view, setView] = useState<DeskView>(initialView);

  useEffect(() => {
    const fromLink = viewFromHash(window.location.hash);
    // The link's hash is only known in the browser, after the first render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (fromLink) setView(fromLink);
  }, []);

  const choose = (next: string) => {
    const chosen: DeskView = next === "authors" ? "authors" : "publishers";
    setView(chosen);
    window.history.replaceState(null, "", `#${chosen}`);
  };

  return (
    <div className="space-y-6" data-testid="correction-desk">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-gray-900">
          <FilePenLine className="h-6 w-6" aria-hidden="true" />
          Correction Desk
        </h1>
        <p className="text-sm text-gray-600">Errors in published papers: triage for publishers, a step-by-step guide and letter for authors.</p>
      </div>
      <Tabs value={view} onValueChange={choose}>
        <TabsList aria-label="Who are you">
          <TabsTrigger value="publishers">For publishers</TabsTrigger>
          <TabsTrigger value="authors">For authors</TabsTrigger>
        </TabsList>
        <TabsContent value="publishers" className="pt-4">
          <TriagePanel store={store} ethicsHref={ethicsHref} />
        </TabsContent>
        <TabsContent value="authors" className="pt-4">
          <AuthorGuide store={store} ethicsHref={ethicsHref} />
        </TabsContent>
      </Tabs>
      <footer className="max-w-4xl space-y-2 border-t pt-4 text-xs text-gray-600">
        <p>
          <b>What this is.</b> Triage and the author guide run on fixed, readable rules with no AI behind them. They suggest a handling level and a
          typical route; the editor decides the outcome. What you enter is kept in this browser only. Categories are drawn from post-publication cases
          PubliMentor has worked on, with identifying details removed.
        </p>
        <p>
          <b>Policy basis.</b>{" "}
          <a className="underline" href="https://doi.org/10.24318/cope.2019.1.4" target="_blank" rel="noreferrer">
            COPE Retraction Guidelines, version 3 (August 2025)
          </a>{" "}
          ·{" "}
          <a className="underline" href="https://doi.org/10.24318/mw2J3661" target="_blank" rel="noreferrer">
            COPE guidance on expressions of concern (August 2025)
          </a>{" "}
          ·{" "}
          <a className="underline" href="https://www.elsevier.com/about/policies-and-standards/article-withdrawal" target="_blank" rel="noreferrer">
            Elsevier Article Correction, Retraction and Removal Policy
          </a>
          . Notice names for Springer Nature follow Nature Portfolio usage. Check the journal’s own policy before acting.
        </p>
      </footer>
    </div>
  );
}
