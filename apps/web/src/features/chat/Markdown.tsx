import { Check, Copy } from "lucide-react";
import { namedParts, type Mentionable } from "@open-bot/contracts";
import { memo, useMemo, useRef, useState, type ComponentProps } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

import { Mention } from "./Mention.tsx";

function CodeBlock(props: ComponentProps<"pre"> & { language: string | undefined }) {
  const [copied, setCopied] = useState(false);
  const { children, language, ...rest } = props;
  const pre = useRef<HTMLPreElement>(null);
  const copy = () => {
    const text = pre.current?.textContent ?? "";
    void navigator.clipboard
      ?.writeText(text)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => {});
  };
  return (
    <div className="overflow-hidden rounded-lg bg-inset hairline">
      <div className="flex h-8 items-center justify-between gap-2 px-3 hairline-b">
        <span className="truncate text-[13px] text-ink-60">{language || "Code"}</span>
        <button
          type="button"
          onClick={copy}
          aria-label={copied ? "Copied" : "Copy code"}
          className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[13px] text-ink-60 hover:bg-hover hover:text-ink"
        >
          {copied ? (
            <>
              <Check className="size-3" /> Copied
            </>
          ) : (
            <>
              <Copy className="size-3" /> Copy
            </>
          )}
        </button>
      </div>
      <pre {...rest} ref={pre}>
        {children}
      </pre>
    </div>
  );
}

const components: Components = {
  pre: ({ node, ...props }) => {
    const code = node?.children.find(
      (child) => child.type === "element" && child.tagName === "code",
    );
    const classes = code?.type === "element" ? code.properties.className : undefined;
    const language = (Array.isArray(classes) ? classes : [classes])
      .find((value): value is string => typeof value === "string" && value.startsWith("language-"))
      ?.slice(9);
    return <CodeBlock language={language} {...props} />;
  },
  span: ({ node, ...props }) => {
    const id = node?.properties["data-mention"] ?? node?.properties.dataMention;
    return typeof id === "string" ? (
      <Mention id={id === "everyone" ? null : id} text={String(props.children)} />
    ) : (
      <span {...props} />
    );
  },
  a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noreferrer noopener" />,
};

interface MdNode {
  type: string;
  value?: string;
  children?: MdNode[];
  data?: { hName: string; hProperties: Record<string, unknown> };
}

/** Marks the bots a message names. Not in code, nor in links, which already go somewhere. */
const remarkMentions = (bots: ReadonlyArray<Mentionable>) => () => (tree: unknown) => {
  const walk = (node: MdNode) => {
    if (!node.children || node.type === "link" || node.type === "linkReference") return;
    const whole =
      (node.type === "strong" || node.type === "emphasis") && node.children.length === 1;
    node.children = node.children.flatMap((child) => {
      if (child.type !== "text" || !child.value) {
        walk(child);
        return [child];
      }
      return namedParts(child.value, bots, whole).map((part): MdNode =>
        part.type === "text"
          ? { type: "text", value: part.text }
          : {
              type: "emphasis",
              data: { hName: "span", hProperties: { "data-mention": part.id ?? "everyone" } },
              children: [{ type: "text", value: part.text }],
            },
      );
    });
  };
  walk(tree as MdNode);
};

export const Markdown = memo(function Markdown({
  text,
  bots,
}: {
  text: string;
  /** The bots it can name, each a link to that bot's chat (useOtherBots). */
  bots?: ReadonlyArray<Mentionable> | undefined;
}) {
  const plugins = useMemo(() => (bots ? [remarkGfm, remarkMentions(bots)] : [remarkGfm]), [bots]);
  return (
    <div className="md">
      <ReactMarkdown remarkPlugins={plugins} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  );
});
