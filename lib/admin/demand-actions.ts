"use server";

import { revalidatePath } from "next/cache";

import { getAdminGateState } from "@/lib/admin/auth";
import { recordPendingEnquiries } from "@/lib/demand/record";

export type DemandReadState = { ok: boolean; message: string } | null;

/** Read a few more enquiry emails into the demand record, now. */
export async function readEnquiriesAction(previous: DemandReadState, form: FormData): Promise<DemandReadState> {
  void previous;
  void form;
  const gate = await getAdminGateState();
  if (gate.state !== "signed-in") return { ok: false, message: "Sign in first." };
  const result = await recordPendingEnquiries(6);
  if (!result.ok) return { ok: false, message: result.message };
  revalidatePath("/admin/demand");
  const more = result.waiting > 0 ? ` ${result.waiting} still waiting; press again.` : "";
  return {
    ok: true,
    message: result.read === 0 ? `Nothing new to read.${more}` : `Read ${result.read} ${result.read === 1 ? "email" : "emails"}, ${result.enquiries} of them enquiries.${more}`,
  };
}
