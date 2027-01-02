import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Input, Select } from "@agent-gateway/ui-kit";
import { RefreshCw } from "lucide-react";
import { RuntimeError } from "@agent-gateway/protocol";
import { client } from "../client";
import { ManagementError } from "../client-errors";
import type { ModelSelection } from "../provider-contract";
import { useResource } from "../hooks/use-resource";
import { listLabels } from "./list-labels";
import { LoadFailure } from "./loading";

export const blankSelection: ModelSelection = { providerId: "", keyId: null, model: "" };
const field = "grid min-w-0 gap-1.5 font-medium";
function useCatalog(id: string) {
  const providers = useResource(client.listProviders);
  const provider = providers.data?.providers.find((p) => p.providerId === id);
  const needsKey = !!provider && provider.auth.mode !== "none";
  const keys = useResource(
    useCallback(
      async () => (needsKey ? { ...(await client.listProviderKeys(id)), id } : { id, keys: [] }),
      [id, needsKey],
    ),
  );
  const available = keys.data?.id === id ? keys.data.keys : undefined;
  return { provider, providers, keys, available, needsKey };
}
type ModelList = { loading: true } | { models: string[] } | { error: string };
function failureMessage(error: unknown) {
  if (error instanceof RuntimeError && error.code === "unsupported_daemon")
    return "Upgrade the daemon to list models.";
  if (error instanceof RuntimeError && error.code === "daemon_unavailable")
    return "The daemon is offline.";
  if (error instanceof ManagementError && error.code === "provider_auth_failed")
    return "Check the provider key and headers.";
  return "Could not load models.";
}

export function ModelFields({
  daemonId,
  value,
  change,
  validate,
}: {
  daemonId: string;
  value: ModelSelection;
  change: (next: ModelSelection) => void;
  validate: (valid: boolean) => void;
}) {
  const { providerId, keyId, model } = value;
  const { provider, providers, keys, available, needsKey } = useCatalog(providerId);
  const valid =
    !!provider && (needsKey ? !!available?.some((k) => k.keyId === keyId) : keyId === null);
  useEffect(() => {
    validate(valid);
    return () => validate(false);
  }, [valid, validate]);
  const choices = providers.data?.providers ?? [];
  const [manual, setManual] = useState(false);
  const [list, setList] = useState<ModelList>();
  const sequence = useRef(0);

  // Only an operator action may send provider credentials to this daemon.
  async function load(next: ModelSelection) {
    const current = ++sequence.current;
    setList({ loading: true });
    try {
      const result = await client.listProviderModels(next.providerId, {
        daemonId,
        keyId: next.keyId,
      });
      if (current === sequence.current) setList(result);
    } catch (error) {
      if (current === sequence.current) setList({ error: failureMessage(error) });
    }
  }
  function chooseProvider(id: string) {
    const next = { ...blankSelection, providerId: id };
    change(next);
    setManual(false);
    sequence.current++;
    setList(undefined);
    if (choices.find((p) => p.providerId === id)?.auth.mode === "none") void load(next);
  }
  const loading = !!list && "loading" in list;
  const models = list && "models" in list ? list.models : undefined;
  const error = list && "error" in list ? list.error : undefined;
  const options = models?.map((id) => ({ value: id, label: id })) ?? [];
  if (model && !models?.includes(model)) options.unshift({ value: model, label: model });
  return (
    <>
      {providers.failed ? (
        <LoadFailure retry={providers.reload}>Could not load providers.</LoadFailure>
      ) : (
        <label className={field}>
          Provider
          <Select
            label="Provider"
            placeholder="Select a provider"
            value={providerId}
            options={Array.from(
              listLabels(choices.map((p) => [p.providerId, p.name])),
              ([value, label]) => ({ value, label }),
            )}
            onChange={chooseProvider}
          />
        </label>
      )}
      {providers.data && (!choices.length || (providerId && !provider)) && (
        <p>
          {providerId && "Provider unavailable. "}
          <a className="underline" href="#/providers">
            {choices.length ? "Manage providers" : "Add a provider"}
          </a>
        </p>
      )}
      {needsKey &&
        (keys.failed ? (
          <LoadFailure retry={keys.reload}>Could not load keys.</LoadFailure>
        ) : (
          <>
            <label className={field}>
              Key
              <Select
                label="Key"
                value={keyId ?? ""}
                placeholder="Select a key"
                options={Array.from(
                  listLabels((available ?? []).map((k) => [k.keyId, k.name])),
                  ([value, label]) => ({ value, label }),
                )}
                onChange={(id) => {
                  const next = { ...value, keyId: id };
                  change(next);
                  void load(next);
                }}
              />
            </label>
            {available && !available.length && (
              <p>
                Add a key in{" "}
                <a className="underline" href="#/providers">
                  Providers
                </a>
                .
              </p>
            )}
          </>
        ))}
      {(valid || model) && (
        <div className="grid min-w-0 gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium">{manual ? "Model ID" : "Model"}</span>
            <Button
              type="button"
              variant="link"
              size="xs"
              className="px-0"
              onClick={() => setManual(!manual)}
            >
              {manual ? "Choose from list" : "Enter ID manually"}
            </Button>
          </div>
          {manual ? (
            <Input
              required
              aria-label="Model ID"
              value={model}
              maxLength={256}
              onChange={(e) => change({ ...value, model: e.target.value })}
            />
          ) : (
            <div className="flex min-w-0 items-center gap-2">
              <div className="min-w-0 flex-1">
                <Select
                  label="Model"
                  placeholder={loading ? "Loading models…" : "Select a model"}
                  value={model}
                  options={options}
                  disabled={!valid || !models?.length}
                  onChange={(id) => change({ ...value, model: id })}
                />
              </div>
              {!error && (
                <Button
                  type="button"
                  size="icon"
                  variant="outline"
                  aria-label="Refresh models"
                  title="Refresh models"
                  disabled={!valid || loading}
                  onClick={() => void load(value)}
                >
                  <RefreshCw className={loading ? "animate-spin" : undefined} />
                </Button>
              )}
            </div>
          )}
          {!manual && loading && (
            <span role="status" className="sr-only">
              Loading models…
            </span>
          )}
          {!manual && models?.length === 0 && (
            <p role="status" className="text-xs text-muted-foreground">
              No models returned.
            </p>
          )}
          {!manual && error && valid && (
            <LoadFailure className="m-0 sm:mx-0" retry={() => void load(value)}>
              {error}
            </LoadFailure>
          )}
        </div>
      )}
    </>
  );
}
export function ModelSummary({ selection }: { selection: ModelSelection }) {
  const { provider, available } = useCatalog(selection.providerId);
  const key = available?.find((k) => k.keyId === selection.keyId);
  return (
    <div className="grid gap-1 wrap-anywhere">
      <strong>{selection.model}</strong>
      <dl className="flex flex-wrap gap-x-4 gap-y-1 text-label">
        <div className="flex gap-1.5">
          <dt className="text-muted-foreground">Provider</dt>
          <dd>{provider?.name ?? selection.providerId}</dd>
        </div>
        {selection.keyId && (
          <div className="flex gap-1.5">
            <dt className="text-muted-foreground">Key</dt>
            <dd>{key?.name ?? selection.keyId}</dd>
          </div>
        )}
      </dl>
    </div>
  );
}
