import { currentRows, errorText, openRow } from "@open-bot/client/state/actions";
import { latestThreadOfBot, useActivity } from "@open-bot/client/state/activity";
import { useGroups } from "@open-bot/client/state/groups";
import { toast } from "@open-bot/client/state/toast";
import { useEffect } from "react";

import { useShown } from "../../navigation.ts";
import { ChatScreen } from "../chat/ChatScreen.tsx";
import { Drawer } from "./Drawer.tsx";
import { HomeScreen } from "./HomeScreen.tsx";

/**
 * What's under everything: the chat you were last in, with the chat list as a drawer beside it. Before
 * there's a bot, just the list, which says how to make one.
 */
export function MainScreen() {
  const shown = useShown((s) => s.threadId);
  const ready = useActivity((s) => s.ready);
  const bots = useActivity((s) => Object.keys(s.bots).length);
  const groups = useGroups((s) => Object.keys(s.groups).length);
  const settled = useGroups((s) => s.settled);
  const there = useActivity((s) => shown !== null && s.threads[shown] !== undefined);
  const group = useGroups((s) => shown !== null && s.groups[shown] !== undefined);

  // Nothing to go back to, or it's gone (deleted, or this is another gateway): the first in the list.
  const lost = ready && settled && !there && !group;
  useEffect(() => {
    if (!lost) return;
    const { threads } = useActivity.getState();
    const rows = currentRows();
    const first = rows.find((row) => row.group ?? latestThreadOfBot(threads, row.id)) ?? rows[0];
    if (!first) return;
    const open = () => void openRow(first).catch((e: unknown) => toast(errorText(e)));
    if (first.group || latestThreadOfBot(threads, first.id)) return open();
    // A bot without a chat gets a new one. But one that's being deleted loses its chat a moment before
    // it goes itself.
    const timer = setTimeout(open, 1000);
    return () => clearTimeout(timer);
  }, [bots, lost, shown]);

  if (ready && bots + groups === 0) return <HomeScreen />;
  return (
    <Drawer list={<HomeScreen />}>
      {shown ? <ChatScreen key={shown} threadId={shown} /> : null}
    </Drawer>
  );
}
