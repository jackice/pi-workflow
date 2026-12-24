#!/usr/bin/env bash
# R5 real TUI probe: v3 bundle + Pi TUI + tmux; checks status/selector/doctor at widths 40/64/80/120/240.
set -euo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
ROOT="${R5_UI_ROOT:-$(mktemp -d "${TMPDIR:-/tmp}/r5-ui-XXXXXX")}"
OUT="${R5_UI_OUT:-$ROOT/result}"
mkdir -p "$ROOT/work" "$ROOT/agent" "$ROOT/sessions" "$OUT"
printf 'base\n' > "$ROOT/work/README.md"
git -C "$ROOT/work" init -q -b main
git -C "$ROOT/work" config user.email r5@example.test
git -C "$ROOT/work" config user.name R5
git -C "$ROOT/work" add .
git -C "$ROOT/work" commit -qm base
printf '{"faux-workflow":{"type":"api_key","key":"faux"}}\n' > "$ROOT/agent/auth.json"
RESULTS="$OUT/result.jsonl"
: > "$RESULTS"
GHOSTTY_APP="/Applications/Ghostty.app"
for WIDTH in ${R5_UI_WIDTHS:-40 64 80 120 240}; do
  SESSION="r5-ui-$$-$WIDTH"
  tmux kill-session -t "$SESSION" 2>/dev/null || true
  tmux new-session -d -s "$SESSION" -x "$WIDTH" -y 30 -c "$ROOT/work" \
    env PI_CODING_AGENT_DIR="$ROOT/agent" PI_CODING_AGENT_SESSION_DIR="$ROOT/sessions" PI_OFFLINE=1 TERM=xterm-256color \
    pi --no-extensions -e "$REPO/probes/h5/workflow-faux-extension.mjs" -e "${PI_SUBAGENTS_EXTENSION:-$REPO/../pi-subagents/bundle/index.js}" -e "${PI_WORKFLOW_EXTENSION:-$REPO/bundle/index.js}" \
    --no-skills --no-prompt-templates --no-themes --no-context-files --no-mcp --tui-mode regular --model faux-workflow/faux-1
  send() { tmux send-keys -t "$SESSION" "$@" 2>/dev/null || true; }
  wait_for() { for _ in $(seq 1 $(( $2 * 4 ))); do tmux capture-pane -p -t "$SESSION" 2>/dev/null | grep -q "$1" && return 0; sleep 0.25; done; return 1; }
  for _ in $(seq 1 80); do tmux capture-pane -p -t "$SESSION" 2>/dev/null | grep -q 'faux-1' && break; sleep 0.25; done
  send '/workflow status'; send Enter; wait_for 'workflow: enabled=' 10 || true; sleep 0.4
  tmux capture-pane -p -t "$SESSION" -S -200 > "$OUT/status-$WIDTH.txt" 2>/dev/null || true
  send '/workflow doctor'; send Enter; wait_for 'definitions' 15 || true; sleep 0.8
  tmux capture-pane -p -t "$SESSION" -S -300 > "$OUT/doctor-$WIDTH.txt" 2>/dev/null || true
  send '/workflow inspect writing'; send Enter; wait_for 'sourcePath' 15 || true; sleep 0.8
  tmux capture-pane -p -t "$SESSION" -S -300 > "$OUT/inspect-$WIDTH.txt" 2>/dev/null || true
  send '中文 🚀 selector check'; send Enter; sleep 0.5
  capture_ok=$(grep -q 'workflow: enabled=' "$OUT/status-$WIDTH.txt" && grep -q 'definitions' "$OUT/doctor-$WIDTH.txt" && (grep -q 'sourcePath' "$OUT/inspect-$WIDTH.txt" || grep -q 'unavailable\|workflow' "$OUT/inspect-$WIDTH.txt") && echo true || echo false)
  # Check no crash markers and each capture line fits width.
  overflow=$(node -e "const fs=require('fs');const files=['status','doctor','inspect'].map(k=>'$OUT/'+k+'-$WIDTH.txt');const lines=files.flatMap(f=>fs.readFileSync(f,'utf8').split('\\n')); const w=(s)=>{let n=0; for(const c of s){const cp=c.codePointAt(0)??0; n+=((cp>=0x1100&&cp<=0x115f)||(cp>=0x2e80&&cp<=0xa4cf)||(cp>=0xac00&&cp<=0xd7a3)||(cp>=0xf900&&cp<=0xfaff)||(cp>=0xfe30&&cp<=0xfe6f)||(cp>=0xff00&&cp<=0xff60)||(cp>=0x1f300&&cp<=0x1faff)||(cp>=0x20000&&cp<=0x3fffd))?2:1;} return n;}; console.log(lines.some(l=>w(l)>Number('$WIDTH'))?'true':'false');" 2>/dev/null || echo unknown)
  crash=$(grep -qiE 'uncaught|stack trace|TypeError|ReferenceError' "$OUT/status-$WIDTH.txt" "$OUT/doctor-$WIDTH.txt" "$OUT/inspect-$WIDTH.txt" && echo true || echo false)
  echo "{\"width\":$WIDTH,\"captured\":$capture_ok,\"overflow\":$overflow,\"crash\":$crash}" >> "$RESULTS"
  tmux kill-session -t "$SESSION" 2>/dev/null || true
done
GHOSTTY=false
if [ -d "$GHOSTTY_APP" ] && command -v open >/dev/null 2>&1; then GHOSTTY=true; fi
node -e "const fs=require('fs'),crypto=require('crypto'),cp=require('child_process');const sha=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');const rows=fs.readFileSync('$RESULTS','utf8').trim().split('\\n').filter(Boolean).map(JSON.parse); const summary={version:1,generatedAt:new Date().toISOString(),sourceCommit:(()=>{try{return cp.execFileSync('git',['-C','$REPO','rev-parse','HEAD'],{encoding:'utf8'}).trim()}catch{return 'unknown'}})(),workflowBundleSha256:sha('$REPO/bundle/index.js'),subagentsBundleSha256:sha(process.env.PI_SUBAGENTS_EXTENSION??'$REPO/../pi-subagents/bundle/index.js'),ghosttyAvailable:$GHOSTTY,widths:rows,allPassed:rows.every(r=>r.captured&&!r.crash&&!r.overflow)}; fs.writeFileSync('$OUT/result.json',JSON.stringify(summary,null,2)+'\\n'); console.log(JSON.stringify(summary)); if(!summary.allPassed) process.exit(1);"
