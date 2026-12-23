import { calculateActualMargin, roundMoney } from "./costing";

/**
 * Whether a saved charter quote may go to a customer, and on what terms.
 *
 * The first rule was a wall: below the target margin, the quote could not be
 * issued at all. That is how an operator came to be locked out of a quote
 * they had every right to send — the margin was thin because the recorded
 * costs were rough, and the person who knew that had no way to say so.
 *
 * A margin target is advice to the person running the business, not a lock
 * on them. So there are three levels and none of them refuses:
 *
 * - `normal`: at or above target. Issue it.
 * - `below-target`: it makes money, less than planned. Issue it with a
 *   written reason, which is kept with the quote.
 * - `loss`: it does not cover its recorded costs and the card fee. Issue it
 *   with a written reason and an explicit acknowledgement that it loses money.
 *
 * What the approval never does is change the numbers. The record shows the
 * contribution as calculated, beside the reason it was accepted.
 */
export type ApprovalLevel = "normal" | "below-target" | "loss";

export type QuoteEconomics = {
  price: number;
  expectedCost: number;
  paymentFeeRate: number;
  paymentFee: number;
  /** After the card fee: the figure the level is judged on. */
  contribution: number;
  contributionMargin: number;
  /**
   * If the customer pays by bank transfer there is no card fee. Shown beside
   * the other figure so a quote is not called loss-making on a fee that may
   * never be charged; never used to decide the level.
   */
  contributionWithoutFee: number;
  targetContributionMargin: number;
  level: ApprovalLevel;
};

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function levelFor(contribution: number, margin: number, target: number): ApprovalLevel {
  if (contribution <= 0) return "loss";
  return margin + 1e-9 < target ? "below-target" : "normal";
}

/**
 * Read the economics out of a saved version. Null when the snapshot does not
 * hold a price and a cost — a version too old or too damaged to judge, which
 * the caller must say plainly rather than treat as healthy.
 */
export function readQuoteEconomics(snapshot: unknown): QuoteEconomics | null {
  const saved = record(snapshot);
  const result = record(saved.result);
  const costs = record(result.costs);
  const settings = record(saved.settings);

  const price = Number(result.finalPrice);
  const expectedCost = Number(costs.expectedCost);
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(expectedCost) || expectedCost < 0) {
    return null;
  }
  const rate = Number(settings.paymentFeeRate);
  const paymentFeeRate = Number.isFinite(rate) && rate >= 0 && rate < 1 ? rate : 0;
  const target = Number(settings.targetContributionMargin);
  const targetContributionMargin = Number.isFinite(target) && target >= 0 && target < 1 ? target : 0;

  // Recomputed from price and cost rather than read back, so a version whose
  // stored margin disagrees with its own price cannot be approved on it.
  const actual = calculateActualMargin(price, expectedCost, paymentFeeRate);
  return {
    price,
    expectedCost,
    paymentFeeRate,
    paymentFee: actual.paymentFee,
    contribution: actual.contribution,
    contributionMargin: actual.contributionMargin,
    contributionWithoutFee: roundMoney(price - expectedCost),
    targetContributionMargin,
    level: levelFor(actual.contribution, actual.contributionMargin, targetContributionMargin),
  };
}

export const MIN_REASON_LENGTH = 10;

/** What must accompany an issue request at this level, or null if it may go. */
export function approvalProblem(
  level: ApprovalLevel,
  reason: string,
  acknowledgedLoss: boolean,
): string | null {
  if (level === "normal") return null;
  if (reason.trim().length < MIN_REASON_LENGTH) {
    return level === "loss"
      ? "This quote does not cover its recorded costs. Write why you are sending it anyway (at least 10 characters)."
      : "This quote is below the target margin. Write why you are sending it at this price (at least 10 characters).";
  }
  if (level === "loss" && !acknowledgedLoss) {
    return "Tick the box to confirm you know this quote loses money on the recorded costs.";
  }
  return null;
}

/**
 * The next version of a quote at a new customer price.
 *
 * Costs are not touched: a negotiated price is a commercial decision about
 * the same trip, and the recorded cost of running it has not changed. The
 * margin is recalculated from that unchanged cost, so the new version says
 * honestly what the new price earns.
 */
export function reviseSnapshotPrice(
  snapshot: unknown,
  newPrice: number,
  reason: string,
  at: Date,
): { snapshot: Record<string, unknown>; economics: QuoteEconomics } | null {
  if (!Number.isFinite(newPrice) || newPrice <= 0) return null;
  const before = readQuoteEconomics(snapshot);
  if (!before) return null;

  const price = roundMoney(newPrice);
  const saved = record(snapshot);
  const result = record(saved.result);
  const suggested = Number(record(result.suggested).suggestedPrice);
  const actual = calculateActualMargin(price, before.expectedCost, before.paymentFeeRate);
  const belowTargetMargin = actual.contributionMargin + 1e-9 < before.targetContributionMargin;

  const next: Record<string, unknown> = {
    ...saved,
    result: {
      ...result,
      finalPrice: price,
      actual,
      belowTargetMargin,
      override: {
        applied: true,
        amount: price,
        deltaFromSuggested: Number.isFinite(suggested) ? roundMoney(price - suggested) : null,
        reasonRequired: true,
      },
    },
    requiresMarginReview: belowTargetMargin,
    changeReason: reason,
    priceRevision: { from: before.price, to: price, reason, at: at.toISOString() },
  };
  // An approval belongs to the price it approved.
  delete next.commercialApproval;

  const economics = readQuoteEconomics(next);
  return economics ? { snapshot: next, economics } : null;
}
