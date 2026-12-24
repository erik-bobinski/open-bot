import { namedParts, type Mentionable } from "@open-bot/contracts";
import * as Clipboard from "expo-clipboard";
import { Check, Copy } from "lucide-react-native";
import type {
  Definition,
  List,
  ListItem,
  PhrasingContent,
  Root,
  RootContent,
  Table,
  TableCell,
} from "mdast";
import { memo, useMemo, useState, type ReactNode } from "react";
import {
  Linking,
  Platform,
  Pressable,
  Text as Span,
  useWindowDimensions,
  View,
} from "react-native";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

import { cx, Icon } from "../../components/ui.tsx";
import { useColors } from "../../theme.ts";
import { columnWidth } from "./columns.ts";
import { MessageText, SelectableText, Text } from "./Text.tsx";
import { Mention } from "./Mention.tsx";
import { Sideways } from "./swipes.tsx";

/**
 * Chat markdown (web's Markdown.tsx + the `.md` styles in index.css), parsed with remark + GFM
 * and drawn with native views: same sizes, spacing and colours, code blocks with a Copy header,
 * horizontally scrollable code and tables, links that open in the browser.
 */
const processor = unified().use(remarkParse).use(remarkGfm);

interface Ctx {
  /** Base text size + line height classes for this run of blocks. */
  readonly typo: string;
  /** Base text colour class (blockquotes mute it). */
  readonly color: string;
  readonly size: number;
  readonly lineHeight: number;
  readonly defs: ReadonlyMap<string, Definition>;
  /** The bots it can name, each a link to that bot's chat. */
  readonly bots: ReadonlyArray<Mentionable> | undefined;
  /** Its text has pictures or things to tap, which SelectableText can't. */
  readonly rich: boolean;
  readonly onHold: (() => void) | undefined;
  /** All of it in one text, to select across. */
  readonly onSelect?: (selected: string) => void;
  readonly key: string;
}

const tones = {
  body: { typo: "text-[17px] leading-[24px]", color: "text-ink", size: 17, lineHeight: 24 },
  muted: { typo: "text-[14px] leading-[20px]", color: "text-ink-60", size: 14, lineHeight: 20 },
} as const;

const parse = (text: string) => {
  const tree = processor.parse(text) as Root;
  const defs = new Map<string, Definition>();
  for (const node of tree.children)
    if (node.type === "definition") defs.set(node.identifier.toLowerCase(), node);
  return { tree, defs };
};

/** A message to select text in, across everything in it. */
export function SelectableMarkdown({
  text,
  onSelect,
}: {
  text: string;
  onSelect: (selected: string) => void;
}) {
  const { tree, defs } = useMemo(() => parse(text), [text]);
  const ctx: Ctx = {
    ...tones.body,
    defs,
    bots: undefined,
    rich: false,
    onHold: undefined,
    onSelect,
    key: "md",
  };
  return <View className="min-w-0">{segments(tree.children, ctx)}</View>;
}

export const Markdown = memo(function Markdown({
  text,
  tone = "body",
  bots,
  onHold,
}: {
  text: string;
  tone?: keyof typeof tones;
  /** The bots it can name, each a link to that bot's chat (useOtherBots). */
  bots?: ReadonlyArray<Mentionable> | undefined;
  /** A message in the chat, where holding it opens its menu: links and names in it do that too. */
  onHold?: () => void;
}) {
  const { tree, defs } = useMemo(() => parse(text), [text]);
  const named = useMemo(() => bots !== undefined && namesBot(tree, bots), [tree, bots]);
  const ctx: Ctx = {
    ...tones[tone],
    defs,
    bots: named ? bots : undefined,
    rich: named || onHold !== undefined,
    onHold,
    key: "md",
  };
  return <View className="min-w-0">{segments(tree.children, ctx)}</View>;
});

const base = (ctx: Ctx) => cx(ctx.typo, ctx.color);

// ── blocks ───────────────────────────────────────────────────────────────────
//
// Prose is drawn as few texts as possible: blocks become styled runs separated by short blank lines.
// To select in, a whole message is ONE natively selectable text view (see SelectableText), so a
// selection can run across everything in it. In the chat, what has a layout of its own is its own
// view and splits the text around it: code blocks and tables (they scroll sideways and have a Copy
// button), and lists and quotes, whose lines wrap under their own text.
type Spacing = { top: number; bottom: number };
const spacing = (node: RootContent): Spacing =>
  node.type === "heading"
    ? { top: 12, bottom: 4 }
    : node.type === "thematicBreak"
      ? { top: 12, bottom: 12 }
      : { top: 8, bottom: 8 };
const between = (above: RootContent, below: RootContent): number =>
  Math.max(spacing(above).bottom, spacing(below).top);

/** Ends the current line, then an empty line `height` points tall: the gap between blocks. */
const gapRun = (height: number, key: string): ReactNode[] => [
  "\n",
  <Span key={key} style={{ fontSize: 1, lineHeight: height }}>
    {"\n"}
  </Span>,
];

/** `gap`: between the blocks, when not what they'd have by themselves. */
function segments(nodes: ReadonlyArray<RootContent>, ctx: Ctx, gap?: number): ReactNode[] {
  const out: ReactNode[] = [];
  let runs: ReactNode[] = [];
  /** The first block in `runs`, the last block so far, and the last one before `runs`. */
  let first: RootContent | undefined;
  let last: RootContent | undefined;
  let before: RootContent | undefined;
  const push = (node: RootContent, el: ReactNode) => {
    out.push(
      <View
        key={out.length}
        className="min-w-0"
        style={before ? { marginTop: gap ?? between(before, node) } : undefined}
      >
        {el}
      </View>,
    );
    before = last;
  };
  const flush = () => {
    if (!runs.length || !first) return;
    push(
      first,
      ctx.rich ? (
        <MessageText selectable={!ctx.onHold} className={base(ctx)}>
          {runs}
        </MessageText>
      ) : (
        <SelectableText className={base(ctx)} onSelect={ctx.onSelect}>
          {runs}
        </SelectableText>
      ),
    );
    runs = [];
  };
  nodes.forEach((node, i) => {
    const key = `${ctx.key}.${i}`;
    if (node.type === "definition" || node.type === "yaml") return;
    const own = ownView(node, { ...ctx, key });
    if (own) {
      flush();
      last = node;
      push(node, own);
      return;
    }
    if (runs.length && last) runs.push(...gapRun(gap ?? between(last, node), `${key}.gap`));
    else first = node;
    runs.push(<Span key={key}>{prose(node, { ...ctx, key }, "")}</Span>);
    last = node;
  });
  flush();
  return out;
}

/** A block that's a view of its own, when it is one here. */
function ownView(node: RootContent, ctx: Ctx): ReactNode {
  if (ctx.onSelect) return null;
  if (node.type === "code")
    return (
      <CodeBlock code={node.value} language={node.lang ?? undefined} selectable={!ctx.onHold} />
    );
  if (node.type === "table") return <TableView table={node} ctx={ctx} />;
  if (!ctx.rich) return null;
  if (node.type === "list") return <ListView list={node} ctx={ctx} />;
  if (node.type === "blockquote")
    return (
      <View className="border-l-[3px] border-ink-15 pl-3">
        {segments(node.children, { ...ctx, color: "text-ink-60" })}
      </View>
    );
  return null;
}

const marker = (list: List, item: ListItem, i: number): string =>
  typeof item.checked === "boolean"
    ? item.checked
      ? "☑"
      : "☐"
    : list.ordered
      ? `${(list.start ?? 1) + i}.`
      : "•";

/** From the edge to a list's text, and between its items. */
const INDENT = 26;
const ITEM_GAP = 6;

function ListView({ list, ctx }: { list: List; ctx: Ctx }) {
  const { fontScale } = useWindowDimensions();
  const markers = list.children.map((item, i) => marker(list, item, i));
  // "100." needs more than "1.": all of them the same, so the text lines up.
  const longest = Math.max(...markers.map((m) => m.length));
  const indent = Math.max(INDENT, ctx.size * (0.62 * longest + 0.25)) * fontScale;
  return (
    <View style={{ gap: ITEM_GAP }}>
      {list.children.map((item, i) => (
        <View key={i} className="flex-row">
          <MessageText
            className={cx(ctx.typo, list.ordered ? "text-ink-60" : "text-ink-40")}
            style={{ width: indent, paddingLeft: list.ordered ? 0 : 5 * fontScale }}
          >
            {markers[i]}
          </MessageText>
          {/* As wide as its text and no wider, so a short list doesn't stretch its bubble. */}
          <View className="min-w-0 shrink">
            {segments(item.children, { ...ctx, key: `${ctx.key}.${i}` }, ITEM_GAP)}
          </View>
        </View>
      ))}
    </View>
  );
}

/** A block as runs of text. `indent` starts every line of nested list content. */
function prose(node: RootContent, ctx: Ctx, indent: string): ReactNode[] {
  switch (node.type) {
    case "paragraph":
      return inlines(node.children, ctx);
    case "heading": {
      const scale = node.depth === 1 ? 1.2 : node.depth === 2 ? 1.1 : 1;
      const size = Math.round(ctx.size * scale * 10) / 10;
      return [
        <Span
          key="h"
          className="font-semibold"
          style={{ fontSize: size, lineHeight: Math.round(size * 1.35) }}
        >
          {inlines(node.children, ctx)}
        </Span>,
      ];
    }
    case "blockquote":
      return [
        <Span key="q" className="text-ink-60">
          {joinLines(
            node.children.map((child, i) => [
              <Span key="bar" className="text-ink-15">
                {"▍ "}
              </Span>,
              ...prose(child, { ...ctx, key: `${ctx.key}.${i}` }, indent),
            ]),
            indent,
          )}
        </Span>,
      ];
    case "list": {
      return joinLines(
        node.children.map((item: ListItem, i) => {
          return [
            <Span key="m" className={node.ordered ? "text-ink-60" : ctx.color}>
              {`${marker(node, item, i)} `}
            </Span>,
            ...joinLines(
              item.children.map((child, j) =>
                prose(child, { ...ctx, key: `${ctx.key}.${i}.${j}` }, `${indent}    `),
              ),
              `${indent}    `,
            ),
          ];
        }),
        indent,
      );
    }
    case "thematicBreak":
      return [
        <Span key="hr" className="text-ink-15">
          {"────────"}
        </Span>,
      ];
    case "code":
      // Nested in a list or quote: monospace text, still part of the selection.
      return [
        <Span
          key="code"
          className={cx("font-mono", ctx.onSelect ? ctx.color : "bg-inset text-code-fg")}
          style={{ fontSize: Math.round(ctx.size * 0.86 * 10) / 10 }}
        >
          {node.value}
        </Span>,
      ];
    case "table":
      return [
        node.children
          .map((row) => row.children.map((cell: TableCell) => plain(cell)).join("  ·  "))
          .join(`\n${indent}`),
      ];
    case "html":
      return [node.value];
    case "footnoteDefinition":
      return [
        <Span key="fn" className="text-ink-60">
          {`[${node.label ?? node.identifier}] `}
        </Span>,
        ...joinLines(
          node.children.map((child, i) => prose(child, { ...ctx, key: `${ctx.key}.${i}` }, indent)),
          indent,
        ),
      ];
    case "definition":
    case "yaml":
      return [];
    default:
      // Phrasing content at block level (shouldn't happen from remark, but stay total).
      return "children" in node || "value" in node ? inlines([node as PhrasingContent], ctx) : [];
  }
}

/** Lines of runs joined by newlines, each new line starting with `indent`. */
function joinLines(lines: ReadonlyArray<ReadonlyArray<ReactNode>>, indent: string): ReactNode[] {
  return lines.flatMap((line, i) => [
    ...(i > 0 ? [`\n${indent}`] : []),
    <Span key={i}>{line}</Span>,
  ]);
}

/** A node's words, without their styles. */
const plain = (node: { children?: unknown[]; value?: unknown }): string =>
  typeof node.value === "string"
    ? node.value
    : Array.isArray(node.children)
      ? node.children.map((c) => plain(c as { children?: unknown[]; value?: unknown })).join("")
      : "";

function TableView({ table, ctx }: { table: Table; ctx: Ctx }) {
  const cols = Math.max(...table.children.map((r) => r.children.length));
  const { fontScale } = useWindowDimensions();
  const widths = Array.from({ length: cols }, (_, c) =>
    columnWidth(
      table.children.map((row) => row.children[c]),
      fontScale,
      ctx.bots,
    ),
  );
  const align = (c: number) =>
    table.align?.[c] === "center" ? "center" : table.align?.[c] === "right" ? "right" : "left";
  return (
    <Sideways bounces={false}>
      <View className="border-t-[0.5px] border-l-[0.5px] border-ink-15">
        {table.children.map((row, r) => (
          <View key={r} className="flex-row">
            {Array.from({ length: cols }, (_, c) => {
              const cell: TableCell | undefined = row.children[c];
              return (
                <View
                  key={c}
                  style={{ width: widths[c] }}
                  className="border-r-[0.5px] border-b-[0.5px] border-ink-15 px-2 py-1"
                >
                  <MessageText
                    selectable={!ctx.onHold}
                    className={cx(
                      "text-[15px] leading-[21px]",
                      ctx.color,
                      r === 0 && "font-semibold",
                    )}
                    style={{ textAlign: align(c) }}
                  >
                    {cell ? inlines(cell.children, ctx) : null}
                  </MessageText>
                </View>
              );
            })}
          </View>
        ))}
      </View>
    </Sideways>
  );
}

// ── inline ───────────────────────────────────────────────────────────────────
const openable = (url: string) => /^(https?:|mailto:|tel:)/i.test(url);
const open = (url: string) => {
  if (openable(url)) void Linking.openURL(url).catch(() => {});
};

/**
 * A link. On iOS, unless the text is `rich`, it's in a native text view where a run can't have its own
 * tap handler, so a named link shows its address after it ("docs (https://…)"), which the text view
 * detects and opens; a bare address is detected as it is.
 */
function link(url: string, label: ReactNode, text: string, key: number, ctx: Ctx): ReactNode {
  const named = text.replace(/^mailto:/, "") !== url.replace(/^mailto:/, "");
  return (
    <Span
      key={key}
      className="text-link"
      accessibilityRole="link"
      onPress={() => open(url)}
      onLongPress={ctx.onHold}
    >
      {label}
      {Platform.OS === "ios" && !ctx.rich && !ctx.onSelect && named && openable(url)
        ? ` (${url})`
        : null}
    </Span>
  );
}

/** Text on its own in bold or italics: a bot's name there is that bot. */
const isWhole = (node: { type: string; children?: unknown[] }): boolean =>
  (node.type === "strong" || node.type === "emphasis") && node.children?.length === 1;

/** Whether a message names a bot anywhere it's shown as one: not in code, nor in links. */
function namesBot(
  node: { type: string; value?: unknown; children?: unknown[] },
  bots: ReadonlyArray<Mentionable>,
  whole = false,
): boolean {
  if (node.type === "text")
    return namedParts(String(node.value), bots, whole).some((p) => p.type === "mention" && p.id);
  if (node.type === "link" || node.type === "linkReference") return false;
  return (node.children ?? []).some((child) =>
    namesBot(child as { type: string }, bots, isWhole(node)),
  );
}

function inlines(
  nodes: ReadonlyArray<PhrasingContent>,
  ctx: Ctx,
  parent?: PhrasingContent,
): ReactNode[] {
  return nodes.map((node, i) => inline(node, ctx, i, parent !== undefined && isWhole(parent)));
}

function inline(node: PhrasingContent, ctx: Ctx, key: number, whole: boolean): ReactNode {
  switch (node.type) {
    case "text":
      return ctx.bots ? (
        <Span key={key}>
          {namedParts(node.value, ctx.bots, whole).map((part, i) =>
            part.type === "mention" ? (
              <Mention key={i} id={part.id} text={part.text} avatar onHold={ctx.onHold} />
            ) : (
              part.text
            ),
          )}
        </Span>
      ) : (
        node.value
      );
    case "break":
      return "\n";
    case "strong":
      return (
        <Span key={key} className="font-semibold">
          {inlines(node.children, ctx, node)}
        </Span>
      );
    case "emphasis":
      return (
        <Span key={key} className="italic">
          {inlines(node.children, ctx, node)}
        </Span>
      );
    case "delete":
      return (
        <Span key={key} className="line-through">
          {inlines(node.children, ctx)}
        </Span>
      );
    case "inlineCode":
      return (
        <Span
          key={key}
          className="bg-inset font-mono text-code-fg"
          style={{ fontSize: Math.round(ctx.size * 0.86 * 10) / 10 }}
        >
          {node.value}
        </Span>
      );
    case "link":
      return link(
        node.url,
        inlines(node.children, { ...ctx, bots: undefined }),
        plain(node),
        key,
        ctx,
      );
    case "linkReference": {
      const def = ctx.defs.get(node.identifier.toLowerCase());
      return def ? (
        link(def.url, inlines(node.children, { ...ctx, bots: undefined }), plain(node), key, ctx)
      ) : (
        <Span key={key}>{inlines(node.children, ctx)}</Span>
      );
    }
    case "image":
    case "imageReference": {
      const url =
        node.type === "image" ? node.url : ctx.defs.get(node.identifier.toLowerCase())?.url;
      const label = node.alt || url || "image";
      return url ? link(url, label, label, key, ctx) : label;
    }
    case "footnoteReference":
      return (
        <Span key={key} className="text-link" style={{ fontSize: ctx.size * 0.8 }}>
          [{node.label ?? node.identifier}]
        </Span>
      );
    case "html":
      return node.value;
    default:
      return null;
  }
}

// ── code block ───────────────────────────────────────────────────────────────
function CodeBlock({
  code,
  language,
  selectable,
}: {
  code: string;
  language: string | undefined;
  selectable: boolean;
}) {
  const colors = useColors();
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void Clipboard.setStringAsync(code)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => {});
  };
  return (
    <View className="overflow-hidden rounded-lg border-[0.5px] border-ink-10 bg-inset">
      <View className="h-8 flex-row items-center justify-between gap-2 border-b-[0.5px] border-ink-10 pr-1.5 pl-3">
        <Text className="min-w-0 flex-1 text-[13px] text-ink-60" numberOfLines={1}>
          {language || "Code"}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={copied ? "Copied" : "Copy code"}
          hitSlop={6}
          onPress={copy}
          className="h-6 flex-row items-center gap-1 rounded-md px-1.5 active:bg-pressed"
        >
          <Icon icon={copied ? Check : Copy} size={12} color={colors.ink60} />
          <Text className="text-[13px] text-ink-60">{copied ? "Copied" : "Copy"}</Text>
        </Pressable>
      </View>
      <Sideways contentContainerClassName="px-3 py-2.5">
        <Text
          selectable={selectable}
          maxFontSizeMultiplier={0}
          className="font-mono text-[15px] leading-[22px] text-ink"
        >
          {code}
        </Text>
      </Sideways>
    </View>
  );
}
