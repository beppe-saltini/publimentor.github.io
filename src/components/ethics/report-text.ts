/** Plain-text version of a report, for pasting into an email or a case file. */
import type { EthicsReport, Severity } from "@/lib/ethics/types";
import { CHECKS, MODE_LABEL } from "./slots";

export const SEVERITY_LABEL: Record<Severity, string> = {
  flag: "Flag",
  look: "Look at",
  ok: "Clear",
  error: "Did not run",
};

export function reportAsText(title: string, report: EthicsReport): string {
  const lines: string[] = [`Ethics check: ${title}`, MODE_LABEL[report.mode], `Finished ${report.finishedAt.slice(0, 16).replace("T", " ")} UTC`, ""];
  lines.push(`Files: ${report.files.map((f) => f.name).join(", ") || "none"}`, "");
  for (const check of CHECKS) {
    const section = report.sections[check.id];
    if (!section) continue;
    lines.push(check.name.toUpperCase());
    if (section.skip) lines.push(`  ${section.skip}`);
    if (!section.items.length && !section.skip) lines.push("  Nothing found.");
    for (const item of section.items) {
      lines.push(`  [${SEVERITY_LABEL[item.severity]}] ${item.title}`);
      if (item.where) lines.push(`      ${item.where}`);
      if (item.detail) lines.push(`      ${item.detail}`);
      if (item.stats) lines.push(`      ${item.stats}`);
      for (const entry of item.list ?? []) lines.push(`      - ${entry}`);
      for (const link of item.links ?? []) lines.push(`      - ${link.text}${link.url ? ` ${link.url}` : ""}`);
      for (const row of item.table?.rows ?? []) lines.push(`      ${row.join(" | ")}`);
      if (item.table?.more) lines.push(`      … and ${item.table.more} more rows`);
    }
    for (const row of section.trace?.rows ?? []) {
      lines.push(`  ${row.header} (${row.where}): ${row.found + row.rounded} of ${row.n} values found in the raw data, ${row.status}`);
    }
    lines.push("");
  }
  for (const note of report.notes) lines.push(`Note: ${note}`);
  lines.push("A flag is a pattern that needs an explanation, not a conclusion about anyone's conduct.");
  return lines.join("\n");
}
