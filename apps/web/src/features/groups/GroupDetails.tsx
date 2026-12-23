import { type Bot, type Group, MAX_GROUP_BOTS } from "@open-bot/contracts";
import { PanelRight, Plus, Settings, Trash2, X } from "lucide-react";
import { useState } from "react";

import { BlobAvatar } from "../../components/BlobAvatar.tsx";
import { GroupAvatar, PHASE_BLOB } from "../../components/GroupAvatar.tsx";
import { Menu, type MenuAnchor } from "../../components/Menu.tsx";
import {
  Button,
  ConfirmDialog,
  cx,
  ICON,
  IconButton,
  PANE_CARD,
  SectionLabel,
  Tabs,
  Toggle,
} from "../../components/ui.tsx";
import { errorText, openBot } from "@open-bot/client/state/actions";
import { useActivity } from "@open-bot/client/state/activity";
import { toggleMuted, useMuted } from "@open-bot/client/state/attention";
import {
  deleteGroup,
  groupTitle,
  nameList,
  presenceText,
  updateGroup,
} from "@open-bot/client/state/groups";
import { toast } from "@open-bot/client/state/toast";
import {
  openGroupSettings,
  setCreateBotOpen,
  setDetailsOpen,
  setDetailsTab,
  useUi,
} from "../../state/ui.ts";
import { buttonsOnTop } from "../../platform.ts";
import { LibraryTab } from "../details/LibraryTab.tsx";

/** A group's details: who's in it, what it's for, its files. The gear opens its settings. */
export function GroupDetails({ group, visible }: { group: Group; visible: boolean }) {
  const title = useActivity((s) => groupTitle(group, s.bots));
  const tab = useUi((s) => s.detailsTab);
  return (
    <aside aria-label={`${title} details`} className="flex h-full min-h-0 flex-col bg-panel">
      <div className="app-drag flex h-[60px] shrink-0 items-center gap-1.5 pr-[calc(0.75rem+var(--beside))] pl-3 max-md:pl-lights">
        <IconButton label="Group settings" round onClick={() => openGroupSettings(group.id)}>
          <Settings className={ICON} />
        </IconButton>
        <div className="flex-1" />
        <IconButton label="Close details" round onClick={() => setDetailsOpen(false)}>
          {/* Not an ✕ right beside the window's own. */}
          {buttonsOnTop() ? <PanelRight className={ICON} /> : <X className={ICON} />}
        </IconButton>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="flex flex-col gap-6 px-4 pb-6">
          <div className="flex flex-col items-center gap-1 pt-1 text-center">
            <button
              type="button"
              title="Group settings"
              onClick={() => openGroupSettings(group.id)}
              className="avatar-host rounded-2xl"
            >
              <GroupAvatar group={group} size={64} />
            </button>
            <div className="mt-2 max-w-full truncate text-[18px] leading-[26px] font-medium">
              {title}
            </div>
            <div className="text-[14px] leading-[20px] text-ink-60">
              {group.memberIds.length === 1 ? "1 bot" : `${group.memberIds.length} bots`} and you
            </div>
            <Tabs
              size="sm"
              className="mt-3 rounded-full p-0.5"
              value={tab}
              onChange={setDetailsTab}
              options={[
                ["activity", "Members"],
                ["library", "Library"],
              ]}
            />
          </div>
          {tab === "library" ? (
            <LibraryTab id={group.id} name="this group" visible={visible} />
          ) : (
            <>
              {group.description ? (
                <section aria-label="What it's for">
                  <SectionLabel>What it's for</SectionLabel>
                  <p
                    className={cx(
                      PANE_CARD,
                      "px-3 py-2.5 text-[14px] leading-[20px] whitespace-pre-wrap",
                    )}
                  >
                    {group.description}
                  </p>
                </section>
              ) : null}
              <Members group={group} />
              <ChatOptions group={group} title={title} />
            </>
          )}
        </div>
      </div>
    </aside>
  );
}

function Members({ group }: { group: Group }) {
  const bots = useActivity((s) => s.bots);
  const [adding, setAdding] = useState<MenuAnchor | null>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<Bot | null>(null);
  const members = group.memberIds.flatMap((id) => bots[id] ?? []);
  const others = Object.values(bots)
    .filter((b) => !group.memberIds.includes(b.id))
    .sort((a, b) => a.name.localeCompare(b.name));
  const full = members.length >= MAX_GROUP_BOTS;

  const set = async (memberIds: ReadonlyArray<string>) => {
    setBusy(true);
    try {
      await updateGroup(group, { memberIds });
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(false);
      setRemoving(null);
    }
  };

  return (
    <section aria-label="Members">
      <SectionLabel>Members</SectionLabel>
      <div className={cx(PANE_CARD, "flex flex-col p-1")}>
        {members.map((bot) => {
          const turn = group.turns.find((t) => t.botId === bot.id);
          const about = bot.instructions.trim().split("\n")[0] ?? "";
          return (
            <div
              key={bot.id}
              className="group/member avatar-host relative flex min-h-11 items-center rounded-lg transition-colors focus-within:bg-hover hover:bg-hover"
            >
              <button
                type="button"
                onClick={() => void openBot(bot.id).catch((e: unknown) => toast(errorText(e)))}
                title={`Open ${bot.name}'s chat`}
                className="flex min-w-0 flex-1 items-center gap-2.5 px-2 py-1.5 text-left"
              >
                <BlobAvatar
                  avatar={bot.avatar}
                  size={28}
                  state={turn ? PHASE_BLOB[turn.phase] : "idle"}
                  seed={bot.id}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] leading-[20px]">{bot.name}</span>
                  <span className="block truncate text-[13px] leading-[18px] text-ink-40">
                    {turn
                      ? presenceText([turn], bots)
                          .replace(`${bot.name} is `, "")
                          .replace(`${bot.name} · `, "")
                          .replace(/^./, (c) => c.toUpperCase())
                      : about || "No instructions yet"}
                  </span>
                </span>
              </button>
              {members.length > 1 ? (
                <Button
                  size="sm"
                  variant="danger"
                  disabled={busy}
                  aria-label={`Remove ${bot.name}`}
                  onClick={() => setRemoving(bot)}
                  className="mr-1.5 opacity-0 group-focus-within/member:opacity-100 group-hover/member:opacity-100 max-md:opacity-100"
                >
                  Remove
                </Button>
              ) : null}
            </div>
          );
        })}
        {others.length > 0 && !full ? (
          <button
            type="button"
            disabled={busy}
            aria-haspopup="menu"
            onClick={(e) => {
              const box = e.currentTarget.getBoundingClientRect();
              setAdding({ x: box.left, y: box.bottom + 4 });
            }}
            className="flex min-h-11 items-center gap-2.5 rounded-lg px-2 text-left text-[14px] text-ink-60 transition-colors hover:bg-hover hover:text-ink disabled:opacity-40"
          >
            <span className="grid size-7 place-items-center rounded-full bg-field">
              <Plus className="size-3.5" />
            </span>
            Add members
          </button>
        ) : null}
      </div>
      {full ? (
        <p className="mt-2 px-3 text-[13px] leading-[18px] text-ink-40">
          A group chat can have up to {MAX_GROUP_BOTS} bots.
        </p>
      ) : others.length === 0 ? (
        <button
          type="button"
          onClick={() => setCreateBotOpen(true)}
          className="mt-2 px-3 text-left text-[13px] leading-[18px] text-ink-40 hover:text-ink-60"
        >
          Create more bots to add them here
        </button>
      ) : null}
      {adding ? (
        <Menu
          label="Add members"
          anchor={adding}
          onClose={() => setAdding(null)}
          items={others.map((bot) => ({
            label: bot.name,
            avatar: bot.avatar,
            onSelect: () => void set([...group.memberIds, bot.id]),
          }))}
        />
      ) : null}
      {removing ? (
        <ConfirmDialog
          title={`Remove ${removing.name}?`}
          confirmLabel="Remove"
          busy={busy}
          onConfirm={() => void set(group.memberIds.filter((id) => id !== removing.id))}
          onClose={() => setRemoving(null)}
        >
          It stops reading this chat and forgets where it was in it. Its messages stay, and you can
          add it back later.
        </ConfirmDialog>
      ) : null}
    </section>
  );
}

function ChatOptions({ group, title }: { group: Group; title: string }) {
  const muted = useMuted((s) => s.ids.includes(group.id));
  const [confirming, setConfirming] = useState(false);
  return (
    <section aria-label="This chat">
      <SectionLabel>This chat</SectionLabel>
      <div className={cx(PANE_CARD, "flex flex-col p-1")}>
        <div className="flex min-h-11 items-center gap-2.5 px-2">
          <span className="min-w-0 flex-1">
            <span className="block text-[14px] leading-[20px]">Mute</span>
            <span className="block text-[13px] leading-[18px] text-ink-40">
              On this device, only when a bot needs you
            </span>
          </span>
          <Toggle size="sm" label="Mute" checked={muted} onChange={() => toggleMuted(group.id)} />
        </div>
        <button
          type="button"
          onClick={() => setConfirming(true)}
          className="flex min-h-11 items-center gap-2.5 rounded-lg px-2 text-left text-[14px] text-red transition-colors hover:bg-hover"
        >
          <Trash2 className="size-3.5 [stroke-width:1.6]" />
          Delete group chat…
        </button>
      </div>
      {confirming ? (
        <DeleteGroupDialog group={group} title={title} onClose={() => setConfirming(false)} />
      ) : null}
    </section>
  );
}

export function DeleteGroupDialog({
  group,
  title,
  onClose,
}: {
  group: Group;
  title: string;
  onClose: () => void;
}) {
  const names = useActivity((s) =>
    nameList(group.memberIds.flatMap((id) => s.bots[id]?.name ?? [])),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <ConfirmDialog
      title={`Delete “${title}”?`}
      confirmLabel="Delete"
      busy={busy}
      error={error}
      onClose={onClose}
      onConfirm={() => {
        setBusy(true);
        deleteGroup(group.id).then(onClose, (e: unknown) => {
          setError(errorText(e));
          setBusy(false);
        });
      }}
    >
      Its messages and files are removed from the gateway. {names || "Its bots"}{" "}
      {group.memberIds.length === 1 ? "stays, with its" : "stay, with their"} own chat and memory.
    </ConfirmDialog>
  );
}
