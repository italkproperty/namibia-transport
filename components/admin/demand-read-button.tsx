"use client";

import * as React from "react";

import { Button } from "@/components/ui/button";
import { readEnquiriesAction, type DemandReadState } from "@/lib/admin/demand-actions";

export function ReadEnquiriesButton() {
  const [state, action, pending] = React.useActionState<DemandReadState, FormData>(readEnquiriesAction, null);
  return (
    <form action={action} className="flex flex-wrap items-center gap-3">
      <Button type="submit" variant="outline" disabled={pending} className="press">
        {pending ? "Reading emails…" : "Read new enquiries now"}
      </Button>
      {state && (
        <p role="status" className={`text-sm ${state.ok ? "text-muted-foreground" : "text-destructive"}`}>
          {state.message}
        </p>
      )}
    </form>
  );
}
