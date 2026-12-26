#!/usr/bin/env python3
from __future__ import annotations

import json
import os
import re
import shlex
import sys

ALLOW = '{"decision":"allow"}'
APP_CONFIG_IMPORT_RE = re.compile(r"from\s+['\"][^'\"]*app\.config")
GIT_VALUE_FLAGS = {
    "-C",
    "-c",
    "--git-dir",
    "--work-tree",
    "--namespace",
    "--super-prefix",
    "--exec-path",
    "--config-env",
}
SAFE_RM_TARGETS = {"node_modules", ".cloudflare", "dist", "build"}
DANGEROUS_RM_EXACT = {
    "/",
    "/*",
    "~",
    "~/",
    "~/*",
    "$HOME",
    "$HOME/",
    "$HOME/*",
    ".",
    "./",
    "./*",
    "..",
    "../",
    "../*",
}


def emit(decision: str, reason: str = "") -> None:
    if reason:
        print(json.dumps({"decision": decision, "reason": reason}))
    else:
        print(json.dumps({"decision": decision}))


def check_file_tool(args: dict) -> tuple[str, str] | None:
    path_val = args.get("Path")
    if not isinstance(path_val, str) or not path_val.strip():
        return None

    norm = os.path.normpath(path_val.strip().replace("\\", "/"))
    base = os.path.basename(norm)

    if base in ("wrangler.toml", "wrangler.json", "wrangler.jsonc"):
        return ("deny", "This repo uses cf CLI + cloudflare.config.ts, not wrangler config files.")

    if base == ".dev.vars":
        return ("deny", "Do not edit .dev.vars directly; secrets stay user-managed. Update .dev.vars.example instead.")

    if norm == "cloudflare.config.ts" or norm.endswith("/cloudflare.config.ts"):
        texts: list[str] = []
        for key in ("Content", "Replacement"):
            val = args.get(key)
            if isinstance(val, str):
                texts.append(val)
        edits = args.get("Edits")
        if isinstance(edits, list):
            for item in edits:
                if isinstance(item, dict) and isinstance(item.get("Replacement"), str):
                    texts.append(item["Replacement"])
        for text in texts:
            if APP_CONFIG_IMPORT_RE.search(text):
                return (
                    "deny",
                    "Do not import src/config/app.config.ts from cloudflare.config.ts (causes Vite SSR module-graph errors during cf dev).",
                )
    return None


def _split_shell_segments(cmd: str) -> list[str]:
    segments: list[str] = []
    buf: list[str] = []
    quote: str | None = None
    i = 0
    n = len(cmd)
    while i < n:
        ch = cmd[i]
        if quote:
            buf.append(ch)
            if ch == "\\" and quote == '"' and i + 1 < n:
                i += 1
                buf.append(cmd[i])
            elif ch == quote:
                quote = None
            i += 1
            continue

        if ch in ("'", '"'):
            quote = ch
            buf.append(ch)
            i += 1
        elif ch == "\\" and i + 1 < n:
            buf.append(ch)
            buf.append(cmd[i + 1])
            i += 2
        elif ch in (";", "\n", "|", "&"):
            segments.append("".join(buf))
            buf.clear()
            if i + 1 < n and cmd[i : i + 2] in ("||", "&&"):
                i += 2
            else:
                i += 1
        else:
            buf.append(ch)
            i += 1
    if buf:
        segments.append("".join(buf))
    return [s.strip() for s in segments if s.strip()]


def _tokenize(segment: str) -> list[str]:
    try:
        tokens = shlex.split(segment)
    except ValueError:
        tokens = segment.split()

    # Strip leading env assignments and devenv/env wrappers so rules catch `devenv shell -- ...`
    while tokens:
        if "=" in tokens[0] and not tokens[0].startswith("-"):
            tokens = tokens[1:]
        elif tokens[0] in ("command", "nohup", "env"):
            tokens = tokens[1:]
        elif len(tokens) >= 2 and os.path.basename(tokens[0]) == "devenv" and tokens[1] == "shell":
            tokens = tokens[3:] if len(tokens) >= 3 and tokens[2] == "--" else tokens[2:]
        else:
            break
    return tokens


def _is_short_flag(tok: str, char: str) -> bool:
    return tok.startswith("-") and not tok.startswith("--") and char in tok[1:]


def _check_git(tokens: list[str]) -> tuple[str, str] | None:
    i = 1
    while i < len(tokens):
        tok = tokens[i]
        if tok in GIT_VALUE_FLAGS:
            i += 2
            continue
        if tok.startswith("-"):
            i += 1
            continue
        subcmd = tok
        rest = tokens[i + 1 :]
        break
    else:
        return None

    if subcmd == "push":
        has_force = any(t == "--force" or _is_short_flag(t, "f") for t in rest)
        if has_force:
            for t in rest:
                if t.startswith("-"):
                    continue
                target = t.split(":")[-1]
                if target in ("main", "master", "refs/heads/main", "refs/heads/master"):
                    return ("deny", f"Blocked force-push targeting {target}.")

    elif subcmd == "reset":
        if "--hard" in rest:
            return ("deny", "Blocked destructive `git reset --hard`.")

    elif subcmd == "add":
        after_dd = False
        for t in rest:
            if not after_dd and t == "--":
                after_dd = True
                continue
            if not after_dd and t.startswith("-"):
                continue
            norm = os.path.normpath(t.replace("\\", "/"))
            parts = [p for p in norm.split("/") if p]
            if any(p in (".dev.vars", ".cloudflare", ".devenv") for p in parts):
                return ("deny", f"Do not stage sensitive/generated path `{t}` with git add.")

    return None


def _is_safe_rm_target(arg: str) -> bool:
    cleaned = arg.strip().rstrip("/")
    if cleaned.startswith("./"):
        cleaned = cleaned[2:]
    if cleaned in SAFE_RM_TARGETS or any(cleaned.startswith(s + "/") for s in SAFE_RM_TARGETS):
        return True
    if arg.strip() == "/tmp" or arg.strip().startswith("/tmp/"):
        return True
    return False


def _is_dangerous_rm_target(arg: str) -> bool:
    s = arg.strip()
    if _is_safe_rm_target(s):
        return False
    if s in DANGEROUS_RM_EXACT:
        return True
    norm = s.rstrip("/")
    if norm in ("", "~", ".", "..", "$HOME"):
        return True
    return False


def _check_rm(tokens: list[str]) -> tuple[str, str] | None:
    has_r = False
    has_f = False
    targets: list[str] = []
    after_dd = False
    for t in tokens[1:]:
        if not after_dd and t == "--":
            after_dd = True
            continue
        if not after_dd and t.startswith("-"):
            if t == "--recursive" or _is_short_flag(t, "r") or _is_short_flag(t, "R"):
                has_r = True
            if t == "--force" or _is_short_flag(t, "f"):
                has_f = True
            continue
        targets.append(t)

    if has_r and has_f:
        for target in targets:
            if _is_dangerous_rm_target(target):
                return ("deny", f"Blocked dangerous `rm -rf` target `{target}`.")
    return None


def check_run_command(args: dict) -> tuple[str, str] | None:
    cmd = args.get("CommandLine")
    if not isinstance(cmd, str) or not cmd.strip():
        return None

    ask_match: tuple[str, str] | None = None
    for seg in _split_shell_segments(cmd):
        tokens = _tokenize(seg)
        if not tokens:
            continue
        exe = os.path.basename(tokens[0])

        if exe == "git":
            res = _check_git(tokens)
            if res:
                return res
        elif exe == "rm":
            res = _check_rm(tokens)
            if res:
                return res
        elif exe == "cf":
            if len(tokens) >= 2 and tokens[1] == "deploy":
                ask_match = ("force_ask", "Confirm before running `cf deploy`.")
            elif tokens[1:4] == ["d1", "migrations", "apply"] and "--remote" in tokens[4:]:
                ask_match = ("force_ask", "Confirm before applying remote D1 migrations.")
        elif exe == "npm":
            if len(tokens) >= 3 and tokens[1] == "run" and tokens[2] == "deploy":
                ask_match = ("force_ask", "Confirm before running `npm run deploy`.")

    return ask_match


def main() -> None:
    raw = sys.stdin.read()
    payload = json.loads(raw) if raw.strip() else {}
    if not isinstance(payload, dict):
        print(ALLOW)
        return

    tool_call = payload.get("toolCall")
    if not isinstance(tool_call, dict):
        print(ALLOW)
        return

    name = tool_call.get("name")
    args = tool_call.get("args")
    if not isinstance(args, dict):
        print(ALLOW)
        return

    res: tuple[str, str] | None = None
    if name in ("edit_file", "write_file"):
        res = check_file_tool(args)
    elif name == "run_command":
        res = check_run_command(args)

    if res:
        emit(res[0], res[1])
    else:
        print(ALLOW)


if __name__ == "__main__":
    try:
        main()
    except Exception:
        print(ALLOW)
    sys.exit(0)
