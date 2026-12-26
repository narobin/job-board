#!/usr/bin/env python3
from __future__ import annotations

import json
import shutil
import subprocess
import sys
from pathlib import Path


def _git_output(cwd: Path, *args: str) -> str:
    try:
        res = subprocess.run(
            ["git", *args],
            cwd=str(cwd),
            capture_output=True,
            text=True,
            timeout=2,
            check=False,
        )
        return res.stdout if res.returncode == 0 else ""
    except Exception:
        return ""


def main() -> None:
    try:
        raw = sys.stdin.read()
        payload = json.loads(raw) if raw.strip() else {}
    except Exception:
        payload = {}

    cwd_val = payload.get("cwd") if isinstance(payload, dict) else None
    cwd = Path(cwd_val) if isinstance(cwd_val, str) and cwd_val else Path(__file__).resolve().parents[2]
    if not cwd.exists():
        cwd = Path(__file__).resolve().parents[2]

    branch = _git_output(cwd, "rev-parse", "--abbrev-ref", "HEAD").strip() or "unknown"
    porcelain = _git_output(cwd, "status", "--porcelain")
    dirty_count = sum(1 for line in porcelain.splitlines() if line.strip())

    has_npm = shutil.which("npm") is not None
    dev_vars_present = (cwd / ".dev.vars").exists()

    npm_status = "on PATH" if has_npm else "not on PATH (prefix commands with `devenv shell -- <cmd>`)"
    check_cmd = "npm run check" if has_npm else "devenv shell -- npm run check"
    vars_status = "present" if dev_vars_present else "absent"

    msg = (
        f"Env: branch={branch} ({dirty_count} dirty), npm={npm_status}, .dev.vars={vars_status}.\n"
        f"Run `{check_cmd}` before finishing code changes, and delegate bounded subtasks to cheap subagents in parallel where appropriate."
    )
    print(json.dumps({"injectSteps": [{"systemMessage": {"systemMessage": msg}}]}))


if __name__ == "__main__":
    try:
        main()
    except Exception:
        print("{}")
    sys.exit(0)
