#!/bin/sh
# Installs Open Bot's gateway on this machine, or updates it:
#
#   curl -fsSL https://raw.githubusercontent.com/erik-bobinski/open-bot/main/install.sh | sh
#
# It gets the Stable version, builds it in ~/.local/share/open-bot, and runs its `setup`, which asks
# before each thing it changes. No root, and nothing is installed for the whole system. Your bots and
# chats are in ~/.open-bot, which it doesn't touch.
#
# To pass options to setup: … | sh -s -- --no-tailscale
# OPEN_BOT_DIR: another folder. OPEN_BOT_BRANCH: `main` for the newest. OPEN_BOT_REPO: a fork.
set -eu

say() { printf '%s\n' "$*"; }
fail() {
  printf '\n%s\n' "$1" >&2
  [ $# -lt 2 ] || printf '  %s\n' "$2" >&2
  exit 1
}

# Runs a step quietly; what it said is only shown when it goes wrong. It mustn't read stdin: that's this script.
step() {
  say "$1"
  shift
  log=$(mktemp)
  if ! "$@" >"$log" 2>&1 </dev/null; then
    tail -n 30 "$log" >&2
    fail "That didn't work. Everything it said is in $log"
  fi
  rm -f "$log"
}

main() {
  repo=${OPEN_BOT_REPO:-https://github.com/erik-bobinski/open-bot}
  branch=${OPEN_BOT_BRANCH:-stable}
  dir=${OPEN_BOT_DIR:-$HOME/.local/share/open-bot}
  service=$HOME/.config/systemd/user/open-bot-gateway.service

  [ "$(uname -s)" = Linux ] ||
    fail "The gateway runs on Linux." "On your other devices, open the link it gives you."
  [ "$(id -u)" != 0 ] ||
    fail "Run this as yourself, not as root." "Your bots work as the user who installs them."
  command -v git >/dev/null || fail "Open Bot needs git." "Install it, then run this again."
  command -v node >/dev/null && command -v npx >/dev/null ||
    fail "Open Bot needs Node with npm." "Get it from https://nodejs.org, then run this again."
  if [ -f "$service" ] && ! grep -qF "$dir/" "$service"; then
    fail "Open Bot already runs here, from another folder." "Update it there: see $service"
  fi

  if [ -d "$dir/.git" ]; then
    cd "$dir"
    [ -z "$(git status --porcelain)" ] ||
      fail "There are changes of yours in $dir." "Put them aside, then run this again."
    step "Getting the latest Open Bot…" git fetch origin "$branch"
    step "Updating…" git merge --ff-only FETCH_HEAD
  else
    [ ! -e "$dir" ] || fail "There's something else in $dir." "Set OPEN_BOT_DIR to use another folder."
    # All of the history: the version number counts it.
    step "Getting Open Bot…" git clone --branch "$branch" "$repo" "$dir"
    cd "$dir"
  fi

  # Which Node and pnpm it wants is up to that version.
  node -e '
    const numbers = (text) => text.match(/\d+/g).map(Number);
    const want = numbers(require("./package.json").engines.node);
    const have = numbers(process.versions.node);
    const at = want.findIndex((part, i) => part !== have[i]);
    process.exit(at < 0 || have[at] > want[at] ? 0 : 1);
  ' || fail "Open Bot needs Node $(node -p 'require("./package.json").engines.node'), and this is $(node -v)." \
    "Get a newer one from https://nodejs.org, then run this again."
  pnpm=$(node -p 'require("./package.json").packageManager')
  step "Getting what it's built with…" npx --yes "$pnpm" install --frozen-lockfile \
    --filter "@open-bot/gateway..." --filter "@open-bot/web..."
  step "Building it…" npx --yes "$pnpm" --filter @open-bot/web --filter @open-bot/gateway build

  # The questions are for whoever is at the terminal; stdin is this script.
  terminal=/dev/null
  if (: </dev/tty) 2>/dev/null; then terminal=/dev/tty; fi

  if [ -f "$service" ] && systemctl --user is-active --quiet open-bot-gateway; then
    say "Updated. It takes effect when the gateway restarts, which stops bots in the middle of something."
    printf 'Restart it now? [y/N] '
    read -r answer <"$terminal" || answer=
    case $answer in
      [Yy]*) systemctl --user restart open-bot-gateway && say "Restarted." ;;
      *) say "When it suits you: systemctl --user restart open-bot-gateway" ;;
    esac
    return
  fi
  node apps/gateway/dist/bin.mjs setup "$@" <"$terminal"
}

# On the last line, so a download that's cut short runs nothing.
main "$@"
