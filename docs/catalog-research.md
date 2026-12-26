# Ohio Aerospace Company Catalog — Pass 1 Research Report

- **Date:** 2026-12-20
- **Scope:** Broad aerospace-applicable employers (`c`), documented intern/co-op programs accepted, separate entry per distinct job board, labs & nonprofits included.
- **Method:** 5 parallel **`Gemini Helium (Low)`** discovery subagents → 1 **`Gemini Helium (Low)`** ATS slug resolver → zero-token local Node HTTP probe against live endpoints.
- **Machine-readable tracker:** [`data/catalog-tracker.json`](../data/catalog-tracker.json)
- **Integration status (post-Pass 1):** All **18 live-verified Tier A employers** + **6 live-verified Tier B employers** (`owens-corning`, `lincoln-electric`, `lubrizol`, `timken`, `l3harris`, `peraton` paused) + `nasa-glenn-pathways` (paused pending API key) have been added to `src/config/companies/`. See [`docs/catalog.md`](./catalog.md) for the live catalog.

## Snapshot

| Bucket                                            |  Count | Notes                                                                                                                               |
| ------------------------------------------------- | -----: | ----------------------------------------------------------------------------------------------------------------------------------- |
| Already in repo                                   |  **8** | `anduril`, `pivot-robotics`, `snc`, `honeywell`, `ge-aerospace`, `eaton`, `afrl-usajobs` (paused), `battelle`                       |
| **Tier A — Live HTTP 200 OK (existing adapters)** | **18** | **~18,950 live postings** ready to plug into `src/config/companies/` with zero new adapter code                                     |
| **Tier A — Existing adapter, needs API key**      |  **1** | NASA Glenn Pathways (`usajobs`)                                                                                                     |
| **Tier B — Unsupported ATS clusters**             | **13** | Best ROI: **`icims` (4)** and **`successfactors` (4)**, then `taleo` (2), `brassring` (1), custom/Radancy (2)                       |
| **Tier C — Probe timeout / 403 / unresolved**     | **16** | Includes Parker Hannifin & Vertiv (Oracle timeouts), SAIC (`403`), Nordson/ZIN/MTSI (slug mismatch), and Pass-2 custom/small boards |
| **Total new employers researched**                | **48** | **56 total tracked** including the 8 already in repo                                                                                |

---

## Tier A — Verified Ready Now (18 live 200 OK + 1 USAJobs)

| Company                           | Adapter      | Ohio Site(s)                       |    Live Jobs | Verified Config Key                                            |
| --------------------------------- | ------------ | ---------------------------------- | -----------: | -------------------------------------------------------------- |
| **Collins Aerospace (RTX)**       | `workday`    | Troy, OH                           |        3,492 | `globalhr.wd5.myworkdayjobs.com` / `REC_RTX_Ext_Gateway`       |
| **Northrop Grumman**              | `workday`    | Cincinnati, Kettering              |        3,493 | `ngc.wd1.myworkdayjobs.com` / `Northrop_Grumman_External_Site` |
| **BAE Systems**                   | `phenom`     | Dayton, Fairborn, WPAFB            |        2,058 | `https://jobs.baesystems.com` (`en_global` / `global`)         |
| **Leidos**                        | `workday`    | Dayton, Beavercreek                |        2,000 | `leidos.wd5.myworkdayjobs.com` / `External`                    |
| **Booz Allen Hamilton**           | `workday`    | Dayton, Beavercreek                |        1,979 | `bah.wd1.myworkdayjobs.com` / `BAH_Jobs`                       |
| **CACI International**            | `eightfold`  | Dayton, Beavercreek                |        1,517 | `https://searchcareers.caci.com` (`caci.com`, polite delay!)   |
| **Boeing**                        | `workday`    | Heath, OH                          |          890 | `boeing.wd1.myworkdayjobs.com` / `EXTERNAL_CAREERS`            |
| **Howmet Aerospace**              | `oracle_hcm` | Cleveland, Niles, Canton           |          839 | `fa-exty-saasfaprod1.fa.ocs.oraclecloud.com` (`CX_1`)          |
| **Moog Inc.**                     | `workday`    | Orrville, Cleveland                |          565 | `moog.wd5.myworkdayjobs.com` / `MOOG_External_Career_Site`     |
| **The Aerospace Corporation**     | `workday`    | Wright-Patterson AFB               |          490 | `aero.wd5.myworkdayjobs.com` / `External`                      |
| **Swagelok**                      | `phenom`     | Solon, OH                          |          358 | `https://jobs.swagelok.com` (`en_us` / `us`)                   |
| **Honda Development & Mfg.**      | `phenom`     | Raymond, Marysville, Troy          |          319 | `https://careers.honda.com` (`en_us` / `us`)                   |
| **Crane Aerospace & Electronics** | `workday`    | Elyria, OH                         |          311 | `cranecompany.wd5.myworkdayjobs.com` / `careers`               |
| **StandardAero**                  | `oracle_hcm` | Cincinnati, Sharonville, Hillsboro |          284 | `cva.fa.us1.oraclecloud.com` (`CX_1`)                          |
| **Materion Corporation**          | `workday`    | Mayfield Heights, Elmore           |          148 | `materion.wd5.myworkdayjobs.com` / `Materion`                  |
| **Radiance Technologies**         | `workday`    | Beavercreek, Dayton                |          121 | `radiancetech.wd12.myworkdayjobs.com` / `Radiance_External`    |
| **Goodyear Tire & Rubber**        | `workday`    | Akron, OH                          |          106 | `goodyear.wd1.myworkdayjobs.com` / `GoodyearCareers`           |
| **Path Robotics**                 | `greenhouse` | Columbus, OH                       |           78 | `pathrobotics` (`includeContent: true`)                        |
| **NASA Glenn (Pathways)**         | `usajobs`    | Cleveland, Sandusky                | _key needed_ | `usajobs.gov` (enable alongside `afrl-usajobs`)                |

> **Scale heads-up before adding all Tier A:** Several of these boards have 1,500–3,500 postings (Collins/RTX, Northrop, BAE, Leidos, Booz Allen, CACI). Adding them works best alongside `SCRAPE_QUEUE`, polite `pageDelayMs` (especially CACI on Eightfold), and `detailPending` hydration! Also note `RTX` shares one gateway across Collins Aerospace, Pratt & Whitney, and Raytheon.

---

## Tier B — Ranked New Adapter Clusters

1. **`icims` (4 companies)** — **Highest ROI new adapter**
   - General Dynamics Land Systems (Lima, OH)
   - Riverside Research (`riversideresearch.icims.com`, Beavercreek/Dayton)
   - Peraton (Dayton/Beavercreek)
   - Joby Aviation (`careers-jobyaviation.icims.com`, Dayton/Vandalia — check timeout/bot behavior first)
2. **`successfactors` (4 companies)** — **Tied highest ROI**
   - Owens Corning (Toledo, Maumee, Medina, Wakeman)
   - Lincoln Electric (Cleveland, Euclid)
   - The Lubrizol Corporation (Wickliffe, Brecksville, Painesville)
   - The Timken Company (North Canton)
3. **`taleo` (2 companies)**
   - HX5, LLC (Brook Park/Cleveland — NASA Glenn contractor)
   - DCS Corporation (Dayton/Beavercreek — incl. Infoscitex)
4. **`brassring` (1 company, high impact)**
   - Lockheed Martin (Dayton, Fairborn, WPAFB, Akron)
5. **`custom / Radancy` (2 entries)**
   - L3Harris Technologies (Mason, OH — TalentBrew)
   - NASA Glenn Research Center OSTEM (`stemgateway.nasa.gov`)

---

## Tier C — Needs Follow-Up / Pass 2 (16 entries)

- **Oracle HCM timeouts (re-probe w/ region/filter):** Parker Hannifin (`phmi.fa.us2.oraclecloud.com`), Vertiv (`vertiv.fa.us2.oraclecloud.com`)
- **HTTP 403 (bot-protected / Browser Rendering candidate):** SAIC (`jobs.saic.com`)
- **Slug mismatch (`404` / `422`):** Nordson (`nordson.wd5.myworkdayjobs.com/Nordson_Careers` → 422), ZIN / Voyager Technologies (Greenhouse `voyagertechnologies` → 404), MTSI (`careers.mtsi-va.com` → 404 on PCSX)
- **Unprobed / custom sites for Pass 2:** Curtiss-Wright, Safran, UDRI, TRC, Parallax Advanced Research, Ohio Aerospace Institute, PCC Airfoils, CRG Defense, Babcock & Wilcox, Worthington Enterprises _(plus `shieldai` Dayton OH from initial v1 probe)_.
