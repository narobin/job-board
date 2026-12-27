---
name: create-lint-rule
description: Use when code review uncovers a bad pattern, bug class, or convention violation and you want to turn it into an automated lint rule, type check, architectural rule, test, or hook to prevent it from recurring.
---

# Turn Code Review Findings into Automated Guardrails

## Decision Matrix: Pick the Lowest-Cost Standard Tool

| Failure Class                                                                            | Enforcement Layer                                                      | Where to Configure                                      |
| ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------- |
| Type-level or runtime config-shape invariant                                             | TypeScript compiler or Zod schema                                      | `tsconfig.json`, `src/shared/schemas.ts`, `src/shared/` |
| Syntax, semantic, import-boundary, or restricted-API pattern (`fetch`, `console`, `raw`) | Oxlint built-in rule, `no-restricted-*` overrides, or custom JS plugin | `oxlint.config.ts`                                      |
| Transitive dependency cycle, orphan module, Node builtin ban, or config isolation        | Dependency Cruiser                                                     | `.dependency-cruiser.cjs`                               |
| Cross-file config or asset parity (`scrapeCron`, `STYLES_VERSION`)                       | Vitest test                                                            | `test/config.test.ts`                                   |
| Dangerous agent tool calls or forbidden files (`wrangler.toml`, `.dev.vars`)             | PreToolUse agent hook                                                  | `.agents/hooks/safety_guard.py`                         |
| Hardcoded API keys, tokens, or secrets                                                   | Gitleaks config                                                        | `.gitleaks.toml`                                        |

## Workflow

1. **Reproduce with a minimal snippet** demonstrating the exact bad pattern and the approved alternative.
2. **Select the lowest-cost standard tool** from the matrix above (prefer TypeScript/Zod > Oxlint > Dependency Cruiser > Vitest > hook). Avoid custom ad-hoc invariant scripts.
3. **Implement the rule with an actionable error message** explaining _why_ the pattern is banned and naming the exact approved alternative (e.g., `"Use ctx.fetchJson or ctx.fetchText from src/adapters/http/client.ts instead of raw fetch()"`).
4. **Prove trigger + pass behavior** with a test or positive/negative fixture confirming the rule rejects the bad pattern and accepts the compliant one.
5. **Fix all existing occurrences properly:** Run `devenv shell -- npm run check` and refactor violations at the root cause. Never silence real issues with inline disable comments unless genuinely justified.
6. **Document only non-obvious guardrails** in `AGENTS.md` or `.agents/skills/local-d1-dev/SKILL.md` when future contributors need extra context.

## Gotchas

- **Keep `oxlint` and `dependency-cruiser` aligned:** When adding or renaming a layer directory, update both `oxlint.config.ts` (`no-restricted-imports` overrides) and `.dependency-cruiser.cjs` together.
- **Keep `hono/jsx` compatibility:** This project renders SSR JSX with `hono/jsx`, which uses standard HTML attributes like `class=` and `for=`. Never enable React-DOM rules such as `react/no-unknown-property` that reject `class=`.
- **Never mask bugs globally:** Do not weaken or globally disable an existing lint rule to make a failing check pass; fix the underlying code or narrow the rule with a documented rationale.
