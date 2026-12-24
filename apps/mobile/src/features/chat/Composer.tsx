import {
  type AttachmentUpload,
  type AvatarColor,
  type Bot,
  type Group,
  MAX_GROUP_BOTS,
  mentionsIn,
} from "@open-bot/contracts";
import { BUBBLE_COLORS } from "@open-bot/client/avatar";
import { fileSize, MAX_FILES, validateAttachments } from "@open-bot/client/lib/attachments";
import { call } from "@open-bot/client/rpc/gateway";
import { useIsConnected } from "@open-bot/client/rpc/hooks";
import { errorText } from "@open-bot/client/state/actions";
import { citationsToSend, clearCitations, useCitations } from "@open-bot/client/state/citations";
import { setDraft, useDrafts } from "@open-bot/client/state/drafts";
import { nameList, updateGroup } from "@open-bot/client/state/groups";
import { sendMessage, useArrived, useSending } from "@open-bot/client/state/sending";
import {
  fitAttachments,
  stashFor,
  takeFrom,
  useBotStash,
  type StashEntry,
} from "@open-bot/client/state/stash";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import {
  ArrowUp,
  Bookmark,
  Camera,
  ClipboardPaste,
  FileText,
  Image as ImageIcon,
  Plus,
  Square,
  X,
} from "lucide-react-native";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import {
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import { ConfirmSheet, cx, Icon, Sheet, TEXT_GROWS } from "../../components/ui.tsx";
import { useColors } from "../../theme.ts";
import { ImagePreview } from "./ImagePreview.tsx";
import { MentionMenu, useMentionMenu } from "./MentionMenu.tsx";
import {
  fromStashed,
  isImage,
  pickDocuments,
  pickPhotos,
  readClipboard,
  takePhoto,
  toStashed,
  type PendingFile,
} from "./pendingFiles.ts";
import { PendingCitations } from "./MessageActions.tsx";
import { StashBadge, StashSheet } from "./StashSheet.tsx";
import { Text } from "./Text.tsx";

const NO_CITATIONS: ReadonlyArray<never> = [];
const MIN_INPUT_HEIGHT = 34;
const INPUT_LINE = 21;
const MAX_INPUT_HEIGHT = 160;
/** The round buttons, and the space beside each. */
const BUTTON = 34;
const GAP = 8;
/** How far to drag the composer down before the keyboard closes. */
const DISMISS_DISTANCE = 24;
const inputHeightFor = (height: number) =>
  Math.max(MIN_INPUT_HEIGHT, Math.min(Math.ceil(height), MAX_INPUT_HEIGHT));

const sources = [
  { label: "Photo Library", icon: ImageIcon, pick: pickPhotos },
  { label: "Take Photo", icon: Camera, pick: takePhoto },
  { label: "Choose Files", icon: FileText, pick: pickDocuments },
];

export function Composer({
  threadId,
  botId,
  running,
  botName,
  mentions,
  color,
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
  /** The bot's: Send is in it, like your messages. */
  color?: AvatarColor | undefined;
}) {
  const colors = useColors();
  const connected = useIsConnected();
  const text = useDrafts((s) => s[threadId] ?? "");
  const [files, setFiles] = useState<PendingFile[]>([]);
  const sending = useSending((s) => s.has(threadId));
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inputHeight, setInputHeight] = useState(MIN_INPUT_HEIGHT);
  // One row, at the text size set on the phone.
  const { fontScale } = useWindowDimensions();
  const oneRow = Math.round(MIN_INPUT_HEIGHT + INPUT_LINE * (Math.min(fontScale, TEXT_GROWS) - 1));
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const stopGuard = useRef(0);
  const stashed = useBotStash(botId);
  const [stashOpen, setStashOpen] = useState(false);
  const [stashPulse, setStashPulse] = useState(0);
  const [attachOpen, setAttachOpen] = useState(false);
  const [stashing, setStashing] = useState(false);
  const busy = sending || stashing;
  const [preview, setPreview] = useState<PendingFile | null>(null);

  const focus = () => input.current?.focus();

  // A textarea needs measuring with its explicit height cleared so it can shrink after edits.
  useLayoutEffect(() => {
    if (Platform.OS !== "web" || !(input.current instanceof HTMLTextAreaElement)) return;
    const textarea = input.current;
    textarea.style.resize = "none";
    textarea.style.outline = "none";
    const resize = () => {
      const before = textarea.style.height;
      textarea.style.height = "0px";
      const height = inputHeightFor(textarea.scrollHeight);
      textarea.style.height = before;
      setInputHeight(height);
    };
    resize();
    const row = textarea.parentElement;
    if (!row) return;
    const observer = new ResizeObserver(resize);
    observer.observe(row);
    return () => observer.disconnect();
  }, [text]);

  const add = (incoming: PendingFile[]) => {
    if (useSending.getState().has(threadId)) return;
    const { accepted, error: validationError } = validateAttachments(files.length, incoming);
    setFiles([...files, ...accepted]);
    setError(validationError);
  };

  if (!running && stopping) setStopping(false);

  const menu = useMentionMenu(text, mentions, (value) => setDraft(threadId, value));
  // Mentioned bots that aren't in the group. `asking` closes the
  // question on its own, so its words stay put while it slides away.
  const citations = useCitations((s) => s[threadId] ?? NO_CITATIONS);
  // Reply or a quote picked: on to writing it.
  const latest = citations.at(-1)?.id;
  useEffect(() => {
    if (latest) input.current?.focus();
  }, [latest]);
  const [inviting, setInviting] = useState<ReadonlyArray<Bot>>([]);
  const [asking, setAsking] = useState(false);
  const [adding, setAdding] = useState(false);
  const outsiders = (value: string) => {
    if (!mentions?.others.length) return [];
    const { ids } = mentionsIn(value, [...mentions.members, ...mentions.others]);
    return mentions.others.filter((b) => ids.includes(b.id));
  };
  const addAndSend = async () => {
    if (!mentions || adding) return;
    setAdding(true);
    try {
      await updateGroup(mentions.group, {
        memberIds: [...mentions.group.memberIds, ...inviting.map((b) => b.id)],
      });
      setAsking(false);
      await send(true);
    } catch (e) {
      setAsking(false);
      setError(errorText(e));
    } finally {
      setAdding(false);
    }
  };

  // What's about to be sent. The files only by themselves: an empty list is a new one every time.
  const contents = [text.trim(), citations, ...files];
  const empty = () => {
    setDraft(threadId, "");
    setFiles([]);
    clearCitations(threadId);
  };
  useArrived(threadId, contents, () => {
    empty();
    setError(null);
  });

  const send = async (invited = false) => {
    const value = text.trim();
    const missing = invited ? [] : outsiders(value);
    if (missing.length && mentions) {
      if (mentions.group.memberIds.length + missing.length > MAX_GROUP_BOTS)
        setError(
          `A group chat can have up to ${MAX_GROUP_BOTS} bots, so ${nameList(missing.map((b) => b.name))} can't join.`,
        );
      else {
        setError(null);
        Keyboard.dismiss();
        setInviting(missing);
        setAsking(true);
      }
      return;
    }
    if (
      (!value && !files.length && !citations.length) ||
      useSending.getState().has(threadId) ||
      stashing ||
      !connected
    )
      return;
    useSending.setState(new Set([...useSending.getState(), threadId]), true);
    setError(null);
    try {
      const attachments: AttachmentUpload[] = [];
      for (const file of files) {
        attachments.push({
          name: file.name,
          mimeType: file.mimeType,
          data: await file.readBase64(),
        });
      }
      stopGuard.current = performance.now() + 400;
      await sendMessage(threadId, contents, {
        text: value,
        ...(attachments.length ? { attachments } : {}),
        ...(citations.length ? { citations: citationsToSend(citations) } : {}),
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

  const stop = async () => {
    // A double tap on Send shouldn't land on the Stop button that replaces it.
    if (!canSend && performance.now() < stopGuard.current) return;
    setStopping(true);
    try {
      await call((c) => c["threads.interrupt"]({ threadId }));
    } catch (e) {
      setError(errorText(e));
      setStopping(false);
    }
  };

  // ── prompt stash, per bot ──
  const stash = async () => {
    if (useSending.getState().has(threadId) || stashing) return;
    setStashing(true);
    try {
      const encoded = [];
      for (const file of files) encoded.push(await toStashed(file));
      const { kept, droppedNames } = fitAttachments(encoded);
      const ok = stashFor(botId, { text, files: kept, droppedNames });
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
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    } catch (e) {
      setError(errorText(e));
    } finally {
      setStashing(false);
    }
  };

  const restore = (entry: StashEntry) => {
    if (useSending.getState().has(threadId) || stashing) return;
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
    try {
      const restored = taken.files.map(fromStashed);
      if (restored.length) add(restored);
    } catch {
      setError("Some stashed attachments couldn't be restored.");
    }
    if (taken.droppedNames.length)
      setError(`Not restored (too large to stash): ${taken.droppedNames.join(", ")}`);
    // After the sheet has gone, so the keyboard comes up over the chat.
    setTimeout(focus, 350);
  };
  if (stashOpen && stashed.length === 0) setStashOpen(false);

  const openStash = () => {
    Keyboard.dismiss();
    setStashOpen(true);
  };

  const afterAttachSheet = useRef<(() => void) | null>(null);
  const attach = (pick: (limit: number) => Promise<PendingFile[] | null>) => {
    const limit = MAX_FILES - files.length;
    setAttachOpen(false);
    if (limit <= 0) {
      setError(`Attach up to ${MAX_FILES} files per message.`);
      return;
    }
    const launch = () => {
      void pick(limit)
        .then((picked) => {
          if (picked?.length) add(picked);
        })
        .catch((e: unknown) => setError(errorText(e)));
    };
    // Web pickers need the tap's user activation. Native waits until the sheet is gone: iOS
    // won't present the picker over a modal that's still closing.
    if (Platform.OS === "web") launch();
    else afterAttachSheet.current = launch;
  };

  // Clipboard text goes into the prompt, a copied image becomes an attachment.
  const paste = () => {
    setAttachOpen(false);
    const run = () => {
      void readClipboard()
        .then(({ text: pasted, files: images }) => {
          if (useSending.getState().has(threadId)) return;
          if (!pasted && !images.length) {
            setError("Nothing to paste: the clipboard is empty.");
            return;
          }
          if (pasted) {
            const current = useDrafts.getState()[threadId] ?? "";
            const joiner = current && !/\s$/.test(current) ? " " : "";
            setDraft(threadId, current + joiner + pasted);
          }
          if (images.length) add(images);
          else setError(null);
          setTimeout(focus, 50);
        })
        .catch((e: unknown) => setError(errorText(e)));
    };
    // Web needs the tap's user activation to read the clipboard; native waits for the sheet to go
    // so iOS's "Allow Paste" prompt isn't presented over a closing modal.
    if (Platform.OS === "web") run();
    else afterAttachSheet.current = run;
  };

  // Drag the composer down to put the keyboard away (the message list's own interactive dismiss
  // needs a long drag). Off while the text scrolls inside the field, so it can still be scrolled.
  // The box follows the finger (with some resistance); let go far enough and it glides back into
  // place while the keyboard slides away and the screen settles, otherwise it springs back.
  const pull = useSharedValue(0);
  // Set once this drag has closed the keyboard: it happens as soon as the finger has come far
  // enough, not on release, and only once per drag.
  const closed = useSharedValue(false);
  const dragEnabled = Platform.OS !== "web" && inputHeight < MAX_INPUT_HEIGHT;
  // Callbacks run on the JS thread (runOnJS): as UI-thread worklets they captured `Keyboard`,
  // which Worklets had to copy across threads, and dragging closed (crashed) the release app.
  // Built once so a re-render mid-drag doesn't swap the gesture out from under the finger.
  const dismissDrag = useMemo(
    () =>
      Gesture.Pan()
        .runOnJS(true)
        .enabled(dragEnabled)
        .activeOffsetY(10)
        .failOffsetY(-10)
        .failOffsetX([-20, 20])
        .onStart(() => {
          closed.set(false);
        })
        .onUpdate((e) => {
          if (closed.get()) return;
          if (e.translationY > DISMISS_DISTANCE) {
            closed.set(true);
            Keyboard.dismiss();
            pull.set(withTiming(0, { duration: 250 }));
            return;
          }
          pull.set(Math.max(0, e.translationY) * 0.6);
        })
        // Let go (or cancelled) before it closed: put the box back.
        .onFinalize(() => {
          if (!closed.get()) pull.set(withSpring(0, { damping: 18, stiffness: 260 }));
        }),
    [closed, dragEnabled, pull],
  );
  const pullStyle = useAnimatedStyle(() => ({ transform: [{ translateY: pull.get() }] }));

  const canSend = Boolean(text.trim() || files.length || citations.length);
  const tint = color ? BUBBLE_COLORS[color] : null;
  const actionClass =
    "size-[34px] shrink-0 items-center justify-center rounded-full bg-primary active:opacity-85";
  const actionStyle = tint ? { backgroundColor: tint.background } : undefined;
  const actionInk = tint?.text ?? colors.primaryFg;

  // One row: the buttons are beside the text. More, or something with it: the text gets the whole
  // width and the buttons a row of their own. The text is measured apart, at the width it has
  // beside the buttons: in the wide layout it can fit one row again, and would go back and forth.
  const [boxWidth, setBoxWidth] = useState(0);
  const [wraps, setWraps] = useState(false);
  if (!text && wraps) setWraps(false);
  const buttons = 2 + (canSend ? 1 : 0) + (running && canSend ? 1 : 0);
  const beside = boxWidth - 2 * 7 - 1 - buttons * (BUTTON + GAP);
  const tall = files.length > 0 || citations.length > 0 || text.includes("\n") || wraps;
  const attachButton = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Attach files"
      disabled={busy}
      onPress={() => {
        Keyboard.dismiss();
        setAttachOpen(true);
      }}
      className={cx(
        "size-[34px] shrink-0 items-center justify-center rounded-full border-[0.5px] border-line bg-field active:bg-pressed",
        busy && "opacity-40",
      )}
    >
      <Icon icon={Plus} size={18} color={colors.ink60} />
    </Pressable>
  );
  const box = (
    <GestureDetector gesture={dismissDrag}>
      <Animated.View className="px-[30px]" pointerEvents="box-none" style={pullStyle}>
        {error ? (
          <View className="mb-2 rounded-xl border-[0.5px] border-line bg-elevated px-3.5 py-2">
            <Text accessibilityRole="alert" className="text-[14px] leading-[20px] text-ink-60">
              {error}
            </Text>
          </View>
        ) : null}
        <View className="flex-row justify-end pr-5" pointerEvents="box-none">
          <StashBadge
            count={stashed.length}
            open={stashOpen}
            pulseKey={stashPulse}
            onPress={openStash}
          />
        </View>
        <View
          onLayout={(e) => setBoxWidth(e.nativeEvent.layout.width)}
          className={cx(
            // Composer: an elevated field floating on a soft shadow, no outline.
            "border-[0.5px] border-line bg-elevated p-[7px] shadow-md",
            tall ? "rounded-[23px]" : "rounded-full",
          )}
        >
          {text && beside > 0 ? (
            <View
              pointerEvents="none"
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              className="absolute opacity-0"
              style={{ width: beside }}
              onLayout={(e) => setWraps(e.nativeEvent.layout.height > oneRow)}
            >
              <Text className="text-[16px] leading-[21px]">{text.slice(0, 200)}</Text>
            </View>
          ) : null}
          <PendingCitations threadId={threadId} />
          {files.length ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              accessibilityLabel="Attachments to send"
              className="mb-2"
              contentContainerClassName="gap-2 px-1 py-1"
              keyboardShouldPersistTaps="handled"
            >
              {files.map((file, index) => (
                <PendingChip
                  key={`${index}:${file.name}`}
                  file={file}
                  disabled={busy}
                  onPreview={() => setPreview(file)}
                  onRemove={() => {
                    setFiles(files.filter((_, i) => i !== index));
                    setError(null);
                  }}
                />
              ))}
            </ScrollView>
          ) : null}
          <View className={tall ? "" : "flex-row items-end gap-2"}>
            {tall ? null : attachButton}
            <TextInput
              ref={input}
              maxFontSizeMultiplier={TEXT_GROWS}
              value={text}
              multiline
              // react-native-web only: one row tall until there's more (native grows by itself).
              {...(Platform.OS === "web" ? { rows: 1 } : {})}
              // iOS closes the keyboard when its field stops being editable, so sending would close it
              // every time: there the field stays editable, and what's typed meanwhile is ignored.
              editable={Platform.OS !== "web" || !busy}
              onChangeText={(value) => {
                if (!stashing && !useSending.getState().has(threadId)) setDraft(threadId, value);
              }}
              {...(mentions
                ? {
                    onSelectionChange: (e) => menu.onSelection(e.nativeEvent.selection),
                    onFocus: () => menu.onFocused(true),
                    onBlur: () => menu.onFocused(false),
                    ...(menu.caret ? { selection: menu.caret } : {}),
                  }
                : {})}
              // Native sizes the field to its text itself (up to maxHeight, then it scrolls); we only
              // read the result back to round the box once it's more than one line.
              onLayout={
                Platform.OS === "web"
                  ? undefined
                  : (e) => setInputHeight(Math.round(e.nativeEvent.layout.height))
              }
              // Empty, iOS reads the placeholder ("Message …"); a label too would say it twice.
              accessibilityLabel={text ? `Message ${botName}` : undefined}
              placeholder={
                connected
                  ? `Message ${botName.length > 40 ? botName.slice(0, 39) + "…" : botName}`
                  : "Waiting for the gateway…"
              }
              placeholderTextColor={colors.ink40}
              selectionColor={colors.focus}
              textAlignVertical="center"
              // An explicit height on iOS lagged behind the text, clipping the first lines, so native
              // sizes itself. Except when empty: iOS doesn't re-measure when the value is cleared in
              // code (after sending a long message), leaving a tall empty box, so pin one row then.
              style={
                Platform.OS === "web"
                  ? { height: inputHeight }
                  : text
                    ? { maxHeight: MAX_INPUT_HEIGHT }
                    : { height: oneRow, maxHeight: oneRow }
              }
              className={cx(
                "min-h-[34px] min-w-0 py-[6.5px] text-[16px] leading-[21px] text-ink",
                tall ? "px-1.5" : "flex-1",
              )}
            />
            <View className={cx("flex-row items-center gap-2", tall && "mt-1.5")}>
              {tall ? attachButton : null}
              {tall ? <View className="flex-1" /> : null}
              {canSend ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Stash prompt"
                  accessibilityHint="Sets this prompt aside for later. Long press to see stashed prompts."
                  disabled={busy}
                  onPress={() => void stash()}
                  onLongPress={() => stashed.length && openStash()}
                  className={cx(
                    "size-[34px] shrink-0 items-center justify-center rounded-full active:bg-pressed",
                    busy && "opacity-40",
                  )}
                >
                  <Icon icon={Bookmark} size={17} color={colors.ink60} />
                </Pressable>
              ) : null}
              {running && canSend ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Stop"
                  disabled={!connected || stopping}
                  onPress={() => void stop()}
                  className={cx(
                    "size-[34px] shrink-0 items-center justify-center rounded-full bg-field active:bg-pressed",
                    (!connected || stopping) && "opacity-40",
                  )}
                >
                  <Square size={10} color={colors.ink} fill={colors.ink} />
                </Pressable>
              ) : null}
              {running && !canSend ? (
                <Pressable
                  key="stop"
                  accessibilityRole="button"
                  accessibilityLabel="Stop"
                  disabled={!connected || stopping}
                  onPress={() => void stop()}
                  className={cx(actionClass, (!connected || stopping) && "opacity-40")}
                  style={actionStyle}
                >
                  <Square size={11} color={actionInk} fill={actionInk} />
                </Pressable>
              ) : (
                <Pressable
                  key="send"
                  accessibilityRole="button"
                  accessibilityLabel={running ? "Queue message" : "Send"}
                  disabled={!canSend || busy || !connected}
                  onPress={() => void send()}
                  className={cx(actionClass, (!canSend || busy || !connected) && "opacity-40")}
                  style={actionStyle}
                >
                  <Icon icon={ArrowUp} size={18} color={actionInk} strokeWidth={2} />
                </Pressable>
              )}
            </View>
          </View>
        </View>
        <Sheet
          visible={attachOpen}
          onClose={() => setAttachOpen(false)}
          title="Attach"
          scroll={false}
          onDismissed={() => {
            const launch = afterAttachSheet.current;
            afterAttachSheet.current = null;
            launch?.();
          }}
        >
          <View className="px-3 pb-1">
            <Pressable
              accessibilityRole="button"
              accessibilityHint="Adds the clipboard's text to the message, or attaches a copied image."
              onPress={paste}
              className="h-12 flex-row items-center gap-3 rounded-xl px-3 active:bg-pressed"
            >
              <Icon icon={ClipboardPaste} color={colors.ink60} />
              <Text className="flex-1 text-[16px]">Paste</Text>
            </Pressable>
            {sources.map(({ label, icon, pick }) => (
              <Pressable
                key={label}
                accessibilityRole="button"
                onPress={() => attach(pick)}
                className="h-12 flex-row items-center gap-3 rounded-xl px-3 active:bg-pressed"
              >
                <Icon icon={icon} color={colors.ink60} />
                <Text className="flex-1 text-[16px]">{label}</Text>
              </Pressable>
            ))}
          </View>
        </Sheet>
        <ImagePreview
          uri={preview?.uri ?? null}
          title={preview?.name ?? ""}
          onClose={() => setPreview(null)}
        />
        <StashSheet
          visible={stashOpen && stashed.length > 0}
          entries={stashed}
          onRestore={restore}
          onDelete={(entry) => takeFrom(botId, entry.id)}
          onClose={() => setStashOpen(false)}
        />
        <ConfirmSheet
          visible={asking}
          title={`Add ${nameList(inviting.map((b) => b.name))} to this chat?`}
          confirmLabel="Add and send"
          tone="default"
          loading={adding}
          onCancel={() => !adding && setAsking(false)}
          onConfirm={() => void addAndSend()}
        >
          {inviting.length === 1
            ? `${inviting[0]!.name} isn't in this group yet. It'll see the recent messages and every new one.`
            : "They aren't in this group yet. They'll see the recent messages and every new one."}
        </ConfirmSheet>
      </Animated.View>
    </GestureDetector>
  );
  // The menu floats over the transcript, outside the box's drag, so scrolling it doesn't close
  // the keyboard.
  return (
    <View pointerEvents="box-none">
      <MentionMenu menu={menu} />
      {box}
    </View>
  );
}

function PendingChip({
  file,
  disabled,
  onPreview,
  onRemove,
}: {
  file: PendingFile;
  disabled: boolean;
  onPreview: () => void;
  onRemove: () => void;
}) {
  const colors = useColors();
  const image = isImage(file);
  return (
    <View className="relative h-12 shrink-0 flex-row items-center rounded-lg bg-card">
      {image ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Preview ${file.name}`}
          onPress={onPreview}
          className="size-12 overflow-hidden rounded-lg active:opacity-85"
        >
          <Image source={{ uri: file.uri }} contentFit="cover" style={{ width: 48, height: 48 }} />
        </Pressable>
      ) : (
        <View className="flex-row items-center gap-2 pr-7 pl-2.5">
          <Icon icon={FileText} size={16} color={colors.ink60} />
          <View className="min-w-0">
            <Text className="max-w-32 text-[13px]" numberOfLines={1}>
              {file.name}
            </Text>
            <Text className="text-[12px] text-ink-60">{fileSize(file.size)}</Text>
          </View>
        </View>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Remove ${file.name}`}
        disabled={disabled}
        hitSlop={8}
        onPress={onRemove}
        className="absolute top-0.5 right-0.5 size-5 items-center justify-center rounded-full bg-panel active:bg-selected"
      >
        <Icon icon={X} size={12} color={colors.ink} />
      </Pressable>
    </View>
  );
}
