"use client";

import * as React from "react";
import { RefreshCwIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  setInboxStatusAction,
  syncInboxAction,
  type InboxStatusState,
  type InboxSyncState,
} from "@/lib/admin/inbox-actions";

export function CheckMailButton() {
  const [state, action, pending] = React.useActionState<InboxSyncState, FormData>(syncInboxAction, null);
  return (
    <form action={action} className="flex flex-wrap items-center gap-3">
      <Button type="submit" variant="outline" disabled={pending} className="press">
        <RefreshCwIcon className={`size-4 ${pending ? "animate-spin" : ""}`} aria-hidden />
        {pending ? "Checking the mailbox…" : "Check for new mail"}
      </Button>
      {state && (
        <p role="status" className={`text-sm ${state.ok ? "text-muted-foreground" : "text-destructive"}`}>
          {state.message}
        </p>
      )}
    </form>
  );
}

export function InboxStatusButton({
  id,
  status,
  label,
}: {
  id: string;
  status: "new" | "handled" | "ignored";
  label: string;
}) {
  const [state, action, pending] = React.useActionState<InboxStatusState, FormData>(setInboxStatusAction, null);
  return (
    <form action={action} className="inline">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="status" value={status} />
      <Button type="submit" variant="ghost" size="sm" disabled={pending} className="press">
        {pending ? "Saving…" : label}
      </Button>
      {state && !state.ok && <span className="text-destructive ml-2 text-xs">{state.message}</span>}
    </form>
  );
}
