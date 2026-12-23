"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";

import { getDb, isDatabaseConfigured } from "@/db";
import { inboxMessages } from "@/db/schema";
import { getAdminGateState } from "@/lib/admin/auth";
import { WRITE_DEADLINE_MS, withDeadline } from "@/lib/deadline";
import { syncInbox } from "@/lib/inbox/sync";

export type InboxSyncState = { ok: boolean; message: string } | null;

/** Check the mailbox now, without waiting for the scheduled run. */
export async function syncInboxAction(previous: InboxSyncState, form: FormData): Promise<InboxSyncState> {
  // The form carries nothing: pressing the button is the whole request.
  void previous;
  void form;
  const gate = await getAdminGateState();
  if (gate.state !== "signed-in") return { ok: false, message: "Sign in first." };
  const result = await syncInbox();
  if (!result.ok) return { ok: false, message: result.message };
  revalidatePath("/admin/inbox");
  return {
    ok: true,
    message:
      result.stored > 0
        ? `${result.stored} new ${result.stored === 1 ? "message" : "messages"}.`
        : "Nothing new.",
  };
}

export type InboxStatusState = { ok: boolean; message?: string } | null;

/** Mark a message handled or ignored, or put it back. The mailbox is untouched. */
export async function setInboxStatusAction(_previous: InboxStatusState, form: FormData): Promise<InboxStatusState> {
  const gate = await getAdminGateState();
  if (gate.state !== "signed-in") return { ok: false, message: "Sign in first." };
  if (!isDatabaseConfigured()) return { ok: false, message: "No database is configured." };
  const id = String(form.get("id") ?? "").trim();
  const status = String(form.get("status") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(id) || !["new", "handled", "ignored"].includes(status)) {
    return { ok: false, message: "That message could not be updated." };
  }
  try {
    await withDeadline("inbox status", WRITE_DEADLINE_MS, () =>
      getDb().update(inboxMessages).set({ status, updatedAt: new Date() }).where(eq(inboxMessages.id, id)),
    );
  } catch (error) {
    console.error("[inbox] status change failed", error);
    return { ok: false, message: "That did not save. Try again." };
  }
  revalidatePath("/admin/inbox");
  return { ok: true };
}
