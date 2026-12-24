import { LATER_EVENTS } from "@open-bot/contracts";
import { useGatewayStream } from "@open-bot/client/rpc/hooks";
import { markSeen, userIsLooking } from "@open-bot/client/state/attention";
import type { ThreadView } from "@open-bot/client/state/threadReducer";
import {
  applyThreadItem,
  getThreadView,
  HISTORY_TAIL,
  loadOlder,
  markUnsynchronized,
} from "@open-bot/client/state/threads";
import { useFocusEffect } from "@react-navigation/native";
import { ArrowDown } from "lucide-react-native";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AppState,
  FlatList,
  Keyboard,
  Platform,
  Pressable,
  View,
  type LayoutChangeEvent,
} from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Icon, Spinner } from "../../components/ui.tsx";
import { useColors } from "../../theme.ts";
import { useChatHeaderHeight } from "./ChatHeader.tsx";
import { AT_NEWEST, holdPosition, scrolled } from "./follow.ts";
import { Shade, SHADE_REACH } from "./Shade.tsx";
import { SwipeForTimes, TIMES } from "./swipes.tsx";
import { Text } from "./Text.tsx";

/**
 * What a bot's chat and a group's share (web's ChatScroller): the live stream, the read state, and
 * a transcript that sticks to the bottom, with the composer floating over its end.
 */

/** Keeps a chat's transcript coming, resuming from the last seq seen. Null: nothing to stream. */
export function useChatStream(chatId: string | null): string | null {
  return useGatewayStream({
    open: (client) => {
      if (chatId === null) return null;
      markUnsynchronized(chatId);
      // A fresh open replays only the recent part; scrolling up loads the rest (loadOlder).
      const afterSeq = getThreadView(chatId).lastSeq;
      return client["threads.subscribe"]({
        threadId: chatId,
        afterSeq,
        ...(afterSeq === 0 ? { tail: HISTORY_TAIL } : {}),
        knows: LATER_EVENTS,
      });
    },
    onItem: (item) => {
      if (chatId !== null) applyThreadItem(chatId, item);
    },
    deps: [chatId],
    retryMs: 3000,
  });
}

/** Reading the open conversation clears its unread dot (only while the app is in front). */
export function useMarkSeen(chatId: string, lastSeq: number | undefined): void {
  useFocusEffect(
    useCallback(() => {
      if (lastSeq === undefined) return;
      const mark = () => {
        if (userIsLooking()) markSeen(chatId, lastSeq);
      };
      mark();
      const sub = AppState.addEventListener("change", mark);
      return () => sub.remove();
    }, [chatId, lastSeq]),
  );
}

function useKeyboardShown(): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const ios = Platform.OS === "ios";
    const show = Keyboard.addListener(ios ? "keyboardWillShow" : "keyboardDidShow", () =>
      setShown(true),
    );
    const hide = Keyboard.addListener(ios ? "keyboardWillHide" : "keyboardDidHide", () =>
      setShown(false),
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return shown;
}

/** A composer with one row in it, until it has been measured. */
const COMPOSER = 49;

/** A transcript row, or (null) the live status line at the very bottom. */
interface ListRow<T> {
  readonly key: string;
  readonly row: T | null;
  readonly index: number;
}

export function ChatScroller<T>({
  chatId,
  view,
  rows,
  rowKey,
  renderRow,
  status,
  streamError,
  empty,
  composer,
}: {
  chatId: string;
  view: ThreadView | undefined;
  /** The transcript, oldest first. */
  rows: ReadonlyArray<T>;
  rowKey: (row: T) => string;
  renderRow: (row: T, index: number) => ReactNode;
  /** What's happening right now ("Thinking…"), if anything. */
  status: ReactNode;
  streamError: string | null;
  /** Shown instead of a transcript that has nothing in it. */
  empty: ReactNode;
  /** Floats over the end of the chat, which stays clear of it however tall it gets. */
  composer: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const header = useChatHeaderHeight();
  const colors = useColors();
  const keyboard = useKeyboardShown();
  // The live status line ("Thinking…") is the newest row, not a list header: it appears just as
  // a sent message lands, and the list only auto-scrolls to show newly added rows. As a header it
  // was pushed half under the composer while the list held the sent message in place.
  const live = Boolean(status) || streamError !== null;
  // Inverted list: newest first, so the chat opens (and stays) at the bottom.
  const data = useMemo<ListRow<T>[]>(() => {
    const all = rows.map((row, index): ListRow<T> => ({ key: rowKey(row), row, index }));
    if (live) all.push({ key: "live", row: null, index: rows.length });
    return all.reverse();
    // rowKey is how to read a row, not data: callers pass it inline.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, rows]);

  // ── stick to the bottom unless the user scrolled up ──
  const list = useRef<FlatList<ListRow<T>>>(null);
  const [following, setFollowing] = useState(true);
  const follow = useRef(AT_NEWEST);
  const jump = () => {
    follow.current = AT_NEWEST;
    setFollowing(true);
    list.current?.scrollToOffset({ offset: 0, animated: true });
  };

  // ── the composer, floating over the end of the list ──
  const [composerHeight, setComposerHeight] = useState(COMPOSER);
  const below = keyboard ? 8 : Math.max(insets.bottom - 4, 12);
  const covered = composerHeight + below;
  const measure = (e: LayoutChangeEvent) => {
    const height = e.nativeEvent.layout.height;
    // The list holds its place when this shrinks. Near its end there's no place left to hold.
    if (!following && follow.current.offset < composerHeight - height) jump();
    setComposerHeight(height);
  };

  // iOS drops the scroll to a new row when the row it held on to goes away meanwhile (the status line,
  // for the answer), and then rests a little off the end. A moment after each change, make sure.
  const held = useRef(false);
  const settling = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    settling.current ??= setTimeout(() => {
      settling.current = undefined;
      if (follow.current.following && !held.current)
        list.current?.scrollToOffset({ offset: 0, animated: true });
    }, 400);
  }, [data, covered]);
  useEffect(() => () => clearTimeout(settling.current), []);

  const loading = !view?.synchronized && rows.length === 0;

  return (
    <View className="min-h-0 flex-1">
      <View className="relative min-h-0 flex-1 overflow-hidden">
        {loading ? (
          <View
            className="flex-1 items-center justify-center gap-3 px-4"
            style={{ paddingBottom: covered }}
          >
            <Spinner />
            {streamError ? <StreamError message={streamError} /> : null}
          </View>
        ) : empty ? (
          <View className="flex-1" style={{ paddingBottom: covered }}>
            {empty}
          </View>
        ) : (
          <SwipeForTimes>
            <FlatList
              ref={list}
              inverted
              data={data}
              keyExtractor={(item) => item.key}
              extraData={view}
              renderItem={({ item }) =>
                item.row === null ? (
                  <View className={rows.length ? "mt-3" : ""}>
                    {status}
                    {streamError ? <StreamError message={streamError} /> : null}
                  </View>
                ) : (
                  <>{renderRow(item.row, item.index)}</>
                )
              }
              ListHeaderComponent={<View style={{ height: covered + 24 }} />}
              // Inverted: the "end" is the top, the oldest message. Near it, fetch the page before.
              onEndReached={() => void loadOlder(chatId)}
              onEndReachedThreshold={1.5}
              ListFooterComponent={
                // The top of the chat, clear of the header floating over it.
                <View style={{ paddingTop: header + 8 }}>
                  {view?.loadingOlder ? (
                    <View className="items-center py-4">
                      <Spinner />
                    </View>
                  ) : null}
                </View>
              }
              contentContainerStyle={{ paddingLeft: 16, paddingRight: 16 + TIMES }}
              // Upside down, like the list: its bottom is the top of the screen.
              scrollIndicatorInsets={{ top: covered, bottom: header, right: TIMES }}
              maintainVisibleContentPosition={holdPosition(following)}
              keyboardDismissMode="interactive"
              keyboardShouldPersistTaps="handled"
              initialNumToRender={20}
              windowSize={15}
              scrollEventThrottle={16}
              onScrollBeginDrag={() => (held.current = true)}
              onScrollEndDrag={() => (held.current = false)}
              onScroll={({ nativeEvent: { contentOffset, contentSize } }) => {
                follow.current = scrolled(follow.current, contentOffset.y, contentSize.height);
                setFollowing(follow.current.following);
              }}
            />
          </SwipeForTimes>
        )}
        <Shade edge="bottom" height={covered + SHADE_REACH} />
        {!following && !loading && !empty ? (
          <Animated.View
            entering={FadeIn.duration(140)}
            exiting={FadeOut.duration(120)}
            pointerEvents="box-none"
            className="absolute inset-x-0 items-center"
            style={{ bottom: covered + 12 }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Jump to latest"
              hitSlop={8}
              onPress={jump}
              className="size-9 items-center justify-center rounded-full border border-line bg-elevated shadow-md active:bg-elevated-hover"
            >
              <Icon icon={ArrowDown} size={18} color={colors.ink60} />
            </Pressable>
          </Animated.View>
        ) : null}
        <View
          pointerEvents="box-none"
          className="absolute inset-x-0"
          style={{ bottom: below }}
          onLayout={measure}
        >
          {composer}
        </View>
      </View>
    </View>
  );
}

function StreamError({ message }: { message: string }) {
  return (
    <Text className="mt-3 text-center text-[13px] text-red">
      Live updates interrupted: {message}
    </Text>
  );
}
