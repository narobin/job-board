#!/bin/sh
set -u

if ! command -v jq >/dev/null 2>&1; then
  printf '{}\n'
  exit 0
fi

input=$(cat)
file_path=$(printf '%s' "$input" | jq -r '.toolCall.args.Path // empty' 2>/dev/null || true)
cwd=$(printf '%s' "$input" | jq -r '.cwd // empty' 2>/dev/null || true)

if [ -z "$file_path" ]; then
  printf '{}\n'
  exit 0
fi

case "$file_path" in
  *.ts|*.tsx) ;;
  *)
    printf '{}\n'
    exit 0
    ;;
esac

cwd=${cwd%/}
case "$file_path" in
  /*) target="$file_path" ;;
  *)
    if [ -n "$cwd" ]; then
      target="$cwd/$file_path"
    else
      target="$file_path"
    fi
    ;;
esac

if [ -n "$cwd" ]; then
  case "$target" in
    "$cwd"/*) ;;
    *)
      printf '{}\n'
      exit 0
      ;;
  esac
fi

case "$target" in
  */node_modules/*|*/.cloudflare/*|*/.devenv/*|*/dist/*|*/build/*|node_modules/*|.cloudflare/*|.devenv/*|dist/*|build/*)
    printf '{}\n'
    exit 0
    ;;
esac

if [ ! -f "$target" ]; then
  printf '{}\n'
  exit 0
fi

oxlint_bin="${cwd:+$cwd/}node_modules/.bin/oxlint"
if [ ! -x "$oxlint_bin" ]; then
  printf '{}\n'
  exit 0
fi

run_dir="${cwd:-.}"
if command -v node >/dev/null 2>&1; then
  lint_out=$(cd "$run_dir" && "$oxlint_bin" --quiet "$target" 2>&1)
  status=$?
else
  devenv_bin=""
  if command -v devenv >/dev/null 2>&1; then
    devenv_bin=$(command -v devenv)
  elif [ -x "/etc/profiles/per-user/noah/bin/devenv" ]; then
    devenv_bin="/etc/profiles/per-user/noah/bin/devenv"
  fi
  if [ -z "$devenv_bin" ]; then
    printf '{}\n'
    exit 0
  fi
  lint_out=$(cd "$run_dir" && "$devenv_bin" shell -- ./node_modules/.bin/oxlint --quiet "$target" 2>&1)
  status=$?
fi

if [ "$status" -eq 0 ]; then
  printf '{}\n'
  exit 0
fi

jq -n --arg path "$file_path" --arg out "$lint_out" \
  '{overwriteResult: ("Edit saved to " + $path + ", but oxlint reported errors (fix immediately):\n" + ($out | if length > 2000 then .[0:2000] + "\n...[truncated]" else . end))}'
exit 0
