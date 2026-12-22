import { useState } from "react";

import { ConfirmDialog } from "../../components/ui.tsx";
import { deleteThread, errorText } from "@open-bot/client/state/actions";

export function DeleteThreadDialog({
  threadId,
  botName,
  onClose,
}: {
  threadId: string;
  botName: string;
  onClose: () => void;
}) {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const remove = async () => {
    setDeleting(true);
    setError(null);
    try {
      await deleteThread(threadId);
      onClose();
    } catch (e) {
      setError(errorText(e));
      setDeleting(false);
    }
  };
  return (
    <ConfirmDialog
      title="Delete this chat?"
      confirmLabel="Delete"
      busy={deleting}
      error={error}
      onConfirm={() => void remove()}
      onClose={onClose}
    >
      Its messages are removed from the gateway. {botName} and its other chats stay.
    </ConfirmDialog>
  );
}
