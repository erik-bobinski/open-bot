import type { Bot, CronWithRuns, Thread } from "@open-bot/contracts";
import { setDraft } from "@open-bot/client/state/drafts";
import {
  ADD_CRON_PROMPT,
  cronTime,
  editCronPrompt,
  RUN_STATUS_LABEL,
  untilLabel,
  useBotCrons,
} from "@open-bot/client/state/crons";
import { toast } from "@open-bot/client/state/toast";
import { ChevronRight, Clock, Plus } from "lucide-react";
import { useState } from "react";

import { Button, cx, Dialog, PANE_CARD, SectionLabel, Toggle } from "../../components/ui.tsx";
import { focusComposer } from "../chat/Composer.tsx";

/**
 * Bot details → Crons. Bots set them up when asked in chat; here you see
 * them and can pause, test, edit (by asking) or delete them.
 */
export function CronsSection({ bot, thread }: { bot: Bot; thread: Thread }) {
  const { crons, error, setActive, test, remove } = useBotCrons(bot.id);
  const [open, setOpen] = useState<string | null>(null);
  const ask = (text: string) => {
    setDraft(thread.id, text);
    requestAnimationFrame(focusComposer);
  };
  return (
    <section aria-label="Crons">
      <SectionLabel
        action={
          <button
            type="button"
            onClick={() => ask(ADD_CRON_PROMPT)}
            className="-my-1 flex h-6 items-center gap-1 rounded-full px-2 text-[13px] leading-[18px] text-ink-60 transition-colors hover:bg-hover hover:text-ink"
          >
            <Plus className="size-3 [stroke-width:1.75]" /> Add
          </button>
        }
      >
        Crons
      </SectionLabel>
      {error ? <p className="mb-2 px-3 text-[13.5px] text-red">{error}</p> : null}
      {crons && crons.length === 0 ? (
        <p className={cx(PANE_CARD, "px-3 py-2.5 text-[14px] leading-[20px] text-ink-60")}>
          Ask in chat to set up a cron, e.g. "check example.com every 4 hours and tell me if it
          changed".
        </p>
      ) : null}
      {crons && crons.length > 0 ? (
        <div className={cx(PANE_CARD, "flex flex-col p-1")}>
          {crons.map((cron) => (
            <CronRow
              key={cron.id}
              cron={cron}
              open={open === cron.id}
              onToggle={() => setOpen(open === cron.id ? null : cron.id)}
              onActive={(active) => void setActive(cron.id, active)}
              onTest={() =>
                void test(cron.id).then(() => toast(`Running "${cron.name}" now. Watch the chat.`))
              }
              onEdit={() => ask(editCronPrompt(cron.name))}
              onDelete={() => void remove(cron.id)}
            />
          ))}
        </div>
      ) : null}
    </section>
  );
}

function CronRow({
  cron,
  open,
  onToggle,
  onActive,
  onTest,
  onEdit,
  onDelete,
}: {
  cron: CronWithRuns;
  open: boolean;
  onToggle: () => void;
  onActive: (active: boolean) => void;
  onTest: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const [confirm, setConfirm] = useState<"test" | "delete" | null>(null);
  const next = cron.active ? untilLabel(cron.nextRunAt) : null;
  return (
    <div>
      <div
        className={cx(
          "flex items-center gap-2 rounded-lg pr-2 transition-colors hover:bg-hover",
          open && "bg-hover",
        )}
      >
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          className="flex min-h-12 min-w-0 flex-1 items-center gap-2 py-1.5 pl-2.5 text-left"
        >
          <Clock
            className={cx(
              "size-4 shrink-0 [stroke-width:1.5]",
              cron.active ? "text-ink-40" : "text-ink-30",
            )}
          />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[14px] leading-[20px]">{cron.name}</span>
            <span className="block truncate text-[14px] leading-[20px] text-ink-60">
              {cron.when}
              {cron.active ? (next ? ` · next ${next}` : "") : " · paused"}
            </span>
          </span>
          <ChevronRight
            className={cx(
              "size-3.5 shrink-0 text-ink-30 transition-transform",
              open && "rotate-90",
            )}
          />
        </button>
        <Toggle size="sm" label={`${cron.name} on`} checked={cron.active} onChange={onActive} />
      </div>
      {open ? (
        <div className="flex flex-col gap-3 px-2.5 pt-2 pb-3 text-[14px] leading-[20px]">
          <Detail label="Schedule">
            {cron.when}{" "}
            <span className="text-ink-40">
              ({cron.schedule}, {cron.timezone})
            </span>
          </Detail>
          <Detail label="Next run">
            {cron.active ? cronTime(cron.nextRunAt, cron.timezone) : "Paused"}
          </Detail>
          <Detail label="Instruction">
            <span className="whitespace-pre-wrap">{cron.instruction}</span>
          </Detail>
          <Detail label="Run history">
            {cron.runs.length === 0 ? (
              <span className="text-ink-40">No runs yet.</span>
            ) : (
              <ul className="flex flex-col gap-1.5">
                {cron.runs.map((run) => (
                  <li key={run.id} className="flex flex-col">
                    <span className="text-ink-60">
                      {cronTime(run.startedAt, cron.timezone)} ·{" "}
                      <span
                        className={cx(
                          run.status === "failed" && "text-red",
                          run.status === "running" && "text-ink",
                        )}
                      >
                        {RUN_STATUS_LABEL[run.status]}
                      </span>
                      {run.trigger === "test" ? " · test" : ""}
                    </span>
                    {run.summary ? (
                      <span className="line-clamp-2 text-ink-40">{run.summary}</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </Detail>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="tonal" onClick={() => setConfirm("test")}>
              Test
            </Button>
            <Button size="sm" variant="tonal" onClick={onEdit}>
              Edit
            </Button>
            <Button size="sm" variant="danger" onClick={() => setConfirm("delete")}>
              Delete
            </Button>
          </div>
        </div>
      ) : null}
      {confirm ? (
        <Dialog
          title={confirm === "test" ? `Run "${cron.name}" now?` : `Delete "${cron.name}"?`}
          onClose={() => setConfirm(null)}
          footer={
            <>
              <div className="flex-1" />
              <Button variant="ghost" onClick={() => setConfirm(null)}>
                Cancel
              </Button>
              <Button
                variant={confirm === "test" ? "primary" : "danger"}
                onClick={() => {
                  setConfirm(null);
                  if (confirm === "test") onTest();
                  else onDelete();
                }}
              >
                {confirm === "test" ? "Run now" : "Delete"}
              </Button>
            </>
          }
        >
          <p className="text-ink-60">
            {confirm === "test"
              ? "The bot does the real work, just as on schedule. Its scheduled runs carry on as before."
              : "The bot stops running it. Its run history goes too."}
          </p>
        </Dialog>
      ) : null}
    </div>
  );
}

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[13px] text-ink-40">{label}</span>
      <span className="text-ink">{children}</span>
    </div>
  );
}
