# Company Catalog

The curated employer catalog lives in [`src/config/companies/`](../src/config/companies/) and is validated at module load with Zod ([`schema.ts`](../src/config/companies/schema.ts)).

- **Total entries:** **33** (**30 enabled**, **3 paused**)
- **Sector modules:**
  - [`primes.ts`](../src/config/companies/primes.ts) — 10 defense primes, propulsion OEMs, and MROs
  - [`dayton-defense.ts`](../src/config/companies/dayton-defense.ts) — 9 Dayton / Wright-Patterson corridor contractors & research orgs
  - [`supply-chain.ts`](../src/config/companies/supply-chain.ts) — 10 NE Ohio / industrial & aerospace supply chain employers
  - [`autonomy-adjacent.ts`](../src/config/companies/autonomy-adjacent.ts) — 4 robotics, mobility R&D, and federal NASA Glenn entries
- **Catalog research tracker:** [`docs/catalog-research.md`](./catalog-research.md) and [`data/catalog-tracker.json`](../data/catalog-tracker.json)

## Current Catalog (33 Entries)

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

### Dayton / Wright-Patterson & Defense R&D (`dayton-defense.ts` — 9)

| Slug             | Name                                    | Ohio Site(s)                 | Adapter      | Status                                                                      |
| ---------------- | --------------------------------------- | ---------------------------- | ------------ | --------------------------------------------------------------------------- |
| `anduril`        | Anduril Industries                      | Pickaway County, Columbus    | `greenhouse` | enabled                                                                     |
| `leidos`         | Leidos                                  | Dayton, Beavercreek          | `workday`    | enabled                                                                     |
| `booz-allen`     | Booz Allen Hamilton                     | Dayton, Beavercreek          | `workday`    | enabled                                                                     |
| `caci`           | CACI International                      | Dayton, Beavercreek          | `eightfold`  | enabled                                                                     |
| `radiance-tech`  | Radiance Technologies                   | Beavercreek, Dayton          | `workday`    | enabled                                                                     |
| `aerospace-corp` | The Aerospace Corporation               | Wright-Patterson AFB         | `workday`    | enabled                                                                     |
| `battelle`       | Battelle Memorial Institute             | Columbus, West Jefferson     | `phenom`     | enabled                                                                     |
| `afrl-usajobs`   | Air Force Research Laboratory (USAJobs) | Wright-Patterson AFB, Dayton | `usajobs`    | paused _(needs API key)_                                                    |
| `peraton`        | Peraton                                 | Dayton, Beavercreek          | `radancy`    | paused _(client-side Algolia; `careers-peraton.icims.com` DNS unreachable)_ |

### Supply Chain & Materials (`supply-chain.ts` — 10)

| Slug               | Name                                      | Ohio Site(s)                        | Adapter          | Status  |
| ------------------ | ----------------------------------------- | ----------------------------------- | ---------------- | ------- |
| `eaton`            | Eaton Corporation                         | Beachwood, Cleveland, Euclid        | `eightfold`      | enabled |
| `howmet`           | Howmet Aerospace                          | Cleveland, Niles, Canton            | `oracle_hcm`     | enabled |
| `swagelok`         | Swagelok                                  | Solon                               | `phenom`         | enabled |
| `crane-ae`         | Crane Aerospace & Electronics (Crane Co.) | Elyria                              | `workday`        | enabled |
| `materion`         | Materion Corporation                      | Mayfield Heights, Elmore            | `workday`        | enabled |
| `goodyear`         | The Goodyear Tire & Rubber Company        | Akron                               | `workday`        | enabled |
| `owens-corning`    | Owens Corning                             | Toledo, Maumee, Medina, Wakeman     | `successfactors` | enabled |
| `lincoln-electric` | Lincoln Electric                          | Cleveland, Euclid                   | `successfactors` | enabled |
| `lubrizol`         | The Lubrizol Corporation                  | Wickliffe, Brecksville, Painesville | `successfactors` | enabled |
| `timken`           | The Timken Company                        | North Canton                        | `successfactors` | enabled |

### Robotics, Mobility R&D & Federal (`autonomy-adjacent.ts` — 4)

| Slug                  | Name                                         | Ohio Site(s)              | Adapter      | Status                   |
| --------------------- | -------------------------------------------- | ------------------------- | ------------ | ------------------------ |
| `pivot-robotics`      | Pivot Robotics                               | New Boston                | `ashby`      | enabled                  |
| `path-robotics`       | Path Robotics                                | Columbus                  | `greenhouse` | enabled                  |
| `honda-america`       | Honda Development & Manufacturing of America | Raymond, Marysville, Troy | `phenom`     | enabled                  |
| `nasa-glenn-pathways` | NASA Glenn Research Center (Pathways)        | Cleveland, Sandusky       | `usajobs`    | paused _(needs API key)_ |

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
