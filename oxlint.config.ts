import { defineConfig } from "oxlint";

const LAYER_PATTERNS = {
  honoAll: ["hono", "hono/*"],
  honoRouterOnly: ["hono", "hono/html"],
  routes: ["**/routes", "**/routes/*", "**/routes/**"],
  workflows: ["**/workflows", "**/workflows/*", "**/workflows/**"],
  steps: ["**/steps", "**/steps/*", "**/steps/**"],
  adapters: ["**/adapters", "**/adapters/*", "**/adapters/**"],
  ui: ["**/ui", "**/ui/*", "**/ui/**"],
  entry: ["**/entry", "**/entry/*", "**/entry/**"],
  entryHandlers: [
    "**/entry/fetch",
    "**/entry/fetch.*",
    "**/entry/queue",
    "**/entry/queue.*",
    "**/entry/scheduled",
    "**/entry/scheduled.*",
  ],
  index: ["**/src/index", "**/src/index.ts", "../index.ts", "../../index.ts"],
};

export default defineConfig({
  plugins: ["typescript", "oxc", "unicorn", "import", "promise", "react", "jsx-a11y", "vitest"],
  categories: {
    correctness: "error",
    suspicious: "error",
    perf: "warn",
    pedantic: "off",
    restriction: "off",
  },
  options: {
    typeAware: true,
    typeCheck: true,
  },
  rules: {
    "typescript/no-floating-promises": "error",
    "typescript/no-misused-promises": "error",
    "typescript/await-thenable": "error",
    "typescript/require-await": "error",
    "typescript/return-await": ["error", "in-try-catch"],
    "typescript/no-explicit-any": "error",
    "typescript/no-non-null-assertion": "error",
    "typescript/consistent-type-imports": "error",
    "typescript/switch-exhaustiveness-check": "error",
    "typescript/no-unnecessary-condition": "error",
    "typescript/no-unnecessary-type-assertion": "error",
    "typescript/no-unsafe-argument": "error",
    "typescript/no-unsafe-assignment": "error",
    "typescript/no-unsafe-call": "error",
    "typescript/no-unsafe-member-access": "error",
    "typescript/no-unsafe-return": "error",
    "typescript/no-deprecated": "error",
    eqeqeq: ["error", "smart"],
    "no-eval": "error",
    "no-implied-eval": "error",
    "no-new-func": "error",
    "no-param-reassign": "error",
    "no-shadow": "error",
    "no-var": "error",
    "prefer-const": "error",
    "import/no-cycle": "error",
    "react/react-in-jsx-scope": "off",
    "react/no-unknown-property": "off",
    "react/jsx-no-target-blank": "error",
    "jsx-a11y/alt-text": "error",
    "jsx-a11y/anchor-is-valid": "error",
    "jsx-a11y/label-has-associated-control": "warn",
    "no-restricted-globals": [
      "error",
      {
        name: "fetch",
        message:
          "Use ctx.fetchJson/ctx.fetchText from src/adapters/http/client.ts (12 MB cap, timeout, retries).",
      },
    ],
    "no-restricted-imports": [
      "error",
      {
        patterns: [
          {
            group: [
              "node:fs",
              "node:fs/*",
              "node:child_process",
              "node:sqlite",
              "node:net",
              "node:tls",
              "node:dns",
            ],
            message: "Node I/O builtins are unavailable in Cloudflare Workers runtime.",
          },
        ],
      },
    ],
    "no-console": "error",
    "no-await-in-loop": "off",
    "react/jsx-key": "off",
    "oxc/no-accumulating-spread": "off",
  },
  overrides: [
    {
      files: ["src/adapters/runtime.ts"],
      rules: {
        "no-console": "off",
      },
    },
    {
      files: ["src/adapters/http/client.ts"],
      rules: {
        "no-restricted-globals": "off",
        "typescript/no-unsafe-type-assertion": "off",
      },
    },
    {
      files: ["src/adapters/ats/*.ts"],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
      },
    },
    {
      files: ["src/adapters/ai/clef.ts"],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
      },
    },
    {
      files: ["src/workflows/**"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            patterns: [
              {
                group: [
                  ...LAYER_PATTERNS.honoAll,
                  ...LAYER_PATTERNS.routes,
                  ...LAYER_PATTERNS.ui,
                  ...LAYER_PATTERNS.adapters,
                  ...LAYER_PATTERNS.entry,
                  ...LAYER_PATTERNS.index,
                ],
                message: "workflows/ may only import steps/, shared/, and config/.",
              },
            ],
          },
        ],
      },
    },
    {
      files: ["src/steps/**"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            patterns: [
              {
                group: [
                  ...LAYER_PATTERNS.honoAll,
                  ...LAYER_PATTERNS.routes,
                  ...LAYER_PATTERNS.ui,
                  ...LAYER_PATTERNS.workflows,
                  ...LAYER_PATTERNS.adapters,
                  ...LAYER_PATTERNS.entry,
                  ...LAYER_PATTERNS.index,
                ],
                message: "steps/ may only import shared/ and config/.",
              },
            ],
          },
        ],
      },
    },
    {
      files: ["src/ui/**"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            patterns: [
              {
                group: [
                  ...LAYER_PATTERNS.honoRouterOnly,
                  ...LAYER_PATTERNS.routes,
                  ...LAYER_PATTERNS.workflows,
                  ...LAYER_PATTERNS.steps,
                  ...LAYER_PATTERNS.adapters,
                  ...LAYER_PATTERNS.entry,
                  ...LAYER_PATTERNS.index,
                ],
                message:
                  "ui/ may only import shared/, config/, and hono/jsx (hono/html is allowed only in src/ui/safe-html.ts).",
              },
            ],
          },
        ],
      },
    },
    {
      files: ["src/ui/safe-html.ts"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            patterns: [
              {
                group: [
                  "hono",
                  ...LAYER_PATTERNS.routes,
                  ...LAYER_PATTERNS.workflows,
                  ...LAYER_PATTERNS.steps,
                  ...LAYER_PATTERNS.adapters,
                  ...LAYER_PATTERNS.entry,
                  ...LAYER_PATTERNS.index,
                ],
                message: "safe-html.ts may only import hono/html, shared/, and ui/ helpers.",
              },
            ],
          },
        ],
      },
    },
    {
      files: ["src/adapters/**"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            patterns: [
              {
                group: [
                  ...LAYER_PATTERNS.honoAll,
                  ...LAYER_PATTERNS.routes,
                  ...LAYER_PATTERNS.ui,
                  ...LAYER_PATTERNS.steps,
                  ...LAYER_PATTERNS.workflows,
                  ...LAYER_PATTERNS.entry,
                  ...LAYER_PATTERNS.index,
                ],
                message: "adapters/ may only import shared/ and config/.",
              },
            ],
          },
        ],
      },
    },
    {
      files: ["src/shared/**"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            patterns: [
              {
                group: [
                  ...LAYER_PATTERNS.honoAll,
                  ...LAYER_PATTERNS.routes,
                  ...LAYER_PATTERNS.ui,
                  ...LAYER_PATTERNS.steps,
                  ...LAYER_PATTERNS.workflows,
                  ...LAYER_PATTERNS.adapters,
                  ...LAYER_PATTERNS.entry,
                  ...LAYER_PATTERNS.index,
                ],
                message: "shared/ may only import shared/ and config/.",
              },
            ],
          },
        ],
      },
    },
    {
      files: ["src/routes/**"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            patterns: [
              {
                group: [
                  ...LAYER_PATTERNS.steps,
                  ...LAYER_PATTERNS.adapters,
                  ...LAYER_PATTERNS.entryHandlers,
                  ...LAYER_PATTERNS.index,
                ],
                message:
                  "routes/ may only import workflows/, ui/, shared/, config/, and entry/deps.ts.",
              },
            ],
          },
        ],
      },
    },
    {
      files: ["src/entry/**"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            patterns: [
              {
                group: [...LAYER_PATTERNS.steps, ...LAYER_PATTERNS.ui, ...LAYER_PATTERNS.index],
                message: "entry/ may not import steps/, ui/, or src/index.ts.",
              },
            ],
          },
        ],
      },
    },
    {
      files: ["src/config/**"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            patterns: [
              {
                group: ["../*", "./*"],
                message: "config/ is a pure leaf module and must not import other src/ files.",
              },
            ],
          },
        ],
      },
    },
    {
      files: ["cloudflare.config.ts"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            patterns: [
              {
                group: ["*app.config*", "./src/config/app.config*"],
                message:
                  "Do not import src/config/app.config.ts from cloudflare.config.ts (Vite SSR module-graph error).",
              },
            ],
          },
        ],
      },
    },
    {
      files: ["scripts/**/*.mjs"],
      rules: {
        "no-restricted-imports": "off",
        "no-restricted-globals": "off",
        "no-console": "off",
        "typescript/no-unsafe-assignment": "off",
        "typescript/no-unsafe-call": "off",
        "typescript/no-unsafe-member-access": "off",
        "typescript/no-unsafe-argument": "off",
        "typescript/no-unsafe-return": "off",
        "typescript/no-unsafe-type-assertion": "off",
        "unicorn/no-array-sort": "off",
      },
    },
    {
      files: ["test/**/*.ts"],
      rules: {
        "no-restricted-imports": "off",
        "no-restricted-globals": "off",
        "typescript/no-unsafe-type-assertion": "off",
        "vitest/no-focused-tests": "error",
        "vitest/no-disabled-tests": "warn",
        "vitest/expect-expect": "error",
        "vitest/no-identical-title": "error",
      },
    },
    {
      files: ["oxlint.config.ts", "vite.config.ts"],
      rules: {
        "no-restricted-globals": "off",
        "no-console": "off",
      },
    },
  ],
  ignorePatterns: [
    "node_modules/**",
    ".cloudflare/**",
    ".devenv*/**",
    "dist/**",
    "build/**",
    ".agents/**",
  ],
});
