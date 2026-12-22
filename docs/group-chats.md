# Group chats

Several bots and you in one chat. Up to six bots; each is the same bot as in
its own chat (instructions, memory, tools, permissions), with a separate conversation for the group.

## How it behaves

- **Every bot reads each message**, in a turn of its own, and answers or stays quiet. While it
  reads, the chat says "Alice is reading…", then "typing", or what it's working on.
- **`@Name` asks just that bot.** `@everyone` (or no mention) is for all of them. The ones that
  weren't asked don't take a turn; they catch up at their next one. That saves
  usage, and nobody answers out of turn.
- **Bots hand over the same way**: a bot that writes `@Bob` gives Bob a turn.
- **They can't talk forever.** What a bot answers to the whole group is read by the others once,
  together, when nobody's talking anymore. What they say about that only wakes someone who's
  mentioned. After 24 bot messages in a row the group waits for you.
- **Your messages mid-turn** join the bots' running turns or wait for the next one, following
  Settings → Chat. **Stop** ends every turn.
- Approval and secret cards show in the group, under the bot that asked.
- Ask a bot to "make a group chat with Bob about dinner" and it does, with an opening message if you
  want one. It can also add or remove bots, rename the group, and post news into it from its own
  chat or a cron (`group_chat_create`, `_list`, `_update`, `_post`).
- Mentioning a bot that isn't in the group offers to add it first ("Add and send").

This uses more of your subscriptions than a bot's own chat: three bots reading one open question,
and then each other's answers, is about six turns.

## How it works

- `group_chats`, `group_members` and `group_events` (`apps/gateway/src/groups/groupDb.ts`). A group
  has its own event log, and its id works wherever a thread id does (`threads.send`, `.subscribe`,
  `.history`, `.interrupt`, approvals, attachments). An event's `botId` says which bot it's from.
- Each member has a **seat**: an ordinary thread of that bot (`threads.group_id`) with its own
  provider session, hidden from the roster. A turn there gets everything new in the group since
  the seat's last one (`seen_seq`), under each author's name. Other bots' lines are quoted with
  `>`, so no bot can pass its words off as the user's.
- When the turn ends, its steps and final reply are posted to the group together. The reply
  `NO_REPLY` means it had nothing to add, and leaves no trace.
- The rules (who reads what, what a bot is told, what counts as silence) are in
  `groups/groupTalk.ts`, without state. `groups/rooms.ts` runs them.
- Groups have a feed of their own (`groups.subscribe`) instead of new events in
  `activity.subscribe`: apps from before group chats couldn't decode those and would lose their
  whole roster.
- A seat's agent process stops after 10 idle minutes; its session resumes with the next turn.

`node apps/gateway/scripts/smoke-group.ts <url> <token> [codex|claude|mix]` runs a real group with two
throwaway bots and prints who read, spoke and stayed quiet.
