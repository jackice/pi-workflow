#!/usr/bin/env bash
# H5/T73：真实 Pi TUI + workflow bundle；由 Ghostty 承载 tmux 会话，捕获 help/status/pause。
set -euo pipefail
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
ROOT="$(mktemp -d "${TMPDIR:-/tmp}/h5-workflow-ui-XXXXXX")"
WORK="$ROOT/work"; AGENT="$ROOT/agent"; SESSIONS="$ROOT/sessions"
mkdir -p "$WORK" "$AGENT" "$SESSIONS"
printf 'base\n' > "$WORK/README.md"
git -C "$WORK" init -q -b main
git -C "$WORK" config user.email h5@example.test
git -C "$WORK" config user.name h5
git -C "$WORK" add .
git -C "$WORK" commit -qm base
printf '{"faux-workflow":{"type":"api_key","key":"faux"}}\n' > "$AGENT/auth.json"
SESSION="h5-workflow-$$"
cleanup() { tmux kill-session -t "$SESSION" 2>/dev/null || true; }
trap cleanup EXIT

tmux new-session -d -s "$SESSION" -x 120 -y 32 -c "$WORK" \
  env PI_CODING_AGENT_DIR="$AGENT" PI_CODING_AGENT_SESSION_DIR="$SESSIONS" PI_OFFLINE=1 TERM=xterm-256color \
  pi --no-extensions -e "$REPO/probes/h5/workflow-faux-extension.mjs" -e "${PI_SUBAGENTS_EXTENSION:-$REPO/../pi-subagents/bundle/index.js}" -e "${PI_WORKFLOW_EXTENSION:-$REPO/bundle/index.js}" \
  --no-skills --no-prompt-templates --no-themes --no-context-files --no-mcp --no-mcp \
  --tui-mode regular --model faux-workflow/faux-1

send() { tmux send-keys -t "$SESSION" "$@" 2>/dev/null || true; }
capture() { tmux capture-pane -p -t "$SESSION" -S -300 > "$ROOT/$1" 2>/dev/null || true; }
wait_for() {
  for _ in $(seq 1 $(( $2 * 4 ))); do
    tmux capture-pane -p -t "$SESSION" 2>/dev/null | grep -q "$1" && return 0
    sleep 0.25
  done
  return 1
}

wait_for 'faux-1' 30 || true
sleep 0.5
capture boot.txt
send '/workflow help'; send Enter
wait_for 'usage: /workflow status' 15 || true
sleep 0.5
capture help.txt
send '/workflow start Ghostty tmux UX probe'; send Enter
wait_for 'coding/standard' 15 || true
sleep 0.5
capture status.txt
send '/workflow pause'; send Enter
sleep 0.5
capture paused.txt

GHOSTTY_APP="/Applications/Ghostty.app"
ghostty_attached=false
if [ -d "$GHOSTTY_APP" ] && command -v open >/dev/null 2>&1; then
  open -na "$GHOSTTY_APP" --args -e tmux attach -t "$SESSION" >/dev/null 2>&1 || true
  sleep 2
  if pgrep -f "Ghostty.app/Contents/MacOS/ghostty" >/dev/null 2>&1; then ghostty_attached=true; fi
fi

send '/quit'; send Enter
sleep 1

HELP_OK=false; STATUS_OK=false
grep -q 'usage: /workflow status' "$ROOT/help.txt" && HELP_OK=true
grep -q 'coding/standard' "$ROOT/status.txt" && STATUS_OK=true
cat > "$ROOT/result.json" <<JSON
{"root":"$ROOT","help":$HELP_OK,"status":$STATUS_OK,"ghosttyAttached":$ghostty_attached,"width":120,"height":32}
JSON
cat "$ROOT/result.json"
for f in boot help status paused; do
  echo "--- $f markers ---"
  grep -nE "workflow|usage|coding/standard|paused|blocked|ready|faux-1" "$ROOT/$f.txt" | tail -10 || true
done
[ "$HELP_OK" = true ] && [ "$STATUS_OK" = true ]
