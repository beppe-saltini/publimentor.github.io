"use client";

/** Correction Desk for publishers: sort an incoming report into a handling level. */
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  EMPTY_TRIAGE,
  ERROR_TYPES,
  FAMILIES,
  LEVEL_NAMES,
  MODIFIERS,
  RULES,
  triage,
  triageNote,
  type TriageInput,
} from "@/lib/corrections/triage";
import { cn } from "@/lib/utils";
import { Block, Bullets, CheckPill, ChoicePills, CopyButton, EthicsLink, Flag, LEVEL_STYLE, LevelBadge } from "./fields";
import type { DeskStore } from "./use-desk-state";

function TriageForm({ value, change }: { value: TriageInput; change: (edit: (t: TriageInput) => void) => void }) {
  const toggleType = (id: string, on: boolean) =>
    change((t) => {
      t.types = on ? [...t.types.filter((x) => x !== id), id] : t.types.filter((x) => x !== id);
    });
  return (
    <Card>
      <CardContent className="space-y-5">
        <fieldset className="min-w-0 space-y-2">
          <legend className="text-sm font-semibold text-gray-900">What does the report say is wrong? Tick all that apply</legend>
          {FAMILIES.map(([fam, name]) => (
            <div key={fam} className="space-y-1.5">
              <p className="pt-2 font-mono text-xs uppercase tracking-wide text-gray-500">
                {fam} · {name}
              </p>
              {ERROR_TYPES.filter((x) => x.fam === fam).map((x) => (
                <label
                  key={x.id}
                  className="grid cursor-pointer grid-cols-[auto_1fr_auto] items-start gap-x-2.5 gap-y-0.5 rounded-lg border bg-white px-3 py-2 has-[:checked]:border-blue-600 has-[:checked]:bg-blue-50"
                >
                  <input
                    type="checkbox"
                    className="mt-1 accent-blue-600"
                    checked={value.types.includes(x.id)}
                    onChange={(e) => toggleType(x.id, e.target.checked)}
                    data-testid={`triage-type-${x.id}`}
                  />
                  <span className="text-sm font-semibold text-gray-900">{x.name}</span>
                  <LevelBadge level={x.base}>from level {x.base}</LevelBadge>
                  <span className="col-span-2 col-start-2 text-sm text-gray-600">{x.ex}</span>
                </label>
              ))}
            </div>
          ))}
        </fieldset>
        {MODIFIERS.map((m) => (
          <ChoicePills
            key={m.k}
            name={`triage-${m.k}`}
            legend={m.label}
            options={m.opts}
            value={value[m.k]}
            onChange={(v) => change((t) => void (t[m.k] = v))}
          />
        ))}
        <fieldset className="min-w-0 space-y-2">
          <legend className="text-sm font-semibold text-gray-900">Also true</legend>
          <div className="flex flex-wrap gap-1.5">
            <CheckPill label="A reused image was rotated, mirrored or rescaled" checked={value.transformed} onChange={(v) => change((t) => void (t.transformed = v))} />
            <CheckPill label="Earlier correction or integrity query on this paper" checked={value.prior} onChange={(v) => change((t) => void (t.prior = v))} />
            <CheckPill label="The report looks machine-generated" checked={value.ai} onChange={(v) => change((t) => void (t.ai = v))} />
          </div>
        </fieldset>
        <Button type="button" variant="outline" onClick={() => change((t) => void Object.assign(t, structuredClone(EMPTY_TRIAGE)))}>
          Clear the form
        </Button>
      </CardContent>
    </Card>
  );
}

function TriageResultCard({ value }: { value: TriageInput }) {
  const r = triage(value);
  if (!r) {
    return (
      <Card className="lg:sticky lg:top-4" aria-live="polite" data-testid="triage-result">
        <CardContent>
          <p className="text-2xl font-semibold text-gray-900">No level yet</p>
          <p className="text-sm text-gray-600">Tick at least one error type on the left.</p>
        </CardContent>
      </Card>
    );
  }
  const style = LEVEL_STYLE[r.level];
  return (
    <Card className="lg:sticky lg:top-4" aria-live="polite" data-testid="triage-result">
      <CardContent className="space-y-4">
        <div className={cn("border-l-[6px] py-1 pl-3.5", style.border)}>
          <p className="font-mono text-xs text-gray-500">HANDLING LEVEL</p>
          <p className={cn("text-3xl font-semibold leading-tight", style.text)} data-testid="triage-level">
            Level {r.level}
          </p>
          <p className="text-sm font-semibold text-gray-900">{LEVEL_NAMES[r.level]}</p>
        </div>
        <Block title="Expertise needed">
          <ul className="flex flex-wrap gap-1.5">
            {r.expertise.map((e) => (
              <li key={e} className="rounded-md border bg-gray-50 px-2 py-0.5 text-sm text-gray-800">
                {e}
              </li>
            ))}
          </ul>
        </Block>
        <Block title="Typical route. The editor decides">
          <p className="rounded-lg border bg-gray-50 px-3 py-2 text-sm text-gray-900">{r.route}</p>
        </Block>
        {r.flags.length ? (
          <Block title="Flags">
            <div className="space-y-2">
              {r.flags.map((f) => (
                <Flag key={f}>{f}</Flag>
              ))}
            </div>
          </Block>
        ) : null}
        <Block title="Why this level">
          <Bullets items={r.why} />
        </Block>
        <Block title="Request from the authors">
          <Bullets items={r.ask} />
        </Block>
        <Block title="Checks before a decision">
          <Bullets items={r.checks} />
        </Block>
        <CopyButton label="Copy triage note" text={() => triageNote(value, r)} />
      </CardContent>
    </Card>
  );
}

export function TriagePanel({ store, ethicsHref }: { store: DeskStore; ethicsHref: string }) {
  const value = store.state.triage;
  return (
    <div className="space-y-8">
      <div className="max-w-3xl space-y-2">
        <h2 className="text-xl font-semibold text-gray-900">Sort an incoming report before anyone senior reads it</h2>
        <p className="text-sm text-gray-600">
          Tick what the report says is wrong and answer six questions. The desk assigns a handling level, names the expertise the case needs, and lists
          what to request from the authors and what to check. The form opens on an invented example.
        </p>
      </div>
      <EthicsLink href={ethicsHref} mode="inv">
        Upload the paper, its figures and data, or the raw data the authors sent during an investigation, and run the integrity checks.
      </EthicsLink>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <TriageForm value={value} change={(edit) => store.update((s) => edit(s.triage))} />
        <TriageResultCard value={value} />
      </div>

      <section className="space-y-3">
        <div className="max-w-3xl space-y-1">
          <h2 className="text-lg font-semibold text-gray-900">The categories behind the desk</h2>
          <p className="text-sm text-gray-600">
            Twelve error types in four families. Each starts at a handling level; the answers to the six questions can raise it. Level 1: an associate
            closes the case. Level 2: an associate leads and a named specialist checks one thing. Level 3: the case goes to a research integrity
            specialist.
          </p>
        </div>
        <Card>
          <CardContent className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b text-xs uppercase tracking-wide text-gray-500">
                  <th scope="col" className="px-2.5 py-2 font-semibold">Error type</th>
                  <th scope="col" className="px-2.5 py-2 font-semibold">Typical report</th>
                  <th scope="col" className="px-2.5 py-2 font-semibold">Starts at</th>
                  <th scope="col" className="px-2.5 py-2 font-semibold">Expertise</th>
                </tr>
              </thead>
              {FAMILIES.map(([fam, name]) => (
                <tbody key={fam}>
                  <tr className="border-b bg-gray-50">
                    <th scope="colgroup" colSpan={4} className="px-2.5 py-1.5 font-mono text-xs font-normal uppercase tracking-wide text-gray-500">
                      {fam} · {name}
                    </th>
                  </tr>
                  {ERROR_TYPES.filter((x) => x.fam === fam).map((x) => (
                    <tr key={x.id} className="border-b align-top">
                      <td className="px-2.5 py-2 font-semibold text-gray-900">{x.name}</td>
                      <td className="px-2.5 py-2 text-gray-700">{x.ex}</td>
                      <td className="px-2.5 py-2">
                        <LevelBadge level={x.base}>Level {x.base}</LevelBadge>
                      </td>
                      <td className="px-2.5 py-2 text-gray-700">{x.exp.join(", ")}</td>
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
          </CardContent>
        </Card>
      </section>

      <section className="space-y-3">
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">What raises the level</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="list-disc gap-x-8 space-y-1.5 pl-5 text-sm text-gray-800 md:columns-2">
              {RULES.map((rule) => (
                <li key={rule} className="break-inside-avoid">
                  {rule}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </section>
    </div>
  );
}
