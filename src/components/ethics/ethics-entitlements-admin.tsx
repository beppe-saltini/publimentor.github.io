"use client";

/**
 * For the PubliMentor team only: who holds the Ethics product. A grant is made
 * to one account (by email) or to a publisher, with an optional monthly
 * allowance, end date and invoice reference.
 */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { KeyRound, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ethicsFetch } from "./engine/api";
import { dateTime } from "./slots";

interface Entitlement {
  id: string;
  holder: { type: "user" | "publisher"; label: string };
  plan: string;
  status: string;
  state: string;
  expiresAt: string | null;
  checksPerMonth: number | null;
  usedThisMonth: number;
  externalRef: string | null;
}

interface Listing {
  entitlements: Entitlement[];
  publishers: Array<{ id: string; name: string }>;
}

const STATE_LABEL: Record<string, string> = {
  live: "Active",
  suspended: "Suspended",
  cancelled: "Cancelled",
  expired: "Expired",
  not_started: "Not started",
};

const message = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong");

export function EthicsEntitlementsAdmin({ onChange }: { onChange: () => void }) {
  const [listing, setListing] = useState<Listing | null>(null);
  const [holderType, setHolderType] = useState<"user" | "publisher">("user");
  const [email, setEmail] = useState("");
  const [publisherId, setPublisherId] = useState("");
  const [plan, setPlan] = useState("standard");
  const [allowance, setAllowance] = useState("");
  const [expires, setExpires] = useState("");
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setListing(await ethicsFetch<Listing>("/api/ethics/entitlements"));
    } catch (error) {
      toast.error(message(error));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const grant = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      await ethicsFetch("/api/ethics/entitlements", {
        method: "POST",
        body: JSON.stringify({
          ...(holderType === "user" ? { email: email.trim() } : { publisherId }),
          plan: plan.trim() || "standard",
          checksPerMonth: allowance ? Number(allowance) : null,
          expiresAt: expires ? new Date(`${expires}T23:59:59`).toISOString() : null,
          ...(reference.trim() ? { externalRef: reference.trim() } : {}),
        }),
      });
      toast.success("Ethics checks enabled");
      setEmail("");
      setReference("");
      await load();
      onChange();
    } catch (error) {
      toast.error(message(error));
    } finally {
      setBusy(false);
    }
  };

  const setStatus = async (id: string, status: "active" | "suspended" | "cancelled") => {
    try {
      await ethicsFetch(`/api/ethics/entitlements/${id}`, { method: "PATCH", body: JSON.stringify({ status }) });
      await load();
      onChange();
    } catch (error) {
      toast.error(message(error));
    }
  };

  const canGrant = holderType === "user" ? /\S+@\S+\.\S+/.test(email) : !!publisherId;

  return (
    <Card data-testid="ethics-admin">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <KeyRound className="h-4 w-4" aria-hidden="true" />
          Who has Ethics checks
        </CardTitle>
        <CardDescription>
          Only the PubliMentor team sees this. Ethics checks are sold separately: enable them for one account or for a whole publisher.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <form onSubmit={(e) => void grant(e)} className="grid items-end gap-3 md:grid-cols-2 xl:grid-cols-6">
          <div className="space-y-1.5">
            <Label htmlFor="ethics-holder-type">Sold to</Label>
            <Select value={holderType} onValueChange={(v) => setHolderType(v as "user" | "publisher")}>
              <SelectTrigger id="ethics-holder-type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="user">One account</SelectItem>
                <SelectItem value="publisher">A publisher</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {holderType === "user" ? (
            <div className="space-y-1.5">
              <Label htmlFor="ethics-holder-email">Account email</Label>
              <Input id="ethics-holder-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />
            </div>
          ) : (
            <div className="space-y-1.5">
              <Label htmlFor="ethics-holder-publisher">Publisher</Label>
              <Select value={publisherId} onValueChange={setPublisherId}>
                <SelectTrigger id="ethics-holder-publisher">
                  <SelectValue placeholder="Choose a publisher" />
                </SelectTrigger>
                <SelectContent>
                  {(listing?.publishers ?? []).map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="ethics-plan">Plan name</Label>
            <Input id="ethics-plan" value={plan} maxLength={60} onChange={(e) => setPlan(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ethics-allowance">Checks per month</Label>
            <Input
              id="ethics-allowance"
              type="number"
              min={1}
              value={allowance}
              placeholder="Unlimited"
              onChange={(e) => setAllowance(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ethics-expires">Ends on</Label>
            <Input id="ethics-expires" type="date" value={expires} onChange={(e) => setExpires(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ethics-reference">Invoice reference</Label>
            <Input id="ethics-reference" value={reference} maxLength={200} onChange={(e) => setReference(e.target.value)} />
          </div>
          <Button type="submit" disabled={busy || !canGrant} className="md:col-span-2 xl:col-span-6 xl:justify-self-start">
            {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            Enable Ethics checks
          </Button>
        </form>

        {listing === null ? (
          <p className="text-sm text-gray-500">Loading…</p>
        ) : listing.entitlements.length === 0 ? (
          <p className="text-sm text-gray-500">Nobody has Ethics checks yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b text-xs text-gray-500">
                  {["Holder", "Plan", "Status", "Used this month", "Ends", "Reference", ""].map((h, i) => (
                    <th key={i} scope="col" className="px-2 py-1.5 font-medium">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {listing.entitlements.map((e) => (
                  <tr key={e.id} className="border-b last:border-0">
                    <td className="px-2 py-1.5">
                      {e.holder.label} <span className="text-xs text-gray-500">({e.holder.type === "user" ? "account" : "publisher"})</span>
                    </td>
                    <td className="px-2 py-1.5">{e.plan}</td>
                    <td className="px-2 py-1.5">
                      <Badge variant={e.state === "live" ? "secondary" : "outline"}>{STATE_LABEL[e.state] ?? e.state}</Badge>
                    </td>
                    <td className="px-2 py-1.5 tabular-nums">
                      {e.usedThisMonth}
                      {e.checksPerMonth === null ? " (unlimited)" : ` of ${e.checksPerMonth}`}
                    </td>
                    <td className="px-2 py-1.5">{e.expiresAt ? dateTime(e.expiresAt) : "No end date"}</td>
                    <td className="px-2 py-1.5 text-gray-500">{e.externalRef ?? ""}</td>
                    <td className="px-2 py-1.5 text-right">
                      {e.status === "active" ? (
                        <Button type="button" variant="outline" size="sm" onClick={() => void setStatus(e.id, "suspended")}>
                          Suspend
                        </Button>
                      ) : e.status === "suspended" ? (
                        <span className="flex justify-end gap-2">
                          <Button type="button" variant="outline" size="sm" onClick={() => void setStatus(e.id, "active")}>
                            Resume
                          </Button>
                          <Button type="button" variant="ghost" size="sm" onClick={() => void setStatus(e.id, "cancelled")}>
                            Cancel
                          </Button>
                        </span>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
