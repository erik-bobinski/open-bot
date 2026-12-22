import { cx } from "./ui.tsx";

/**
 * What a bot is up to, with a light passing over the words (.shimmer in index.css). The words are
 * often a joke and change now and then: screen readers get `plain` instead, which doesn't.
 */
export function LiveText({
  text,
  plain,
  title = plain,
  delayed = false,
  still = false,
}: {
  text: string;
  plain: string;
  /** On hover. */
  title?: string;
  /** Wait a second before showing, so what's over in a blink never flickers by. */
  delayed?: boolean;
  /** Nothing is moving: the bot waits for you. */
  still?: boolean;
}) {
  return (
    <span
      // Not `text`: the next line for the same work comes without the wait.
      key={plain}
      title={title}
      className={cx("min-w-0 text-[16px] leading-6", delayed && "animate-status-delayed")}
    >
      <span className="sr-only">{plain}</span>
      <span key={text} aria-hidden className="block animate-fade-in">
        <span className={cx("block w-fit", still ? "text-ink-60" : "shimmer")}>{text}</span>
      </span>
    </span>
  );
}
