import type { AdapterType } from "../../shared/types/company.ts";
import { ashbyAdapter } from "./ashby.ts";
import { eightfoldAdapter } from "./eightfold.ts";
import { greenhouseAdapter } from "./greenhouse.ts";
import { icimsAdapter } from "./icims.ts";
import { jsonLdHtmlAdapter } from "./json-ld-html.ts";
import { leverAdapter } from "./lever.ts";
import { oracleHcmAdapter } from "./oracle-hcm.ts";
import { phenomAdapter } from "./phenom.ts";
import { radancyAdapter } from "./radancy.ts";
import { successFactorsAdapter } from "./successfactors.ts";
import { usajobsAdapter } from "./usajobs.ts";
import { workdayAdapter } from "./workday.ts";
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
  return ADAPTERS[type];
}
