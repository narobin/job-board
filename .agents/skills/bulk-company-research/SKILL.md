---
name: bulk-company-research
description: Use when running large-scale or swarm research to discover, verify, and add many new employers to src/config/companies/ using parallel cheap subagents.
---

# Bulk / Swarm Company Research & Onboarding

Orchestrate large employer-discovery passes with a **plan → parallel research → assemble → parallel add → formatted summary** workflow. Keep planning, deduplication, shared-file edits, and final verification on the primary model; delegate bounded research and per-file config edits to cheap subagents (`flash` / `flash_lite`) in parallel.

_(Use `invoke_subagent` by default; only use native `/swarm` when explicitly invoked by the user.)_

## Steps

### 1. Plan & Partition (Primary Agent)

1. Confirm scope with any constraints given (target count, region, sector focus, whether to include paused/blocked entries).
2. Read current slugs and adapter coverage in `src/config/companies/` and unshipped candidates in `data/research-backlog.json` to prevent duplicates.
3. Partition candidate employers (or discovery slices by sub-region/sector) into disjoint batches of roughly `5–10` companies each.
4. Require every candidate to satisfy the qualification criteria (Ohio location, documented intern/co-op program, publicly accessible job board, and roles applicable to an aerospace engineering degree — broadly including propulsion, defense, space, UAS, robotics, materials, thermal/fluids, and R&D mobility/energy).

### 2. Parallel Research Fan-Out (Cheap Subagents, Read-Only)

Launch one `flash` / `flash_lite` subagent per batch in parallel. Instruct research subagents **not** to edit repository files. Each must:

- Verify the company meets the qualification criteria.
- Probe candidate ATS endpoints read-only using [the probe checklist](../add-company/references/probe-checklist.md) (never guess board tokens, Workday sites, or slugs).
- Return one structured entry per company:
  - `slug` (lowercase kebab-case), `name`, `targetModule` (`primes.ts` / `dayton-defense.ts` / `supply-chain.ts` / `autonomy-adjacent.ts`)
  - `ohioLocations`, `sectors`, `websiteUrl`, `careersUrl`
  - `adapter` (exact verified config fields, or `null` if unsupported/blocked)
  - `status`: `ready` | `needs_adapter` | `blocked` | `disqualified`
  - `estimatedJobCount` and recommended `maxDetailFetches` (for detail-per-job boards)
  - `notes` (evidence URLs, live probe status/count, or concrete blocker reason)

### 3. Assemble, Deduplicate & Triage (Primary Agent)

1. Merge all subagent reports. Deduplicate slugs and check for shared parent/subsidiary career gateways.
2. Spot-check any ambiguous configs or high-volume boards (`12 MB` response cap, detail-fetch budgets).
3. Group `ready` entries (and verified `enabled: false` entries worth tracking) by target module under `src/config/companies/`.
4. Flag recurring unsupported ATS platforms across `needs_adapter` entries so the user can prioritize a new adapter rather than one-off hacks.

### 4. Parallel Implementation Fan-Out (Cheap Subagents, One File Each)

1. Spawn one `flash` subagent **per sector module** that has changes (`primes.ts`, `dayton-defense.ts`, `supply-chain.ts`, `autonomy-adjacent.ts`) so concurrent edits never collide on the same file.
   - Each subagent follows [add-company](../add-company/SKILL.md) to add its assigned entries only and **does not** touch `data/research-backlog.json` or `README.md`.
2. Once all sector-file subagents finish, the primary agent updates shared files once:
   - `data/research-backlog.json` (remove shipped slugs from `candidates`, record unshipped candidates and optional `companyResearch` notes — never duplicate production fields)
   - `README.md` (if headline employer counts changed; enforced by `npm run invariants`)
3. Run `npm run check` (inside `devenv`), and spot-check representative newly enabled slugs live via `POST /__dev/scrape/<slug>?maxDetails=5` if local dev is running.

### 5. Report Formatted Summary to the User

Finish with a crisp, scannable report using these sections:

```markdown
## Research & Onboarding Summary

**Catalog change:** `<old total>` → `<new total>` (`+<added enabled>` enabled, `+<added paused>` paused/blocked, `<disqualified>` disqualified)

### Added & Enabled

| Company      | Slug           | Module            | Ohio Site(s) | Adapter   | Est. Jobs | `maxDetailFetches` |
| ------------ | -------------- | ----------------- | ------------ | --------- | --------: | -----------------: |
| Example Aero | `example-aero` | `supply-chain.ts` | Cleveland    | `workday` |       140 |                 80 |

### Paused / Blocked / Deferred

| Company         | Slug              | Status    | ATS / Site | Reason                            |
| --------------- | ----------------- | --------- | ---------- | --------------------------------- |
| Example Defense | `example-defense` | `blocked` | custom SPA | Client-side search, no public API |

### Disqualified / Skipped

- **Company Name** — brief reason (e.g., duplicate of parent gateway, no Ohio site, no intern/co-op program).

### New Adapter Opportunities _(omit if none)_

- `<ATS name>` — count of candidate companies blocked on it and sample career URL.

### Verification

- `npm run check` result and any live `/__dev/scrape/<slug>?maxDetails=5` checks run (plus any failures or follow-ups).
```

## Gotchas

- **Never let parallel subagents edit the same file:** Shard implementation strictly by sector module and keep shared files (`data/research-backlog.json`, `README.md`) exclusively on the primary agent.
- **Keep research subagents read-only:** Mixing web probing and code edits in the same batch risks partial/unverified catalog mutations.
- **Avoid rate-limiting ATS platforms:** When probing multiple companies on the same shared ATS host or rate-limited provider (e.g., Eightfold), keep probes small and sequential per host.
- **Parent-company shared gateways:** Check whether a candidate division routes through an already-cataloged parent board before adding a duplicate scraper.
- **Never commit unverified `enabled: true` entries:** If a probe times out, 403s, or returns empty due to bot protection, mark it `blocked`/`enabled: false` with the observed HTTP status and reason.
