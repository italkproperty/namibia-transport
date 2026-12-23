import { NextResponse } from "next/server";

import { recordPendingEnquiries } from "@/lib/demand/record";
import { syncInbox } from "@/lib/inbox/sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * The scheduled mailbox check. Authorised the same way as the other cron:
 * Vercel sends CRON_SECRET as a bearer token, and nothing else may call it.
 * A mailbox that is not configured is reported, not treated as a failure —
 * the schedule runs on every deployment, including ones with no mailbox.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Not authorised." }, { status: 401 });
  }
  const result = await syncInbox();
  // Then read a few enquiries into the demand record. Three, so the run fits
  // its minute even when the model is slow; the rest wait for the next run.
  // Done even when the mailbox was unreachable: there may be a backlog.
  const demand = await recordPendingEnquiries(3);
  if (!result.ok && result.reason !== "not_configured" && result.reason !== "needs_migration") {
    return NextResponse.json({ inbox: result, demand }, { status: 502 });
  }
  return NextResponse.json({ inbox: result, demand });
}
