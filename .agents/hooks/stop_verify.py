#!/usr/bin/env python3
from __future__ import annotations

import hashlib
import json
import os
import re
import subprocess
import sys
from pathlib import Path

CODE_PREFIXES = ("src/", "test/", "migrations/", "scripts/")
CODE_DIRS = {"src", "test", "migrations", "scripts"}
CODE_EXACT = {
    "cloudflare.config.ts",
    "vite.config.ts",
    "tsconfig.json",
    "oxlint.config.ts",
    ".dependency-cruiser.cjs",
    "knip.json",
    "package.json",
    "devenv.nix",
    "devenv.yaml",
}
DOC_PREFIXES = (".agents/skills/",)
DOC_DIRS = set()
DOC_EXACT = {"README.md", "AGENTS.md", "data/research-backlog.json"}
COMPANY_CONFIG_PREFIX = "data/companies.json"


def _normalize_rel(path_str: str, cwd: Path) -> str:
    s = path_str.strip().strip('"').replace("\\", "/")
    cwd_prefix = str(cwd).rstrip("/").replace("\\", "/") + "/"
    if s.startswith(cwd_prefix):
        s = s[len(cwd_prefix) :]
    if s.startswith("./"):
        s = s[2:]
    return s


def _is_code_path(rel: str) -> bool:
    clean = rel.rstrip("/")
    return clean in CODE_EXACT or clean in CODE_DIRS or any(rel.startswith(p) for p in CODE_PREFIXES)


def _is_doc_path(rel: str) -> bool:
    clean = rel.rstrip("/")
    return clean in DOC_EXACT or clean in DOC_DIRS or any(rel.startswith(p) for p in DOC_PREFIXES)


def _git_stdout(cwd: Path, *args: str) -> str:
    try:
        res = subprocess.run(
            ["git", *args],
            cwd=str(cwd),
            capture_output=True,
            text=True,
            timeout=3,
            check=False,
        )
        return res.stdout if res.returncode == 0 else ""
    except Exception:
        return ""


def _parse_porcelain(porcelain: str, cwd: Path) -> list[str]:
    paths: list[str] = []
    for line in porcelain.splitlines():
        if len(line) < 4:
            continue
        raw_path = line[3:]
        if " -> " in raw_path:
            raw_path = raw_path.split(" -> ")[-1]
        rel = _normalize_rel(raw_path, cwd)
        if rel:
            paths.append(rel)
    return paths


def _extract_tool_calls(obj: object) -> list[tuple[str, dict]]:
    found: list[tuple[str, dict]] = []
    stack = [obj]
    while stack:
        cur = stack.pop()
        if isinstance(cur, dict):
            name = cur.get("name")
            args = cur.get("args") or cur.get("arguments") or cur.get("input")
            if isinstance(name, str) and isinstance(args, dict):
                found.append((name, args))
            for val in cur.values():
                if isinstance(val, (dict, list)):
                    stack.append(val)
        elif isinstance(cur, list):
            for item in cur:
                if isinstance(item, (dict, list)):
                    stack.append(item)
    return found


def _inspect_transcript(transcript_path: str, cwd: Path) -> tuple[bool, bool]:
    last_code_edit_idx = -1
    docs_in_transcript = False
    commands: list[tuple[int, str]] = []

    try:
        p = Path(transcript_path)
        if not p.is_file():
            return (False, False)
        with p.open("r", encoding="utf-8", errors="replace") as fh:
            for idx, line in enumerate(fh):
                if not line.strip():
                    continue
                try:
                    entry = json.loads(line)
                except Exception:
                    continue
                for name, args in _extract_tool_calls(entry):
                    if name in ("edit_file", "write_file"):
                        path_val = args.get("Path") or args.get("path") or ""
                        if isinstance(path_val, str) and path_val:
                            rel = _normalize_rel(path_val, cwd)
                            if _is_code_path(rel):
                                last_code_edit_idx = idx
                            if _is_doc_path(rel):
                                docs_in_transcript = True
                    elif name == "run_command":
                        cmd = args.get("CommandLine") or args.get("command") or ""
                        if isinstance(cmd, str) and cmd:
                            commands.append((idx, cmd))
    except Exception:
        return (False, False)

    checks_seen: set[str] = set()
    for idx, cmd in commands:
        if idx <= last_code_edit_idx:
            continue
        if re.search(r"\bnpm\s+run\s+check\b", cmd):
            return (True, docs_in_transcript)
        if re.search(r"\btypecheck\b", cmd) or "tsc --noEmit" in cmd:
            checks_seen.add("typecheck")
        if re.search(r"\blint\b", cmd) or "oxlint" in cmd:
            checks_seen.add("lint")
        if re.search(r"\b(test|vitest)\b", cmd):
            checks_seen.add("test")
        if re.search(r"\bbuild\b", cmd):
            checks_seen.add("build")

    verified = {"typecheck", "lint", "test", "build"}.issubset(checks_seen)
    return (verified, docs_in_transcript)


def _compute_digest(porcelain: str, changed_paths: list[str], cwd: Path) -> str:
    h = hashlib.sha256()
    h.update(porcelain.encode("utf-8", errors="replace"))
    h.update(b"\0")
    h.update("\n".join(sorted(changed_paths)).encode("utf-8", errors="replace"))
    diff = _git_stdout(cwd, "diff")
    if diff:
        h.update(b"\0")
        h.update(diff.encode("utf-8", errors="replace"))
    return h.hexdigest()


def main() -> None:
    raw = sys.stdin.read()
    payload = json.loads(raw) if raw.strip() else {}
    if not isinstance(payload, dict):
        print("{}")
        return

    if (
        payload.get("terminationReason") != "NO_TOOL_CALL"
        or bool(payload.get("continuationActive", False))
        or payload.get("fullyIdle") is False
    ):
        print("{}")
        return

    cwd_val = payload.get("cwd")
    cwd = Path(cwd_val) if isinstance(cwd_val, str) and cwd_val else Path(__file__).resolve().parents[2]
    if not cwd.exists():
        cwd = Path(__file__).resolve().parents[2]

    porcelain = _git_stdout(cwd, "-c", "core.quotepath=false", "status", "--porcelain")
    changed_paths = _parse_porcelain(porcelain, cwd)
    if not any(_is_code_path(p) for p in changed_paths):
        print("{}")
        return

    transcript_path = payload.get("transcriptPath") if isinstance(payload.get("transcriptPath"), str) else ""
    verified, docs_in_transcript = _inspect_transcript(transcript_path, cwd) if transcript_path else (False, False)
    docs_modified = docs_in_transcript or any(_is_doc_path(p) for p in changed_paths)
    companies_changed = any(p.startswith(COMPANY_CONFIG_PREFIX) for p in changed_paths)

    gaps: list[str] = []
    if not verified:
        gaps.append(
            "Code changed without a verification run after the last edit — run `devenv shell -- npm run check` (or typecheck, lint, test, and build)."
        )
    if companies_changed and not docs_modified:
        gaps.append(
            "Company catalog changed without updating `data/research-backlog.json` or `README.md`."
        )

    if not gaps:
        print("{}")
        return

    conv_id = payload.get("conversationId") if isinstance(payload.get("conversationId"), str) else ""
    artifact_dir = payload.get("artifactDirectoryPath") if isinstance(payload.get("artifactDirectoryPath"), str) else ""
    digest = _compute_digest(porcelain, changed_paths, cwd)

    if conv_id and artifact_dir:
        state_file = Path(artifact_dir) / "scratch" / ".hook_state.json"
        try:
            state: dict = {}
            if state_file.is_file():
                loaded = json.loads(state_file.read_text(encoding="utf-8"))
                if isinstance(loaded, dict):
                    state = loaded
            if state.get(conv_id) == digest:
                print("{}")
                return
            state_file.parent.mkdir(parents=True, exist_ok=True)
            state[conv_id] = digest
            state_file.write_text(json.dumps(state), encoding="utf-8")
        except Exception:
            pass

    print(json.dumps({"decision": "continue", "reason": " ".join(gaps)}))


if __name__ == "__main__":
    try:
        main()
    except Exception:
        print("{}")
    sys.exit(0)
