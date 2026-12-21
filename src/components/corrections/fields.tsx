"use client";

/** Small shared pieces of the Correction Desk: choices, lists, copy button, the link to the Ethics checks. */
import { useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, Check, Copy, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const PILL =
  "inline-flex cursor-pointer items-center gap-2 rounded-full border bg-white px-3 py-1.5 text-sm text-gray-800 has-[:checked]:border-blue-600 has-[:checked]:bg-blue-50 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-blue-500";

export function ChoicePills({
  name,
  legend,
  options,
  value,
  onChange,
  hint,
}: {
  name: string;
  legend: string;
  options: ReadonlyArray<readonly [string, string]>;
  value: string;
  onChange: (value: string) => void;
  hint?: string;
}) {
  return (
    <fieldset className="min-w-0 space-y-2">
      <legend className="text-sm font-semibold text-gray-900">{legend}</legend>
      <div className="flex flex-wrap gap-1.5">
        {options.map(([id, label]) => (
          <label key={id} className={PILL}>
            <input type="radio" name={name} value={id} checked={value === id} onChange={() => onChange(id)} className="accent-blue-600" />
            <span>{label}</span>
          </label>
        ))}
      </div>
      {hint ? <p className="text-xs text-gray-500">{hint}</p> : null}
    </fieldset>
  );
}

export function CheckPill({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className={PILL}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="accent-blue-600" />
      <span>{label}</span>
    </label>
  );
}

/** Level 1 routine, 2 needs a specialist, 3 serious. Also used for the author's standing. */
export const LEVEL_STYLE: Record<1 | 2 | 3, { badge: string; border: string; text: string }> = {
  1: { badge: "bg-green-50 text-green-800", border: "border-green-600", text: "text-green-800" },
  2: { badge: "bg-amber-50 text-amber-800", border: "border-amber-500", text: "text-amber-800" },
  3: { badge: "bg-red-50 text-red-800", border: "border-red-600", text: "text-red-800" },
};

export function LevelBadge({ level, children }: { level: 1 | 2 | 3; children: ReactNode }) {
  return <span className={cn("whitespace-nowrap rounded px-1.5 py-0.5 font-mono text-xs", LEVEL_STYLE[level].badge)}>{children}</span>;
}

export function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-1.5">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500">{title}</h3>
      {children}
    </section>
  );
}

export function Bullets({ items }: { items: readonly string[] }) {
  return (
    <ul className="list-disc space-y-1 pl-5 text-sm text-gray-800">
      {items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  );
}

export function Flag({ children }: { children: ReactNode }) {
  return <p className="rounded-r-md border-l-4 border-amber-500 bg-amber-50 px-3 py-2 text-sm text-gray-900">{children}</p>;
}

export function CopyButton({ label, text }: { label: string; text: () => string }) {
  const [status, setStatus] = useState<"" | "ok" | "failed">("");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text());
      setStatus("ok");
    } catch {
      setStatus("failed");
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button type="button" onClick={() => void copy()}>
        {status === "ok" ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
        {label}
      </Button>
      <span role="status" className="text-sm text-gray-600">
        {status === "ok" ? "Copied" : status === "failed" ? "Copy failed. Select the text and copy it by hand." : ""}
      </span>
    </div>
  );
}

/** The way from the desk to the Ethics checks, opened in the matching mode. */
export function EthicsLink({ href, mode, children }: { href: string; mode: "pre" | "inv"; children: ReactNode }) {
  return (
    <Link
      href={`${href}?mode=${mode}`}
      data-testid={`corrections-ethics-link-${mode}`}
      className="flex max-w-3xl items-center justify-between gap-4 rounded-lg bg-blue-700 px-5 py-4 text-white hover:bg-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
    >
      <span className="flex items-start gap-3">
        <ShieldCheck className="mt-0.5 h-6 w-6 shrink-0" aria-hidden="true" />
        <span>
          <span className="block text-lg font-semibold">Ethics checks</span>
          <span className="block text-sm text-blue-50">{children}</span>
        </span>
      </span>
      <ArrowRight className="h-5 w-5 shrink-0" aria-hidden="true" />
    </Link>
  );
}
