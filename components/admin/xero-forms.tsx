"use client";

import * as React from "react";

import { Button } from "@/components/ui/button";
import {
  chooseXeroOrganisationAction,
  disconnectXeroAction,
  leaveInvoiceOutOfXeroAction,
  sendOneInvoiceToXeroAction,
  saveXeroAccountsAction,
  sendInvoicesToXeroAction,
  type XeroActionState,
} from "@/lib/admin/xero-actions";

type Option = { value: string; label: string };

function Outcome({ state }: { state: XeroActionState }) {
  if (!state) return null;
  return (
    <p role={state.ok ? "status" : "alert"} className={state.ok ? "rounded-md border border-emerald-500/30 bg-emerald-50 p-3 text-sm text-emerald-950" : "rounded-md border border-amber-400/50 bg-amber-50 p-3 text-sm text-amber-950"}>
      {state.message}
    </p>
  );
}

function Select({ id, name, label, hint, options, defaultValue }: { id: string; name: string; label: string; hint: string; options: Option[]; defaultValue: string }) {
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="text-sm font-medium">{label}</label>
      <select id={id} name={name} defaultValue={defaultValue} required className="h-10 w-full rounded-md border bg-background px-3 text-sm">
        <option value="">Choose…</option>
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
      <p className="text-muted-foreground text-xs leading-snug">{hint}</p>
    </div>
  );
}

export function XeroOrganisationForm({ organisations, current }: { organisations: Option[]; current: string }) {
  const [state, action, pending] = React.useActionState<XeroActionState, FormData>(chooseXeroOrganisationAction, null);
  return (
    <form action={action} className="space-y-3">
      <Select id="xero-org" name="tenantId" label="Which company's books" hint="Your Xero login covers more than one company. Income from this website is posted to the one you choose here." options={organisations} defaultValue={current} />
      <Button type="submit" disabled={pending}>{pending ? "Saving…" : "Use this company"}</Button>
      <Outcome state={state} />
    </form>
  );
}

export function XeroAccountsForm({ sales, payments, current }: { sales: Option[]; payments: Option[]; current: { sales: string; card: string; bank: string } }) {
  const [state, action, pending] = React.useActionState<XeroActionState, FormData>(saveXeroAccountsAction, null);
  return (
    <form action={action} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <Select id="xero-sales" name="salesAccountCode" label="Income account" hint="Where each trip's income is recorded." options={sales} defaultValue={current.sales} />
        <Select id="xero-card" name="cardAccountId" label="Card payments land in" hint="The account PayToday pays out to." options={payments} defaultValue={current.card} />
        <Select id="xero-bank" name="bankAccountId" label="Bank transfers land in" hint="The account customers transfer to." options={payments} defaultValue={current.bank} />
      </div>
      <Button type="submit" disabled={pending}>{pending ? "Saving…" : "Save accounts"}</Button>
      <Outcome state={state} />
    </form>
  );
}

export function XeroSendButton({ count }: { count: number }) {
  const [state, action, pending] = React.useActionState<XeroActionState, FormData>(sendInvoicesToXeroAction, null);
  return (
    <form action={action} className="space-y-3">
      <Button type="submit" disabled={pending || count === 0}>{pending ? "Sending to Xero…" : count === 1 ? "Send 1 invoice to Xero" : `Send ${count} invoices to Xero`}</Button>
      <Outcome state={state} />
    </form>
  );
}

export function XeroDisconnectButton() {
  const [state, action, pending] = React.useActionState<XeroActionState, FormData>(disconnectXeroAction, null);
  return (
    <form action={action} className="space-y-3">
      <Button type="submit" variant="outline" disabled={pending}>{pending ? "Disconnecting…" : "Disconnect Xero"}</Button>
      <Outcome state={state} />
    </form>
  );
}

/** Per invoice: send this one, or keep it out of the books. */
export function XeroInvoiceRowActions({ invoiceId, canSend, leftOut = false }: { invoiceId: string; canSend: boolean; leftOut?: boolean }) {
  const [sent, send, sending] = React.useActionState<XeroActionState, FormData>(sendOneInvoiceToXeroAction, null);
  const [kept, keep, keeping] = React.useActionState<XeroActionState, FormData>(leaveInvoiceOutOfXeroAction, null);
  const problem = [sent, kept].find((state) => state && !state.ok);
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap justify-end gap-2">
        {!leftOut && canSend && (
          <form action={send}><input type="hidden" name="invoiceId" value={invoiceId} /><Button type="submit" size="sm" variant="outline" disabled={sending}>{sending ? "Sending…" : "Send"}</Button></form>
        )}
        <form action={keep}>
          <input type="hidden" name="invoiceId" value={invoiceId} />
          <input type="hidden" name="leaveOut" value={leftOut ? "0" : "1"} />
          <Button type="submit" size="sm" variant="ghost" disabled={keeping}>{keeping ? "Saving…" : leftOut ? "Put back" : "Leave out"}</Button>
        </form>
      </div>
      {problem && <p role="alert" className="text-right text-xs text-amber-900">{problem.message}</p>}
    </div>
  );
}
