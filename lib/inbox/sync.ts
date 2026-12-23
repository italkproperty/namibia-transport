import "server-only";

import { createHash } from "node:crypto";

import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import { sql } from "drizzle-orm";

import { getDb, isDatabaseConfigured } from "@/db";
import { inboxMessages } from "@/db/schema";
import { isMissingSchema } from "@/lib/db-error";
import { READ_DEADLINE_MS, WRITE_DEADLINE_MS, withDeadline } from "@/lib/deadline";

import { classifyMessage, cleanBody } from "./classify";

/**
 * Reading the bookings mailbox.
 *
 * Read-only, in the strict sense: the inbox is opened with EXAMINE, so the
 * server cannot be asked to mark a message as seen, move it or delete it
 * even by accident. The operator's mail client sees exactly the mailbox it
 * saw before this existed.
 *
 * The mailbox is the one the site already sends from, so unless told
 * otherwise this signs in with the SMTP credentials that are already
 * configured. Nothing new has to be stored for the common case.
 */

export type MailboxConfig = {
  host: string;
  port: number;
  user: string;
  password: string;
};

export function mailboxConfig(): MailboxConfig | null {
  const host = (process.env.IMAP_HOST ?? process.env.SMTP_HOST ?? "").trim();
  const user = (process.env.IMAP_USER ?? process.env.SMTP_USER ?? "").trim();
  const password = process.env.IMAP_PASSWORD ?? process.env.SMTP_PASSWORD ?? "";
  if (!host || !user || !password) return null;
  const port = Number(process.env.IMAP_PORT ?? "993");
  return { host, port: Number.isFinite(port) && port > 0 ? port : 993, user, password };
}

export type SyncResult =
  | { ok: true; checked: number; stored: number }
  | { ok: false; reason: "not_configured" | "needs_migration" | "mailbox" | "database"; message: string };

/** At most this many messages a run, so one sync always fits its time budget. */
const BATCH = 25;
/** How far back the very first sync looks. */
const FIRST_SYNC_DAYS = 14;

function ownAddresses(config: MailboxConfig): string[] {
  const from = /<([^>]+)>/.exec(process.env.MAIL_FROM ?? "")?.[1] ?? process.env.MAIL_FROM ?? "";
  return [config.user, from].filter(Boolean);
}

function htmlToText(html: string): string {
  return html
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

/**
 * Fetch what is new and store it. Never throws: a mailbox that is down must
 * cost the inbox its freshness, not the admin a page.
 */
export async function syncInbox(): Promise<SyncResult> {
  const config = mailboxConfig();
  if (!config) {
    return {
      ok: false,
      reason: "not_configured",
      message:
        "The mailbox is not configured. The inbox signs in with SMTP_HOST, SMTP_USER and SMTP_PASSWORD, or IMAP_HOST, IMAP_USER and IMAP_PASSWORD if they differ.",
    };
  }
  if (!isDatabaseConfigured()) {
    return { ok: false, reason: "database", message: "No database is configured." };
  }

  let lastUid = 0;
  try {
    const rows = await withDeadline("inbox: last uid", READ_DEADLINE_MS, () =>
      getDb().select({ max: sql<number | null>`max(${inboxMessages.uid})` }).from(inboxMessages),
    );
    lastUid = Number(rows[0]?.max ?? 0) || 0;
  } catch (error) {
    if (isMissingSchema(error)) {
      return {
        ok: false,
        reason: "needs_migration",
        message: "The inbox table does not exist yet. Run the inbox block at the bottom of db/manual/RUN-ME.sql.",
      };
    }
    console.error("[inbox] could not read the last synced message", error);
    return { ok: false, reason: "database", message: "The database did not answer. Try again." };
  }

  const client = new ImapFlow({
    host: config.host,
    port: config.port,
    secure: true,
    auth: { user: config.user, pass: config.password },
    logger: false,
    // A mail server that accepts the connection and then says nothing must
    // not hold a function for its whole life.
    socketTimeout: 15_000,
    greetingTimeout: 8_000,
    connectionTimeout: 8_000,
  });
  // imapflow reports a dropped socket as an event; unhandled, it would take
  // the process down.
  client.on("error", (error: unknown) => {
    console.error("[inbox] mailbox connection error", error);
  });

  type Parsed = typeof inboxMessages.$inferInsert;
  const fresh: Parsed[] = [];
  let checked = 0;

  try {
    await client.connect();
    const lock = await client.getMailboxLock("INBOX", { readOnly: true });
    try {
      let uids: number[];
      const mailbox = client.mailbox;
      const uidNext = mailbox && typeof mailbox === "object" ? Number(mailbox.uidNext) : NaN;
      // A mailbox rebuilt on the server restarts its numbering. Start over by
      // date rather than waiting for the numbers to catch up with ours.
      const restarted = Number.isFinite(uidNext) && uidNext <= lastUid;
      if (lastUid > 0 && !restarted) {
        const found = await client.search({ uid: `${lastUid + 1}:*` }, { uid: true });
        // "N:*" always returns the newest message, even when it is older than N.
        uids = (found || []).filter((uid) => uid > lastUid);
      } else {
        const since = new Date(Date.now() - FIRST_SYNC_DAYS * 86_400_000);
        uids = (await client.search({ since }, { uid: true })) || [];
      }
      uids = uids.sort((a, b) => a - b).slice(0, BATCH);
      checked = uids.length;

      if (uids.length > 0) {
        for await (const message of client.fetch(uids, { uid: true, source: true, internalDate: true }, { uid: true })) {
          if (!message.source) continue;
          const mail = await simpleParser(message.source);
          const sender = mail.from?.value?.[0];
          const fromEmail = (sender?.address ?? "").trim().toLowerCase();
          if (!fromEmail) continue;
          const subject = (mail.subject ?? "").trim().slice(0, 500);
          const bodyText = cleanBody(mail.text?.trim() ? mail.text : htmlToText(typeof mail.html === "string" ? mail.html : ""));
          const receivedAt =
            mail.date ?? (message.internalDate instanceof Date ? message.internalDate : new Date());
          fresh.push({
            messageId:
              mail.messageId?.trim() ||
              `sha256:${createHash("sha256").update(`${fromEmail}|${subject}|${receivedAt.toISOString()}`).digest("hex")}`,
            uid: message.uid,
            fromName: sender?.name?.trim().slice(0, 200) || null,
            fromEmail,
            subject,
            receivedAt,
            bodyText,
            kind: classifyMessage({ fromEmail, subject, bodyText, ownAddresses: ownAddresses(config) }),
            status: "new",
          });
        }
      }
    } finally {
      lock.release();
    }
    await client.logout();
  } catch (error) {
    console.error("[inbox] could not read the mailbox", error);
    try {
      client.close();
    } catch {
      // Already closed.
    }
    const text = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      reason: "mailbox",
      message: /auth|login|credential|password/i.test(text)
        ? "The mail server refused the sign-in. Check the mailbox user and password in Vercel."
        : "The mail server could not be reached. The inbox shows what was read last time.",
    };
  }

  if (fresh.length === 0) return { ok: true, checked, stored: 0 };

  try {
    const inserted = await withDeadline("inbox: store", WRITE_DEADLINE_MS, () =>
      getDb()
        .insert(inboxMessages)
        .values(fresh)
        // The same message read twice is the same message.
        .onConflictDoNothing({ target: inboxMessages.messageId })
        .returning({ id: inboxMessages.id }),
    );
    return { ok: true, checked, stored: inserted.length };
  } catch (error) {
    console.error("[inbox] could not store messages", error);
    return { ok: false, reason: "database", message: "The messages were read but could not be saved. Try again." };
  }
}
