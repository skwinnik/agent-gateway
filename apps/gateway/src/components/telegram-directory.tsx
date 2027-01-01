import { useState } from "react";
import { DirectoryDialog, type DirectoryTarget } from "./telegram-checks";
import { Plus, Hash, UserRound, UsersRound, ArrowLeft } from "lucide-react";
import { Button } from "@agent-gateway/ui-kit";
import { client } from "../client";
import { LoadFailure } from "./loading";
import { useResource } from "../hooks/use-resource";
import { directoryLabels } from "./telegram-labels";

const panel = "min-w-0 divide-y rounded-xl border shadow-xs";
const heading = "flex flex-wrap items-center justify-between gap-2 px-5 py-4";
const badge = "rounded-md bg-muted px-2 py-0.5 text-xs text-muted-foreground";
const empty = "px-5 py-8 text-center text-muted-foreground";

export function TelegramDirectory() {
  const { data, failed, reload } = useResource(client.getDirectory);
  const labels = directoryLabels(data);
  const accounts = useResource(client.listBots);
  const [target, select] = useState<DirectoryTarget>();
  const bots = accounts.data?.bots ?? [];
  const add = (kind: DirectoryTarget["kind"], chatId?: string) =>
    bots.length > 0 && (
      <Button size="sm" variant="outline" onClick={() => select({ kind, chatId })}>
        <Plus /> Add {kind}
      </Button>
    );
  return (
    <div className="mx-auto grid min-w-0 max-w-5xl gap-6 text-sm">
      <a
        href="#/gateways/telegram"
        className="flex w-fit items-center gap-2 text-muted-foreground hover:text-primary"
      >
        <ArrowLeft size={15} />
        Telegram bots
      </a>
      <header>
        <h1 className="text-3xl font-semibold tracking-tight">Users &amp; Groups</h1>
        <p className="mt-1.5 text-muted-foreground">
          Save Telegram identities once for all bots. Grant access separately in each agent’s
          settings.
        </p>
      </header>
      {accounts.failed ? (
        <LoadFailure retry={accounts.reload} retryLabel="Retry bots">
          Could not load bots.
        </LoadFailure>
      ) : (
        accounts.data &&
        !accounts.data.bots.length && (
          <p className="rounded-lg border bg-muted/40 p-4">
            <a
              className="font-semibold text-primary underline-offset-4 hover:underline"
              href="#/gateways/telegram"
            >
              Add bot
            </a>{" "}
            to detect a user, group or topic.
          </p>
        )
      )}
      {failed ? (
        <LoadFailure retry={reload}>Could not load users and groups.</LoadFailure>
      ) : !data ? (
        <p role="status">Loading users and groups…</p>
      ) : (
        <div className="grid min-w-0 items-start gap-5 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <section className={panel} aria-label="Users">
            <div className={heading}>
              <h2 className="flex items-center gap-2 text-lg font-semibold">
                Users <span className={badge}>{data.users.length}</span>
              </h2>
              {add("user")}
            </div>
            {!data.users.length && <p className={empty}>No saved users yet</p>}
            {data.users.map((u) => (
              <div key={u.userId} className="flex items-center gap-3 px-5 py-4">
                <span className="rounded-full bg-secondary p-2 text-primary">
                  <UserRound size={17} />
                </span>
                <span className="min-w-0 flex-1 font-medium wrap-anywhere">
                  {labels.user(u.userId)}
                </span>
              </div>
            ))}
          </section>
          <section className={panel} aria-label="Groups">
            <div className={heading}>
              <h2 className="flex items-center gap-2 text-lg font-semibold">
                Groups <span className={badge}>{data.groups.length}</span>
              </h2>
              <div className="flex flex-wrap gap-2">
                {add("group")}
                {add("topic")}
              </div>
            </div>
            {!data.groups.length && <p className={empty}>No saved groups yet</p>}
            {data.groups.map((g) => (
              <div key={g.chatId} className="px-5 py-4">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="rounded-lg bg-secondary p-2 text-primary">
                    <UsersRound size={18} />
                  </span>
                  <span className="min-w-0 flex-1 font-medium wrap-anywhere">
                    {labels.group(g.chatId)}
                  </span>
                  {add("topic", g.chatId)}
                </div>
                {!!g.topics.length && (
                  <ul className="mt-3 ml-4 grid gap-2 border-l pl-6">
                    {g.topics.map((t) => (
                      <li
                        key={t.topicId}
                        className="flex items-center gap-2 rounded-lg bg-muted/50 px-3 py-2"
                      >
                        <Hash size={15} className="text-muted-foreground" />
                        <span className="min-w-0 wrap-anywhere">
                          {labels.topic(g.chatId, t.topicId)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </section>
        </div>
      )}
      {target && (
        <DirectoryDialog
          target={target}
          bots={bots}
          onClose={() => select(undefined)}
          onSave={() => {
            select(undefined);
            void reload();
          }}
        />
      )}
    </div>
  );
}
