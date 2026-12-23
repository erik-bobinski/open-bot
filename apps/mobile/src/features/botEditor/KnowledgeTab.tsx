import type { Bot, MemoryNote } from "@open-bot/contracts";
import { errorText } from "@open-bot/client/state/actions";
import { useBotMemory } from "@open-bot/client/state/knowledge";
import { toast } from "@open-bot/client/state/toast";
import { Pencil, Plus, Trash2 } from "lucide-react-native";
import {
  createContext,
  use,
  useEffect,
  useRef,
  useState,
  type ComponentRef,
  type RefObject,
} from "react";
import { Keyboard, Platform, Pressable, ScrollView, View } from "react-native";

import {
  Button,
  CARD,
  cx,
  IconButton,
  SectionLabel,
  Spinner,
  Text,
  TextField,
} from "../../components/ui.tsx";
import { useColors } from "../../theme.ts";

const MAX_BODY = 500;

/** What the tab scrolls in. */
const Scroller = createContext<RefObject<ComponentRef<typeof ScrollView> | null> | null>(null);

/**
 * Web's Knowledge tab: Profile is what every bot knows about you, Rules are this bot's own notes.
 * Bots keep both up to date as you chat; add, edit and remove notes here.
 */
export function KnowledgeTab({
  bot,
  scroll,
}: {
  bot: Bot;
  scroll: RefObject<ComponentRef<typeof ScrollView> | null>;
}) {
  const memory = useBotMemory(bot.id);
  return (
    <Scroller value={scroll}>
      <View className="gap-6">
        <Text className="px-1 text-[15px] leading-[22px] text-ink-60">
          {bot.name} remembers what matters across chats and saves notes here as you talk. Ask it
          "what do you remember?" or "forget that", or change them below.
        </Text>
        {memory.error ? <Text className="px-1 text-[14px] text-red">{memory.error}</Text> : null}
        <Notes
          title="Profile"
          hint="About you. Every bot sees these."
          empty="Nothing about you yet"
          placeholder="e.g. I live in Lisbon"
          notes={memory.profile}
          onAdd={(body) => memory.save(body, true)}
          onUpdate={memory.update}
          onForget={memory.forget}
        />
        <Notes
          title="Rules"
          hint={`${bot.name}'s own notes.`}
          empty="No rules yet"
          placeholder="e.g. Always reply in short bullet points"
          notes={memory.rules}
          onAdd={(body) => memory.save(body, false)}
          onUpdate={memory.update}
          onForget={memory.forget}
        />
      </View>
    </Scroller>
  );
}

function Notes({
  title,
  hint,
  empty,
  placeholder,
  notes,
  onAdd,
  onUpdate,
  onForget,
}: {
  title: string;
  hint: string;
  empty: string;
  placeholder: string;
  notes: ReadonlyArray<MemoryNote> | null;
  onAdd: (body: string) => Promise<unknown>;
  onUpdate: (id: string, body: string) => Promise<unknown>;
  onForget: (id: string) => Promise<unknown>;
}) {
  const colors = useColors();
  const [adding, setAdding] = useState(false);
  return (
    <View>
      <SectionLabel
        action={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Add to ${title}`}
            onPress={() => setAdding(true)}
            className="flex-row items-center gap-1 rounded-full px-2 py-1 active:bg-pressed"
          >
            <Plus size={14} color={colors.ink60} strokeWidth={1.8} />
            <Text className="text-[14px] text-ink-60">Add</Text>
          </Pressable>
        }
      >
        {title}
      </SectionLabel>
      <Text className="-mt-1.5 mb-2 px-3 text-[13px] text-ink-40">{hint}</Text>
      <View className={CARD}>
        {adding ? (
          <Editor
            initial=""
            placeholder={placeholder}
            onCancel={() => setAdding(false)}
            onSave={async (body) => {
              await onAdd(body);
              setAdding(false);
            }}
          />
        ) : null}
        {notes === null ? (
          <View className="items-center py-5">
            <Spinner />
          </View>
        ) : notes.length === 0 && !adding ? (
          <Text className="py-4 text-center text-[15px] text-ink-60">{empty}</Text>
        ) : (
          notes.map((note, i) => (
            <View key={note.id} className={cx((i > 0 || adding) && "border-t border-line")}>
              <Note note={note} onUpdate={onUpdate} onForget={onForget} />
            </View>
          ))
        )}
      </View>
    </View>
  );
}

function Note({
  note,
  onUpdate,
  onForget,
}: {
  note: MemoryNote;
  onUpdate: (id: string, body: string) => Promise<unknown>;
  onForget: (id: string) => Promise<unknown>;
}) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  if (editing)
    return (
      <Editor
        initial={note.body}
        onCancel={() => setEditing(false)}
        onSave={async (body) => {
          await onUpdate(note.id, body);
          setEditing(false);
        }}
      />
    );
  return (
    <View className="flex-row items-start gap-2 py-3 pr-1.5 pl-4">
      <View className="min-w-0 flex-1">
        <Text selectable className="text-[15px] leading-5">
          {note.body}
        </Text>
        <Text className="mt-0.5 text-[13px] text-ink-40">
          {new Date(note.updatedAt).toLocaleDateString(undefined, {
            month: "short",
            day: "numeric",
            year: "numeric",
          })}
        </Text>
      </View>
      <IconButton label="Edit" icon={Pencil} size={16} onPress={() => setEditing(true)} />
      <IconButton
        label="Forget"
        icon={Trash2}
        size={16}
        disabled={busy}
        onPress={() => {
          setBusy(true);
          onForget(note.id)
            .catch((e: unknown) => toast(errorText(e)))
            .finally(() => setBusy(false));
        }}
      />
    </View>
  );
}

function Editor({
  initial,
  placeholder,
  onCancel,
  onSave,
}: {
  initial: string;
  placeholder?: string;
  onCancel: () => void;
  onSave: (body: string) => Promise<void>;
}) {
  const scroll = use(Scroller);
  const box = useRef<ComponentRef<typeof View>>(null);
  // iOS brings the line you type on above the keyboard, but not Save under it. Measured from the
  // bottom, which the list shares with the screen: where a sheet's top is, it doesn't say.
  useEffect(() => {
    if (Platform.OS !== "ios") return;
    const sub = Keyboard.addListener("keyboardDidShow", ({ endCoordinates }) => {
      const list = scroll?.current;
      const inside = list?.getInnerViewRef();
      if (!list || !inside) return;
      list.getNativeScrollRef()?.measure((_x, _y, _width, visible) =>
        box.current?.measureLayout(inside, (_left, top, _w, height) => {
          const hidden = top + height - (visible - endCoordinates.height);
          if (hidden > 0) list.scrollTo({ y: hidden, animated: true });
        }),
      );
    });
    return () => sub.remove();
  }, [scroll]);
  const [text, setText] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = () => {
    if (!text.trim() || saving) return;
    setSaving(true);
    setError(null);
    onSave(text.trim())
      .catch((e: unknown) => setError(errorText(e)))
      .finally(() => setSaving(false));
  };
  return (
    <View ref={box} className="gap-2 p-3">
      <TextField
        autoFocus
        multiline
        value={text}
        maxLength={MAX_BODY}
        placeholder={placeholder}
        onChangeText={setText}
        className="min-h-[80px]"
        textAlignVertical="top"
      />
      <View className="flex-row items-center gap-2">
        <Text className="flex-1 text-[13px] text-red" numberOfLines={2}>
          {error ?? ""}
        </Text>
        <Text className="text-[13px] text-ink-40">
          {text.length}/{MAX_BODY}
        </Text>
        <Button size="sm" variant="ghost" onPress={onCancel}>
          Cancel
        </Button>
        <Button size="sm" variant="primary" loading={saving} disabled={!text.trim()} onPress={save}>
          Save
        </Button>
      </View>
    </View>
  );
}
