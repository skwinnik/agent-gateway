import { createContext, useContext, useRef, useState } from "react";
import { listLabels } from "./list-labels";
import { directoryLabels, type DirectoryLabels } from "./telegram-labels";
import { LoadFailure } from "./loading";
import { useResource } from "../hooks/use-resource";
import { Trash2, X } from "lucide-react";
import { client, ManagementError } from "../client";
import type { Agent, BotAccount, ConnectionRecord, AssignmentSummary } from "../resources";
import {
  settings,
  scopeKey,
  type AssignmentConflict,
  type Group,
  type Settings,
  type Topic,
} from "../telegram/policy";
import { AssignmentHeading, AssignmentReview, AssignmentCard } from "./telegram-assignment-review";
import { assignmentLabels, exceptions, planSettings } from "./telegram-assignments";
import { DirectoryDialog, ReadinessPanel } from "./telegram-checks";
import {
  Alert,
  Button,
  Checkbox,
  Select,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@agent-gateway/ui-kit";

const panel = "grid min-w-0 grid-cols-1 gap-3 border-t pt-3";
const grid = "grid min-w-0 grid-cols-1 gap-3 @xl:grid-cols-2";
const note = "text-xs leading-4 wrap-anywhere text-muted-foreground";
const approval = {
  everyone: "Everyone with access",
  author: "Request author only",
  selected: "Selected users",
  nobody: "Nobody",
};
const responses = { addressed: "Mentions and replies", all: "All messages" };
const modes = { steer: "Steer", queue: "Queue" };
const audiences = { selected: "Selected users", everyone: "Everyone" };
const triggers = {
  mention: "Mention this bot",
  original: "Reply to original request",
  bot: "Reply to this bot",
};
type Trigger = keyof typeof triggers;
type Common = Pick<Settings, "busy" | "whoCanApprove" | "steering">;
function Choice<T extends string>(
  props: { label: string; options: Record<T, string> } & (
    | { value: T; set: (value: T) => void }
    | { inherit: string | undefined; value?: T; setOverride: (value: T | undefined) => void }
  ),
) {
  const { label, options, value } = props;
  const items = (Object.keys(options) as T[]).map((key) => ({ value: key, label: options[key] }));
  const inherit = "inherit" in props && props.inherit;
  return (
    <label className="grid min-w-0 grid-cols-1 content-start gap-1 font-medium">
      {label}
      <Select<T | "inherit">
        label={label}
        value={value ?? "inherit"}
        options={inherit ? [{ value: "inherit", label: "Inherit: " + inherit }, ...items] : items}
        onChange={(next) => {
          if ("setOverride" in props) props.setOverride(next === "inherit" ? undefined : next);
          else if (next !== "inherit") props.set(next);
        }}
      />
    </label>
  );
}
const DirectoryContext = createContext<{
  labels: DirectoryLabels;
  bot: BotAccount;
  reload: () => Promise<void>;
  stale: boolean;
} | null>(null);
function DirectoryPicker({
  label,
  kind,
  chatId,
  selected,
  used,
  onChoose,
}: {
  label: string;
  kind: "user" | "group" | "topic";
  chatId?: string;
  selected?: string;
  used: string[];
  onChoose: (id: string) => void;
}) {
  const { labels, bot, reload, stale } = useContext(DirectoryContext)!;
  const [origin, open] = useState<BotAccount>();
  const [duplicate, warn] = useState(false);
  const trigger = useRef<HTMLLabelElement>(null);
  const options = labels
    .options(kind, chatId)
    .filter((o) => o.value === selected || !used.includes(o.value));
  if (selected && !options.some((o) => o.value === selected))
    options.push({ value: selected, label: labels.group(selected) });
  if (!stale) options.push({ value: "add", label: "Add " + kind });
  function choose(id: string) {
    warn(false);
    if (id === "add") open(bot);
    else if (used.includes(id)) warn(id !== selected);
    else onChoose(id);
  }
  return (
    <>
      <label ref={trigger} className="grid min-w-0 grid-cols-1 gap-1 font-medium">
        {label}
        <Select
          label={label}
          value={selected}
          options={options}
          placeholder={"Choose a " + kind}
          onChange={choose}
        />
      </label>
      {duplicate && (
        <p role="status" className={note}>
          This {kind} is already selected.
        </p>
      )}
      {origin && !stale && origin.revision === bot.revision && origin.botId === bot.botId && (
        <DirectoryDialog
          bots={[origin]}
          target={{ kind, chatId }}
          returnFocus={() =>
            trigger.current?.querySelector<HTMLElement>('[role="combobox"]')?.focus()
          }
          onClose={() => open(undefined)}
          onSave={(entry) => {
            open(undefined);
            void reload();
            if (entry.kind !== kind || (entry.kind === "topic" && entry.chatId !== chatId)) return;
            choose(
              entry.kind === "group"
                ? entry.chatId
                : entry.kind === "user"
                  ? entry.userId
                  : entry.topicId,
            );
          }}
        />
      )}
    </>
  );
}
function Users({
  label,
  ids,
  set,
}: {
  label: string;
  ids: string[];
  set: (ids: string[]) => void;
}) {
  const { labels } = useContext(DirectoryContext)!;
  const names = listLabels(ids.map((id) => [id, labels.user(id)]));
  return (
    <div className="grid min-w-0 gap-2">
      <DirectoryPicker label={label} kind="user" used={ids} onChoose={(id) => set([...ids, id])} />
      {ids.length ? (
        <ul className="flex flex-wrap gap-2">
          {ids.map((id) => (
            <li
              key={id}
              className="flex max-w-full items-center gap-1 rounded-md bg-secondary py-1 pr-1 pl-2 text-label"
            >
              <span className="wrap-anywhere">{names.get(id)}</span>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={"Remove user " + names.get(id)}
                onClick={() => set(ids.filter((value) => value !== id))}
              >
                <X />
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className={note}>Nobody selected</p>
      )}
    </div>
  );
}
function Rules({
  rule,
  parent,
  direct,
  set,
}: {
  rule: Partial<Common>;
  parent?: Common;
  direct?: boolean;
  set: (changes: Partial<Common>) => void;
}) {
  const busy = rule.busy ?? parent!.busy,
    steer = rule.steering ?? parent?.steering;
  const who = rule.whoCanApprove ?? parent!.whoCanApprove;
  const reviewer = parent?.whoCanApprove;
  const owner = parent && ("chatId" in parent ? "group" : "connection");
  return (
    <>
      <div className={grid}>
        <Choice
          label="While agent is busy"
          value={rule.busy}
          options={modes}
          inherit={parent && modes[parent.busy]}
          setOverride={(busy) => set({ busy })}
        />
      </div>
      {busy === "steer" &&
        (direct ? (
          <p className={note}>Any accepted private follow-up can steer.</p>
        ) : (
          steer && (
            <div className="grid gap-3 rounded-md bg-muted/60 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong>Group steering</strong>
                {parent &&
                  (rule.steering ? (
                    <Button variant="link" size="sm" onClick={() => set({ steering: undefined })}>
                      Reset to inherit
                    </Button>
                  ) : (
                    <span className={note}>Inherited from {owner}</span>
                  ))}
              </div>
              <div className={grid}>
                <Choice
                  label="Who can steer"
                  value={steer.who}
                  options={{ author: "Request author only", everyone: "Everyone with access" }}
                  set={(who) => set({ steering: { ...steer, who } })}
                />
                <Choice
                  label="Steer on"
                  value={steer.triggers === "any" ? "any" : "triggers"}
                  options={{ any: "Any accepted message", triggers: "Selected triggers" }}
                  set={(v) =>
                    set({
                      steering: {
                        ...steer,
                        triggers: v === "any" ? "any" : ["mention", "original"],
                      },
                    })
                  }
                />
              </div>
              {steer.triggers !== "any" && (
                <div className="flex flex-wrap gap-4">
                  {(Object.keys(triggers) as Trigger[]).map((t) => {
                    const active = steer.triggers === "any" ? [] : steer.triggers;
                    return (
                      <label key={t} className="flex items-center gap-2">
                        <Checkbox
                          checked={active.includes(t)}
                          onChange={(e) =>
                            set({
                              steering: {
                                ...steer,
                                triggers: e.target.checked
                                  ? [...active, t]
                                  : active.filter((v) => v !== t),
                              },
                            })
                          }
                        />
                        {triggers[t]}
                      </label>
                    );
                  })}
                </div>
              )}
              <p className={note}>
                An eligible reply to the active original request can steer without a mention. Other
                admitted messages wait. Unsupported agents use Queue.
              </p>
            </div>
          )
        ))}
      <div className={grid}>
        <Choice
          label="Who can approve in Telegram"
          value={rule.whoCanApprove?.kind}
          options={approval}
          inherit={reviewer && approval[reviewer.kind]}
          setOverride={(kind) =>
            set({
              whoCanApprove: !kind
                ? undefined
                : kind === "selected"
                  ? { kind, users: [] }
                  : { kind },
            })
          }
        />
        {rule.whoCanApprove?.kind === "selected" && (
          <Users
            label="Selected approvers"
            ids={rule.whoCanApprove.users}
            set={(users) => set({ whoCanApprove: { kind: "selected", users } })}
          />
        )}
      </div>
      {who.kind === "everyone" && (
        <p className="text-xs leading-4 text-amber-900">
          Everyone with access can make persistent choices for other participants.
        </p>
      )}
    </>
  );
}
function Audience({
  rule,
  parent,
  set,
}: {
  rule: Topic | Group;
  parent?: Group;
  set: (changes: Partial<Topic>) => void;
}) {
  const { labels } = useContext(DirectoryContext)!;
  const a = rule.audience ?? parent!.audience;
  const members =
    a.kind === "selected" ? a.users.map(labels.user).join(", ") || "Nobody" : "Everyone";
  return (
    <>
      <div className={grid}>
        <Choice
          label="Allowed users"
          options={audiences}
          value={rule.audience?.kind}
          inherit={parent && audiences[parent.audience.kind]}
          setOverride={(kind) =>
            set({
              audience: !kind ? undefined : kind === "everyone" ? { kind } : { kind, users: [] },
            })
          }
        />
        <Choice
          label="Respond to"
          options={responses}
          value={rule.response}
          inherit={parent && responses[parent.response]}
          setOverride={(response) => set({ response })}
        />
      </div>
      {rule.audience?.kind === "selected" && (
        <Users
          label="Audience members"
          ids={rule.audience.users}
          set={(users) => set({ audience: { kind: "selected", users } })}
        />
      )}
      <p
        className={
          a.kind === "everyone"
            ? "rounded-md bg-amber-50 px-3 py-2 text-label text-amber-900"
            : note
        }
      >
        {"topicScope" in rule && rule.topicScope === "selected" ? (
          <>
            <span className="block font-medium">Default audience for selected topics</span>
            <span className="block">{members}</span> Only listed topics can grant access. Check each
            topic’s overrides.
          </>
        ) : (
          <>
            <span className="block font-medium">Effective audience</span>
            <span className="block">{members}</span>
            Anyone with access can stop another participant’s request and reset idle history.
          </>
        )}
      </p>
    </>
  );
}
function newGroup(chatId: string): Group {
  return {
    chatId,
    topicScope: "selected",
    topics: [],
    audience: { kind: "selected", users: [] },
    response: "addressed",
  };
}
function replace<T>(items: T[], index: number, value?: T) {
  return value
    ? items.map((old, i) => (i === index ? value : old))
    : items.filter((_, i) => i !== index);
}
export function SettingsEditor({
  bot,
  connection,
  summary,
  agents,
  reload,
}: {
  bot: BotAccount;
  connection: ConnectionRecord;
  summary: AssignmentSummary;
  agents: Agent[];
  reload: () => Promise<void>;
}) {
  const directory = useResource(client.getDirectory);
  const [conflict, setConflict] = useState<AssignmentConflict>();
  const [draft, update] = useState<{ revision: number; settings: Settings }>();
  const [saving, pending] = useState(false),
    [error, fail] = useState("");
  const s = draft?.settings ?? connection.settings,
    privateRule = s.private;
  const [review, showReview] = useState(false);
  const [blocked, block] = useState(false);
  const stale =
    bot.botId !== connection.botId ||
    summary.botId !== connection.botId ||
    bot.revision !== connection.revision ||
    summary.revision !== connection.revision ||
    (!!draft && draft.revision !== connection.revision);
  const labels = directoryLabels(directory.data, summary.assignments);
  const assignments = assignmentLabels(agents, bot.connectedAgentIds, labels);
  const parsed = settings.safeParse(s);
  const plan =
    draft && parsed.success && !stale
      ? planSettings(summary.assignments, connection, parsed.data)
      : undefined;
  const confirm = plan && plan.changes.length > 0;
  const set = (change: Partial<Settings>) => {
    if (blocked) return;
    fail("");
    update({ revision: draft?.revision ?? connection.revision, settings: { ...s, ...change } });
  };
  async function save() {
    if (!draft || stale || saving || blocked) return;
    if (!plan) {
      fail("Check for duplicate rules and select at least one steering trigger.");
      return;
    }
    if (confirm && !review) {
      showReview(true);
      return;
    }
    pending(true);
    try {
      await client.editConnection(connection.agentId, bot.botId, {
        revision: draft.revision,
        settings: draft.settings,
        ...(plan.moves.length && { moves: plan.moves }),
      });
      await reload();
      update(undefined);
    } catch (e) {
      if (
        e instanceof ManagementError &&
        [
          "telegram_assignment_conflict",
          "telegram_bot_changed",
          "telegram_connection_not_found",
        ].includes(e.code)
      ) {
        block(true);
        setConflict(e.conflict);
        fail(e.conflict ? "Assignment conflict" : e.message);
        return;
      }
      fail(
        e instanceof ManagementError
          ? e.message
          : "Save failed. Refresh to check the current revision.",
      );
    } finally {
      showReview(false);
      pending(false);
    }
  }
  return (
    <DirectoryContext.Provider
      value={{ labels, bot, reload: directory.reload, stale: stale || blocked }}
    >
      <ReadinessPanel key={bot.revision} bot={bot} agentId={connection.agentId} labels={labels} />
      <fieldset
        disabled={saving}
        className="@container grid min-w-0 grid-cols-1 gap-3 wrap-anywhere"
      >
        <header className="grid gap-1">
          <h2 className="text-base font-medium">Settings for @{bot.identity.usernames[0]}</h2>
          <p>{assignments.agent(connection.agentId)}</p>
          {!assignments.available(connection.agentId) && <p className={note}>Unavailable</p>}
        </header>
        {directory.failed && (
          <LoadFailure retry={directory.reload} retryLabel="Retry directory">
            Could not load saved users and groups.
          </LoadFailure>
        )}
        {stale && !draft && (
          <Alert tone="warning">
            This bot changed.{" "}
            <Button variant="link" onClick={reload}>
              Reload assignments
            </Button>
          </Alert>
        )}
        <section className={panel}>
          <h2 className="font-semibold">Connection defaults</h2>
          <Rules rule={s} set={set} />
        </section>
        <section className={panel}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">Private chats</h2>
            <label className="flex items-center gap-2">
              <Checkbox
                checked={privateRule.enabled}
                onChange={(e) => set({ private: { ...privateRule, enabled: e.target.checked } })}
              />
              Enable private chats
            </label>
          </div>
          <p className={note}>
            {bot.identity.privateTopics
              ? "Private topics are supported."
              : "Check private topics in BotFather."}{" "}
            Each user and topic has separate history on this connection.
          </p>
          <Users
            label="Private users"
            ids={privateRule.users}
            set={(users) => set({ private: { ...privateRule, users } })}
          />
          {!privateRule.enabled && <p className={note}>Private chats are disabled.</p>}
          <Rules
            rule={privateRule}
            parent={s}
            direct
            set={(changes) => set({ private: { ...privateRule, ...changes } })}
          />
        </section>
        <section className={panel}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">Allowed chats</h2>
            <div className="w-full @lg:w-64">
              <DirectoryPicker
                label="Choose group"
                kind="group"
                used={s.groups.map((g) => g.chatId)}
                onChoose={(id) => set({ groups: [...s.groups, newGroup(id)] })}
              />
            </div>
          </div>
          <p className={note}>
            Group participants share history within each topic. An empty topic selection grants no
            access. Select all topics for a group without topics.
          </p>
          {bot.identity.privacy !== false && (
            <p className="rounded-md bg-amber-50 px-3 py-2 text-label text-amber-900">
              Privacy mode may hide plain text and original replies. Check membership and privacy
              before enabling.
            </p>
          )}
          {s.groups.map((g, i) => {
            const change = (v: Partial<Group>) =>
              set({ groups: replace(s.groups, i, { ...g, ...v }) });
            return (
              <section key={i} className="grid min-w-0 gap-3 border-t pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-semibold">Group {i + 1}</h3>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => set({ groups: replace(s.groups, i) })}
                  >
                    <Trash2 />
                    Remove group
                  </Button>
                </div>
                <div className={grid}>
                  <DirectoryPicker
                    label="Group"
                    kind="group"
                    selected={g.chatId}
                    used={s.groups.map((group) => group.chatId)}
                    onChoose={(id) => {
                      if (id !== g.chatId) set({ groups: replace(s.groups, i, newGroup(id)) });
                    }}
                  />
                  <Choice
                    label="Topic scope"
                    options={{ all: "All topics", selected: "Selected topics" }}
                    value={g.topicScope}
                    set={(topicScope) => change({ topicScope })}
                  />
                </div>
                {g.topicScope === "all" &&
                  exceptions(plan?.assignments ?? summary.assignments, g.chatId).map((a) => (
                    <AssignmentCard
                      key={scopeKey(a)}
                      assignment={a}
                      labels={assignments}
                      caption="Reserved exception"
                    />
                  ))}
                <Audience rule={g} set={change} />
                <Rules rule={g} parent={s} set={change} />
                {g.topics.map((t, j) => {
                  const edit = (values: Partial<Topic>) =>
                    change({ topics: replace(g.topics, j, { ...t, ...values }) });
                  return (
                    <div
                      key={t.topicId}
                      className="grid min-w-0 gap-3 rounded-md border-l-2 border-secondary bg-muted/50 p-3"
                    >
                      <div className="flex flex-wrap items-end gap-3">
                        <strong className="min-w-0 flex-1 self-center wrap-anywhere">
                          {labels.topic(g.chatId, t.topicId)}
                        </strong>
                        <Button
                          variant="ghost"
                          onClick={() => change({ topics: replace(g.topics, j) })}
                        >
                          Remove topic
                        </Button>
                      </div>
                      <Audience rule={t} parent={g} set={edit} />
                      <Rules
                        rule={t}
                        parent={{
                          ...s,
                          ...g,
                          busy: g.busy ?? s.busy,
                          steering: g.steering ?? s.steering,
                          whoCanApprove: g.whoCanApprove ?? s.whoCanApprove,
                        }}
                        set={edit}
                      />
                    </div>
                  );
                })}
                <DirectoryPicker
                  label="Choose topic"
                  kind="topic"
                  chatId={g.chatId}
                  used={g.topics.map((t) => t.topicId)}
                  onChoose={(topicId) => change({ topics: [...g.topics, { topicId }] })}
                />
              </section>
            );
          })}
        </section>
        {plan && confirm && <AssignmentReview changes={plan.changes} labels={assignments} />}
        {review && plan && (
          <Dialog
            open
            onOpenChange={(v) => {
              if (!saving) showReview(v);
            }}
          >
            <DialogContent className="sm:max-w-2xl" showCloseButton={!saving}>
              <DialogHeader>
                <DialogTitle>
                  {plan.moves.length ? "Move assignments" : "Release topics"}
                </DialogTitle>
                <DialogDescription>@{bot.identity.usernames[0]}</DialogDescription>
              </DialogHeader>
              <AssignmentReview changes={plan.changes} labels={assignments} />
              <DialogFooter>
                <Button disabled={saving} variant="outline" onClick={() => showReview(false)}>
                  Cancel
                </Button>
                <Button disabled={saving} onClick={save}>
                  {plan.moves.length ? "Confirm move" : "Confirm release"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        )}
        {draft && (
          <div className="sticky bottom-0 z-10 flex max-h-[45dvh] flex-wrap items-center justify-end gap-2 overflow-y-auto border-t bg-background py-2">
            {(error || stale) && (
              <Alert tone="danger" className="min-w-0 flex-1 basis-52">
                {stale ? (
                  "This bot changed. Discard edits and review the current revision."
                ) : (
                  <>
                    {conflict ? (
                      <>
                        <AssignmentHeading scope={conflict} labels={assignments} />
                        <p>Reserved by {assignments.agent(conflict.ownerId)}</p>
                      </>
                    ) : (
                      error
                    )}
                    {blocked && <p>Discard edits and reload to review the saved assignments.</p>}
                  </>
                )}
              </Alert>
            )}
            <Button
              variant="outline"
              onClick={() => {
                update(undefined);
                block(false);
                setConflict(undefined);
                showReview(false);
                fail("");
                void reload();
              }}
            >
              Discard edits
            </Button>
            <Button disabled={stale || blocked} onClick={save}>
              {saving
                ? "Saving…"
                : plan?.moves.length
                  ? "Review move"
                  : plan?.changes.length
                    ? "Review release"
                    : "Save settings"}
            </Button>
          </div>
        )}
      </fieldset>
    </DirectoryContext.Provider>
  );
}
