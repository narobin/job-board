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
      name: "shared-leaf-layer",
      severity: "error",
      from: { path: "^src/shared/" },
      to: { path: "^src/", pathNot: "^src/shared/" },
    },
    {
      name: "adapters-layer",
      severity: "error",
      from: { path: "^src/adapters/" },
      to: { path: "^src/", pathNot: "^src/(adapters|shared)/" },
    },
    {
      name: "steps-layer",
      severity: "error",
      from: { path: "^src/steps/" },
      to: { path: "^src/", pathNot: "^src/(steps|shared)/" },
    },
    {
      name: "workflows-layer",
      severity: "error",
      from: { path: "^src/workflows/" },
      to: { path: "^src/", pathNot: "^src/(workflows|steps|shared)/" },
    },
    {
      name: "ui-layer",
      severity: "error",
      from: { path: "^src/ui/" },
      to: { path: "^src/", pathNot: "^src/(ui|shared)/" },
    },
    {
      name: "routes-layer",
      severity: "error",
      from: { path: "^src/routes/" },
      to: {
        path: "^src/",
        pathNot: "^src/(routes|workflows|ui|shared)/|^src/entry/deps\\.ts$",
      },
    },
    {
      name: "entry-layer",
      severity: "error",
      from: { path: "^src/entry/" },
      to: { path: "^src/", pathNot: "^src/(entry|routes|workflows|adapters|shared)/" },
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
