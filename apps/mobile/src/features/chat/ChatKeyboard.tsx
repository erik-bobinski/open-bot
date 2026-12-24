import { useEffect, useState, type ReactNode } from "react";
import { Keyboard, KeyboardAvoidingView, Platform } from "react-native";

import { useShown } from "../../navigation.ts";

const ios = Platform.OS === "ios";

/** Whether the chat's own keyboard is up. The chat list beside it has one too, for its search. */
export function useChatKeyboard(): { readonly shown: boolean; readonly own: boolean } {
  const [state, setState] = useState({ shown: false, own: true });
  useEffect(() => {
    const show = Keyboard.addListener(ios ? "keyboardWillShow" : "keyboardDidShow", () => {
      const own = !useShown.getState().drawer;
      setState({ shown: own, own });
    });
    const hide = Keyboard.addListener(ios ? "keyboardWillHide" : "keyboardDidHide", () =>
      setState((s) => ({ ...s, shown: false })),
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return state;
}

/** A chat's screen, which makes room for its keyboard. */
export function ChatFrame({ children }: { children: ReactNode }) {
  const { own } = useChatKeyboard();
  return (
    <KeyboardAvoidingView
      className="flex-1 bg-panel"
      enabled={own}
      behavior={ios ? "padding" : undefined}
    >
      {children}
    </KeyboardAvoidingView>
  );
}
