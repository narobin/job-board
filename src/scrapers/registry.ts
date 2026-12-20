import type { AdapterType } from "../config/companies/schema.ts";
import { ashbyAdapter } from "./adapters/ashby.ts";
import { eightfoldAdapter } from "./adapters/eightfold.ts";
import { greenhouseAdapter } from "./adapters/greenhouse.ts";
import { icimsAdapter } from "./adapters/icims.ts";
import { jsonLdHtmlAdapter } from "./adapters/json-ld-html.ts";
import { leverAdapter } from "./adapters/lever.ts";
import { oracleHcmAdapter } from "./adapters/oracle-hcm.ts";
import { phenomAdapter } from "./adapters/phenom.ts";
import { radancyAdapter } from "./adapters/radancy.ts";
import { successFactorsAdapter } from "./adapters/successfactors.ts";
import { usajobsAdapter } from "./adapters/usajobs.ts";
import { workdayAdapter } from "./adapters/workday.ts";
import type { JobBoardAdapter } from "./types.ts";

const ADAPTERS: Record<AdapterType, JobBoardAdapter> = {
  greenhouse: greenhouseAdapter,
  ashby: ashbyAdapter,
  lever: leverAdapter,
  workday: workdayAdapter,
  oracle_hcm: oracleHcmAdapter,
  phenom: phenomAdapter,
  eightfold: eightfoldAdapter,
  usajobs: usajobsAdapter,
  successfactors: successFactorsAdapter,
  radancy: radancyAdapter,
  icims: icimsAdapter,
  json_ld_html: jsonLdHtmlAdapter,
};

export function getAdapter(type: AdapterType): JobBoardAdapter {
  const adapter = ADAPTERS[type];
  if (!adapter) throw new Error(`No adapter registered for type: ${type}`);
  return adapter;
}
