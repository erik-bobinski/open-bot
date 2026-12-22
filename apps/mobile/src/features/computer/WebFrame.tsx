import {
  createElement,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  type Ref,
} from "react";
import { Platform, View } from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";

/**
 * An inline HTML page with a two-way JSON message channel: react-native-webview on the phone, an
 * iframe in the react-native-web build (the harness). Messages sent before the page says
 * `{ t: "ready" }` are queued, so nothing is lost while it loads.
 *
 * Page side (see `PAGE_BRIDGE`): `post(msg)` sends to the app; `onHost(fn)` receives.
 * Secrets (the gateway token) only ever travel over this channel, never in a URL or the HTML.
 */
/** `WebView`'s default type parameter makes its props `never` under current TS; pin it. */
type NoExtraProps = Record<never, never>;
const NativeWebView = WebView<NoExtraProps>;

export interface PageMessage {
  readonly t: string;
  readonly [key: string]: unknown;
}

export interface WebFrameHandle {
  send(message: PageMessage): void;
}

/** Bridge snippet every page includes before its own script. */
export const PAGE_BRIDGE = `
var __ebHandlers = [];
function onHost(fn) { __ebHandlers.push(fn); }
window.__ebReceive = function (m) { for (var i = 0; i < __ebHandlers.length; i++) __ebHandlers[i](m); };
window.addEventListener("message", function (e) {
  if (e.source === window.parent && e.data && e.data.__ebHost) window.__ebReceive(e.data.message);
});
function post(m) {
  if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify(m));
  else if (window.parent !== window) window.parent.postMessage({ __ebPage: true, message: m }, "*");
}
`;

export function WebFrame({
  ref,
  html,
  baseUrl,
  onMessage,
  label,
  keyboard = false,
}: {
  ref?: Ref<WebFrameHandle>;
  html: string;
  /** Origin the page runs as (the gateway), so its WebSocket is same-origin. */
  baseUrl?: string | undefined;
  onMessage: (message: PageMessage) => void;
  label?: string;
  /** The page takes text input (xterm): let it raise the keyboard without the iOS form bar. */
  keyboard?: boolean;
}) {
  const ready = useRef(false);
  const queue = useRef<PageMessage[]>([]);
  const native = useRef<WebView<NoExtraProps>>(null);
  const frame = useRef<HTMLIFrameElement | null>(null);
  const onMessageRef = useRef(onMessage);
  useLayoutEffect(() => {
    onMessageRef.current = onMessage;
  });

  const deliver = useCallback((message: PageMessage) => {
    if (Platform.OS === "web") {
      frame.current?.contentWindow?.postMessage({ __ebHost: true, message }, "*");
    } else {
      native.current?.injectJavaScript(
        `window.__ebReceive && window.__ebReceive(${JSON.stringify(message)});true;`,
      );
    }
  }, []);

  const receive = useCallback(
    (message: PageMessage) => {
      if (message.t === "ready") {
        ready.current = true;
        const pending = queue.current;
        queue.current = [];
        for (const m of pending) deliver(m);
      }
      onMessageRef.current(message);
    },
    [deliver],
  );

  useImperativeHandle(
    ref,
    () => ({
      send: (message) => {
        if (ready.current) deliver(message);
        else queue.current.push(message);
      },
    }),
    [deliver],
  );

  // A new document (html changed / reloaded) has to say "ready" again.
  useEffect(() => {
    ready.current = false;
  }, [html]);

  useEffect(() => {
    if (Platform.OS !== "web") return;
    const onWindowMessage = (e: MessageEvent) => {
      const data = e.data as { __ebPage?: boolean; message?: PageMessage } | null;
      if (e.source === frame.current?.contentWindow && data?.__ebPage && data.message)
        receive(data.message);
    };
    window.addEventListener("message", onWindowMessage);
    return () => window.removeEventListener("message", onWindowMessage);
  }, [receive]);

  if (Platform.OS === "web") {
    return (
      <View className="flex-1" accessibilityLabel={label}>
        {createElement("iframe", {
          ref: frame,
          srcDoc: html,
          title: label,
          style: {
            border: 0,
            width: "100%",
            height: "100%",
            display: "block",
            background: "#0b0b0b",
          },
        })}
      </View>
    );
  }

  return (
    <NativeWebView
      ref={native}
      accessibilityLabel={label}
      originWhitelist={["*"]}
      source={{ html, baseUrl: baseUrl ?? "about:blank" }}
      onMessage={(e: WebViewMessageEvent) => {
        try {
          receive(JSON.parse(e.nativeEvent.data) as PageMessage);
        } catch {
          // not ours
        }
      }}
      onContentProcessDidTerminate={() => native.current?.reload()}
      onLoadStart={() => {
        ready.current = false;
      }}
      style={{ flex: 1, backgroundColor: "#0b0b0b" }}
      containerStyle={{ backgroundColor: "#0b0b0b" }}
      scrollEnabled={false}
      bounces={false}
      overScrollMode="never"
      showsHorizontalScrollIndicator={false}
      showsVerticalScrollIndicator={false}
      allowsInlineMediaPlayback
      mediaPlaybackRequiresUserAction={false}
      setBuiltInZoomControls={false}
      textZoom={100}
      allowsLinkPreview={false}
      dataDetectorTypes="none"
      hideKeyboardAccessoryView={keyboard}
      keyboardDisplayRequiresUserAction={!keyboard}
      automaticallyAdjustContentInsets={false}
      contentInsetAdjustmentBehavior="never"
    />
  );
}
