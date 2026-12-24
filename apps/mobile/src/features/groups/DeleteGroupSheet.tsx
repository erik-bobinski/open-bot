import type { Group } from "@open-bot/contracts";
import { errorText } from "@open-bot/client/state/actions";
import { useActivity } from "@open-bot/client/state/activity";
import { deleteGroup, groupTitle, nameList } from "@open-bot/client/state/groups";
import { toast } from "@open-bot/client/state/toast";
import { useRef } from "react";

import { ConfirmSheet } from "../../components/ui.tsx";
import { leaveBot } from "../../navigation.ts";

/** Web's DeleteGroupDialog, for the roster's menu and the group's details. */
export function DeleteGroupSheet({
  group,
  visible,
  onClose,
}: {
  group: Group;
  visible: boolean;
  onClose: () => void;
}) {
  const title = useActivity((s) => groupTitle(group, s.bots));
  const names = useActivity((s) =>
    nameList(group.memberIds.flatMap((id) => s.bots[id]?.name ?? [])),
  );
  const confirmed = useRef(false);
  return (
    <ConfirmSheet
      visible={visible}
      title={`Delete “${title}”?`}
      confirmLabel="Delete"
      onCancel={onClose}
      onConfirm={() => {
        confirmed.current = true;
        onClose();
      }}
      // Deleting closes the group's screens, and iOS can't while this sheet is still up.
      onDismissed={() => {
        if (!confirmed.current) return;
        confirmed.current = false;
        leaveBot(group.id);
        deleteGroup(group.id).catch((e: unknown) => toast(errorText(e)));
      }}
    >
      {`Its messages and files are removed from the gateway. ${names || "Its bots"} ${
        group.memberIds.length === 1 ? "stays, with its" : "stay, with their"
      } own chat and memory.`}
    </ConfirmSheet>
  );
}
