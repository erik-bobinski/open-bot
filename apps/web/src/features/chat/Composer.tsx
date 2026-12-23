import {
  type AttachmentUpload,
  type Bot,
  type Group,
  MAX_GROUP_BOTS,
  mentionsIn,
} from "@open-bot/contracts";
import { ArrowUp, FileText, Plus, Square, X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type Ref,
} from "react";

import { ConfirmDialog, cx, Dialog, isMac } from "../../components/ui.tsx";
import { call } from "@open-bot/client/rpc/gateway";
import { useIsConnected } from "@open-bot/client/rpc/hooks";
import { errorText } from "@open-bot/client/state/actions";
import { setDraft, useDrafts } from "@open-bot/client/state/drafts";
import { nameList, updateGroup } from "@open-bot/client/state/groups";
import {
  fileFromStash,
  fitAttachments,
  readAsDataUrl,
  stashFor,
  takeFrom,
  useBotStash,
  type StashEntry,
} from "@open-bot/client/state/stash";
import { useUi } from "../../state/ui.ts";
import { StashBadge, StashDrawer } from "./StashDrawer.tsx";
import { CiteButton, PendingCitations } from "./Citations.tsx";
import { MentionMenu, useMentionMenu } from "./MentionMenu.tsx";
import {
  citationsToSend,
  clearCitations,
  useCitations,
  type PendingCitation,
} from "@open-bot/client/state/citations";

const EMPTY_CITATIONS: ReadonlyArray<PendingCitation> = [];
import { sendMessage, useArrived, useSending } from "@open-bot/client/state/sending";
import {
  encodeBase64,
  fileSize,
  pastedFiles,
  validateAttachments,
} from "@open-bot/client/lib/attachments";

const actionClass =
  "inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-primary-fg hover:bg-primary-hover disabled:opacity-40";

export function focusComposer() {
  document.querySelector<HTMLElement>("[data-composer]")?.focus({ preventScroll: true });
}

export interface ComposerHandle {
  attach: (files: File[]) => void;
}

export function Composer({
  threadId,
  botId,
  running,
  botName,
  mentions,
  ref,
}: {
  threadId: string;
  /** Whose stashed prompts these are: the bot, or the group. */
  botId: string;
  running: boolean;
  botName: string;
  /** Group chats: who @ can bring in. */
  mentions?:
    | {
        readonly group: Group;
        readonly members: ReadonlyArray<Bot>;
        readonly others: ReadonlyArray<Bot>;
      }
    | undefined;
  ref: Ref<ComposerHandle>;
}) {
  const connected = useIsConnected();
  const text = useDrafts((s) => s[threadId] ?? "");
  const [files, setFiles] = useState<File[]>([]);
  const sending = useSending((s) => s.has(threadId));
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [multiline, setMultiline] = useState(false);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const stopGuard = useRef(0);
  const stashed = useBotStash(botId);
  const [stashOpen, setStashOpen] = useState(false);
  const [stashPulse, setStashPulse] = useState(0);
  const citations = useCitations((s) => s[threadId] ?? EMPTY_CITATIONS);
  const [focusCitation, setFocusCitation] = useState<string | null>(null);
  const citationFocused = useCallback(() => setFocusCitation(null), []);

  useEffect(() => {
    if (window.matchMedia("(pointer: fine)").matches) focusComposer();
  }, []);
  // Reply on a message: on to writing it.
  const replying = citations.find((c) => c.whole)?.id;
  useEffect(() => {
    if (replying) textarea.current?.focus();
  }, [replying]);

  const add = (incoming: File[]) => {
    if (useSending.getState().has(threadId)) return;
    const { accepted, error: validationError } = validateAttachments(files.length, incoming);
    setFiles([...files, ...accepted]);
    setError(validationError);
  };

  useImperativeHandle(ref, () => ({ attach: add }));
  if (!running && stopping) setStopping(false);

  useLayoutEffect(() => {
    const el = textarea.current;
    if (!el) return;
    const resize = () => {
      const before = el.offsetHeight;
      el.style.height = "0px";
      const height = Math.min(el.scrollHeight, 220);
      el.style.height = `${height}px`;
      if (height !== before) setMultiline(height > 28);
    };
    resize();
    const observer = new ResizeObserver(resize);
    if (el.parentElement) observer.observe(el.parentElement);
    return () => observer.disconnect();
  }, [text]);

  const menu = useMentionMenu(textarea, text, mentions, (value) => setDraft(threadId, value));
  // Mentioned bots that aren't in the group.
  const [inviting, setInviting] = useState<ReadonlyArray<Bot> | null>(null);
  const [adding, setAdding] = useState(false);
  const outsiders = (value: string) => {
    if (!mentions?.others.length) return [];
    const { ids } = mentionsIn(value, [...mentions.members, ...mentions.others]);
    return mentions.others.filter((b) => ids.includes(b.id));
  };
  const addAndSend = async () => {
    if (!mentions || !inviting) return;
    setAdding(true);
    try {
      await updateGroup(mentions.group, {
        memberIds: [...mentions.group.memberIds, ...inviting.map((b) => b.id)],
      });
      setInviting(null);
      await send(true);
    } catch (e) {
      setInviting(null);
      setError(errorText(e));
    } finally {
      setAdding(false);
    }
  };

  // What's about to be sent. The files only by themselves: an empty list is a new one every time.
  const box = [text.trim(), citations, ...files];
  const empty = () => {
    setDraft(threadId, "");
    setFiles([]);
    clearCitations(threadId);
  };
  useArrived(threadId, box, () => {
    empty();
    setError(null);
  });

  const send = async (invited = false) => {
    const value = text.trim();
    const cited = useCitations.getState()[threadId] ?? [];
    const missing = invited ? [] : outsiders(value);
    if (missing.length && mentions) {
      if (mentions.group.memberIds.length + missing.length > MAX_GROUP_BOTS)
        setError(
          `A group chat can have up to ${MAX_GROUP_BOTS} bots, so ${nameList(missing.map((b) => b.name))} can't join.`,
        );
      else setInviting(missing);
      return;
    }
    if (
      (!value && !files.length && !cited.length) ||
      useSending.getState().has(threadId) ||
      !connected
    )
      return;
    useSending.setState(new Set([...useSending.getState(), threadId]), true);
    setError(null);
    try {
      // Encode in sequence so only one raw file buffer needs to be held at a time.
      const attachments: AttachmentUpload[] = [];
      for (const file of files) {
        attachments.push({
          name: file.name,
          mimeType: file.type || "application/octet-stream",
          data: encodeBase64(new Uint8Array(await file.arrayBuffer())),
        });
      }
      stopGuard.current = performance.now() + 400;
      await sendMessage(threadId, box, {
        text: value,
        ...(attachments.length ? { attachments } : {}),
        ...(cited.length ? { citations: citationsToSend(cited) } : {}),
      });
      stopGuard.current = performance.now() + 400;
      empty();
    } catch (e) {
      setError(errorText(e));
    } finally {
      const next = new Set(useSending.getState());
      next.delete(threadId);
      useSending.setState(next, true);
    }
  };

  const stop = async (pointer: boolean) => {
    if (pointer && !canSend && performance.now() < stopGuard.current) return;
    setStopping(true);
    try {
      await call((c) => c["threads.interrupt"]({ threadId }));
    } catch (e) {
      setError(errorText(e));
      setStopping(false);
    }
  };

  // ── prompt stash (⌘S / Ctrl+S), per bot ──
  const stash = async () => {
    const value = text;
    if (useSending.getState().has(threadId)) return;
    // Empty composer: ⌘S pulls the most recent stash back out instead (T3 Code behaviour).
    if (!value.trim() && !files.length) {
      const latest = stashed[0];
      if (latest) await restore(latest);
      return;
    }
    try {
      const encoded = await Promise.all(
        files.map(async (f) => ({
          name: f.name,
          mimeType: f.type || "application/octet-stream",
          dataUrl: await readAsDataUrl(f),
        })),
      );
      const { kept, droppedNames } = fitAttachments(encoded);
      const ok = stashFor(botId, {
        text: value,
        files: kept,
        droppedNames,
      });
      if (!ok) {
        setError("Couldn't stash: this device's storage is full. Remove some stashed prompts.");
        return;
      }
      setDraft(threadId, "");
      setFiles([]);
      setError(
        droppedNames.length ? `Stashed without ${droppedNames.join(", ")} (too large).` : null,
      );
      setStashPulse((n) => n + 1);
      focusComposer();
    } catch (e) {
      setError(errorText(e));
    }
  };

  const restore = async (entry: StashEntry) => {
    // Decode the files before taking the entry out, so a failure leaves the stash intact.
    let restored: File[];
    try {
      restored = await Promise.all(entry.files.map(fileFromStash));
    } catch {
      setError("This stashed prompt's attachments couldn't be restored; it's still in the stash.");
      return;
    }
    const taken = takeFrom(botId, entry.id);
    if (!taken) return;
    setStashOpen(false);
    const current = useDrafts.getState()[threadId] ?? "";
    setDraft(
      threadId,
      current.trim() && taken.text.trim()
        ? `${current.replace(/\s+$/, "")}\n\n${taken.text}`
        : current || taken.text,
    );
    if (restored.length) add(restored);
    if (taken.droppedNames.length)
      setError(`Not restored (too large to stash): ${taken.droppedNames.join(", ")}`);
    requestAnimationFrame(focusComposer);
  };

  const stashRef = useRef(stash);
  useEffect(() => {
    stashRef.current = stash;
  });
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      const mod = isMac() ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      if (!mod || e.shiftKey || e.altKey || e.key.toLowerCase() !== "s") return;
      // Not while a dialog or the computer view owns the keyboard.
      if (useUi.getState().computerOpen || document.querySelector('[aria-modal="true"]')) return;
      e.preventDefault();
      void stashRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  if (stashOpen && stashed.length === 0) setStashOpen(false);

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (menu.onKeyDown(e)) return;
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  };

  const canSend = Boolean(text.trim() || files.length || citations.length);
  return (
    <div className="shrink-0 px-4 pb-4 max-sm:px-3 max-sm:pb-[max(12px,env(safe-area-inset-bottom))]">
      {error ? (
        <div
          role="status"
          className="mx-auto mb-2 max-w-[760px] px-3 text-[14px] text-ink-60 break-words"
        >
          {error}
        </div>
      ) : null}
      <div className="mx-auto max-w-[760px]">
        {stashOpen && stashed.length ? (
          <StashDrawer
            entries={stashed}
            onRestore={(entry) => void restore(entry)}
            onDelete={(entry) => takeFrom(botId, entry.id)}
            onClose={() => setStashOpen(false)}
          />
        ) : null}
        <div className="flex justify-end pr-5">
          <StashBadge
            count={stashed.length}
            open={stashOpen}
            pulseKey={stashPulse}
            onToggle={() => setStashOpen((o) => !o)}
          />
        </div>
      </div>
      <div
        className={cx(
          "composer-shell relative mx-auto max-w-[760px] bg-elevated p-2 shadow-field",
          multiline || files.length || citations.length ? "rounded-[22px]" : "rounded-full",
        )}
      >
        <MentionMenu menu={menu} />
        <CiteButton threadId={threadId} onCited={setFocusCitation} />
        <PendingCitations
          threadId={threadId}
          focusId={focusCitation}
          onFocused={citationFocused}
          onDone={focusComposer}
          onSend={() => void send()}
        />
        {files.length ? (
          <ul
            aria-label="Attachments to send"
            className="mb-2 flex gap-2 overflow-x-auto px-1 py-1"
          >
            {files.map((file, index) => (
              <PendingFile
                key={index}
                file={file}
                disabled={sending}
                onRemove={() => {
                  setFiles(files.filter((_, i) => i !== index));
                  setError(null);
                }}
              />
            ))}
          </ul>
        ) : null}
        <div className="flex items-end gap-2">
          <input
            hidden
            ref={picker}
            type="file"
            multiple
            onChange={(e) => {
              add(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />
          <button
            type="button"
            aria-label="Attach files"
            title="Attach files"
            disabled={sending}
            onClick={() => picker.current?.click()}
            className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-field text-ink-40 shadow-[inset_0_0_0_0.5px_var(--line)] transition-colors hover:bg-pressed hover:text-ink disabled:opacity-40"
          >
            <Plus className="size-4 [stroke-width:1.75]" />
          </button>
          <textarea
            ref={textarea}
            data-composer
            value={text}
            rows={1}
            readOnly={sending}
            onChange={(e) => {
              setDraft(threadId, e.target.value);
              menu.track();
            }}
            onKeyDown={onKeyDown}
            onSelect={menu.track}
            onBlur={menu.close}
            onPaste={(e) => {
              const pasted = pastedFiles(
                Array.from(e.clipboardData.files),
                e.clipboardData.getData("text/plain"),
              );
              if (pasted.length) {
                e.preventDefault();
                add(pasted);
              }
            }}
            aria-label={`Message ${botName}`}
            placeholder={
              connected
                ? `Message ${botName.length > 40 ? botName.slice(0, 39) + "…" : botName}`
                : "Waiting for the gateway…"
            }
            className="max-h-[220px] min-h-6 min-w-0 flex-1 resize-none self-center overflow-x-hidden bg-transparent px-0.5 py-0.5 text-[16px] leading-6 text-ink placeholder:text-ink-40"
          />
          {running && canSend ? (
            <button
              type="button"
              onClick={(e) => void stop(e.detail > 0)}
              disabled={!connected || stopping}
              aria-label="Stop"
              title="Stop"
              className={cx(actionClass, "bg-card text-ink hover:bg-selected")}
            >
              <Square className="size-2.5 fill-current" />
            </button>
          ) : null}
          {running && !canSend ? (
            <button
              key="stop"
              type="button"
              onClick={(e) => void stop(e.detail > 0)}
              disabled={!connected || stopping}
              aria-label="Stop"
              title="Stop"
              className={actionClass}
            >
              <Square className="size-2.5 fill-current" />
            </button>
          ) : (
            <button
              key="send"
              type="button"
              onClick={() => void send()}
              disabled={!canSend || sending || !connected}
              aria-label={running ? "Queue message" : "Send"}
              title={running ? "Queue message (Enter)" : "Send (Enter)"}
              className={actionClass}
            >
              <ArrowUp className="size-4" />
            </button>
          )}
        </div>
      </div>
      {inviting ? (
        <ConfirmDialog
          title={`Add ${nameList(inviting.map((b) => b.name))} to this chat?`}
          confirmLabel="Add and send"
          tone="default"
          busy={adding}
          onConfirm={() => void addAndSend()}
          onClose={() => setInviting(null)}
        >
          {inviting.length === 1
            ? `${inviting[0]!.name} isn't in this group yet. It'll see the recent messages and every new one.`
            : "They aren't in this group yet. They'll see the recent messages and every new one."}
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

function PendingFile({
  file,
  disabled,
  onRemove,
}: {
  file: File;
  disabled: boolean;
  onRemove: () => void;
}) {
  const isImage = file.type.startsWith("image/");
  // One object URL per pending image, shared by the chip and its full-size preview.
  const [url, setUrl] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  useEffect(() => {
    if (!isImage) return;
    const next = URL.createObjectURL(file);
    const t = setTimeout(() => setUrl(next), 0);
    return () => {
      clearTimeout(t);
      URL.revokeObjectURL(next);
    };
  }, [file, isImage]);

  return (
    <li className="relative flex h-12 shrink-0 items-center gap-2 rounded-lg bg-card">
      {isImage ? (
        <button
          type="button"
          onClick={() => setPreviewing(true)}
          aria-label={`Preview ${file.name}`}
          title={`Preview ${file.name}`}
          className="size-12 cursor-zoom-in overflow-hidden rounded-lg transition-opacity duration-100 hover:opacity-85"
        >
          {url ? <img src={url} alt="" className="size-12 object-cover" /> : null}
        </button>
      ) : (
        <div className="flex items-center gap-2 pl-2.5 pr-7">
          <FileText className="size-4 shrink-0 text-ink-60" />
          <div className="min-w-0">
            <div className="max-w-32 truncate text-[13px]" title={file.name}>
              {file.name}
            </div>
            <div className="text-[12px] text-ink-60">{fileSize(file.size)}</div>
          </div>
        </div>
      )}
      <button
        type="button"
        disabled={disabled}
        aria-label={`Remove ${file.name}`}
        onClick={onRemove}
        className="absolute top-0.5 right-0.5 grid size-5 place-items-center rounded-full bg-panel text-ink hover:bg-selected"
      >
        <X className="size-3" />
      </button>
      {previewing && url ? (
        <Dialog title={file.name} onClose={() => setPreviewing(false)} className="sm:max-w-[900px]">
          <img
            src={url}
            alt={file.name}
            className="mx-auto max-h-[76dvh] max-w-full rounded-lg object-contain"
          />
        </Dialog>
      ) : null}
    </li>
  );
}
