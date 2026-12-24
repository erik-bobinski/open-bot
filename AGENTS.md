# Open Bot

A free, self-hosted home for AI bots: a gateway (`apps/gateway`) runs Codex, Claude Code and Antigravity
on someone's own server, and they chat with them from the web, desktop and phone apps. How it fits
together: [docs/architecture.md](docs/architecture.md). Building, checks and releases:
[docs/development.md](docs/development.md).

For whoever changes this code, person or agent. Agents: what the person you work for asks goes first.

## Before you push

```sh
git commit …          # what's checked has to be exactly what's pushed
pnpm run ready        # about a minute and a half; only what your change needs
```

`git push` refuses a commit that hasn't passed it, and nothing gets into `main` without a pull request
that passed the same on GitHub. Don't go around either (`--no-verify`, a skipped or loosened check):
if a check is wrong, fix the check, and say so.

- **See it work.** Passing tests isn't trying it. Use the change the way someone would, in the real app
  (`pnpm run verify` shows how to start one with sample chats), and look at the screenshots in
  `verify-output/`.
- **A bug gets a check that fails without the fix.** Try that: take the fix out, see it fail, put it back.
- **A flaky check is a bug**, in the check or the app. Find out which; don't run it again until it passes.
- **Say what you couldn't check.** A real phone, another system, a login you don't have.

## What breaks easily

- **Apps are older than the gateway.** Phones and Macs update late. New fields are optional, new thread
  events go in `LATER_EVENTS`, database changes only add. `pnpm run verify:older` checks it
  (docs/development.md, "Apps that are behind").
- **Every app, not the one you tried.** Web and desktop share `apps/web`; the phone has its own screens in
  `apps/mobile`. What isn't drawing goes in `packages/client`, once. Something people see changes in both.
- **Someone's real gateway may be running here.** `~/.open-bot` is their data: read it at most. Start
  your own with `--data-dir` and another port. Stop only processes you started, by their id.
- **This repository is public, and so is every push.** No names, hosts, addresses, tokens or real chats,
  in code, tests, screenshots or commit messages.
- **Stable is the owner's call.** Never run `release:stable` unless they asked for it.

## Pull requests

Someone should understand it in a few minutes. `scripts/pr-shape.mjs` checks the shape on GitHub.

- **One problem each.** A second fix, a cleanup or a rename is another pull request. At most 500 changed
  lines, not counting tests and docs; if it really can't be split, say why.
- **Title:** `fix(phone): the composer no longer covers the last message`. What someone will notice, not
  what you did to the code.
- **Body:** the problem, the change, how it was checked, each a few lines. What you saw, not "tests pass".
  A screenshot when something on screen changed.
- **Merging** squashes it: the title and body become the commit.

## Taste

Small and plain. Fix the cause, in one place. Delete what's no longer used. Comments say why, not what.
Words people read are short and don't blame them.
