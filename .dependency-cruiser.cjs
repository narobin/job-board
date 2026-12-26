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
      name: "types-leaf-layer",
      severity: "error",
      from: { path: "^src/types/" },
      to: { path: "^src/", pathNot: "^src/types/" },
    },
    {
      name: "config-layer",
      severity: "error",
      from: { path: "^src/config/" },
      to: { path: "^src/", pathNot: "^src/(config|types)/" },
    },
    {
      name: "utils-layer",
      severity: "error",
      from: { path: "^src/utils/" },
      to: { path: "^src/", pathNot: "^src/(utils|config|types)/" },
    },
    {
      name: "storage-layer",
      severity: "error",
      from: { path: "^src/storage/" },
      to: { path: "^src/", pathNot: "^src/(storage|utils|config|types)/" },
    },
    {
      name: "extract-layer",
      severity: "error",
      from: { path: "^src/extract/" },
      to: { path: "^src/(db|jobs|routes|views|scrapers)/" },
    },
    {
      name: "scrapers-layer",
      severity: "error",
      from: { path: "^src/scrapers/" },
      to: { path: "^src/(db|jobs|routes|views)/" },
    },
    {
      name: "db-layer",
      severity: "error",
      from: { path: "^src/db/" },
      to: { path: "^src/(jobs|routes|views|scrapers)/" },
    },
    {
      name: "jobs-layer",
      severity: "error",
      from: { path: "^src/jobs/" },
      to: { path: "^src/(routes|views)/" },
    },
    {
      name: "views-layer",
      severity: "error",
      from: { path: "^src/views/" },
      to: {
        path: "^src/(db|jobs|scrapers|storage)/",
        dependencyTypesNot: ["type-only"],
      },
    },
    {
      name: "routes-no-index",
      severity: "error",
      from: { path: "^src/routes/" },
      to: { path: "^src/index\\.ts$" },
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
