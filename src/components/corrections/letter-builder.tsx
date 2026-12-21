"use client";

/** Step 5 of the author guide: the letter form, the draft and the wording check. */
import { Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { buildLetter, EMPTY_ITEM, wordingCheck, type LetterFields, type LetterItem } from "@/lib/corrections/letter";
import { Block, CheckPill, ChoicePills, CopyButton } from "./fields";
import type { DeskStore } from "./use-desk-state";

type TextKey = "journal" | "editor" | "title" | "doi" | "pub" | "name";

const ITEM_FIELDS: ReadonlyArray<readonly [keyof LetterItem, string, string]> = [
  ["loc", "Where", "Figure, panel, file, cells"],
  ["wrong", "What was wrong", "Exactly which values or image"],
  ["cause", "How it arose", "Which step, which file"],
  ["change", "What changes", "Old and new values"],
  ["files", "Supporting files", "File names as attached"],
];

export function LetterBuilder({ store }: { store: DeskStore }) {
  const { author } = store.state;
  const L = author.letter;
  const context = { type: author.letterType, conclusions: author.answers.concl };
  const hits = wordingCheck(L, context);
  const edit = (change: (letter: LetterFields) => void) => store.update((s) => change(s.author.letter));

  const text = (key: TextKey, label: string, placeholder?: string) => (
    <div className="space-y-1">
      <Label htmlFor={`letter-${key}`}>{label}</Label>
      <Input id={`letter-${key}`} value={L[key]} placeholder={placeholder} onChange={(e) => edit((l) => void (l[key] = e.target.value))} />
    </div>
  );

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      <Card>
        <CardContent className="space-y-4">
          <Badge variant="outline" className="font-mono text-[11px] uppercase tracking-wide text-gray-600">
            Invented example. Replace every field
          </Badge>
          <ChoicePills
            name="letter-type"
            legend="Kind of letter"
            options={[
              ["correction", "Request a correction"],
              ["report", "Report a serious problem"],
            ]}
            value={author.letterType}
            onChange={(v) => store.update((s) => void (s.author.letterType = v === "report" ? "report" : "correction"))}
            hint="Set from your answers in step 1. You can change it here."
          />
          <div className="grid gap-3 sm:grid-cols-2">
            {text("journal", "Journal")}
            {text("editor", "Handling editor", "Dr …")}
          </div>
          {text("title", "Article title")}
          <div className="grid gap-3 sm:grid-cols-2">
            {text("doi", "DOI")}
            {text("pub", "Published on")}
          </div>
          {text("name", "Your name (corresponding author)")}
          <div className="space-y-1">
            <Label htmlFor="letter-found">How and when the error was found</Label>
            <Textarea id="letter-found" value={L.found} onChange={(e) => edit((l) => void (l.found = e.target.value))} />
          </div>
          <ChoicePills
            name="letter-audit"
            legend="Whole paper re-checked?"
            options={[
              ["done", "Yes, the list is complete"],
              ["running", "Still checking"],
            ]}
            value={L.audit}
            onChange={(v) => edit((l) => void (l.audit = v))}
          />
          <div className="space-y-1">
            <Label htmlFor="letter-changes">Which results change (old and new values)</Label>
            <Textarea
              id="letter-changes"
              value={L.changes}
              placeholder="Leave empty if nothing changes"
              onChange={(e) => edit((l) => void (l.changes = e.target.value))}
            />
          </div>

          {L.items.map((item, i) => (
            // The position is the identity of an error in the list.
            <div key={i} role="group" aria-label={`Error ${i + 1}`} className="min-w-0 space-y-2 rounded-lg border bg-gray-50 p-3">
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold text-gray-900">Error {i + 1}</p>
                <Button type="button" variant="link" className="h-auto p-0" onClick={() => edit((l) => void l.items.splice(i, 1))}>
                  Remove<span className="sr-only"> error {i + 1}</span>
                </Button>
              </div>
              {ITEM_FIELDS.map(([key, label, placeholder]) => (
                <div key={key} className="space-y-1">
                  <Label htmlFor={`letter-item-${i}-${key}`}>{label}</Label>
                  <Textarea
                    id={`letter-item-${i}-${key}`}
                    className="min-h-11 bg-white"
                    value={item[key]}
                    placeholder={placeholder}
                    onChange={(e) => edit((l) => void (l.items[i][key] = e.target.value))}
                  />
                </div>
              ))}
            </div>
          ))}
          <Button type="button" variant="outline" onClick={() => edit((l) => void l.items.push({ ...EMPTY_ITEM }))}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add an error
          </Button>
          <div className="flex flex-wrap gap-1.5">
            <CheckPill label="All co-authors have agreed" checked={L.coauthors} onChange={(v) => edit((l) => void (l.coauthors = v))} />
            <CheckPill label="Institution has been informed" checked={L.inst} onChange={(v) => edit((l) => void (l.inst = v))} />
          </div>
        </CardContent>
      </Card>

      <div className="space-y-4">
        <Card>
          <CardContent className="space-y-3">
            <Block title="Draft">
              <pre
                tabIndex={0}
                data-testid="corrections-draft"
                className="max-h-[640px] overflow-auto whitespace-pre-wrap break-words rounded-lg border bg-gray-50 p-3.5 font-mono text-[13px] leading-relaxed text-gray-900"
              >
                {buildLetter(L, context)}
              </pre>
            </Block>
            <CopyButton label="Copy draft" text={() => buildLetter(L, context)} />
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <Block title="Wording check">
              {hits.length ? (
                <ul className="space-y-2" data-testid="corrections-wording">
                  {hits.map((hit, i) => (
                    <li key={i} className="rounded-r-md border-l-4 border-amber-500 bg-amber-50 px-3 py-2 text-sm text-gray-900">
                      <b className="text-amber-800">{hit.rule}</b> · {hit.where}
                      {hit.match ? (
                        <>
                          {" · "}
                          <span className="font-mono text-xs">{hit.match}</span>
                        </>
                      ) : null}
                      <br />
                      {hit.advice}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="rounded-r-md border-l-4 border-green-600 bg-green-50 px-3 py-2 text-sm text-gray-900" data-testid="corrections-wording">
                  Nothing flagged. Read the draft once more against your list of errors and your notice.
                </p>
              )}
            </Block>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
