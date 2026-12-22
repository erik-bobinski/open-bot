import { toast } from "@open-bot/client/state/toast";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ClipboardPaste,
  Copy,
  CornerDownLeft,
  Delete,
  Keyboard as KeyboardIcon,
  KeyboardOff,
  Plus,
  RotateCcw,
  SquareTerminal,
  X,
} from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import {
  Platform,
  Pressable,
  ScrollView,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";

import { Button, ConfirmSheet, cx, Icon, Sheet, Text } from "../../components/ui.tsx";
import { useColors } from "../../theme.ts";
import { KeyCap, KeyRow } from "./chrome.tsx";
import { TERMINAL_PAGE } from "./terminalPage.ts";
import {
  addTerminal,
  attachTerminal,
  closeTerminal,
  resizeTerminal,
  restartTerminal,
  selectTerminal,
  useTerminals,
  writeTerminal,
  type TermTab,
} from "./terminals.ts";
import { WebFrame, type PageMessage, type WebFrameHandle } from "./WebFrame.tsx";

/**
 * The Terminal tab: web's terminal panel (tabs, +, close, Restart shell) full-screen, plus a
 * keyboard accessory row for the keys a phone keyboard lacks, and copy / paste.
 */
export function TerminalPanel({
  visible,
  canTerminal,
  detail,
  keyboardHeight,
  bottomInset,
}: {
  visible: boolean;
  canTerminal: boolean;
  detail: string;
  keyboardHeight: number;
  bottomInset: number;
}) {
  const tabs = useTerminals((s) => s.tabs);
  const active = useTerminals((s) => s.active);
  const views = useRef(new Map<number, WebFrameHandle>());
  // Track every WebView separately so switching shells preserves each shell's modifier state.
  const [ctrlByTab, setCtrlByTab] = useState<ReadonlyMap<number, boolean>>(new Map());
  const ctrl = active !== null && ctrlByTab.has(active);
  const setCtrl = (id: number, on: boolean) => {
    setCtrlByTab((previous) => {
      if (previous.has(id) === on) return previous;
      const next = new Map(previous);
      if (on) next.set(id, true);
      else next.delete(id);
      return next;
    });
  };
  const [text, setText] = useState<string | null>(null);

  // Opening the terminal with no shells starts one (web's Terminal button does the same).
  useEffect(() => {
    if (visible && canTerminal && useTerminals.getState().tabs.length === 0) addTerminal();
  }, [visible, canTerminal]);

  useEffect(() => {
    if (!visible || active === null) return;
    const view = views.current.get(active);
    return () => view?.send({ t: "blur" });
  }, [active, visible]);

  const send = (m: PageMessage) => {
    const id = useTerminals.getState().active;
    if (id !== null) views.current.get(id)?.send(m);
  };

  const [closing, setClosing] = useState<TermTab | null>(null);
  const [asking, setAsking] = useState(false);
  const close = (tab: TermTab) => {
    setCtrl(tab.id, false);
    closeTerminal(tab.id);
  };
  const confirmClose = (tab: TermTab) => {
    if (!tab.running) return close(tab);
    setClosing(tab);
    setAsking(true);
  };

  const onPageText = (m: PageMessage) => {
    const selection = typeof m.selection === "string" ? m.selection : "";
    if (selection) {
      void Clipboard.setStringAsync(selection).then(() => {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
        toast("Copied");
      });
    } else setText(typeof m.text === "string" ? m.text : "");
  };

  if (!canTerminal) {
    return (
      <View className="flex-1 items-center justify-center gap-2 bg-[#0e0e0e] px-6">
        <Icon icon={SquareTerminal} size={24} color="rgba(255,255,255,0.6)" />
        <Text className="text-[15px] font-medium text-white/90">Terminal unavailable</Text>
        {detail ? <Text className="text-center text-[14px] text-white/60">{detail}</Text> : null}
      </View>
    );
  }

  const tab = tabs.find((t) => t.id === active);
  const keyboardOpen = keyboardHeight > 0;

  return (
    <View className="flex-1 bg-[#0e0e0e]">
      <ConfirmSheet
        visible={asking}
        title="Close this terminal?"
        confirmLabel="Close terminal"
        onCancel={() => setAsking(false)}
        onConfirm={() => {
          setAsking(false);
          if (closing) close(closing);
        }}
      >
        Something is still running in it. Closing stops its shell.
      </ConfirmSheet>
      {/* Terminal tabs */}
      <View className="h-11 flex-row items-center gap-1 px-1.5 shadow-[inset_0_-0.5px_0_rgb(255_255_255/0.1)]">
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          accessibilityRole="tablist"
          accessibilityLabel="Terminals"
          contentContainerClassName="items-center gap-1"
          className="flex-1"
        >
          {tabs.map((t, i) => (
            <View
              key={t.id}
              className={cx(
                "h-8 flex-row items-center rounded-lg",
                active === t.id ? "bg-white/12" : "",
              )}
            >
              <Pressable
                accessibilityRole="tab"
                accessibilityState={{ selected: active === t.id }}
                accessibilityLabel={`${t.title}${tabs.length > 1 ? ` ${i + 1}` : ""}`}
                onPress={() => selectTerminal(t.id)}
                className="h-full flex-row items-center gap-1.5 pl-2.5"
              >
                <Icon
                  icon={SquareTerminal}
                  size={14}
                  color={active === t.id ? "#ffffff" : "rgba(255,255,255,0.6)"}
                />
                <Text
                  className={cx("text-[14px]", active === t.id ? "text-white" : "text-white/60")}
                >
                  {t.title}
                  {tabs.length > 1 ? (
                    <Text className="text-[14px] text-white/40"> {i + 1}</Text>
                  ) : null}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close terminal"
                hitSlop={6}
                onPress={() => confirmClose(t)}
                className="mx-1 size-6 items-center justify-center rounded-md active:bg-white/10"
              >
                <Icon icon={X} size={13} color="rgba(255,255,255,0.4)" />
              </Pressable>
            </View>
          ))}
        </ScrollView>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="New terminal"
          onPress={() => addTerminal()}
          className="size-9 items-center justify-center rounded-lg active:bg-white/10"
        >
          <Icon icon={Plus} size={18} color="rgba(255,255,255,0.7)" />
        </Pressable>
      </View>

      {/* Shells */}
      <View className="relative flex-1">
        {tabs.map((t) => (
          <View
            key={t.id}
            className={cx("absolute inset-0", active !== t.id && "hidden")}
            pointerEvents={active === t.id ? "auto" : "none"}
          >
            <TerminalView
              id={t.id}
              register={(h) => {
                if (h) views.current.set(t.id, h);
                else views.current.delete(t.id);
              }}
              onCtrl={(on) => setCtrl(t.id, on)}
              onText={onPageText}
            />
          </View>
        ))}
        {tab && tab.exited !== null ? (
          <View className="absolute right-3 bottom-3">
            <Button
              size="sm"
              icon={RotateCcw}
              className="bg-white/10 active:bg-white/20"
              textClassName="text-white"
              onPress={() => restartTerminal(tab.id)}
            >
              Restart shell
            </Button>
          </View>
        ) : null}
        {tabs.length === 0 ? (
          <View className="absolute inset-0 items-center justify-center">
            <Button
              size="sm"
              icon={Plus}
              className="bg-white/10 active:bg-white/20"
              textClassName="text-white"
              onPress={() => addTerminal()}
            >
              New terminal
            </Button>
          </View>
        ) : null}
      </View>

      {/* Keys a phone keyboard doesn't have */}
      {tab ? (
        <View style={{ paddingBottom: keyboardOpen ? 0 : bottomInset }} className="bg-computer-bar">
          <KeyRow>
            <KeyCap
              label={keyboardOpen ? "Hide keyboard" : "Show keyboard"}
              icon={keyboardOpen ? KeyboardOff : KeyboardIcon}
              onPress={() => send({ t: keyboardOpen ? "blur" : "focus" })}
            />
            <KeyCap label="Esc" onPress={() => send({ t: "key", name: "Escape" })} />
            <KeyCap label="Tab" onPress={() => send({ t: "key", name: "Tab" })} />
            <KeyCap
              label="Ctrl"
              active={ctrl}
              onPress={() => {
                setCtrl(tab.id, !ctrl);
                send({ t: "ctrl", on: !ctrl });
              }}
            />
            <KeyCap
              label="Left"
              icon={ArrowLeft}
              onPress={() => send({ t: "key", name: "ArrowLeft" })}
            />
            <KeyCap label="Up" icon={ArrowUp} onPress={() => send({ t: "key", name: "ArrowUp" })} />
            <KeyCap
              label="Down"
              icon={ArrowDown}
              onPress={() => send({ t: "key", name: "ArrowDown" })}
            />
            <KeyCap
              label="Right"
              icon={ArrowRight}
              onPress={() => send({ t: "key", name: "ArrowRight" })}
            />
            <KeyCap
              label="Enter"
              icon={CornerDownLeft}
              onPress={() => send({ t: "key", name: "Enter" })}
            />
            <KeyCap
              label="Backspace"
              icon={Delete}
              onPress={() => send({ t: "key", name: "Backspace" })}
            />
            {["|", "~", "/", "-"].map((ch) => (
              <KeyCap key={ch} label={ch} onPress={() => send({ t: "character", ch })} />
            ))}
            <KeyCap label="Copy" icon={Copy} onPress={() => send({ t: "getText" })} />
            <KeyCap
              label="Paste"
              icon={ClipboardPaste}
              onPress={() => {
                const target = views.current.get(tab.id);
                void Clipboard.getStringAsync().then((clip) => {
                  if (
                    clip &&
                    target &&
                    target === views.current.get(useTerminals.getState().active ?? -1)
                  )
                    target.send({ t: "paste", text: clip });
                });
              }}
            />
          </KeyRow>
        </View>
      ) : null}

      <CopySheet text={text} onClose={() => setText(null)} />
    </View>
  );
}

function TerminalView({
  id,
  register,
  onCtrl,
  onText,
}: {
  id: number;
  register: (handle: WebFrameHandle | null) => void;
  onCtrl: (on: boolean) => void;
  onText: (m: PageMessage) => void;
}) {
  const frame = useRef<WebFrameHandle>(null);
  const detach = useRef<(() => void) | null>(null);
  useEffect(() => {
    register(frame.current);
    return () => {
      register(null);
      detach.current?.();
      detach.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onMessage = (m: PageMessage) => {
    switch (m.t) {
      case "ready": {
        onCtrl(false);
        detach.current?.();
        const cols = Number(m.cols) || 80;
        const rows = Number(m.rows) || 24;
        detach.current = attachTerminal(id, { cols, rows }, (data) =>
          frame.current?.send({ t: "write", data }),
        );
        break;
      }
      case "data":
        if (typeof m.data === "string") writeTerminal(id, m.data);
        break;
      case "resize":
        resizeTerminal(id, Number(m.cols), Number(m.rows));
        break;
      case "ctrl":
        onCtrl(m.on === true);
        break;
      case "text":
        onText(m);
        break;
    }
  };

  return (
    <WebFrame ref={frame} html={TERMINAL_PAGE} onMessage={onMessage} label="Terminal" keyboard />
  );
}

/** No touch selection in xterm: show the scrollback as native, selectable text. */
function CopySheet({ text, onClose }: { text: string | null; onClose: () => void }) {
  const { height } = useWindowDimensions();
  const colors = useColors();
  const lines = (text ?? "").split("\n");
  const shown = lines.slice(-400).join("\n");
  return (
    <Sheet visible={text !== null} onClose={onClose} title="Terminal text" scroll={false}>
      <View className="gap-3 px-5 pb-2">
        <Text className="text-[14px] text-ink-60">
          Select text to copy it, or copy everything{lines.length > 400 ? " (last 400 lines)" : ""}.
        </Text>
        {/* Theme colours, not the terminal's black: Text's own text-ink beat a light text colour
            there (dark on black), and iOS's selection highlight barely shows on black. */}
        <View
          className="overflow-hidden rounded-xl bg-field"
          style={{ height: Math.min(360, height * 0.45) }}
        >
          {/* A read-only text field, not selectable <Text>: on iOS that only offers "Copy" for
              the whole thing, with no handles to pick part of it. */}
          <TextInput
            value={shown}
            multiline
            editable={Platform.OS !== "ios"}
            showSoftInputOnFocus={false}
            onChangeText={() => {}}
            selectionColor={colors.focus}
            accessibilityLabel="Terminal text"
            textAlignVertical="top"
            className="flex-1 p-3 font-mono text-[13px] leading-[18px] text-ink"
          />
        </View>
        <Button
          variant="primary"
          icon={Copy}
          onPress={() => {
            void Clipboard.setStringAsync(shown).then(() => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
              toast("Copied");
              onClose();
            });
          }}
        >
          Copy all
        </Button>
      </View>
    </Sheet>
  );
}
