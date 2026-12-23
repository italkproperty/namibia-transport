/**
 * A first sort of the mailbox, made without a model.
 *
 * It decides only what the inbox shows first. Nothing is hidden or deleted on
 * its say-so: a message it calls "other" is still listed, one tap away, so a
 * wrong guess costs a glance and never an enquiry. That is why this can be a
 * handful of words rather than a classifier anyone has to trust.
 */

export type InboxKind = "enquiry" | "reply" | "other";

const AUTOMATED_SENDER =
  /(^|[._-])(no-?reply|do-?not-?reply|mailer-daemon|postmaster|notifications?|newsletter|billing|invoice|receipts?|noreply)([._-]|@)/i;

const TRANSPORT_WORDS =
  /\b(transfer|shuttle|quot(e|ation)|pick[- ]?up|drop[- ]?off|airport|charter|itinerary|driver|vehicle|transport|minibus|4x4|passengers?|pax|luggage|rates?)\b/i;

export function classifyMessage(input: {
  fromEmail: string;
  subject: string;
  bodyText: string;
  /** Our own addresses, so a message we sent is never read as an enquiry. */
  ownAddresses: string[];
}): InboxKind {
  const from = input.fromEmail.trim().toLowerCase();
  if (!from || input.ownAddresses.some((own) => own.trim().toLowerCase() === from)) return "other";
  if (AUTOMATED_SENDER.test(from)) return "other";

  const subject = input.subject.trim();
  const head = `${subject}\n${input.bodyText.slice(0, 4000)}`;
  if (!TRANSPORT_WORDS.test(head)) return "other";
  // A reply continues a conversation we are already in.
  return /^\s*(re|aw|sv|antw)\s*:/i.test(subject) ? "reply" : "enquiry";
}

/**
 * The text of a message, ready to store and to read.
 *
 * Trimmed to a length a quote assistant can take in one go. The quoted
 * history below a reply is kept: it is often where the itinerary is, and the
 * assistant is told the thread may be out of order.
 */
export const MAX_BODY_CHARS = 20_000;

export function cleanBody(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    // Zero-width and other invisible characters mail clients scatter about.
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{4,}/g, "\n\n\n")
    .trim()
    .slice(0, MAX_BODY_CHARS);
}

/** The message as one block of text to hand to a quote assistant. */
export function asConversation(message: {
  fromName: string | null;
  fromEmail: string;
  subject: string;
  receivedAt: Date;
  bodyText: string;
}): string {
  const sender = message.fromName ? `${message.fromName} <${message.fromEmail}>` : message.fromEmail;
  return [
    `From: ${sender}`,
    `Date: ${message.receivedAt.toISOString().slice(0, 10)}`,
    `Subject: ${message.subject}`,
    "",
    message.bodyText,
  ].join("\n");
}
