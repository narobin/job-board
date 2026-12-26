---
name: create-lint-rule
description: Use when code review uncovers a bad pattern, bug class, or convention violation and you want to turn it into an automated lint rule, type check, architectural rule, invariant check, or hook to prevent it from recurring.
---

# Turn Code Review Findings into Automated Guardrails

## Decision Matrix: Pick the Lowest-Cost Deterministic Layer

| Failure Class                                                                           | Enforcement Layer                                                          | Where to Configure                                            |
| --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Type-level or runtime config-shape invariant                                            | TypeScript compiler or Zod schema                                          | `tsconfig.json`, `src/config/company-schema.ts`, `src/types/` |
| Syntax, semantic, or type-aware code pattern (e.g., banning raw `fetch()` in adapters)  | Oxlint built-in rule, `no-restricted-*`, or custom JS plugin (`jsPlugins`) | `oxlint.config.ts`                                            |
| Module import boundary, layering, dependency cycle, or `cloudflare.config.ts` isolation | Dependency Cruiser                                                         | `.dependency-cruiser.cjs`                                     |
| Cross-file parity, repo-state, config/doc counts, or deterministic regex checks         | Repo invariant script                                                      | `scripts/check-repo-invariants.mjs`                           |
| Dangerous agent tool calls or forbidden files (`wrangler.toml`, `.dev.vars`)            | PreToolUse agent hook                                                      | `.agents/hooks/safety_guard.py`                               |
| Hardcoded API keys, tokens, or secrets                                                  | Gitleaks config                                                            | `.gitleaks.toml`                                              |

## Workflow

1. **Reproduce with a minimal snippet** demonstrating the exact bad pattern and the approved alternative.
2. **Select the lowest-cost deterministic layer** from the matrix above (prefer type checks > Oxlint > Dependency Cruiser > repo invariant script > hook).
3. **Implement the rule with an actionable error message** that explains _why_ the pattern is banned and names the exact approved alternative (e.g., `"Use ctx.fetchJson or ctx.fetchText from ScrapeContext instead of raw fetch()"`).
4. **Prove trigger + pass behavior** with a test or positive/negative fixture confirming the rule rejects the bad pattern and accepts the compliant one.
5. **Fix all existing occurrences properly:** Run `devenv shell -- npm run check` and refactor any violations at the root cause. Never silence real issues with inline disable comments or workaround comments unless genuinely justified.
6. **Document only non-obvious guardrails** in `AGENTS.md` or `.agents/skills/local-d1-dev/SKILL.md` when future contributors need extra context.

## Gotchas

- **Oxlint `no-restricted-*` vs `jsPlugins`:** Use built-in `no-restricted-globals` / `no-restricted-imports` / `no-restricted-syntax` overrides scoped by `files` first; reach for custom `jsPlugins` only when AST logic cannot be expressed cleanly with built-in rules.
- **Keep `hono/jsx` compatibility:** This project renders SSR JSX with `hono/jsx`, which uses standard HTML attributes like `class=` and `for=`. Never enable React-DOM rules such as `react/no-unknown-property` that reject `class=`.
- **Never mask bugs globally:** Do not weaken or globally disable an existing lint rule to make a failing check pass; fix the underlying code or narrow the rule with a documented rationale.
