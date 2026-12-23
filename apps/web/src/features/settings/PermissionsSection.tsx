import type { PermissionRule } from "@open-bot/contracts";
import { CircleCheck, CircleX, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";

import { Button, cx, GroupLabel, IconButton, inputClass, Spinner } from "../../components/ui.tsx";
import { errorText } from "@open-bot/client/state/actions";
import {
  addPermissionRules,
  loadGatewaySettings,
  removePermissionRule,
  useGatewaySettings,
} from "@open-bot/client/state/gatewaySettings";
import { toast } from "@open-bot/client/state/toast";

const CARD =
  "flex flex-col rounded-2xl bg-card px-3.5 shadow-[inset_0_0_0_1px_var(--line-strong)] [&>*+*]:shadow-[inset_0_1px_0_var(--line)]";

/**
 * Exceptions to asking for approval: rules that answer a bot's
 * request before you're asked. They apply whenever a bot would ask (its Permissions setting
 * isn't Full access).
 */
export function PermissionsSection() {
  const settings = useGatewaySettings((s) => s.settings);
  const error = useGatewaySettings((s) => s.error);
  useEffect(() => {
    void loadGatewaySettings();
  }, []);
  const rules = settings?.rules;
  return (
    <>
      <GroupLabel>Exceptions</GroupLabel>
      {error ? <p className="mb-3 pl-3.5 text-[14px] text-red">{error}</p> : null}
      {!settings ? (
        <div className="flex justify-center py-6 text-ink-40">
          <Spinner />
        </div>
      ) : rules === undefined ? (
        <p className="pl-3.5 text-[14px] text-ink-60">
          Update the gateway to use permission rules.
        </p>
      ) : (
        <>
          <RuleGroup
            action="allow"
            title="Never ask"
            hint="Approved on their own"
            rules={rules.filter((r) => r.action === "allow")}
          />
          <RuleGroup
            action="deny"
            title="Always deny"
            hint="Refused without asking"
            rules={rules.filter((r) => r.action === "deny")}
          />
        </>
      )}
      <p className="pr-1 pl-3.5 text-[14px] leading-[20px] text-ink-60">
        When a bot asks to run a command or change a file, these rules answer for you.{" "}
        <code className="text-ink">*</code> stands for anything (
        <code className="text-ink">npm run *</code>). Never ask has to cover the whole request, and
        every command in it. Always deny works on any part of it, and wins. Bots with Full access
        never ask, so rules don't apply to them.
      </p>
    </>
  );
}

function RuleGroup({
  action,
  title,
  hint,
  rules,
}: {
  action: PermissionRule["action"];
  title: string;
  hint: string;
  rules: ReadonlyArray<PermissionRule>;
}) {
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const Icon = action === "allow" ? CircleCheck : CircleX;
  const add = () => {
    if (!draft.trim() || saving) return;
    setSaving(true);
    addPermissionRules(action, [draft])
      .then(() => setDraft(""))
      .catch((e: unknown) => toast(errorText(e)))
      .finally(() => setSaving(false));
  };
  return (
    <>
      <div className={cx(CARD, "mb-3")}>
        <div className="flex min-h-[50px] items-center gap-2.5 py-3">
          <Icon
            className={cx(
              "size-4 shrink-0 [stroke-width:1.75]",
              action === "allow" ? "text-green" : "text-red",
            )}
          />
          <span className="text-[15px] leading-[22px]">{title}</span>
          <span className="text-[14px] leading-[20px] text-ink-40">{hint}</span>
        </div>
        {rules.map((rule) => (
          <div key={rule.id} className="group flex min-h-11 items-center gap-3 py-1.5 pl-[26px]">
            <code className="min-w-0 flex-1 truncate font-mono text-[14px]" title={rule.pattern}>
              {rule.pattern}
            </code>
            <IconButton
              label={`Remove ${rule.pattern}`}
              className="opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 max-md:opacity-100"
              onClick={() =>
                void removePermissionRule(rule.id).catch((e: unknown) => toast(errorText(e)))
              }
            >
              <Trash2 className="size-3.5 [stroke-width:1.75]" />
            </IconButton>
          </div>
        ))}
        <form
          className="flex min-h-[50px] items-center gap-2.5 py-2"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <Plus className="size-4 shrink-0 text-ink-40 [stroke-width:1.5]" />
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={
              action === "allow" ? "Add rule, e.g. git status" : "Add rule, e.g. git push --force*"
            }
            aria-label={`Add to ${title}`}
            className={cx(
              inputClass,
              "h-8 bg-transparent px-0 font-mono text-[14px] shadow-none placeholder:font-sans placeholder:text-[15px] focus:shadow-none",
            )}
          />
          {draft.trim() ? (
            <Button size="sm" variant="primary" type="submit" disabled={saving}>
              Add
            </Button>
          ) : null}
        </form>
      </div>
    </>
  );
}
