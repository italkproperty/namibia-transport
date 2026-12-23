"use client";

import * as React from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ACCOUNT_KINDS } from "@/lib/accounts/match";
import {
  saveAccountAction,
  setAccountActiveAction,
  type SaveAccountState,
  type ToggleAccountState,
} from "@/lib/admin/account-actions";

export type AccountFormValues = {
  id?: string;
  name?: string;
  kind?: string;
  contactName?: string | null;
  email?: string | null;
  emailDomain?: string | null;
  whatsapp?: string | null;
  discountPercent?: string | null;
  terms?: string | null;
  notes?: string | null;
};

export function AccountForm({ account }: { account?: AccountFormValues }) {
  const [state, action, pending] = React.useActionState<SaveAccountState, FormData>(saveAccountAction, null);
  const formRef = React.useRef<HTMLFormElement>(null);
  const uid = React.useId();

  // Submitted by hand: React clears a form after its action runs, which would
  // wipe everything typed when the save is refused for one field.
  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    React.startTransition(() => action(data));
  }
  React.useEffect(() => {
    if (state?.ok && !account?.id) formRef.current?.reset();
  }, [state, account?.id]);

  const field = (name: keyof AccountFormValues, label: string, props: React.ComponentProps<typeof Input> = {}, hint?: string) => (
    <div className="space-y-1">
      <label htmlFor={`${uid}-${name}`} className="text-sm font-medium">{label}</label>
      <Input id={`${uid}-${name}`} name={name} defaultValue={(account?.[name] as string | null | undefined) ?? ""} {...props} />
      {hint && <p className="text-muted-foreground text-xs leading-snug">{hint}</p>}
    </div>
  );

  return (
    <form ref={formRef} onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
      {account?.id && <input type="hidden" name="id" value={account.id} />}
      {field("name", "Business name", { required: true, maxLength: 160 })}
      <div className="space-y-1">
        <label htmlFor={`${uid}-kind`} className="text-sm font-medium">Kind of business</label>
        <select
          id={`${uid}-kind`}
          name="kind"
          defaultValue={account?.kind ?? "tour_operator"}
          className="border-input bg-background focus-visible:ring-ring h-9 w-full rounded-md border px-3 text-sm focus-visible:ring-[3px]"
        >
          {ACCOUNT_KINDS.map((kind) => (
            <option key={kind.value} value={kind.value}>{kind.label}</option>
          ))}
        </select>
      </div>
      {field("contactName", "Contact person")}
      {field("email", "Contact email", { type: "email" })}
      {field("whatsapp", "WhatsApp number", { placeholder: "+264 81 123 4567" })}
      {field("emailDomain", "Their email domain", { placeholder: "example.com" }, "Optional. Everyone writing from this domain counts as this business. Filled from the contact email when it is their own domain; never gmail.com or similar.")}
      {field("discountPercent", "Agreed discount, %", { inputMode: "decimal", placeholder: "10" }, "A record of what you agreed. It is shown when you quote them; it does not change a price by itself.")}
      {field("terms", "Payment terms", { placeholder: "Pays on invoice within 30 days" })}
      <div className="space-y-1 sm:col-span-2">
        <label htmlFor={`${uid}-notes`} className="text-sm font-medium">Notes</label>
        <textarea
          id={`${uid}-notes`}
          name="notes"
          rows={2}
          defaultValue={account?.notes ?? ""}
          className="border-input bg-background focus-visible:ring-ring w-full rounded-md border px-3 py-2 text-sm focus-visible:ring-[3px]"
        />
      </div>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <Button type="submit" disabled={pending} className="press">
          {pending ? "Saving…" : account?.id ? "Save changes" : "Save the account"}
        </Button>
        {state && <p role="status" className={`text-sm ${state.ok ? "" : "text-destructive"}`}>{state.message}</p>}
      </div>
    </form>
  );
}

export function AccountActiveButton({ id, active }: { id: string; active: boolean }) {
  const [state, action, pending] = React.useActionState<ToggleAccountState, FormData>(setAccountActiveAction, null);
  return (
    <form action={action} className="inline">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="active" value={active ? "false" : "true"} />
      <Button type="submit" variant="ghost" size="sm" disabled={pending} className="press">
        {pending ? "Saving…" : active ? "Stop offering" : "Offer again"}
      </Button>
      {state && !state.ok && <span className="text-destructive ml-2 text-xs">{state.message}</span>}
    </form>
  );
}
