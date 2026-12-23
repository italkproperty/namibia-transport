/**
 * The bookings mailbox, as the site sees it.
 *
 * The first sort is made without a model and decides only what is shown
 * first, so the tests that matter are about what it must never do: read our
 * own outgoing mail as an enquiry, bury a real enquiry, or store one message
 * twice.
 */
import { eq, inArray } from "drizzle-orm";

import { asConversation, classifyMessage, cleanBody, MAX_BODY_CHARS } from "@/lib/inbox/classify";

let passed = 0;
let failed = 0;

function check(name: string, condition: boolean, detail = "") {
  if (condition) {
    passed += 1;
    console.log(`  ok   ${name}`);
  } else {
    failed += 1;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

const OWN = ["bookings@namibiatransport.com"];
const kind = (fromEmail: string, subject: string, bodyText: string) =>
  classifyMessage({ fromEmail, subject, bodyText, ownAddresses: OWN });

console.log("\nthe first sort");
check(
  "a request for a private transfer is an enquiry",
  kind("traveller@example.test", "Private transfer - Windhoek to Swakopmund", "Could you please provide a quotation for a private transfer?") === "enquiry",
);
check(
  "a tour operator's group request is an enquiry",
  kind("ops@example.test", "Transport partner for our Namibia itinerary", "We have 14 passengers and need a minibus with a driver.") === "enquiry",
);
check(
  "an answer in a thread we are in is a reply",
  kind("traveller@example.test", "Re: Private transfer - Windhoek to Swakopmund", "Thank you for the quotation, which is accepted. Is the drop off at the hotel?") === "reply",
);
check(
  "THE RULE: our own outgoing mail is never an enquiry",
  kind("Bookings@NamibiaTransport.com", "Re: Private transfer", "Kindly find your quotation attached") === "other",
);
check(
  "an automated sender is not an enquiry, whatever it says",
  kind("no-reply@example.test", "Your airport transfer receipt", "transfer quote") === "other" &&
    kind("billing@example.test", "Invoice for vehicle hire", "vehicle hire rates") === "other",
);
check(
  "mail that is not about transport is other",
  kind("someone@example.test", "Domain renewal reminder", "Your domain expires soon.") === "other",
);
check("a message with no sender is other", kind("", "transfer", "transfer") === "other");

console.log("\nthe text that is kept");
check("windows line endings are normalised", cleanBody("a\r\nb\rc") === "a\nb\nc");
check("invisible characters are removed", cleanBody("tra\u200bnsfer\ufeff") === "transfer");
check("runs of blank lines are collapsed", cleanBody("a\n\n\n\n\n\nb") === "a\n\n\nb");
check("a very long message is trimmed to what a quote tool can read", cleanBody("x".repeat(50_000)).length === MAX_BODY_CHARS);
check(
  "the quoted history below a reply is kept — it is often where the itinerary is",
  cleanBody("Accepted.\n\nOn Tue wrote:\n> Hilton Windhoek to the Hansa Hotel").includes("Hansa Hotel"),
);
{
  const text = asConversation({
    fromName: "A Traveller",
    fromEmail: "traveller@example.test",
    subject: "Private transfer",
    receivedAt: new Date("2026-12-21T13:38:00Z"),
    bodyText: "From the Hilton Windhoek to the Hansa Hotel.",
  });
  check(
    "a message is handed to a quote tool with who, when and what",
    text.startsWith("From: A Traveller <traveller@example.test>\nDate: 2026-12-21\nSubject: Private transfer\n\n") &&
      text.endsWith("Hansa Hotel."),
  );
}

async function withDatabase() {
  if (!process.env.DATABASE_URL) {
    console.log("\n  -- the row checks are skipped, no DATABASE_URL");
    return;
  }
  const { getDb } = await import("@/db");
  const { inboxMessages } = await import("@/db/schema");
  const { getInboxMessage, listInbox } = await import("@/lib/inbox/queries");
  const db = getDb();
  const tag = `inbox-test-${Date.now()}`;
  const row = {
    messageId: `<${tag}@example.test>`,
    uid: 1,
    fromName: "Inbox Test",
    fromEmail: `${tag}@example.test`,
    subject: "Private transfer",
    receivedAt: new Date(),
    bodyText: "A transfer, please.",
    kind: "enquiry",
    status: "new",
  };
  try {
    console.log("\nstoring");
    await db.insert(inboxMessages).values(row).onConflictDoNothing({ target: inboxMessages.messageId });
    await db.insert(inboxMessages).values({ ...row, uid: 2 }).onConflictDoNothing({ target: inboxMessages.messageId });
    const stored = await db.select().from(inboxMessages).where(eq(inboxMessages.messageId, row.messageId));
    check("THE RULE: the same message read twice is stored once", stored.length === 1, String(stored.length));

    const list = await listInbox(200);
    check("the inbox lists it", list.ok && list.rows.some((item) => item.messageId === row.messageId));
    const one = await getInboxMessage(stored[0].id);
    check("and it can be fetched to hand to a quote tool", one?.fromEmail === row.fromEmail);
    check("an id that is not an id finds nothing", (await getInboxMessage("not-an-id")) === null);
  } finally {
    await db.delete(inboxMessages).where(inArray(inboxMessages.messageId, [row.messageId]));
  }
}

withDatabase()
  .catch((error) => {
    failed += 1;
    console.log(`  FAIL the row checks crashed — ${error instanceof Error ? error.message : error}`);
  })
  .finally(() => {
    console.log(`\n${passed} passed, ${failed} failed`);
    process.exit(failed > 0 ? 1 : 0);
  });
