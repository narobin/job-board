{
  pkgs,
  lib,
  config,
  ...
}:

let
  devPort = toString config.processes.dev.ports.http.value;
  d1Dir = ".cloudflare/state/v3/d1/miniflare-D1DatabaseObject";

  findLocalDbFn = ''
    find_local_db() {
      if [ ! -d "${d1Dir}" ]; then
        return 1
      fi
      local db_files db_count
      db_files=$(find "${d1Dir}" -maxdepth 1 -name '*.sqlite' ! -name 'metadata.sqlite' | sort)
      db_count=$(printf '%s\n' "$db_files" | grep -c . || true)
      if [ "$db_count" -ne 1 ]; then
        return 1
      fi
      printf '%s\n' "$db_files"
    }
  '';

  taskDescriptions = lib.concatStringsSep "\n" (
    lib.mapAttrsToList (
      name: task: "printf '  %-18s %s\\n' ${lib.escapeShellArg name} ${lib.escapeShellArg (task.description or "")}"
    ) (lib.filterAttrs (name: _: !(lib.hasPrefix "devenv:" name)) config.tasks)
  );

  scriptDescriptions = lib.concatStringsSep "\n" (
    lib.mapAttrsToList (
      name: script: "printf '  %-18s %s\\n' ${lib.escapeShellArg name} ${lib.escapeShellArg (script.description or "")}"
    ) config.scripts
  );
in
{
  packages = [
    pkgs.nodejs_22
    pkgs.gitleaks
    pkgs.jq
    pkgs.python3
    pkgs.actionlint
  ];

  languages.javascript = {
    enable = true;
    package = pkgs.nodejs_22;
    npm.enable = true;
  };

  env.DEV_URL = "http://127.0.0.1:${devPort}";

  processes.dev = {
    exec = ''
      exec ./node_modules/.bin/cf dev -- --host 127.0.0.1 --port "${devPort}" --strictPort
    '';
    ports.http.allocate = 5173;
    ready = {
      period = 2;
      failure_threshold = 15;
      http.get = {
        host = "127.0.0.1";
        port = config.processes.dev.ports.http.value;
        path = "/health";
      };
    };
  };

  tasks = {
    "app:install" = {
      description = "Install npm dependencies when package-lock.json changes";
      status = ''
        test -d node_modules \
          && test -f node_modules/.package-lock.json \
          && ! [ package-lock.json -nt node_modules/.package-lock.json ]
      '';
      exec = "npm install";
    };

    "app:typegen" = {
      description = "Generate Worker Env types from cloudflare.config.ts";
      after = [ "app:install" ];
      before = [ "devenv:processes:dev" ];
      status = ''
        test -f .cloudflare/types/index.d.ts \
          && ! [ cloudflare.config.ts -nt .cloudflare/types/index.d.ts ]
      '';
      exec = "./node_modules/.bin/cf workers types";
    };

    "db:migrate" = {
      description = "Apply pending SQL migrations to local D1 when initialized";
      after = [ "app:install" ];
      before = [ "devenv:processes:dev" ];
      exec = ''
        set -euo pipefail
        ${findLocalDbFn}
        if ! find_local_db >/dev/null; then
          echo "Local D1 not initialized yet — after 'devenv up' boots, run 'db-sync' once."
          exit 0
        fi
        exec node .agents/skills/local-d1-dev/scripts/apply-local-migrations.mjs
      '';
    };

    "db:seed" = {
      description = "Validate and seed data/companies.json into local D1 when initialized";
      after = [ "db:migrate" ];
      before = [ "devenv:processes:dev" ];
      exec = ''
        set -euo pipefail
        ${findLocalDbFn}
        if ! find_local_db >/dev/null; then
          exit 0
        fi
        exec node scripts/seed-companies.mjs --local
      '';
    };

    "app:check" = {
      description = "Run full CI verification suite (npm run check)";
      after = [ "app:install" ];
      exec = "npm run check";
    };
  };

  scripts = {
    helpers = {
      description = "Show available processes, tasks, and helper commands";
      exec = ''
        echo "Processes:"
        echo "  devenv up          Start cf dev (auto-runs typegen, db:migrate, db:seed)"
        echo "  devenv down        Stop running processes"
        echo "  devenv test        Run full verification suite"
        echo
        echo "Tasks (run with 'devenv tasks run <name>'):"
        ${taskDescriptions}
        echo
        echo "Helper commands:"
        ${scriptDescriptions}
        echo
        echo "Note: 'cf', 'vitest', 'oxlint', 'oxfmt', 'tsc', 'depcruise', and 'knip' are also on PATH."
      '';
    };

    check = {
      description = "Run full CI verification suite (typegen, fmt, tsc, lint, arch, knip, migrations, tests, build)";
      exec = ''exec npm run check'';
    };

    typegen = {
      description = "Regenerate Worker Env types from cloudflare.config.ts";
      exec = ''exec ./node_modules/.bin/cf workers types "$@"'';
    };

    typecheck = {
      description = "Type-check with tsc --noEmit";
      exec = ''exec ./node_modules/.bin/tsc --noEmit "$@"'';
    };

    lint = {
      description = "Lint with oxlint --type-aware --type-check";
      exec = ''exec ./node_modules/.bin/oxlint --type-aware --type-check "$@"'';
    };

    lint-fix = {
      description = "Auto-fix lint issues with oxlint --type-aware --fix";
      exec = ''exec ./node_modules/.bin/oxlint --type-aware --fix "$@"'';
    };

    format = {
      description = "Format files with oxfmt (defaults to .)";
      exec = ''
        if [ "$#" -eq 0 ]; then
          exec ./node_modules/.bin/oxfmt .
        fi
        exec ./node_modules/.bin/oxfmt "$@"
      '';
    };

    format-check = {
      description = "Check formatting with oxfmt --check (defaults to .)";
      exec = ''
        if [ "$#" -eq 0 ]; then
          exec ./node_modules/.bin/oxfmt --check .
        fi
        exec ./node_modules/.bin/oxfmt --check "$@"
      '';
    };

    check-arch = {
      description = "Verify architecture boundaries with dependency-cruiser";
      exec = ''exec ./node_modules/.bin/depcruise --config .dependency-cruiser.cjs src cloudflare.config.ts "$@"'';
    };

    build = {
      description = "Build Worker bundle with cf build";
      exec = ''exec ./node_modules/.bin/cf build "$@"'';
    };

    deploy = {
      description = "Deploy Worker with cf deploy";
      exec = ''exec ./node_modules/.bin/cf deploy "$@"'';
    };

    test-unit = {
      description = "Run unit tests with vitest run";
      exec = ''exec ./node_modules/.bin/vitest run "$@"'';
    };

    test-watch = {
      description = "Run vitest in watch mode";
      exec = ''exec ./node_modules/.bin/vitest "$@"'';
    };

    test-coverage = {
      description = "Run vitest with coverage";
      exec = ''exec ./node_modules/.bin/vitest run --coverage "$@"'';
    };

    test-migrations = {
      description = "Smoke-test D1 migrations and query plans in memory";
      exec = ''exec node scripts/test-migrations.mjs "$@"'';
    };

    db-migrate = {
      description = "Apply pending SQL migrations to local D1";
      exec = ''exec node .agents/skills/local-d1-dev/scripts/apply-local-migrations.mjs "$@"'';
    };

    db-seed = {
      description = "Seed data/companies.json (defaults to --local; accepts --dry-run, --sql)";
      exec = ''
        if [ "$#" -eq 0 ]; then
          exec node scripts/seed-companies.mjs --local
        fi
        exec node scripts/seed-companies.mjs "$@"
      '';
    };

    db-sync = {
      description = "Apply pending local D1 migrations and seed data/companies.json";
      exec = ''
        set -euo pipefail
        node .agents/skills/local-d1-dev/scripts/apply-local-migrations.mjs
        node scripts/seed-companies.mjs --local
      '';
    };

    db-shell = {
      description = "Open local D1 SQLite database in sqlite3 (optional SQL arg)";
      packages = [ pkgs.sqlite ];
      exec = ''
        set -euo pipefail
        ${findLocalDbFn}
        db_path=$(find_local_db) || {
          echo "Expected exactly 1 local D1 .sqlite file in ${d1Dir}. Run 'devenv up' once first." >&2
          exit 1
        }
        exec sqlite3 "$db_path" "$@"
      '';
    };

    scrape = {
      description = "Trigger /__dev/scrape [slug [maxDetails] | --queue]";
      packages = [
        pkgs.curl
        pkgs.jq
      ];
      exec = ''
        set -euo pipefail
        base="''${DEV_URL:-http://127.0.0.1:${devPort}}"
        if [ "$#" -eq 0 ]; then
          url="$base/__dev/scrape"
        elif [ "$1" = "--queue" ]; then
          url="$base/__dev/scrape?mode=queue"
        elif [ "$#" -eq 1 ]; then
          url="$base/__dev/scrape/$1"
        else
          url="$base/__dev/scrape/$1?maxDetails=$2"
        fi
        curl -fsS -X POST "$url" | jq .
      '';
    };

    reparse = {
      description = "Trigger /__dev/reparse/<slug> from R2 without HTTP";
      packages = [
        pkgs.curl
        pkgs.jq
      ];
      exec = ''
        set -euo pipefail
        if [ "$#" -ne 1 ]; then
          echo "Usage: reparse <company-slug>" >&2
          exit 1
        fi
        base="''${DEV_URL:-http://127.0.0.1:${devPort}}"
        curl -fsS -X POST "$base/__dev/reparse/$1" | jq .
      '';
    };

    enrich = {
      description = "Trigger /__dev/enrich/<jobId> single-job AI enrichment test";
      packages = [
        pkgs.curl
        pkgs.jq
      ];
      exec = ''
        set -euo pipefail
        if [ "$#" -ne 1 ]; then
          echo "Usage: enrich <job-id>" >&2
          exit 1
        fi
        base="''${DEV_URL:-http://127.0.0.1:${devPort}}"
        curl -fsS -X POST "$base/__dev/enrich/$1" | jq .
      '';
    };
  };

  enterTest = ''
    npm run check
  '';

  enterShell = ''
    if [ -t 1 ]; then
      echo "job-board dev shell — run 'devenv up' for the dev server, or 'helpers' for commands."
    fi
  '';

  git-hooks.hooks = {
    end-of-file-fixer = {
      enable = true;
      excludes = [ "^devenv\\.lock$" ];
    };
    trim-trailing-whitespace.enable = true;

    gitleaks-scan = {
      enable = true;
      name = "gitleaks";
      entry = "${pkgs.gitleaks}/bin/gitleaks protect --staged --config .gitleaks.toml";
      pass_filenames = false;
    };

    oxfmt = {
      enable = true;
      name = "oxfmt";
      entry = "./node_modules/.bin/oxfmt --check";
      files = "\\.(ts|tsx|js|jsx|mjs|cjs|json)$";
    };

    oxlint = {
      enable = true;
      name = "oxlint";
      entry = "./node_modules/.bin/oxlint";
      files = "\\.(ts|tsx|mjs|cjs)$";
    };

    actionlint = {
      enable = true;
      name = "actionlint";
      entry = "${pkgs.actionlint}/bin/actionlint";
      files = "^\\.github/workflows/.*\\.ya?ml$";
    };
  };
}
