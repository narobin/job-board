# Company Catalog

The curated employer catalog lives in [`src/config/companies/`](../src/config/companies/) and is validated at module load with Zod ([`schema.ts`](../src/config/companies/schema.ts)).

- **Total entries:** **68** (**65 enabled**, **3 paused**)
- **Sector modules:**
  - [`primes.ts`](../src/config/companies/primes.ts) — 10 defense primes, propulsion OEMs, and MROs
  - [`dayton-defense.ts`](../src/config/companies/dayton-defense.ts) — 17 Dayton / Wright-Patterson corridor contractors & research orgs
  - [`supply-chain.ts`](../src/config/companies/supply-chain.ts) — 28 Ohio industrial, propulsion, materials, nuclear, and aerospace supply chain employers
  - [`autonomy-adjacent.ts`](../src/config/companies/autonomy-adjacent.ts) — 13 robotics, eVTOL, airship, space, mobility R&D, and federal NASA Glenn entries
- **Catalog research tracker:** [`docs/catalog-research.md`](./catalog-research.md) and [`data/catalog-tracker.json`](../data/catalog-tracker.json)

## Current Catalog (68 Entries)

### Defense Primes & OEMs (`primes.ts` — 10)

| Slug               | Name                            | Ohio Site(s)                           | Adapter      | Status  |
| ------------------ | ------------------------------- | -------------------------------------- | ------------ | ------- |
| `ge-aerospace`     | GE Aerospace                    | Evendale, Cincinnati, Dayton, Peebles  | `phenom`     | enabled |
| `honeywell`        | Honeywell Aerospace             | Urbana, Heath, Independence            | `oracle_hcm` | enabled |
| `snc`              | Sierra Nevada Corporation (SNC) | Dayton, Vandalia, Beavercreek          | `workday`    | enabled |
| `rtx-collins`      | Collins Aerospace (RTX)         | Troy _(RTX shared gateway)_            | `workday`    | enabled |
| `northrop-grumman` | Northrop Grumman                | Cincinnati, Kettering                  | `workday`    | enabled |
| `bae-systems`      | BAE Systems                     | Dayton, Fairborn, Wright-Patterson AFB | `phenom`     | enabled |
| `boeing`           | Boeing                          | Heath                                  | `workday`    | enabled |
| `moog`             | Moog Inc.                       | Orrville, Cleveland                    | `workday`    | enabled |
| `standardaero`     | StandardAero                    | Cincinnati, Sharonville, Hillsboro     | `oracle_hcm` | enabled |
| `l3harris`         | L3Harris Technologies           | Mason                                  | `radancy`    | enabled |

### Dayton / Wright-Patterson & Defense R&D (`dayton-defense.ts` — 17)

| Slug                 | Name                                    | Ohio Site(s)                      | Adapter      | Status                                                                      |
| -------------------- | --------------------------------------- | --------------------------------- | ------------ | --------------------------------------------------------------------------- |
| `anduril`            | Anduril Industries                      | Pickaway County, Columbus         | `greenhouse` | enabled                                                                     |
| `leidos`             | Leidos                                  | Dayton, Beavercreek               | `workday`    | enabled                                                                     |
| `booz-allen`         | Booz Allen Hamilton                     | Dayton, Beavercreek               | `workday`    | enabled                                                                     |
| `caci`               | CACI International                      | Dayton, Beavercreek               | `eightfold`  | enabled                                                                     |
| `radiance-tech`      | Radiance Technologies                   | Beavercreek, Dayton               | `workday`    | enabled                                                                     |
| `aerospace-corp`     | The Aerospace Corporation               | Wright-Patterson AFB              | `workday`    | enabled                                                                     |
| `battelle`           | Battelle Memorial Institute             | Columbus, West Jefferson          | `phenom`     | enabled                                                                     |
| `str`                | STR (Systems & Technology Research)     | Beavercreek, Dayton               | `greenhouse` | enabled                                                                     |
| `aevex-aerospace`    | AEVEX Aerospace                         | Dayton, Beavercreek               | `greenhouse` | enabled                                                                     |
| `tenet3`             | Tenet3                                  | Dayton                            | `greenhouse` | enabled                                                                     |
| `accredited-labs`    | Accredited Labs (Cal Tec Process Mgmt.) | Beavercreek                       | `greenhouse` | enabled                                                                     |
| `woolpert`           | Woolpert                                | Beavercreek, Dayton               | `greenhouse` | enabled                                                                     |
| `makai-defense`      | Makai, LLC                              | Wright-Patterson AFB, Dayton      | `ashby`      | enabled                                                                     |
| `aerovironment`      | AeroVironment (incl. BlueHalo)          | Dayton, Beavercreek, Xenia, WPAFB | `workday`    | enabled                                                                     |
| `torch-technologies` | Torch Technologies                      | Kettering, Beavercreek, Dayton    | `workday`    | enabled                                                                     |
| `afrl-usajobs`       | Air Force Research Laboratory (USAJobs) | Wright-Patterson AFB, Dayton      | `usajobs`    | paused _(needs API key)_                                                    |
| `peraton`            | Peraton                                 | Dayton, Beavercreek               | `radancy`    | paused _(client-side Algolia; `careers-peraton.icims.com` DNS unreachable)_ |

### Supply Chain & Materials (`supply-chain.ts` — 28)

| Slug                      | Name                                              | Ohio Site(s)                                | Adapter          | Status  |
| ------------------------- | ------------------------------------------------- | ------------------------------------------- | ---------------- | ------- |
| `eaton`                   | Eaton Corporation                                 | Beachwood, Cleveland, Euclid                | `eightfold`      | enabled |
| `howmet`                  | Howmet Aerospace                                  | Cleveland, Niles, Canton                    | `oracle_hcm`     | enabled |
| `swagelok`                | Swagelok                                          | Solon                                       | `phenom`         | enabled |
| `crane-ae`                | Crane Aerospace & Electronics (Crane Co.)         | Elyria                                      | `workday`        | enabled |
| `materion`                | Materion Corporation                              | Mayfield Heights, Elmore                    | `workday`        | enabled |
| `goodyear`                | The Goodyear Tire & Rubber Company                | Akron                                       | `workday`        | enabled |
| `owens-corning`           | Owens Corning                                     | Toledo, Maumee, Medina, Wakeman             | `successfactors` | enabled |
| `lincoln-electric`        | Lincoln Electric                                  | Cleveland, Euclid                           | `successfactors` | enabled |
| `lubrizol`                | The Lubrizol Corporation                          | Wickliffe, Brecksville, Painesville         | `successfactors` | enabled |
| `timken`                  | The Timken Company                                | North Canton                                | `successfactors` | enabled |
| `rebuild-manufacturing`   | Re:Build Manufacturing (Cutting Dynamics)         | Avon, Cleveland                             | `greenhouse`     | enabled |
| `quest-defense`           | Quest Defense Systems and Solutions (QDSS)        | Blue Ash, Cincinnati                        | `greenhouse`     | enabled |
| `formlabs`                | Formlabs                                          | Millbury                                    | `greenhouse`     | enabled |
| `atricure`                | AtriCure                                          | Mason                                       | `greenhouse`     | enabled |
| `oklo`                    | Oklo                                              | Piketon                                     | `greenhouse`     | enabled |
| `momentive-technologies`  | Momentive Technologies                            | Strongsville                                | `workday`        | enabled |
| `stoneridge`              | Stoneridge                                        | Lexington                                   | `workday`        | enabled |
| `curtiss-wright`          | Curtiss-Wright Corporation                        | Brecksville, Middleburg Heights, Cincinnati | `workday`        | enabled |
| `flowserve`               | Flowserve                                         | Dayton, Springboro                          | `workday`        | enabled |
| `copeland`                | Copeland                                          | Sidney                                      | `workday`        | enabled |
| `nvent`                   | nVent                                             | Solon                                       | `workday`        | enabled |
| `regal-rexnord`           | Regal Rexnord                                     | Tipp City                                   | `workday`        | enabled |
| `rockwell-automation`     | Rockwell Automation                               | Mayfield Heights                            | `workday`        | enabled |
| `centrus-energy`          | Centrus Energy                                    | Piketon                                     | `oracle_hcm`     | enabled |
| `worthington-enterprises` | Worthington Enterprises (incl. Worthington Steel) | Columbus, Worthington, Valley City          | `oracle_hcm`     | enabled |
| `avient`                  | Avient Corporation                                | Avon Lake, Berea, Norwalk                   | `oracle_hcm`     | enabled |
| `first-solar`             | First Solar                                       | Perrysburg, Walbridge                       | `oracle_hcm`     | enabled |
| `vertiv`                  | Vertiv                                            | Westerville, Columbus, Delaware, Lorain     | `oracle_hcm`     | enabled |

### Robotics, Mobility R&D & Federal (`autonomy-adjacent.ts` — 13)

| Slug                      | Name                                             | Ohio Site(s)                   | Adapter          | Status                   |
| ------------------------- | ------------------------------------------------ | ------------------------------ | ---------------- | ------------------------ |
| `pivot-robotics`          | Pivot Robotics                                   | New Boston                     | `ashby`          | enabled                  |
| `path-robotics`           | Path Robotics                                    | Columbus                       | `greenhouse`     | enabled                  |
| `honda-america`           | Honda Development & Manufacturing of America     | Raymond, Marysville, Troy      | `phenom`         | enabled                  |
| `lta-research`            | LTA Research                                     | Akron                          | `lever`          | enabled                  |
| `ursa-major`              | Ursa Major Technologies                          | Youngstown                     | `greenhouse`     | enabled                  |
| `electra-aero`            | Electra.aero                                     | Springfield                    | `greenhouse`     | enabled                  |
| `beta-technologies`       | BETA Technologies                                | Springfield                    | `greenhouse`     | enabled                  |
| `voyager-technologies`    | Voyager Technologies (ZIN Technologies)          | Middleburg Heights, Brook Park | `greenhouse`     | enabled                  |
| `shield-ai`               | Shield AI                                        | Dayton                         | `ashby`          | enabled                  |
| `addtronics-bow-robotics` | Bow Robotics (Addtronics)                        | West Chester                   | `greenhouse`     | enabled                  |
| `jbt-marel`               | JBT Marel                                        | Sandusky                       | `workday`        | enabled                  |
| `bendix-cvs`              | Bendix Commercial Vehicle Systems (Knorr-Bremse) | Avon                           | `successfactors` | enabled                  |
| `nasa-glenn-pathways`     | NASA Glenn Research Center (Pathways)            | Cleveland, Sandusky            | `usajobs`        | paused _(needs API key)_ |

## Pass 2 Backlog Notes (Unadded / Blocked / Unsupported ATS)

- **DNS-unreachable hosts in this environment (retry from another network or Worker runtime):** `*.icims.com` (`riverside-research`, `joby-aviation`, `sierra-lobo`, `morgan-advanced-materials`, `wisc-enterprises`, `apogee-engineering`, `odyssey-systems`, `decisionpoint`, `american-systems`, `qinetiq-us`), plus `jobs.bwxt.com`, `careers.dana.com`, `jobs.crown.com` / `careers.crown.com`, `jobs.hyperionmt.com`, `jobs.atsginc.com` / `atsginc.phenompeople.com`.
- **Unsupported / probe-blocked endpoints:** `nordson` (Workday HTTP `422`/`500`), `mtsi` (Eightfold `/api/pcsx/search` HTTP `404`), `mettler-toledo` (Avature — not Radancy), `saic` (Talemetry HTTP `403`), `gdls` (TTC Portals), `parker-hannifin` (PeopleSoft; `phmi.fa.us2.oraclecloud.com` is unrelated), `pcc-airfoils` (Oleeo).
- **High-ROI new adapter clusters (smaller Ohio employers):** Paylocity (`lake-shore-cryotronics`, `alloy-engineering`, `zircoa`, `hartzell-propeller`, `aptima`, `mile-two`), ApplicantPro/ApplicantPool (`nidec-minster`, `cincinnati-test-systems`, `precision-strip`, `survice-engineering`, `dayton-t-brown`, `cfd-research`, `matrix-research`), UKG/UltiPro (`yaskawa-motoman`, `barnes-aerospace`, `applied-research-solutions`, `ara`), ADP Workforce Now (`preformed-line-products`, `meyer-tool`, `babcock-wilcox`, `gw-products`), Workable (`crg-defense`, `galois`, `kihomac`), Rippling (`beehive-industries`), Paycom (`ewi`), Jobvite (`src-inc`, `altamira`), JazzHR (`general-tool`, `rittal`), SmartRecruiters (`oi-glass`), Taleo (`dcs-corp`), PageUp (`udri`), Centric HC Talent (`trc-ohio`), Paycor (`parallax-research`).

## Qualification Criteria

Every added company must have at least one Ohio location and satisfy:

1. Documented intern or co-op program (active postings or official student program page).
2. Publicly accessible job board.
3. Roles applicable to an aerospace engineering degree (broad scope including propulsion, defense, space, UAS, robotics, materials, thermal/fluids, and R&D mobility/energy).

## Adding, Pausing, or Removing a Company

1. Edit the appropriate sector module under `src/config/companies/` (keep `slug` lowercase kebab-case and unique; `test/adapters.test.ts` checks uniqueness and Zod validity).
2. Always probe the live endpoint first — do not guess ATS slugs or hostnames.
3. For large boards requiring external detail fetches, set `maxDetailFetches` (e.g., `60–100`) so runs stay well within Worker subrequest/CPU budgets while progressively hydrating `detailPending` rows.
4. Sync into D1 via `POST /__dev/sync` (or automatically on the next scrape run).
5. To pause or remove without breaking historical links, set `enabled: false` (removed entries are also automatically marked `enabled = 0` on sync).
6. Test via `POST /__dev/scrape/<slug>?maxDetails=5` and update `docs/catalog.md` + `data/catalog-tracker.json`.
