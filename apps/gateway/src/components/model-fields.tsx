import { useCallback, useEffect } from "react";
import { Input, Select } from "@agent-gateway/ui-kit";
import { client } from "../client";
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
export function ModelFields({
  value,
  change,
  validate,
}: {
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
  return (
    <>
      <p className="text-xs text-muted-foreground">
        Pi uses a private workspace managed by the daemon.
      </p>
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
            onChange={(id) => change({ ...blankSelection, providerId: id })}
          />
        </label>
      )}
      {providers.data && (!choices.length || (providerId && !provider)) && (
        <p>
          No matching provider.{" "}
          <a className="underline" href="#/providers">
            Manage providers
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
                onChange={(id) => change({ ...value, keyId: id })}
              />
            </label>
            {available && !available.length && (
              <p>
                Add a named key in{" "}
                <a className="underline" href="#/providers">
                  Providers
                </a>
                .
              </p>
            )}
          </>
        ))}
      {provider && !needsKey && <p className="text-xs text-muted-foreground">No key required.</p>}
      <label className={field}>
        Model ID
        <Input
          required
          value={model}
          placeholder="Enter the provider’s model ID"
          maxLength={256}
          onChange={(e) => change({ ...value, model: e.target.value })}
        />
      </label>
    </>
  );
}
export function ModelSummary({ selection }: { selection: ModelSelection }) {
  const { provider, available } = useCatalog(selection.providerId);
  const key = available?.find((k) => k.keyId === selection.keyId);
  return (
    <div className="grid gap-1 wrap-anywhere">
      <strong>{selection.model}</strong>
      <span>
        {provider?.name ?? selection.providerId} ·{" "}
        {selection.keyId ? (key?.name ?? selection.keyId) : "No key"}
      </span>
    </div>
  );
}
