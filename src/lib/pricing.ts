import type { Game, PricingRule, RoundingMode, Settings } from "./types";
export function getActiveSourcePrice(
  game: Pick<
    Game,
    "originalUsdPrice" | "saleUsdPrice" | "discountStartsAt" | "discountEndsAt"
  >,
  now = new Date(),
): number {
  const start = game.discountStartsAt
    ? new Date(game.discountStartsAt).getTime()
    : -Infinity;
  const end = game.discountEndsAt
    ? new Date(game.discountEndsAt).getTime()
    : Infinity;
  return game.saleUsdPrice !== null &&
    game.saleUsdPrice <= game.originalUsdPrice &&
    now.getTime() >= start &&
    now.getTime() < end
    ? game.saleUsdPrice
    : game.originalUsdPrice;
}
export function roundEtb(
  value: number,
  mode: RoundingMode = "NEAREST",
  increment = 10,
): number {
  if (!Number.isFinite(value) || !Number.isFinite(increment) || increment <= 0)
    throw new Error("Invalid rounding input");
  const op =
    mode === "UP" ? Math.ceil : mode === "DOWN" ? Math.floor : Math.round;
  return (
    Math.round(op((value + Number.EPSILON) / increment) * increment * 100) / 100
  );
}
const specificity = (r: PricingRule) =>
  r.gameId
    ? 4
    : r.platformId ||
        r.discountRequired !== null ||
        r.genreFilter ||
        r.publisherFilter
      ? 3
      : r.minimumUsd !== null || r.maximumUsd !== null
        ? 2
        : 1;
export function findMatchingPricingRule(
  game: Game,
  rules: PricingRule[],
  now = new Date(),
): PricingRule | undefined {
  const source = getActiveSourcePrice(game, now);
  return rules
    .filter(
      (r) =>
        r.isEnabled &&
        (!r.validFrom || now >= new Date(r.validFrom)) &&
        (!r.validUntil || now < new Date(r.validUntil)) &&
        (!r.gameId || r.gameId === game.id) &&
        (!r.platformId || r.platformId === game.platformId) &&
        (r.minimumUsd === null || source >= r.minimumUsd) &&
        (r.maximumUsd === null || source <= r.maximumUsd) &&
        (r.discountRequired === null ||
          r.discountRequired === source < game.originalUsdPrice) &&
        (!r.genreFilter ||
          game.genres.some(
            (g) => g.toLowerCase() === r.genreFilter?.toLowerCase(),
          )) &&
        (!r.publisherFilter ||
          game.publisher.toLowerCase() === r.publisherFilter.toLowerCase()),
    )
    .sort(
      (a, b) =>
        specificity(b) - specificity(a) ||
        b.priority - a.priority ||
        a.id.localeCompare(b.id),
    )[0];
}
export function calculateGameEtbPrice(
  game: Game,
  rules: PricingRule[],
  settings: Pick<
    Settings,
    "usdToEtbRate" | "roundingMode" | "roundingIncrement"
  >,
  now = new Date(),
) {
  const source = getActiveSourcePrice(game, now);
  const convertedBase = source * settings.usdToEtbRate;
  const rule = findMatchingPricingRule(game, rules, now);
  if (game.manualEtbPrice !== null)
    return {
      source,
      exchangeRate: settings.usdToEtbRate,
      convertedBase,
      markup: 0,
      fixedAdjustment: 0,
      raw: game.manualEtbPrice,
      rounding: 0,
      final: game.manualEtbPrice,
      ruleId: null,
      ruleName: "Manual override",
      priority: Infinity,
      manual: true,
    };
  if (!rule) throw new Error("No valid pricing rule configured");
  let raw = convertedBase,
    fixedAdjustment = 0;
  if (rule.pricingMethod === "PERCENTAGE" || rule.pricingMethod === "COMBINED")
    raw *= 1 + (rule.percentageMarkup ?? 0) / 100;
  if (rule.pricingMethod === "MULTIPLIER" || rule.pricingMethod === "COMBINED")
    raw *= rule.multiplier ?? 1;
  const markup = raw - convertedBase;
  if (
    rule.pricingMethod === "FIXED_ETB_MARKUP" ||
    rule.pricingMethod === "COMBINED"
  ) {
    fixedAdjustment = rule.fixedEtbMarkup ?? 0;
    raw += fixedAdjustment;
  }
  if (rule.pricingMethod === "FIXED_ETB_PRICE") {
    raw = rule.fixedEtbPrice ?? 0;
    fixedAdjustment = raw - convertedBase;
  }
  const rounded = roundEtb(raw, rule.roundingMode, rule.roundingIncrement);
  const final = Math.max(
    rule.minimumFinalEtb ?? 0,
    Math.min(rule.maximumFinalEtb ?? Infinity, rounded),
  );
  return {
    source,
    exchangeRate: settings.usdToEtbRate,
    convertedBase,
    markup,
    fixedAdjustment,
    raw,
    rounding: final - raw,
    final,
    ruleId: rule.id,
    ruleName: rule.name,
    priority: rule.priority,
    manual: false,
  };
}
export function originalGameEtbPrice(
  game: Game,
  rules: PricingRule[],
  settings: Pick<Settings, "usdToEtbRate" | "roundingMode" | "roundingIncrement">,
  now = new Date(),
) {
  if (getActiveSourcePrice(game, now) >= game.originalUsdPrice) return null;
  const original = calculateGameEtbPrice(
    {
      ...game,
      saleUsdPrice: null,
      discountStartsAt: null,
      discountEndsAt: null,
      manualEtbPrice: null,
    },
    rules,
    settings,
    now,
  ).final;
  const current = calculateGameEtbPrice(game, rules, settings, now).final;
  return original > current ? original : null;
}
export const getEffectiveGamePrice = calculateGameEtbPrice;
export const calculateFortniteEtbPrice = (
  vbucks: number,
  settings: Pick<
    Settings,
    "etbPer100Vbucks" | "roundingMode" | "roundingIncrement"
  >,
) =>
  roundEtb(
    (vbucks / 100) * settings.etbPer100Vbucks,
    settings.roundingMode,
    settings.roundingIncrement,
  );
export function overlappingRules(
  rules: PricingRule[],
): [PricingRule, PricingRule][] {
  const pairs: [PricingRule, PricingRule][] = [];
  rules.forEach((a, i) =>
    rules.slice(i + 1).forEach((b) => {
      if (
        a.isEnabled &&
        b.isEnabled &&
        specificity(a) === specificity(b) &&
        Math.max(a.minimumUsd ?? 0, b.minimumUsd ?? 0) <=
          Math.min(a.maximumUsd ?? Infinity, b.maximumUsd ?? Infinity) &&
        (!a.gameId || !b.gameId || a.gameId === b.gameId) &&
        (!a.platformId || !b.platformId || a.platformId === b.platformId) &&
        (!a.genreFilter || !b.genreFilter || a.genreFilter === b.genreFilter) &&
        (!a.publisherFilter ||
          !b.publisherFilter ||
          a.publisherFilter === b.publisherFilter) &&
        (a.discountRequired === null ||
          b.discountRequired === null ||
          a.discountRequired === b.discountRequired) &&
        Math.max(
          a.validFrom ? Date.parse(a.validFrom) : 0,
          b.validFrom ? Date.parse(b.validFrom) : 0,
        ) <
          Math.min(
            a.validUntil ? Date.parse(a.validUntil) : Infinity,
            b.validUntil ? Date.parse(b.validUntil) : Infinity,
          )
      )
        pairs.push([a, b]);
    }),
  );
  return pairs;
}
