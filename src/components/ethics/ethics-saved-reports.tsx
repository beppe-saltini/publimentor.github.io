"use client";

/** Saved Ethics checks the user can reopen (their own, and finished ones of journals they edit). */
import { History, Loader2, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { dateTime } from "./slots";
import type { SavedReport } from "./use-ethics-check";

export interface EthicsSavedReportsProps {
  reports: SavedReport[];
  loading: boolean;
  activeId: string | null;
  disabled: boolean;
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
}

function flagCount(report: SavedReport): number | null {
  if (!report.summary) return null;
  return Object.values(report.summary).reduce((n, s) => n + (s?.flags ?? 0), 0);
}

export function EthicsSavedReports({ reports, loading, activeId, disabled, onOpen, onDelete }: EthicsSavedReportsProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <History className="h-4 w-4" aria-hidden="true" />
          Saved checks
        </CardTitle>
        <CardDescription>Reports are kept; the files you uploaded are not.</CardDescription>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="flex items-center gap-2 text-sm text-gray-500">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            Loading…
          </div>
        ) : reports.length === 0 ? (
          <p className="text-sm text-gray-500">No saved checks yet.</p>
        ) : (
          <ul className="space-y-1" aria-label="Saved checks">
            {reports.map((report) => {
              const flags = flagCount(report);
              const complete = report.status === "complete";
              return (
                <li key={report.id} className="flex items-center gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={disabled || !complete}
                    aria-current={report.id === activeId ? "true" : undefined}
                    onClick={() => onOpen(report.id)}
                    className={cn("h-auto min-w-0 flex-1 justify-between px-3 py-2 text-left", report.id === activeId && "bg-gray-100")}
                  >
                    <span className="flex min-w-0 flex-col items-start">
                      <span className="max-w-full truncate text-sm text-gray-900">{report.title}</span>
                      <span className="text-xs text-gray-500">
                        {dateTime(report.checkedAt)} · {report.mode === "inv" ? "Investigation" : "Before submission"}
                      </span>
                    </span>
                    {complete && flags !== null ? (
                      <Badge variant={flags > 0 ? "destructive" : "secondary"}>
                        {flags} flag{flags === 1 ? "" : "s"}
                      </Badge>
                    ) : (
                      <Badge variant="outline">Not finished</Badge>
                    )}
                  </Button>
                  {report.mine && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={disabled}
                      aria-label={`Delete ${report.title}`}
                      onClick={() => onDelete(report.id)}
                      className="h-8 w-8 shrink-0 p-0 text-gray-500"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
