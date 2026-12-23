"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";

import { getDb, isDatabaseConfigured } from "@/db";
import { businessAccounts } from "@/db/schema";
import { parseAccountForm } from "@/lib/accounts/match";
import { getAdminGateState } from "@/lib/admin/auth";
import { describeDbError, isMissingSchema, isUniqueViolation } from "@/lib/db-error";
import { WRITE_DEADLINE_MS, withDeadline } from "@/lib/deadline";

export type SaveAccountState = { ok: boolean; message: string } | null;

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function refresh() {
  revalidatePath("/admin/accounts");
  revalidatePath("/admin/inbox");
  revalidatePath("/admin/quotes/new");
  revalidatePath("/admin/quotes/charter");
}

/** Create an account, or correct one when the form carries its id. */
export async function saveAccountAction(previous: SaveAccountState, form: FormData): Promise<SaveAccountState> {
  void previous;
  const gate = await getAdminGateState();
  if (gate.state !== "signed-in") return { ok: false, message: "Sign in first." };
  if (!isDatabaseConfigured()) return { ok: false, message: "No database is configured." };

  const parsed = parseAccountForm((key) => String(form.get(key) ?? ""));
  if (!parsed.ok) return { ok: false, message: parsed.message };
  const id = String(form.get("id") ?? "").trim();
  if (id && !ID.test(id)) return { ok: false, message: "That account could not be found." };

  try {
    await withDeadline("save account", WRITE_DEADLINE_MS, () =>
      id
        ? getDb().update(businessAccounts).set({ ...parsed.value, updatedAt: new Date() }).where(eq(businessAccounts.id, id))
        : getDb().insert(businessAccounts).values(parsed.value),
    );
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, message: `There is already an account called ${parsed.value.name}. Edit that one instead.` };
    if (isMissingSchema(error)) return { ok: false, message: "The accounts table does not exist yet. Run the business accounts block at the bottom of db/manual/RUN-ME.sql." };
    console.error("[accounts] save failed", error);
    return { ok: false, message: describeDbError(error, "Could not save the account.") };
  }
  refresh();
  return { ok: true, message: id ? `${parsed.value.name} updated.` : `${parsed.value.name} saved.` };
}

export type ToggleAccountState = { ok: boolean; message?: string } | null;

/** Stop offering an account in the quote tools, or start again. Its history stays. */
export async function setAccountActiveAction(previous: ToggleAccountState, form: FormData): Promise<ToggleAccountState> {
  void previous;
  const gate = await getAdminGateState();
  if (gate.state !== "signed-in") return { ok: false, message: "Sign in first." };
  if (!isDatabaseConfigured()) return { ok: false, message: "No database is configured." };
  const id = String(form.get("id") ?? "").trim();
  if (!ID.test(id)) return { ok: false, message: "That account could not be found." };
  try {
    await withDeadline("toggle account", WRITE_DEADLINE_MS, () =>
      getDb()
        .update(businessAccounts)
        .set({ isActive: String(form.get("active")) === "true", updatedAt: new Date() })
        .where(eq(businessAccounts.id, id)),
    );
  } catch (error) {
    console.error("[accounts] toggle failed", error);
    return { ok: false, message: "That did not save. Try again." };
  }
  refresh();
  return { ok: true };
}
