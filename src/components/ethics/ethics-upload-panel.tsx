"use client";

/** Upload screen of the Ethics checks: purpose, six file slots, the checks to run and the options. */
import { useState, type DragEvent } from "react";
import { Loader2, Play, Upload, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";
import type { EthicsMode } from "@/lib/ethics/types";
import { CHECKS, fileSize, MODE_LABEL, SLOTS, type Slot } from "./slots";
import type { EthicsCheckState } from "./use-ethics-check";

function SlotCard({ slot, state }: { slot: Slot; state: EthicsCheckState }) {
  const [over, setOver] = useState(false);
  const list = state.files[slot.id];
  const inputId = `ethics-files-${slot.id}`;
  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setOver(false);
    state.addFiles(slot.id, Array.from(event.dataTransfer.files));
  };
  return (
    <div className="rounded-lg border bg-white p-4 space-y-2" data-testid={`ethics-slot-${slot.id}`}>
      <div className="flex items-start justify-between gap-2">
        <Label htmlFor={inputId} className="text-sm font-semibold text-gray-900">
          {slot.label[state.mode]}
        </Label>
        <Badge variant="outline" className="font-normal text-gray-600">
          {slot.kinds}
        </Badge>
      </div>
      <p className="text-xs text-gray-500">{slot.help[state.mode]}</p>
      <label
        htmlFor={inputId}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        className={cn(
          "flex cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed px-3 py-4 text-sm text-gray-600",
          "focus-within:ring-2 focus-within:ring-ring hover:bg-gray-50",
          over && "border-gray-900 bg-gray-50",
        )}
      >
        <Upload className="h-4 w-4" aria-hidden="true" />
        <span>
          Drop files here or <span className="underline">choose files</span>
        </span>
        <input
          id={inputId}
          type="file"
          multiple
          accept={slot.accept}
          className="sr-only"
          disabled={state.running}
          onChange={(e) => {
            state.addFiles(slot.id, Array.from(e.target.files ?? []));
            e.target.value = "";
          }}
        />
      </label>
      {list.length > 0 && (
        <ul className="space-y-1" aria-label={`Files for ${slot.label[state.mode]}`}>
          {list.map((file, index) => (
            <li key={`${file.name}-${file.size}`} className="flex items-center gap-2 text-sm">
              <span className="min-w-0 flex-1 truncate text-gray-900">{file.name}</span>
              <span className="shrink-0 text-xs tabular-nums text-gray-500">{fileSize(file.size)}</span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-6 w-6 p-0"
                disabled={state.running}
                aria-label={`Remove ${file.name}`}
                onClick={() => state.removeFile(slot.id, index)}
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function EthicsUploadPanel({ state }: { state: EthicsCheckState }) {
  const { access, options, checks, running } = state;
  const assistedAvailable = !!access?.assisted;
  const remaining = access?.remaining ?? null;
  const outOfChecks = remaining !== null && remaining <= 0;
  const anyCheck = Object.values(checks).some(Boolean);

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">What is this check for?</CardTitle>
          <CardDescription>
            {state.mode === "inv"
              ? "Upload the published article, its figures and data, and what the authors supplied. Each published value and panel is traced back to the raw files."
              : "Upload the manuscript, figures and data. These are the checks journals and readers now run on published papers, so problems are found first."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div role="radiogroup" aria-label="Purpose of the check" className="grid gap-2 sm:grid-cols-2">
            {(Object.keys(MODE_LABEL) as EthicsMode[]).map((m) => (
              <label
                key={m}
                className={cn(
                  "flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm",
                  state.mode === m ? "border-gray-900 bg-gray-50 font-medium" : "hover:bg-gray-50",
                )}
              >
                <input
                  type="radio"
                  name="ethics-mode"
                  value={m}
                  checked={state.mode === m}
                  disabled={running}
                  onChange={() => state.setMode(m)}
                />
                {MODE_LABEL[m]}
              </label>
            ))}
          </div>
          <div className="space-y-1.5 max-w-xl">
            <Label htmlFor="ethics-title">Name of this check</Label>
            <Input
              id="ethics-title"
              value={state.title}
              maxLength={200}
              disabled={running}
              placeholder="e.g. manuscript number or case reference"
              onChange={(e) => state.setTitle(e.target.value)}
            />
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {SLOTS.map((slot) => (
          <SlotCard key={slot.id} slot={slot} state={state} />
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Checks to run</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {CHECKS.map((check) => (
              <div key={check.id} className="flex items-start gap-3">
                <Checkbox
                  id={`ethics-check-${check.id}`}
                  checked={checks[check.id]}
                  disabled={running}
                  onCheckedChange={(v) => state.setChecks({ ...checks, [check.id]: v === true })}
                  className="mt-0.5"
                />
                <div>
                  <Label htmlFor={`ethics-check-${check.id}`} className="text-sm font-medium text-gray-900">
                    {check.name}
                  </Label>
                  <p className="text-xs text-gray-500">{check.what}</p>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Options</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="ethics-authors">Author surnames, comma-separated</Label>
              <Input
                id="ethics-authors"
                value={options.authors}
                maxLength={300}
                disabled={running}
                placeholder="e.g. Rivera, Chen, Okafor"
                onChange={(e) => state.setOptions({ ...options, authors: e.target.value })}
              />
              <p className="text-xs text-gray-500">Used to count self-citations and to find the authors’ earlier papers.</p>
            </div>
            <div className="space-y-2">
              <div className="flex items-center gap-3">
                <Checkbox
                  id="ethics-assisted"
                  checked={options.assisted && assistedAvailable}
                  disabled={running || !assistedAvailable}
                  onCheckedChange={(v) => state.setOptions({ ...options, assisted: v === true })}
                />
                <Label htmlFor="ethics-assisted">Use the assisted checks (Claude)</Label>
              </div>
              <div className="flex items-center gap-3">
                <Checkbox
                  id="ethics-web"
                  checked={options.webSearch && options.assisted && assistedAvailable}
                  disabled={running || !assistedAvailable || !options.assisted}
                  onCheckedChange={(v) => state.setOptions({ ...options, webSearch: v === true })}
                />
                <Label htmlFor="ethics-web">Allow web search</Label>
              </div>
              <p className="text-xs text-gray-500">
                {assistedAvailable
                  ? "Your files are read in this browser and are not uploaded. Reference details go to Crossref for the lookup. The assisted checks send Claude downscaled figures, data summaries and text excerpts; web search also sends reference titles and a few sentences to search providers. Leave both off for a manuscript under embargo if that matters to you."
                  : "Your files are read in this browser and are not uploaded. Reference details go to Crossref for the lookup. The assisted checks are not set up on this server."}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button type="button" onClick={() => void state.run()} disabled={running || state.fileCount === 0 || !anyCheck || outOfChecks}>
                {running ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Play className="h-4 w-4" aria-hidden="true" />}
                {running ? "Running…" : "Run the checks"}
              </Button>
              {state.fileCount > 0 && !running && (
                <Button type="button" variant="ghost" onClick={state.reset}>
                  Clear files
                </Button>
              )}
              {remaining !== null && (
                <span className="text-sm text-gray-600" data-testid="ethics-remaining">
                  {outOfChecks ? "This month’s checks are used up." : `${remaining} check${remaining === 1 ? "" : "s"} left this month`}
                </span>
              )}
            </div>
            {state.runError && (
              <p role="alert" className="text-sm text-red-700">
                {state.runError}
              </p>
            )}
          </CardContent>
        </Card>
      </div>

      {(running || state.log.length > 0) && (
        <Card>
          <CardContent className="space-y-3 pt-6">
            <div aria-live="polite" className="text-sm text-gray-700">
              {running ? state.stage.text : "Finished"}
            </div>
            <Progress value={Math.round((running ? state.stage.fraction : 1) * 100)} aria-label="Progress of the check" />
            <ol className="max-h-40 space-y-0.5 overflow-y-auto text-xs text-gray-500">
              {state.log.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ol>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
