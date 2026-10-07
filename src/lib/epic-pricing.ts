import { calculateGameEtbPrice, getActiveSourcePrice } from "./pricing";
import { isPublicGame } from "./business";
import type {
  Game,
  Platform,
  PricingRule,
  RoundingMode,
  Settings,
} from "./types";

/** The one rule the "Epic games pricing" card owns. Other rules are untouched. */
export const EPIC_CARD_RULE_ID = "rule-epic-pricing";

/** What the owner chose to start with; shown in the card until it is saved. */
export const EPIC_STARTING_VALUES = {
  percentageMarkup: 5,
  minimumProfitEtb: 200,
  cashbackPercent: 0,
  roundingMode: "UP" as RoundingMode,
  roundingIncrement: 10,
};

export type EpicCardInput = {
  percentageMarkup: number;
  minimumProfitEtb: number;
  cashbackPercent: number;
  promo: { percent: number; from: string; until: string } | null;
  roundingMode: RoundingMode;
  roundingIncrement: number;
  isEnabled: boolean;
};

export const epicPlatform = (platforms: Platform[]) =>
  platforms.find((p) => p.code.toUpperCase() === "EPIC");

export const epicCardRule = (rules: PricingRule[]) =>
  rules.find((r) => r.id === EPIC_CARD_RULE_ID);

/** The card's settings as plain numbers, from the saved rule or the starting values. */
export function epicCardValues(rule: PricingRule | undefined): EpicCardInput {
  if (!rule)
    return {
      ...EPIC_STARTING_VALUES,
      promo: null,
      isEnabled: true,
    };
  return {
    percentageMarkup: rule.percentageMarkup ?? 0,
    minimumProfitEtb: rule.minimumProfitEtb ?? 0,
    cashbackPercent: rule.cashbackPercent ?? 0,
    promo:
      rule.cashbackPromoPercent != null &&
      rule.cashbackPromoFrom &&
      rule.cashbackPromoUntil
        ? {
            percent: rule.cashbackPromoPercent,
            from: rule.cashbackPromoFrom,
            until: rule.cashbackPromoUntil,
          }
        : null,
    roundingMode: rule.roundingMode,
    roundingIncrement: rule.roundingIncrement,
    isEnabled: rule.isEnabled,
  };
}

/**
 * Builds the Epic card's rule. It is limited to the Epic platform, so it takes
 * precedence over the USD-band and global rules (which stay saved, untouched,
 * and apply again if this rule is switched off). Games with their own manual
 * price keep it: a manual price is checked before any rule.
 */
export function buildEpicCardRule(
  existing: PricingRule | undefined,
  input: EpicCardInput,
  platformId: string,
  createdBy: string,
  now = new Date().toISOString(),
): PricingRule {
  return {
    id: EPIC_CARD_RULE_ID,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    name: "Epic games pricing",
    description:
      "Managed by the Epic games pricing card: one profit margin, a minimum profit and optional cashback.",
    priority: 100,
    isEnabled: input.isEnabled,
    platformId,
    gameId: null,
    minimumUsd: null,
    maximumUsd: null,
    discountRequired: null,
    genreFilter: null,
    publisherFilter: null,
    pricingMethod: "PERCENTAGE",
    percentageMarkup: input.percentageMarkup,
    multiplier: null,
    fixedEtbMarkup: null,
    fixedEtbPrice: null,
    minimumFinalEtb: existing?.minimumFinalEtb ?? 10,
    maximumFinalEtb: existing?.maximumFinalEtb ?? null,
    roundingMode: input.roundingMode,
    roundingIncrement: input.roundingIncrement,
    validFrom: null,
    validUntil: null,
    createdBy: existing?.createdBy ?? createdBy,
    minimumProfitEtb: input.minimumProfitEtb > 0 ? input.minimumProfitEtb : null,
    cashbackPercent: input.cashbackPercent > 0 ? input.cashbackPercent : null,
    cashbackPromoPercent: input.promo ? input.promo.percent : null,
    cashbackPromoFrom: input.promo ? input.promo.from : null,
    cashbackPromoUntil: input.promo ? input.promo.until : null,
  };
}

/** The projection of a game the preview needs (the database sends only these). */
export type PreviewGame = Pick<
  Game,
  | "id"
  | "platformId"
  | "genres"
  | "publisher"
  | "originalUsdPrice"
  | "saleUsdPrice"
  | "discountStartsAt"
  | "discountEndsAt"
  | "manualEtbPrice"
  | "isVisible"
  | "isSupported"
  | "isBlocked"
  | "isApproved"
>;

export type PricePreview = {
  /** Public paid games on the Epic platform that follow the rules (no manual price). */
  games: number;
  changed: number;
  higher: number;
  lower: number;
  unchanged: number;
  /** Average change per game, over all games counted (ETB and %). */
  averageChangeEtb: number;
  averageChangePercent: number;
  /** Average profit per game before and after, rounding included. */
  averageProfitBefore: number;
  averageProfitAfter: number;
  /** Games that would sell below what they cost. */
  belowCost: number;
  /** Games whose profit would be under THIN_MARGIN_PERCENT of their cost. */
  thinMargin: number;
  thinMarginPercent: number;
};
export const THIN_MARGIN_PERCENT = 5;

const round2 = (value: number) => Math.round(value * 100) / 100;

/**
 * How many games would change if the card were saved with these values, and by
 * how much. Pure: nothing is stored. Profit is price − cost + cashback, because
 * the cashback comes back to the store as Epic credit.
 */
export function previewEpicPricing(input: {
  games: PreviewGame[];
  rules: PricingRule[];
  settings: Settings;
  candidate: PricingRule;
  now?: Date;
}): PricePreview {
  const now = input.now ?? new Date(),
    candidateRules = [
      ...input.rules.filter((r) => r.id !== EPIC_CARD_RULE_ID),
      input.candidate,
    ],
    nextSettings = input.settings;
  let games = 0,
    higher = 0,
    lower = 0,
    totalChange = 0,
    totalPercent = 0,
    profitBefore = 0,
    profitAfter = 0,
    belowCost = 0,
    thin = 0;
  for (const g of input.games) {
    if (g.manualEtbPrice !== null) continue;
    const game = g as Game;
    if (!isPublicGame(game, input.settings, now)) continue;
    const before = calculateGameEtbPrice(game, input.rules, input.settings, now),
      after = calculateGameEtbPrice(game, candidateRules, nextSettings, now);
    const cost = getActiveSourcePrice(game, now) * nextSettings.usdToEtbRate,
      oldCost = cost,
      change = after.final - before.final,
      profit = after.final - cost + after.cashback;
    games++;
    if (change > 0) higher++;
    else if (change < 0) lower++;
    totalChange += change;
    totalPercent += before.final > 0 ? (change / before.final) * 100 : 0;
    profitBefore += before.final - oldCost + before.cashback;
    profitAfter += profit;
    if (profit < 0) belowCost++;
    if (cost > 0 && (profit / cost) * 100 < THIN_MARGIN_PERCENT) thin++;
  }
  const mean = (value: number) => (games ? round2(value / games) : 0);
  return {
    games,
    changed: higher + lower,
    higher,
    lower,
    unchanged: games - higher - lower,
    averageChangeEtb: mean(totalChange),
    averageChangePercent: mean(totalPercent),
    averageProfitBefore: mean(profitBefore),
    averageProfitAfter: mean(profitAfter),
    belowCost,
    thinMargin: thin,
    thinMarginPercent: THIN_MARGIN_PERCENT,
  };
}
