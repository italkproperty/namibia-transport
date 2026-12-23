"use client";

import * as React from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  reviseCharterQuotePriceAction,
  type ReviseCharterPriceState,
} from "@/lib/admin/charter-quote-actions";
import { formatNad } from "@/lib/money";

/**
 * Change the customer price on a saved charter quote.
 *
 * The preview underneath is arithmetic on figures already on the page — the
 * recorded cost and the card fee rate — so the operator sees what a price
 * earns before saving it. The server works the margin out again from the
 * saved version and never reads these numbers back.
 */
export function ReviseCharterPriceForm({
  quoteId,
  currentPrice,
  expectedCost,
  paymentFeeRate,
  targetMargin,
  wasSent,
}: {
  quoteId: string;
  currentPrice: number;
  expectedCost: number;
  paymentFeeRate: number;
  targetMargin: number;
  wasSent: boolean;
}) {
  const [state, action, pending] = React.useActionState<ReviseCharterPriceState, FormData>(
    reviseCharterQuotePriceAction,
    null,
  );
  const [price, setPrice] = React.useState("");
  const [reason, setReason] = React.useState("");

  const typed = Number(price.replace(/[\s,]/g, ""));
  const valid = Number.isFinite(typed) && typed > 0;
  const fee = valid ? typed * paymentFeeRate : 0;
  const contribution = valid ? typed - expectedCost - fee : 0;
  const margin = valid ? contribution / typed : 0;

  return (
    <section className="rounded-xl border bg-card p-4 space-y-3">
      <div>
        <h2 className="font-semibold">Change the customer price</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Saves a new version at your price. The recorded costs stay as they
          are and every earlier version is kept.
          {wasSent
            ? " The link already sent stops working, so issue the quote again afterwards to get a new one."
            : ""}
        </p>
      </div>
      <form
        onSubmit={(event) => {
          // By hand, so a refused field does not clear what was typed.
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          React.startTransition(() => action(data));
        }}
        className="grid gap-3 sm:grid-cols-2"
      >
        <input type="hidden" name="quoteId" value={quoteId} />
        <div className="space-y-1">
          <label htmlFor="revise-price" className="text-sm font-medium">New customer price (N$)</label>
          <Input
            id="revise-price"
            name="customerPrice"
            inputMode="decimal"
            placeholder={String(currentPrice)}
            value={price}
            onChange={(event) => setPrice(event.target.value)}
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="revise-reason" className="text-sm font-medium">Why it is changing</label>
          <Input
            id="revise-reason"
            name="reason"
            maxLength={500}
            placeholder="Agreed with the client by phone"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </div>
        {valid && (
          <p className="text-sm sm:col-span-2" aria-live="polite">
            At {formatNad(typed.toFixed(2))} this earns{" "}
            <strong>{formatNad(contribution.toFixed(2))}</strong> after a card fee of{" "}
            {formatNad(fee.toFixed(2))}, a margin of {(margin * 100).toFixed(1)}% against your
            target of {(targetMargin * 100).toFixed(0)}%.
            {contribution <= 0
              ? " That is below the recorded costs."
              : margin < targetMargin
                ? " That is below target; you will be asked for a reason when you issue it."
                : ""}
          </p>
        )}
        <div className="sm:col-span-2">
          <Button type="submit" variant="outline" disabled={pending || !valid || reason.trim().length < 3}>
            {pending ? "Saving…" : "Save the new price"}
          </Button>
        </div>
      </form>
      {state && !state.ok && <p role="alert" className="text-sm text-destructive">{state.message}</p>}
      {state?.ok && (
        <p role="status" className="text-sm text-emerald-700">
          Saved as version {state.version} at {formatNad(state.total)}.
        </p>
      )}
    </section>
  );
}
