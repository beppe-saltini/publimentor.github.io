"use client";

/** Correction Desk for authors: the five steps after finding an error in a published paper. */
import type { ReactNode } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { checklistFor, KINDS, NOTICES, SEQUENCE, STAND_QUESTIONS, standing } from "@/lib/corrections/author-guide";
import { cn } from "@/lib/utils";
import { Block, Bullets, CheckPill, ChoicePills, EthicsLink, Flag, LEVEL_STYLE } from "./fields";
import { LetterBuilder } from "./letter-builder";
import type { DeskStore } from "./use-desk-state";

function Step({ n, title, intro, children }: { n: number; title: string; intro: string; children: ReactNode }) {
  return (
    <section className="grid gap-x-4 gap-y-2 sm:grid-cols-[2.75rem_minmax(0,1fr)]" aria-labelledby={`corrections-step-${n}`}>
      <p className="text-3xl font-semibold leading-none text-blue-700" aria-hidden="true">
        {n}
      </p>
      <div className="min-w-0 space-y-3">
        <div className="max-w-3xl space-y-1">
          <h2 id={`corrections-step-${n}`} className="text-lg font-semibold text-gray-900">
            <span className="sr-only">Step {n}: </span>
            {title}
          </h2>
          <p className="text-sm text-gray-600">{intro}</p>
        </div>
        {children}
      </div>
    </section>
  );
}

export function AuthorGuide({ store, ethicsHref }: { store: DeskStore; ethicsHref: string }) {
  const { author } = store.state;
  const stand = standing(author.answers);
  const checklist = checklistFor(author.kinds, author.done);
  const style = LEVEL_STYLE[stand.tone];

  return (
    <div className="space-y-10">
      <div className="max-w-3xl space-y-2">
        <h2 className="text-xl font-semibold text-gray-900">You found an error in your published paper. Here is what to do, in order</h2>
        <p className="text-sm text-gray-600">
          Five steps: see where you stand, learn what each notice means, follow the sequence, gather the documents, write to the editor. The forms open
          on an invented example; replace it with your case. Nothing you type leaves your browser.
        </p>
      </div>
      <EthicsLink href={ethicsHref} mode="pre">
        Upload your manuscript, figures and data and run the checks journals and readers now run: data against figures, image duplication, numerical
        patterns, text and references.
      </EthicsLink>

      <Step n={1} title="Where you stand" intro="Six questions decide which kind of notice you are heading for. Answer as the records show, not as you hope.">
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
          <Card>
            <CardContent className="space-y-4">
              {STAND_QUESTIONS.map((q) => (
                <ChoicePills
                  key={q.k}
                  name={`stand-${q.k}`}
                  legend={q.q}
                  options={q.opts}
                  value={author.answers[q.k]}
                  onChange={(v) =>
                    store.update((s) => {
                      s.author.answers[q.k] = v;
                      s.author.letterType = standing(s.author.answers).serious ? "report" : "correction";
                    })
                  }
                />
              ))}
            </CardContent>
          </Card>
          <Card aria-live="polite" data-testid="corrections-standing">
            <CardContent className="space-y-3">
              <div className={cn("border-l-[6px] py-1 pl-3.5", style.border)}>
                <p className="font-mono text-xs text-gray-500">WHERE YOU STAND</p>
                <p className="text-xl font-semibold text-gray-900">{stand.title}</p>
              </div>
              <p className="text-sm text-gray-800">{stand.body}</p>
              <Block title="Do now">
                <Bullets items={stand.now} />
              </Block>
            </CardContent>
          </Card>
        </div>
      </Step>

      <Step
        n={2}
        title="What each notice means"
        intro="Publishers use different names for the same five instruments. The editor chooses the instrument; you can ask, and you draft the text of a correction."
      >
        <Card>
          <CardContent className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b text-xs uppercase tracking-wide text-gray-500">
                  <th scope="col" className="px-2.5 py-2 font-semibold">Situation</th>
                  <th scope="col" className="px-2.5 py-2 font-semibold">Elsevier</th>
                  <th scope="col" className="px-2.5 py-2 font-semibold">Springer Nature</th>
                  <th scope="col" className="px-2.5 py-2 font-semibold">What it is</th>
                </tr>
              </thead>
              <tbody>
                {NOTICES.map(([situation, elsevier, springer, what]) => (
                  <tr key={situation} className="border-b align-top last:border-b-0">
                    <th scope="row" className="px-2.5 py-2 font-semibold text-gray-900">{situation}</th>
                    <td className="px-2.5 py-2 text-gray-800">{elsevier}</td>
                    <td className="px-2.5 py-2 text-gray-800">{springer}</td>
                    <td className="px-2.5 py-2 text-gray-700">{what}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      </Step>

      <Step n={3} title="The sequence" intro="The order matters more than the speed of any one step. Timings are rules of thumb from cases we have handled.">
        <Card>
          <CardContent className="space-y-3">
            <ol className="divide-y">
              {SEQUENCE.map(([name, what, when], i) => (
                <li key={name} className="grid grid-cols-[1.75rem_minmax(0,1fr)_auto] gap-x-3 gap-y-1 py-3 first:pt-0 last:pb-0">
                  <span className="grid h-6 w-6 place-items-center rounded-full border border-blue-700 font-mono text-xs text-blue-700" aria-hidden="true">
                    {i + 1}
                  </span>
                  <span className="text-sm font-semibold text-gray-900">{name}</span>
                  <span className="whitespace-nowrap pt-0.5 font-mono text-xs text-gray-500">{when}</span>
                  <span className="col-span-2 col-start-2 text-sm text-gray-600">{what}</span>
                </li>
              ))}
            </ol>
            {stand.serious ? (
              <Flag>In your situation, inform your institution’s research integrity office at step 3, in parallel with the editor.</Flag>
            ) : null}
            {author.answers.public === "yes" ? (
              <Flag>Raised in public: reply once on the thread after step 3, saying the journal has been contacted. Do not argue the case there.</Flag>
            ) : null}
          </CardContent>
        </Card>
      </Step>

      <Step
        n={4}
        title="What to gather"
        intro="Editors and integrity teams ask for these whether or not you offer them. Sending them with the first full letter saves a round."
      >
        <Card>
          <CardContent className="space-y-4">
            <fieldset className="min-w-0 space-y-2">
              <legend className="text-sm font-semibold text-gray-900">My corrections involve</legend>
              <div className="flex flex-wrap gap-1.5">
                {KINDS.map(([id, label]) => (
                  <CheckPill
                    key={id}
                    label={label}
                    checked={author.kinds.includes(id)}
                    onChange={(on) =>
                      store.update((s) => {
                        s.author.kinds = on ? [...s.author.kinds.filter((k) => k !== id), id] : s.author.kinds.filter((k) => k !== id);
                      })
                    }
                  />
                ))}
              </div>
            </fieldset>
            <div className="space-y-1.5">
              <p className="font-mono text-xs text-gray-500" data-testid="corrections-gathered">
                {checklist.gathered} of {checklist.total} gathered
              </p>
              <Progress value={checklist.percent} aria-label="Documents gathered" className="h-1.5" />
            </div>
            {checklist.groups.map((group) => (
              <div key={group.h} className="space-y-1">
                <h3 className="text-sm font-semibold text-gray-900">{group.h}</h3>
                {group.items.map((item) => (
                  <label key={item.id} className="flex cursor-pointer items-start gap-2.5 py-0.5 text-sm text-gray-800">
                    <input
                      type="checkbox"
                      className="mt-1 accent-blue-600"
                      checked={!!author.done[item.id]}
                      onChange={(e) => store.update((s) => void (s.author.done[item.id] = e.target.checked))}
                    />
                    <span className={author.done[item.id] ? "text-gray-500 line-through" : undefined}>{item.text}</span>
                  </label>
                ))}
              </div>
            ))}
          </CardContent>
        </Card>
      </Step>

      <Step
        n={5}
        title="The letter to the editor"
        intro="Fill in the left side; the draft builds on the right. Square brackets mark what you still have to supply. The desk also reads your wording and flags phrases that make editors uneasy."
      >
        <LetterBuilder store={store} />
      </Step>
    </div>
  );
}
