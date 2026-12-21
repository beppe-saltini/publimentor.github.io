"use client";

/**
 * Ethics checks: a product sold separately from the rest of PubliMentor.
 *
 * Accounts that hold it see the upload screen, the running check, its report
 * and their saved checks. Everyone else sees what the product does and how to
 * get it. The PubliMentor team also sees who holds it and can enable it.
 */
import { Loader2, Lock, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EthicsEntitlementsAdmin } from "./ethics-entitlements-admin";
import { EthicsReportView } from "./ethics-report-view";
import { EthicsSavedReports } from "./ethics-saved-reports";
import { EthicsUploadPanel } from "./ethics-upload-panel";
import { CHECKS, dateTime } from "./slots";
import { useEthicsCheck, type AccessState } from "./use-ethics-check";

export interface EthicsCheckContentProps {
  /** Journal the checks are run for; saved reports are then shared with its editors. */
  journalSlug?: string;
  hideHeading?: boolean;
}

const DENIED: Record<string, string> = {
  none: "Ethics checks are not part of your PubliMentor plan.",
  expired: "Your Ethics checks subscription has ended.",
  suspended: "Your Ethics checks subscription is paused.",
  cancelled: "Your Ethics checks subscription was cancelled.",
  not_started: "Your Ethics checks subscription has not started yet.",
};

function LockedCard({ access }: { access: NonNullable<AccessState> }) {
  return (
    <Card className="max-w-3xl" data-testid="ethics-locked">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Lock className="h-5 w-5" aria-hidden="true" />
          {DENIED[access.reason ?? "none"] ?? DENIED.none}
        </CardTitle>
        <CardDescription>
          Ethics checks are sold separately, for one account or for a whole publisher. Ask your PubliMentor contact to have them enabled.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <p className="mb-3 text-sm font-medium text-gray-900">What they check</p>
        <ul className="space-y-3">
          {CHECKS.map((check) => (
            <li key={check.id}>
              <p className="text-sm font-medium text-gray-900">{check.name}</p>
              <p className="text-sm text-gray-600">{check.what}</p>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

export function EthicsCheckContent({ journalSlug, hideHeading }: EthicsCheckContentProps) {
  const state = useEthicsCheck(journalSlug);
  const { access } = state;

  const open = async (id: string) => {
    try {
      await state.openReport(id);
      document.getElementById("ethics-report")?.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not open the report");
    }
  };

  const remove = async (id: string) => {
    if (!window.confirm("Delete this saved check? Its findings are removed for good.")) return;
    try {
      await state.deleteReport(id);
      toast.success("Check deleted");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not delete the check");
    }
  };

  const plan = access?.entitlement;
  return (
    <div className="max-w-6xl space-y-6">
      {!hideHeading && (
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-gray-900">
            <ShieldCheck className="h-6 w-6" aria-hidden="true" />
            Ethics checks
          </h1>
          <p className="text-gray-500">
            Data against figures, image integrity, numerical patterns, text and references, for a manuscript before submission or for the
            raw data of an investigation.
          </p>
          {access?.allowed && plan && (
            <p className="mt-1 text-sm text-gray-500">
              Plan: {plan.plan}
              {plan.holder === "publisher" ? " (through your publisher)" : ""}
              {plan.expiresAt ? ` · until ${dateTime(plan.expiresAt)}` : ""}
            </p>
          )}
        </div>
      )}

      {state.accessError ? (
        <p role="alert" className="text-sm text-red-700">
          {state.accessError}
        </p>
      ) : !access ? (
        <div className="flex h-40 items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-gray-400" aria-label="Loading" />
        </div>
      ) : !access.allowed ? (
        <LockedCard access={access} />
      ) : (
        <>
          <EthicsUploadPanel state={state} />
          {state.current && <EthicsReportView open={state.current} />}
          <EthicsSavedReports
            reports={state.reports}
            loading={state.loadingReports}
            activeId={state.current?.id ?? null}
            disabled={state.running}
            onOpen={(id) => void open(id)}
            onDelete={(id) => void remove(id)}
          />
        </>
      )}

      {access?.superuser && <EthicsEntitlementsAdmin onChange={() => void state.reloadAccess()} />}
    </div>
  );
}
