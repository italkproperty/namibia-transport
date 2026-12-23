"use client";

import * as React from "react";

export type PickableAccount = {
  id: string;
  name: string;
  contactName: string | null;
  email: string | null;
  whatsapp: string | null;
  discountPercent: string | null;
  terms: string | null;
};

/**
 * Choose a saved business and have its contact details filled in.
 *
 * It fills what the account knows and nothing more. The agreed discount is
 * shown as a reminder beside the picker; the price stays the operator's to
 * set, so an account can never change a fare by being selected.
 */
export function AccountPicker({
  accounts,
  onPick,
}: {
  accounts: PickableAccount[];
  onPick: (account: PickableAccount) => void;
}) {
  const [chosen, setChosen] = React.useState<PickableAccount | null>(null);
  const id = React.useId();
  if (accounts.length === 0) return null;
  return (
    <div className="bg-muted/40 rounded-lg border p-3">
      <label htmlFor={id} className="text-sm font-medium">Quoting a saved business?</label>
      <select
        id={id}
        value={chosen?.id ?? ""}
        onChange={(event) => {
          const account = accounts.find((item) => item.id === event.target.value) ?? null;
          setChosen(account);
          if (account) onPick(account);
        }}
        className="border-input bg-background focus-visible:ring-ring mt-1 h-9 w-full rounded-md border px-3 text-sm focus-visible:ring-[3px]"
      >
        <option value="">No, a new customer</option>
        {accounts.map((account) => (
          <option key={account.id} value={account.id}>{account.name}</option>
        ))}
      </select>
      {chosen && (
        <p role="status" className="mt-2 text-sm leading-snug">
          Contact details filled in from {chosen.name}.
          {chosen.discountPercent ? ` Agreed discount: ${Number(chosen.discountPercent)}%. Apply it to the price yourself.` : ""}
          {chosen.terms ? ` Terms: ${chosen.terms}.` : ""}
        </p>
      )}
    </div>
  );
}
