/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "no-circular",
      severity: "error",
      comment: "Circular imports break initialization order and complicate refactoring.",
      from: { path: "^src" },
      to: { circular: true },
    },
    {
      name: "cloudflare-config-no-app-config",
      severity: "error",
      comment:
        "Importing app.config.ts from cloudflare.config.ts triggers a Vite SSR module-graph error during cf dev.",
      from: { path: "^cloudflare\\.config\\.ts$" },
      to: { path: "^src/config/app\\.config\\.ts$" },
    },
    {
      name: "no-node-io-in-src",
      severity: "error",
      comment:
        "Cloudflare Workers runtime cannot use local filesystem, subprocess, SQLite, or raw TCP builtins.",
      from: { path: "^src/" },
      to: {
        path: "^(node:)?(fs|fs/promises|child_process|sqlite|net|tls|dns|cluster|worker_threads)$",
      },
    },
    {
      name: "no-src-importing-test",
      severity: "error",
      from: { path: "^src/" },
      to: { path: "^test/" },
    },
    {
      name: "index-reexports-entry-only",
      severity: "error",
      from: { path: "^src/index\\.ts$" },
      to: { path: "^src/", pathNot: "^src/entry/" },
    },
    {
      name: "config-leaf-layer",
      severity: "error",
      from: { path: "^src/config/" },
      to: { path: "^src/", pathNot: "^src/config/" },
    },
    {
      name: "shared-leaf-layer",
      severity: "error",
      from: { path: "^src/shared/" },
      to: { path: "^src/", pathNot: "^src/(shared|config)/" },
    },
    {
      name: "adapters-layer",
      severity: "error",
      from: { path: "^src/adapters/" },
      to: { path: "^src/", pathNot: "^src/(adapters|shared|config)/" },
    },
    {
      name: "steps-layer",
      severity: "error",
      from: { path: "^src/steps/" },
      to: { path: "^src/", pathNot: "^src/(steps|shared|config)/" },
    },
    {
      name: "workflows-layer",
      severity: "error",
      from: { path: "^src/workflows/" },
      to: { path: "^src/", pathNot: "^src/(workflows|steps|shared|config)/" },
    },
    {
      name: "ui-layer",
      severity: "error",
      from: { path: "^src/ui/" },
      to: { path: "^src/", pathNot: "^src/(ui|shared|config)/" },
    },
    {
      name: "routes-layer",
      severity: "error",
      from: { path: "^src/routes/" },
      to: {
        path: "^src/",
        pathNot: "^src/(routes|workflows|ui|shared|config)/|^src/entry/deps\\.ts$",
      },
    },
    {
      name: "entry-layer",
      severity: "error",
      from: { path: "^src/entry/" },
      to: { path: "^src/", pathNot: "^src/(entry|routes|workflows|adapters|shared|config)/" },
    },
    {
      name: "no-orphan-src",
      severity: "warn",
      from: {
        orphan: true,
        path: "^src/",
        pathNot: "^src/index\\.ts$",
      },
      to: {},
    },
  ],
  options: {
    doNotFollow: {
      path: "node_modules",
    },
    exclude: {
      path: "(node_modules|\\.cloudflare|\\.devenv|dist|build)",
    },
    tsPreCompilationDeps: true,
    tsConfig: {
      fileName: "tsconfig.json",
    },
  },
};
