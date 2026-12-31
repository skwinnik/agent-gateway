import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { client, ManagementError } from "../client";
import type { Agent } from "../resources";
import { settings, type Bot, type Group, type Settings, type Topic } from "../telegram/policy";
import { ReadinessPanel, Detect } from "./telegram-checks";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Select } from "./ui/select";

const panel = "grid min-w-0 gap-4 rounded-xl border p-4 shadow-xs sm:p-6";
const grid = "grid min-w-0 gap-4 md:grid-cols-2";
const note = "text-xs leading-5 text-muted-foreground";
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
type Common = Pick<Settings, "agentId" | "busy" | "whoCanApprove" | "steering">;
function list(ids: string[]) {
  return ids.join(", ") || "Nobody";
}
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
    <label className="grid min-w-0 grid-cols-1 content-start gap-1.5 font-medium">
      {label}
      <Select<T | "inherit">
        label={label}
        value={value ?? "inherit"}
        options={inherit ? [{ value: "inherit", label: "Inherit · " + inherit }, ...items] : items}
        onChange={(next) => {
          if ("setOverride" in props) props.setOverride(next === "inherit" ? undefined : next);
          else if (next !== "inherit") props.set(next);
        }}
      />
    </label>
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
  return (
    <div>
      <label className="grid gap-1.5 font-medium">
        {label}
        <Input
          placeholder="Numeric IDs, separated by commas"
          value={ids.join(",")}
          onChange={(e) =>
            set(e.target.value ? e.target.value.split(",").map((v) => v.trim()) : [])
          }
        />
      </label>
      {!ids.length && <p className={note}>Nobody selected</p>}
    </div>
  );
}
function Rules({
  rule,
  parent,
  direct,
  agents,
  set,
}: {
  rule: Partial<Common>;
  parent?: Common;
  direct?: boolean;
  agents: Agent[];
  set: (changes: Partial<Common>) => void;
}) {
  const busy = rule.busy ?? parent!.busy,
    steer = rule.steering ?? parent?.steering;
  const who = rule.whoCanApprove ?? parent!.whoCanApprove;
  const reviewer = parent?.whoCanApprove;
  const owner = parent && ("chatId" in parent ? "group" : "bot");
  const options = Object.fromEntries(
    agents
      .filter((a) => a.available)
      .map((a) => [a.agentId, a.name + " · " + a.agentId.slice(0, 8)]),
  );
  if (rule.agentId && !options[rule.agentId])
    options[rule.agentId] = "Unavailable · " + rule.agentId;
  return (
    <>
      <div className={grid}>
        {!direct && (
          <Choice
            label={parent ? "Agent" : "Default agent"}
            value={rule.agentId}
            options={options}
            inherit={parent && owner + " · " + (options[parent.agentId] ?? "Unavailable")}
            setOverride={(agentId) => set({ agentId })}
          />
        )}
        <Choice
          label="While agent is busy"
          value={rule.busy}
          options={modes}
          inherit={parent && owner + " · " + modes[parent.busy]}
          setOverride={(busy) => set({ busy })}
        />
      </div>
      {busy === "steer" &&
        (direct ? (
          <p className={note}>Any accepted private follow-up can steer.</p>
        ) : (
          steer && (
            <div className="grid gap-3 rounded-lg bg-muted/60 p-4">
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
                        <input
                          type="checkbox"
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
          inherit={
            reviewer &&
            owner +
              " · " +
              approval[reviewer.kind] +
              (reviewer.kind === "selected" ? " · " + list(reviewer.users) : "")
          }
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
            label="Reviewer IDs"
            ids={rule.whoCanApprove.users}
            set={(users) => set({ whoCanApprove: { kind: "selected", users } })}
          />
        )}
      </div>
      <div className={note}>
        {who.kind === "everyone" && (
          <p className="text-amber-900">
            Everyone with access can make persistent choices for other participants.
          </p>
        )}
        <p>Decisions can always be made through the gateway dashboard or management API.</p>
      </div>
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
  const a = rule.audience ?? parent!.audience;
  return (
    <>
      <div className={grid}>
        <Choice
          label="Allowed users"
          options={audiences}
          value={rule.audience?.kind}
          inherit={parent && "group · " + audiences[parent.audience.kind]}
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
          inherit={parent && "group · " + responses[parent.response]}
          setOverride={(response) => set({ response })}
        />
      </div>
      {rule.audience?.kind === "selected" && (
        <Users
          label="Allowed user IDs"
          ids={rule.audience.users}
          set={(users) => set({ audience: { kind: "selected", users } })}
        />
      )}
      <p className={a.kind === "everyone" ? "rounded-lg bg-amber-50 p-3 text-amber-900" : note}>
        Effective audience ·{" "}
        {a.kind === "everyone" ? "Everyone in this location can request work." : list(a.users)}{" "}
        Anyone with access can stop another participant’s request and reset idle history.
      </p>
    </>
  );
}
export function newGroup(chatId: string): Group {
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
  agents,
  reload,
}: {
  bot: Bot;
  agents: Agent[];
  reload: () => Promise<void>;
}) {
  const [draft, update] = useState<{ revision: number; settings: Settings }>();
  const [saving, pending] = useState(false),
    [error, fail] = useState("");
  const s = draft?.settings ?? bot.settings,
    privateRule = s.private;
  const stale = !!draft && draft.revision !== bot.revision;
  const set = (change: Partial<Settings>) => {
    fail("");
    update({ revision: draft?.revision ?? bot.revision, settings: { ...s, ...change } });
  };
  async function save() {
    if (!draft || stale || saving) return;
    const parsed = settings.safeParse(s);
    if (!parsed.success) {
      fail(
        "Check IDs and duplicate rules. Use positive user and topic IDs, negative group IDs and at least one selected steering trigger.",
      );
      return;
    }
    pending(true);
    try {
      await client.editBot(bot.botId, { revision: draft.revision, settings: parsed.data });
      await reload();
      update(undefined);
    } catch (e) {
      fail(
        e instanceof ManagementError
          ? e.message
          : "Save failed. Refresh to check the current revision.",
      );
    } finally {
      pending(false);
    }
  }
  const detect = (kind: "group" | "user" | "topic") => (
    <Detect
      key={kind + bot.revision}
      bot={bot}
      make={newGroup}
      kind={kind}
      disabled={!!draft}
      reload={reload}
    />
  );
  return (
    <fieldset disabled={saving} className="grid min-w-0 gap-5">
      <ReadinessPanel key={bot.revision} bot={bot} />
      <section className={panel}>
        <h2 className="text-lg font-semibold">Bot defaults</h2>
        <Rules rule={s} agents={agents} set={set} />
      </section>
      <section className={panel}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">Private chats</h2>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={privateRule.enabled}
              onChange={(e) => set({ private: { ...privateRule, enabled: e.target.checked } })}
            />
            Enable private chats
          </label>
        </div>
        <p className={note}>
          Private topics · {bot.identity.privateTopics ? "Supported" : "Check BotFather settings"}.
          Each user and topic has separate history with the default agent.
        </p>
        <Users
          label="Allowed users"
          ids={privateRule.users}
          set={(users) => set({ private: { ...privateRule, users } })}
        />
        {detect("user")}
        <Rules
          rule={privateRule}
          parent={s}
          direct
          agents={agents}
          set={(changes) => set({ private: { ...privateRule, ...changes } })}
        />
      </section>
      <section className={panel}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">Allowed chats</h2>
          <Button variant="outline" onClick={() => set({ groups: [...s.groups, newGroup("")] })}>
            <Plus />
            Add group
          </Button>
        </div>
        <p className={note}>
          Group participants share history within each topic. An empty topic selection grants no
          access. Select all topics for a group without topics.
        </p>
        <div className="flex flex-wrap gap-2">
          {detect("group")}
          {detect("topic")}
        </div>
        {bot.identity.privacy !== false && (
          <p className="rounded-lg bg-amber-50 p-3 text-amber-900">
            Privacy mode may hide plain text and original replies. Check membership and privacy
            before enabling.
          </p>
        )}
        {s.groups.map((g, i) => {
          const change = (v: Partial<Group>) =>
            set({ groups: replace(s.groups, i, { ...g, ...v }) });
          return (
            <section key={i} className="grid min-w-0 gap-4 border-t pt-5">
              <div className="flex items-center justify-between gap-2">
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
                <label className="grid gap-1.5 font-medium">
                  Group ID
                  <Input
                    value={g.chatId}
                    placeholder="-100123456789"
                    onChange={(e) => change({ chatId: e.target.value })}
                  />
                </label>
                <Choice
                  label="Topic scope"
                  options={{ all: "All topics", selected: "Selected topics" }}
                  value={g.topicScope}
                  set={(topicScope) => change({ topicScope })}
                />
              </div>
              <Audience rule={g} set={change} />
              <Rules rule={g} parent={s} agents={agents} set={change} />
              {g.topics.map((t, j) => {
                const edit = (values: Partial<Topic>) =>
                  change({ topics: replace(g.topics, j, { ...t, ...values }) });
                return (
                  <div
                    key={j}
                    className="grid min-w-0 gap-4 rounded-lg border-l-4 border-secondary bg-slate-50 p-4"
                  >
                    <div className="flex flex-wrap items-end gap-3">
                      <label className="grid flex-1 gap-1.5 font-medium">
                        Topic ID
                        <Input
                          disabled={t.topicId === "general"}
                          value={t.topicId}
                          onChange={(e) => edit({ topicId: e.target.value })}
                        />
                      </label>
                      <label className="flex h-9 items-center gap-2">
                        <input
                          type="checkbox"
                          checked={t.topicId === "general"}
                          onChange={(e) => edit({ topicId: e.target.checked ? "general" : "" })}
                        />
                        General
                      </label>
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
                        agentId: g.agentId ?? s.agentId,
                        busy: g.busy ?? s.busy,
                        steering: g.steering ?? s.steering,
                        whoCanApprove: g.whoCanApprove ?? s.whoCanApprove,
                      }}
                      agents={agents}
                      set={edit}
                    />
                  </div>
                );
              })}
              <Button
                className="justify-self-start"
                variant="outline"
                onClick={() => change({ topics: [...g.topics, { topicId: "" }] })}
              >
                <Plus />
                Add topic
              </Button>
            </section>
          );
        })}
      </section>
      {draft && (
        <div className="sticky bottom-2 z-10 flex flex-wrap items-center justify-end gap-3 rounded-xl border bg-background p-3 shadow-lg">
          {(error || stale) && (
            <p className="min-w-0 flex-1 text-destructive" role="alert">
              {stale ? "This bot changed. Discard edits and review the current revision." : error}
            </p>
          )}
          <Button
            variant="outline"
            onClick={() => {
              update(undefined);
              fail("");
              void reload();
            }}
          >
            Discard edits
          </Button>
          <Button disabled={stale} onClick={save}>
            {saving ? "Saving…" : "Save settings"}
          </Button>
        </div>
      )}
    </fieldset>
  );
}
