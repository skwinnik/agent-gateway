import { Alert } from "@agent-gateway/ui-kit";
import { scopeKey, type Assignment, type AssignmentConflict } from "../telegram/policy";
import { sameAudience, type AssignmentChange, type AssignmentLabels } from "./telegram-assignments";

type Labels = { labels: AssignmentLabels };

export function AssignmentHeading({
  scope,
  labels: { directory },
}: Labels & { scope: Assignment | AssignmentConflict }) {
  return (
    <h4 className="grid gap-0.5 font-semibold">
      <span className="text-xs font-medium text-muted-foreground">
        {scope.kind === "private" ? "Private user" : directory.group(scope.chatId)}
      </span>
      {scope.kind === "private"
        ? directory.user(scope.userId)
        : scope.kind === "all"
          ? "All topics"
          : directory.topic(scope.chatId, scope.topicId)}
    </h4>
  );
}

function Fact({ label, value, changed }: { label: string; value: string; changed?: boolean }) {
  return (
    <div
      className={
        changed
          ? "grid grid-cols-[6rem_1fr] gap-2 font-semibold text-primary"
          : "grid grid-cols-[6rem_1fr] gap-2"
      }
    >
      <dt className={changed ? undefined : "text-muted-foreground"}>{label}</dt>
      <dd>
        {changed && <span className="sr-only">Changed to </span>}
        {value}
      </dd>
    </div>
  );
}

function state(enabled: boolean) {
  return enabled ? "Enabled" : "Disabled";
}

function AssignmentFacts({
  assignment: a,
  labels,
  before,
}: Labels & { assignment: Assignment; before?: Assignment }) {
  const available = labels.available(a.ownerId);
  const inactive = !available || !a.enabled || (a.kind === "private" && !a.privateEnabled);
  return (
    <>
      <dl className="grid gap-1">
        <Fact
          label="Agent"
          value={labels.agent(a.ownerId)}
          changed={before && before.ownerId !== a.ownerId}
        />
        {!available && <Fact label="Availability" value="Unavailable" />}
        <Fact
          label="Connection"
          value={state(a.enabled)}
          changed={before && before.enabled !== a.enabled}
        />
        {a.kind === "private" ? (
          <Fact
            label="Private chats"
            value={state(a.privateEnabled)}
            changed={before?.kind === "private" && before.privateEnabled !== a.privateEnabled}
          />
        ) : (
          <Fact
            label="Audience"
            value={labels.audience(a.audience)}
            changed={before && !sameAudience(before.audience, a.audience)}
          />
        )}
      </dl>
      {inactive && (
        <p className="mt-2 text-label text-amber-900">
          Reserved. No requests can reach this agent.
        </p>
      )}
    </>
  );
}

export function AssignmentCard({
  assignment,
  labels,
  caption,
}: Labels & { assignment: Assignment; caption?: string }) {
  return (
    <section className="grid min-w-0 gap-2 rounded-md bg-muted p-3 text-sm wrap-anywhere">
      {caption && <p className="font-medium">{caption}</p>}
      <AssignmentHeading scope={assignment} labels={labels} />
      <AssignmentFacts assignment={assignment} labels={labels} />
    </section>
  );
}

export function AssignmentReview({ changes, labels }: Labels & { changes: AssignmentChange[] }) {
  const changingAgent = changes.some(
    ({ before, after }) => after && before.ownerId !== after.ownerId,
  );
  return (
    <div className="@container grid min-w-0 grid-cols-1 gap-3 text-sm wrap-anywhere">
      {changes.map((change) => {
        const { before, after } = change;
        return (
          <section key={scopeKey(before)} className="grid min-w-0 gap-3 rounded-lg border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <AssignmentHeading scope={before} labels={labels} />
              <span className="text-label text-muted-foreground">
                {change.kind === "move" ? "Move" : "Release topic"}
              </span>
            </div>
            <div className="grid min-w-0 grid-cols-1 gap-2 @lg:grid-cols-2">
              <section aria-label="Before" className="min-w-0 rounded-md bg-muted/60 p-2.5">
                <h5 className="mb-2 font-semibold">Before</h5>
                <AssignmentFacts assignment={before} labels={labels} />
              </section>
              <section aria-label="After" className="min-w-0 rounded-md bg-secondary/60 p-2.5">
                <h5 className="mb-2 font-semibold">After</h5>
                {after ? (
                  <>
                    <AssignmentFacts assignment={after} labels={labels} before={before} />
                    {change.kind === "release" && (
                      <p className="mt-2 font-medium">Inherits All topics</p>
                    )}
                  </>
                ) : (
                  <strong>No access</strong>
                )}
              </section>
            </div>
            {change.kind === "move" &&
              change.unchanged.map((topic) => (
                <AssignmentCard
                  key={scopeKey(topic)}
                  caption="Unchanged reservation"
                  assignment={topic}
                  labels={labels}
                />
              ))}
          </section>
        );
      })}
      {changingAgent && (
        <Alert tone="warning">
          Changing agents stops work in the affected chats. The next eligible request starts a new
          conversation. Earlier history stays in Chats.
        </Alert>
      )}
    </div>
  );
}
