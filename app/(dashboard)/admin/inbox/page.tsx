import type { Metadata } from "next";
import Link from "next/link";

import { CheckMailButton, InboxStatusButton } from "@/components/admin/inbox-controls";
import { AdminShell } from "@/components/admin/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/format";
import { accountMatches } from "@/lib/accounts/match";
import { listAccountOptions, type AccountOption } from "@/lib/accounts/queries";
import { listInbox, type InboxRow } from "@/lib/inbox/queries";
import { mailboxConfig } from "@/lib/inbox/sync";

export const metadata: Metadata = {
  title: "Inbox",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";
/** The "check for new mail" action runs under this page's budget and talks to
 *  a mail server, which is slower than a database. */
export const maxDuration = 60;

/**
 * The bookings mailbox, as the site sees it.
 *
 * Every enquiry used to begin with copying an email out of a mail client and
 * pasting it into a quote tool. Here the email is already on the page, and
 * one button opens the right tool with it loaded and being read.
 *
 * Nothing here replies, and nothing here touches the mailbox: marking a
 * message handled changes this list and leaves the mail where it is.
 */
export default async function InboxPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const show = (await searchParams).show === "all" ? "all" : "open";
  const inbox = await listInbox();
  const accounts = await listAccountOptions();
  const configured = mailboxConfig() !== null;

  const rows = inbox.ok ? inbox.rows : [];
  const open = rows.filter((row) => row.status === "new" && row.kind !== "other");
  const visible = show === "all" ? rows : open;
  const other = rows.filter((row) => row.status === "new" && row.kind === "other").length;

  return (
    <AdminShell active="/admin/inbox">
      <div className="mx-auto max-w-4xl space-y-6">
        <div>
          <h1 className="text-xl font-semibold">Inbox</h1>
          <p className="text-muted-foreground mt-1 max-w-2xl text-sm leading-snug">
            Enquiries from the bookings mailbox. Open one in a quote tool and
            it is read for you. Replies are still sent from your own email;
            nothing here sends, deletes or marks anything in the mailbox.
          </p>
        </div>

        {!configured && (
          <div className="border-warning/40 bg-warning/10 rounded-lg border p-4 text-sm">
            <p className="font-semibold">The mailbox is not connected</p>
            <p className="mt-1">
              The inbox signs in with the same mailbox the site sends from:{" "}
              <code>SMTP_HOST</code>, <code>SMTP_USER</code> and{" "}
              <code>SMTP_PASSWORD</code> in Vercel. If reading mail needs a
              different server or password, set <code>IMAP_HOST</code>,{" "}
              <code>IMAP_USER</code> and <code>IMAP_PASSWORD</code> as well,
              then redeploy.
            </p>
          </div>
        )}
        {!inbox.ok && inbox.needsMigration && (
          <div className="border-warning/40 bg-warning/10 rounded-lg border p-4 text-sm">
            <p className="font-semibold">The inbox table does not exist yet</p>
            <p className="mt-1">
              Run the inbox block at the bottom of <code>db/manual/RUN-ME.sql</code>{" "}
              in the Supabase SQL editor, then reload.
            </p>
          </div>
        )}
        {!inbox.ok && !inbox.needsMigration && (
          <p className="border-destructive/40 bg-destructive/10 rounded-lg border p-4 text-sm">
            The inbox did not load. Reload to try again.
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <CheckMailButton />
          <div className="flex gap-2 text-sm">
            <Link
              href="/admin/inbox"
              className={show === "open" ? "font-semibold underline" : "text-muted-foreground underline"}
            >
              To do ({open.length})
            </Link>
            <Link
              href="/admin/inbox?show=all"
              className={show === "all" ? "font-semibold underline" : "text-muted-foreground underline"}
            >
              Everything ({rows.length})
            </Link>
          </div>
        </div>

        {inbox.ok && visible.length === 0 && (
          <p className="text-muted-foreground text-sm">
            {rows.length === 0
              ? "No mail has been read yet. The mailbox is checked every five minutes, or press the button above."
              : "Nothing waiting."}
            {show === "open" && other > 0
              ? ` ${other} other ${other === 1 ? "message is" : "messages are"} under Everything.`
              : ""}
          </p>
        )}

        <ol className="grid gap-3">
          {visible.map((row) => (
            <InboxItem key={row.id} row={row} account={accounts.find((item) => accountMatches(item, row.fromEmail)) ?? null} />
          ))}
        </ol>
      </div>
    </AdminShell>
  );
}

function InboxItem({ row, account }: { row: InboxRow; account: AccountOption | null }) {
  const preview = row.bodyText.replace(/\s+/g, " ").slice(0, 320);
  return (
    <li className={`bg-card rounded-xl border p-4 ${row.status === "new" ? "" : "opacity-70"}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="min-w-0 font-medium">
          {row.fromName || row.fromEmail}
          {row.fromName && (
            <span className="text-muted-foreground ml-2 text-xs font-normal">{row.fromEmail}</span>
          )}
        </p>
        <p className="text-muted-foreground text-xs">{formatDateTime(row.receivedAt)}</p>
      </div>
      <p className="mt-1 text-sm font-semibold">{row.subject || "(no subject)"}</p>
      <div className="mt-1 flex flex-wrap gap-1.5">
        <Badge variant={row.kind === "enquiry" ? "default" : "secondary"}>
          {row.kind === "enquiry" ? "New enquiry" : row.kind === "reply" ? "Reply" : "Other"}
        </Badge>
        {row.status !== "new" && <Badge variant="outline">{row.status}</Badge>}
        {account && (
          <Badge variant="outline">
            Account: {account.name}
            {account.discountPercent ? ` · ${Number(account.discountPercent)}% agreed` : ""}
          </Badge>
        )}
      </div>
      <p className="text-muted-foreground mt-2 text-sm leading-relaxed">
        {preview}
        {row.bodyText.length > 320 ? "…" : ""}
      </p>

      {row.bookings.length > 0 && (
        <div className="bg-muted/50 mt-3 rounded-lg p-3 text-sm">
          <p className="text-xs font-semibold">Already with us</p>
          <ul className="mt-1 grid gap-1">
            {row.bookings.map((booking) => (
              <li key={booking.ref}>
                <Link
                  href={`/admin/bookings?q=${encodeURIComponent(booking.groupRef ?? booking.ref)}`}
                  className="font-mono text-xs underline"
                >
                  {booking.groupRef ?? booking.ref}
                </Link>{" "}
                <span className="text-muted-foreground">
                  {booking.pickupLabel} → {booking.dropoffLabel} · {booking.status.replace(/_/g, " ")}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <details className="mt-3">
        <summary className="focus-ring cursor-pointer rounded text-xs font-medium">Read the whole email</summary>
        <pre className="bg-muted/40 mt-2 max-h-96 overflow-auto rounded-lg p-3 font-sans text-sm leading-relaxed whitespace-pre-wrap">
          {row.bodyText}
        </pre>
      </details>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button asChild size="sm" className="press">
          <Link href={`/admin/quotes/new?inbox=${row.id}`}>Quote a transfer</Link>
        </Button>
        <Button asChild size="sm" variant="outline" className="press">
          <Link href={`/admin/quotes/charter?inbox=${row.id}`}>Plan a charter</Link>
        </Button>
        {row.status === "new" ? (
          <>
            <InboxStatusButton id={row.id} status="handled" label="Mark handled" />
            <InboxStatusButton id={row.id} status="ignored" label="Not an enquiry" />
          </>
        ) : (
          <InboxStatusButton id={row.id} status="new" label="Put back" />
        )}
      </div>
    </li>
  );
}
