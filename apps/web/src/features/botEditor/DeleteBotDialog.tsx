import type { Bot } from "@open-bot/contracts";
import { useState } from "react";

import { ConfirmDialog } from "../../components/ui.tsx";
import { deleteBot, errorText } from "@open-bot/client/state/actions";

export function DeleteBotDialog({
  bot,
  onClose,
  onDeleted,
}: {
  bot: Bot;
  onClose: () => void;
  onDeleted?: () => void;
}) {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const remove = async () => {
    if (deleting) return;
    setDeleting(true);
    setError(null);
    try {
      await deleteBot(bot.id);
      onDeleted?.();
      onClose();
    } catch (e) {
      setError(errorText(e));
      setDeleting(false);
    }
  };
  return (
    <ConfirmDialog
      title="Delete this bot?"
      confirmLabel="Delete"
      busy={deleting}
      error={error}
      onConfirm={() => void remove()}
      onClose={onClose}
    >
      This removes {bot.name} and all of its chats from the gateway.
    </ConfirmDialog>
  );
}
