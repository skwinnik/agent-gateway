import { useEffect, useRef, useState } from "react";
import { KeyRound, Pencil, Plus, Server, Trash2 } from "lucide-react";
import {
  Alert,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Input,
  Select,
} from "@agent-gateway/ui-kit";
import type { ProviderAuth } from "@agent-gateway/protocol";
import { client, ManagementError } from "../client";
import { editProvider, newProvider, type Provider, type ProviderKey } from "../provider-contract";
import { useResource } from "../hooks/use-resource";
import { LoadFailure, TableSkeleton } from "./loading";

type Item = Provider & { keys: ProviderKey[] };
type Action =
  | { kind: "Add provider" }
  | { kind: "Edit provider" | "Remove provider" | "Add key"; provider: Item }
  | { kind: "Edit key" | "Remove key"; provider: Item; key: ProviderKey };
const schemes = {
  bearer: "Bearer",
  "api-key": "X-API-Key",
  custom: "Custom header",
  none: "No key",
};
const field = "grid min-w-0 gap-1.5 font-medium";
async function load() {
  const { providers } = await client.listProviders();
  return Promise.all(
    providers.map(async (p) => ({ ...p, ...(await client.listProviderKeys(p.providerId)) })),
  );
}
export function Providers({ live = true }: { live?: boolean }) {
  const { data, failed, reload } = useResource(load);
  const [action, show] = useState<Action>();
  const previous = useRef(live);
  useEffect(() => {
    if (!previous.current && live) void reload();
    previous.current = live;
  }, [live, reload]);
  const addProvider = (
    <Button onClick={() => show({ kind: "Add provider" })}>
      <Plus />
      Add provider
    </Button>
  );
  return (
    <div className="mx-auto grid max-w-5xl gap-4 p-4 text-sm sm:p-5">
      {data?.length !== 0 && <div className="justify-self-end">{addProvider}</div>}
      {failed ? (
        <LoadFailure retry={reload}>Could not load providers.</LoadFailure>
      ) : !data ? (
        <TableSkeleton label="providers" />
      ) : !data.length ? (
        <EmptyState icon={<Server />} title="No providers yet" action={addProvider} />
      ) : (
        data.map((provider) => (
          <section
            key={provider.providerId}
            aria-label={provider.name}
            className="min-w-0 rounded-lg border"
          >
            <header className="flex flex-wrap items-center justify-between gap-2 rounded-t-lg border-b bg-muted/40 p-3">
              <div className="grid min-w-0 gap-1 wrap-anywhere">
                <h2 className="font-semibold">{provider.name}</h2>
                <code className="text-xs text-muted-foreground">{provider.baseUrl}</code>
              </div>
              <div className="flex gap-1">
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={"Edit provider " + provider.name}
                  onClick={() => show({ kind: "Edit provider", provider })}
                >
                  <Pencil />
                </Button>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={"Remove provider " + provider.name}
                  onClick={() => show({ kind: "Remove provider", provider })}
                >
                  <Trash2 />
                </Button>
              </div>
            </header>
            <div className="grid gap-3 p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="grid min-w-0 gap-1 text-label wrap-anywhere">
                  <p>
                    <span className="sr-only">Authentication </span>
                    {provider.auth.mode === "none"
                      ? "No key required"
                      : schemes[provider.auth.mode]}
                    {provider.auth.mode === "custom" && (
                      <code className="ml-2 inline-block">{provider.auth.name}</code>
                    )}
                  </p>
                  {!!provider.headers.length && (
                    <p className="flex flex-wrap gap-x-2 text-muted-foreground">
                      <span>Headers</span>
                      {provider.headers.map((h) => (
                        <code key={h.name}>{h.name}</code>
                      ))}
                    </p>
                  )}
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  aria-label={"Add key to " + provider.name}
                  onClick={() => show({ kind: "Add key", provider })}
                >
                  <Plus />
                  Add key
                </Button>
              </div>
              {!provider.keys.length && provider.auth.mode !== "none" && (
                <p className="text-muted-foreground">A key is required to use this provider.</p>
              )}
              {provider.keys.map((key) => (
                <div key={key.keyId} className="flex items-center gap-2">
                  <KeyRound size={15} className="shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 wrap-anywhere">{key.name}</span>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={"Edit key " + key.name}
                    onClick={() => show({ kind: "Edit key", provider, key })}
                  >
                    <Pencil />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={"Remove key " + key.name}
                    onClick={() => show({ kind: "Remove key", provider, key })}
                  >
                    <Trash2 />
                  </Button>
                </div>
              ))}
            </div>
          </section>
        ))
      )}
      {action && <ProviderDialog action={action} close={() => show(undefined)} reload={reload} />}
    </div>
  );
}

function dialogCopy(action: Action) {
  switch (action.kind) {
    case "Add provider":
    case "Edit provider":
      return { title: action.kind };
    case "Remove provider":
      return {
        title: `Remove provider “${action.provider.name}”?`,
        description: action.provider.keys.length ? "This also removes all its keys." : undefined,
      };
    case "Add key":
      return {
        title: `Add key to ${action.provider.name}`,
        description: "You can’t view the secret after saving.",
      };
    case "Edit key":
      return {
        title: `Edit key for ${action.provider.name}`,
        description: "A new secret applies to all agents using this key.",
      };
    case "Remove key":
      return { title: `Remove key “${action.key.name}” from ${action.provider.name}?` };
  }
}

function ProviderDialog({
  action,
  close,
  reload,
}: {
  action: Action;
  close: () => void;
  reload: () => Promise<void>;
}) {
  const { kind } = action;
  const { title, description } = dialogCopy(action);
  const provider = "provider" in action ? action.provider : undefined;
  const key = "key" in action ? action.key : undefined;
  const remove = kind.startsWith("Remove"),
    named = kind.endsWith("key");
  const [trigger] = useState(() => document.activeElement);
  const [mode, setMode] = useState<ProviderAuth["mode"]>(provider?.auth.mode ?? "bearer");
  const [url, setUrl] = useState(provider?.baseUrl ?? "");
  const [headers, setHeaders] = useState(
    () =>
      provider?.headers.map((h) => ({ id: crypto.randomUUID(), name: h.name, saved: h.name })) ??
      [],
  );
  const [pending, setPending] = useState(false),
    [error, setError] = useState("");
  const retarget = !!provider && url !== provider.baseUrl;
  const custom = provider?.auth.mode === "custom" ? provider.auth : undefined;
  async function submit(form: HTMLFormElement) {
    if (pending) return;
    setError("");
    setPending(true);
    const values = new FormData(form);
    const read = (id: string) => {
      const value = values.get(id);
      return typeof value === "string" ? value : "";
    };
    const name = read("name");
    try {
      if (remove && provider) {
        if (key) await client.deleteProviderKey(provider.providerId, key.keyId);
        else await client.deleteProvider(provider.providerId);
      } else if (named && provider) {
        const secret = read("secret");
        if (key)
          await client.updateProviderKey(provider.providerId, key.keyId, {
            name,
            ...(secret && { secret }),
          });
        else await client.createProviderKey(provider.providerId, { name, secret });
      } else {
        const body = {
          name,
          baseUrl: url,
          auth: mode === "custom" ? { mode, name: read("auth"), prefix: read("prefix") } : { mode },
          headers: headers.map(({ id, name }) => ({ name, ...(read(id) && { value: read(id) }) })),
          ...(retarget && {
            replacements: provider.keys.map((k) => ({ keyId: k.keyId, secret: read(k.keyId) })),
          }),
        };
        if (provider) await client.updateProvider(provider.providerId, editProvider.parse(body));
        else await client.createProvider(newProvider.parse(body));
      }
      close();
      void reload();
    } catch (e) {
      setError(
        e instanceof ManagementError
          ? e.message
          : "Could not save. Check the URL, names and header values, then refresh before retrying.",
      );
      setPending(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) close();
      }}
    >
      <DialogContent
        {...(!description && { "aria-describedby": undefined })}
        className="max-h-[90dvh] overflow-y-auto sm:max-w-lg"
        showCloseButton={!pending}
        onCloseAutoFocus={() => {
          if (trigger instanceof HTMLElement) trigger.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <form
          className="grid min-w-0 gap-4 text-sm"
          onSubmit={(e) => {
            e.preventDefault();
            void submit(e.currentTarget);
          }}
        >
          {!remove && (
            <>
              <label className={field}>
                Name
                <Input
                  name="name"
                  required
                  maxLength={128}
                  defaultValue={named ? key?.name : provider?.name}
                />
              </label>
              {named ? (
                <label className={field}>
                  {key ? "New secret" : "Secret"}
                  <Input
                    type="password"
                    autoComplete="new-password"
                    name="secret"
                    placeholder={key ? "Keep current secret" : undefined}
                    required={!key}
                  />
                </label>
              ) : (
                <>
                  <label className={field}>
                    Base URL
                    <Input
                      type="url"
                      required
                      placeholder="https://example.org/v1"
                      value={url}
                      onChange={(e) => setUrl(e.target.value)}
                    />
                  </label>
                  <label className={field}>
                    Authentication
                    <Select
                      label="Authentication"
                      value={mode}
                      options={(Object.keys(schemes) as (keyof typeof schemes)[]).map((value) => ({
                        value,
                        label: schemes[value],
                      }))}
                      onChange={setMode}
                    />
                  </label>
                  {mode === "custom" && (
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className={field}>
                        Key header
                        <Input required name="auth" defaultValue={custom?.name} />
                      </label>
                      <label className={field}>
                        Prefix (optional)
                        <Input name="prefix" defaultValue={custom?.prefix} />
                      </label>
                    </div>
                  )}
                  <div className="grid gap-2">
                    <Button
                      className="justify-self-start"
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={headers.length >= 16}
                      onClick={() =>
                        setHeaders([...headers, { id: crypto.randomUUID(), name: "", saved: "" }])
                      }
                    >
                      <Plus />
                      Add header
                    </Button>
                    {headers.map((h, i) => (
                      <div
                        className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2 sm:grid-cols-[1fr_1fr_auto]"
                        key={h.id}
                      >
                        <Input
                          aria-label={"Header name " + (i + 1)}
                          className="max-sm:col-span-2"
                          required
                          value={h.name}
                          placeholder="Header name"
                          onChange={(e) =>
                            setHeaders(
                              headers.map((row) =>
                                row === h ? { ...row, name: e.target.value } : row,
                              ),
                            )
                          }
                        />
                        <Input
                          aria-label={"Header value " + (i + 1)}
                          name={h.id}
                          type="password"
                          autoComplete="new-password"
                          required={
                            retarget || !h.saved || h.name.toLowerCase() !== h.saved.toLowerCase()
                          }
                          placeholder={h.saved && !retarget ? "Keep saved value" : "Value"}
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={"Remove header " + (i + 1)}
                          onClick={() => setHeaders(headers.filter((row) => row !== h))}
                        >
                          <Trash2 />
                        </Button>
                      </div>
                    ))}
                  </div>
                  {retarget && (
                    <>
                      <Alert tone="warning">
                        Re-enter all header values and keys to change the endpoint.
                      </Alert>
                      {provider.keys.map((k) => (
                        <label className={field} key={k.keyId}>
                          New secret for {k.name}
                          <Input
                            type="password"
                            autoComplete="new-password"
                            required
                            name={k.keyId}
                          />
                        </label>
                      ))}
                    </>
                  )}
                </>
              )}
            </>
          )}
          {error && <Alert tone="danger">{error}</Alert>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={close}>
              Cancel
            </Button>
            <Button
              type="submit"
              className={remove ? "bg-destructive text-white" : ""}
              disabled={pending}
            >
              {pending ? "Saving…" : remove ? kind : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
