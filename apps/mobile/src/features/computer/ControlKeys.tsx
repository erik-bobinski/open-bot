import type { InputAction } from "@open-bot/contracts";
import * as Clipboard from "expo-clipboard";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ClipboardPaste,
  CornerDownLeft,
  Delete,
  Keyboard as KeyboardIcon,
  KeyboardOff,
} from "lucide-react-native";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import { TextInput, View } from "react-native";

import { KeyCap, KeyRow } from "./chrome.tsx";
import {
  diffSentinel,
  keyAction,
  NO_MODS,
  SENTINEL,
  textActions,
  type Mods,
  type SpecialKey,
} from "./touchInput.ts";

/**
 * While in control: the phone keyboard (through a hidden field) plus the keys it lacks, sent as
 * `computer.input` Type / Key actions. Ctrl / Alt / Super latch for the next key, then let go.
 */
export function ControlKeys({
  enqueue,
  keyboardOpen,
}: {
  enqueue: (action: InputAction) => void;
  keyboardOpen: boolean;
}) {
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [mods, setMods] = useState<Mods>(NO_MODS);
  // Mirrors `mods` for handlers that fire twice before a re-render (typing fast).
  const modsRef = useRef(mods);
  const latch = (next: Mods) => {
    modsRef.current = next;
    setMods(next);
  };

  const consume = () => {
    const m = modsRef.current;
    if (m !== NO_MODS) latch(NO_MODS);
    return m;
  };
  const key = (k: SpecialKey) => enqueue(keyAction(k, consume()));
  const type = (text: string) => {
    if (!text) return;
    for (const a of textActions(text, consume())) enqueue(a);
  };
  const toggle = (m: keyof Mods) => latch({ ...modsRef.current, [m]: !modsRef.current[m] });

  return (
    <View>
      <TextInput
        ref={input}
        value={SENTINEL}
        selection={{ start: SENTINEL.length, end: SENTINEL.length }}
        onChangeText={(next) => {
          const { typed, backspaces } = diffSentinel(next);
          for (let i = 0; i < backspaces; i++) key("Backspace");
          type(typed);
        }}
        onSubmitEditing={() => key("Enter")}
        submitBehavior="submit"
        autoCorrect={false}
        autoCapitalize="none"
        autoComplete="off"
        spellCheck={false}
        smartInsertDelete={false}
        textContentType="none"
        keyboardAppearance="dark"
        returnKeyType="default"
        accessibilityLabel="Type on the computer"
        caretHidden
        contextMenuHidden
        className="absolute top-0 left-0 h-px w-px opacity-0"
      />
      <KeyRow>
        <KeyCap
          label={keyboardOpen ? "Hide keyboard" : "Show keyboard"}
          icon={keyboardOpen ? KeyboardOff : KeyboardIcon}
          onPress={() => (keyboardOpen ? input.current?.blur() : input.current?.focus())}
        />
        <KeyCap label="Esc" onPress={() => key("Escape")} />
        <KeyCap label="Tab" onPress={() => key("Tab")} />
        <KeyCap label="Ctrl" active={mods.ctrl} onPress={() => toggle("ctrl")} />
        <KeyCap label="Alt" active={mods.alt} onPress={() => toggle("alt")} />
        <KeyCap label="Super" active={mods.super} onPress={() => toggle("super")} />
        <KeyCap label="Left" icon={ArrowLeft} onPress={() => key("ArrowLeft")} />
        <KeyCap label="Up" icon={ArrowUp} onPress={() => key("ArrowUp")} />
        <KeyCap label="Down" icon={ArrowDown} onPress={() => key("ArrowDown")} />
        <KeyCap label="Right" icon={ArrowRight} onPress={() => key("ArrowRight")} />
        <KeyCap label="Enter" icon={CornerDownLeft} onPress={() => key("Enter")} />
        <KeyCap label="Backspace" icon={Delete} onPress={() => key("Backspace")} />
        <KeyCap
          label="Paste"
          icon={ClipboardPaste}
          onPress={() => {
            // Like web's ⌘V: this phone's clipboard, typed out on the computer.
            void Clipboard.getStringAsync().then((text) => {
              if (text && mounted.current) enqueue({ _tag: "Type", text });
            });
          }}
        />
      </KeyRow>
    </View>
  );
}
