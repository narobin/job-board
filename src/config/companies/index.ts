import { AUTONOMY_ADJACENT_COMPANIES } from "./autonomy-adjacent.ts";
import { DAYTON_DEFENSE_COMPANIES } from "./dayton-defense.ts";
import { PRIMES_COMPANIES } from "./primes.ts";
import { CompanyConfigSchema, type CompanyConfig } from "./schema.ts";
import { SUPPLY_CHAIN_COMPANIES } from "./supply-chain.ts";

/**
 * Curated catalog of aerospace / adjacent engineering employers with at least
 * one Ohio location. Add, pause, or remove entries in the sector modules.
 */
const RAW_COMPANIES: CompanyConfig[] = [
  ...PRIMES_COMPANIES,
  ...DAYTON_DEFENSE_COMPANIES,
  ...SUPPLY_CHAIN_COMPANIES,
  ...AUTONOMY_ADJACENT_COMPANIES,
];

export const COMPANIES: readonly CompanyConfig[] = RAW_COMPANIES.map((c) =>
  CompanyConfigSchema.parse(c)
);

export function getEnabledCompanies(): CompanyConfig[] {
  return COMPANIES.filter((c) => c.enabled);
}

export function getCompanyBySlug(slug: string): CompanyConfig | undefined {
  return COMPANIES.find((c) => c.slug === slug);
}

export function getCompanyDetailMode(slug: string): "full" | "teaser" {
  const cfg = getCompanyBySlug(slug);
  if (!cfg) return "full";
  if (
    (cfg.adapter.type === "phenom" ||
      cfg.adapter.type === "oracle_hcm" ||
      cfg.adapter.type === "eightfold" ||
      cfg.adapter.type === "workday") &&
    !cfg.adapter.fetchDetails
  ) {
    return "teaser";
  }
  return "full";
}

export { type CompanyConfig } from "./schema.ts";
