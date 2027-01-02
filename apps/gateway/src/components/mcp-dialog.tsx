import { useEffect, useRef, useState, type FormEvent } from "react";
import { Plus, Trash2 } from "lucide-react";
import {
  Alert,
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogHeader,
  DialogFooter,
  Input,
  Select,
} from "@agent-gateway/ui-kit";
import { client, ManagementError } from "../client";
import { editServer, newServer, type McpServer } from "../mcp/contract";
import { links, mcpLink } from "../navigation";
import { LoadFailure } from "./loading";

export type ServerAction =
  | { kind: "Add server"; server?: undefined }
  | { kind: "Edit server" | "Delete server"; server: McpServer };
export const authLabels = { none: "None", bearer: "Bearer token", custom: "Custom headers" };
const field = "grid min-w-0 gap-1.5 font-medium";
export function ServerDialog({
  action,
  blocked,
  close,
  reload,
}: {
  action: ServerAction;
  blocked: boolean;
  close: () => void;
  reload: () => Promise<void>;
}) {
  const { server, kind } = action;
  const remove = kind === "Delete server";
  const [auth, change] = useState<McpServer["auth"]>(server?.auth ?? "none");
  const [url, setUrl] = useState(server?.url ?? "");
  const [headers, setHeaders] = useState(
    () => server?.headers.map(({ name }) => ({ id: crypto.randomUUID(), name })) ?? [],
  );
  const [busy, working] = useState(false),
    [error, fail] = useState<string>();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const retarget = server && server.url !== url;
  const keep = server && !retarget && server.auth === auth;
  const agents = server?.agents.map((a) => a.name).join(", ");
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || blocked) return;
    working(true);
    fail(undefined);
    const form = new FormData(e.currentTarget);
    const read = (key: string) => (form.get(key) as string | null) ?? "";
    try {
      if (remove) {
        await client.deleteMcpServer(server.serverId, server.revision);
        if (mounted.current) location.hash = links.mcp.href;
      } else {
        const body = {
          name: read("name"),
          url,
          auth,
          ...(auth === "bearer" && read("token") && { token: read("token") }),
          headers: headers.map((h) => ({ name: h.name, ...(read(h.id) && { value: read(h.id) }) })),
        };
        if (server) {
          const retained =
            keep &&
            headers.length === server.headers.length &&
            body.headers.every((h, i) => !h.value && h.name === server.headers[i].name);
          await client.editMcpServer(
            server.serverId,
            editServer.parse({
              ...body,
              headers: retained ? undefined : body.headers,
              revision: server.revision,
            }),
          );
          await reload();
        } else {
          const saved = await client.createMcpServer(newServer.parse(body));
          if (mounted.current) location.hash = mcpLink(saved.serverId);
        }
      }
      if (mounted.current) close();
    } catch (e) {
      fail(
        e instanceof ManagementError
          ? e.message
          : "Could not save. Check the URL, credentials and unique header names.",
      );
      working(false);
    }
  }
  function add() {
    setHeaders([...headers, { id: crypto.randomUUID(), name: "" }]);
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto wrap-anywhere"
        aria-describedby={undefined}
      >
        <DialogHeader>
          <DialogTitle>{kind}</DialogTitle>
          {remove && (
            <DialogDescription>
              Delete {server.name}, its credentials and all connections? Agents lose access
              immediately. Chat history stays available.
            </DialogDescription>
          )}
        </DialogHeader>
        <form onSubmit={save} className="grid min-w-0 grid-cols-1 gap-4 text-sm">
          {agents && <Alert>Connected agents include {agents}.</Alert>}
          {!remove && (
            <>
              <label className={field}>
                Name
                <Input name="name" required defaultValue={server?.name} />
              </label>
              <label className={field}>
                Server URL
                <Input required type="url" value={url} onChange={(e) => setUrl(e.target.value)} />
              </label>
              {retarget && (
                <Alert tone="warning">
                  Changing the URL clears the tool list and all agent access. Enter fresh
                  credentials.
                </Alert>
              )}
              <div className={field}>
                Authentication
                <Select
                  label="Authentication"
                  value={auth}
                  options={[
                    { value: "none", label: authLabels.none },
                    { value: "bearer", label: authLabels.bearer },
                    { value: "custom", label: authLabels.custom },
                    { value: "oauth", label: "OAuth", disabled: true },
                  ]}
                  onChange={(v) => {
                    if (v === "oauth") return;
                    change(v);
                    if (v === "custom" && !headers.length) add();
                  }}
                />
              </div>
              {auth === "bearer" && (
                <label className={field}>
                  Bearer token
                  <Input
                    key={url}
                    name="token"
                    type="password"
                    autoComplete="new-password"
                    placeholder={keep ? "Keep saved token" : undefined}
                    required={!keep}
                  />
                </label>
              )}
              <div className="grid gap-2">
                {headers.map((h, i) => {
                  const saved =
                    keep &&
                    server.headers.some((v) => v.name.toLowerCase() === h.name.toLowerCase());
                  return (
                    <div
                      key={h.id}
                      className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-end gap-2 sm:grid-cols-[1fr_1fr_auto]"
                    >
                      <label className={field}>
                        Header name {i + 1}
                        <Input
                          required
                          value={h.name}
                          onChange={(e) =>
                            setHeaders(
                              headers.map((row) =>
                                row === h ? { ...row, name: e.target.value } : row,
                              ),
                            )
                          }
                        />
                      </label>
                      <label className={field}>
                        Header value {i + 1}
                        <Input
                          type="password"
                          autoComplete="new-password"
                          key={JSON.stringify([url, auth, h.name])}
                          name={h.id}
                          required={!saved}
                          placeholder={saved ? "Keep saved value" : undefined}
                        />
                      </label>
                      <Button
                        type="button"
                        className="max-sm:col-start-2 max-sm:row-start-1"
                        variant="ghost"
                        size="icon"
                        aria-label={"Remove header " + (i + 1)}
                        onClick={() => setHeaders(headers.filter((row) => row !== h))}
                      >
                        <Trash2 />
                      </Button>
                    </div>
                  );
                })}
                <div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={headers.length >= 16}
                    onClick={add}
                  >
                    <Plus />
                    Add header
                  </Button>
                </div>
              </div>
            </>
          )}
          {error && (
            <LoadFailure
              retryLabel="Reload"
              retry={() => {
                close();
                void reload();
              }}
            >
              {error}
            </LoadFailure>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close} disabled={busy}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant={remove ? "destructive" : "default"}
              disabled={busy || blocked || (!remove && auth === "custom" && !headers.length)}
            >
              {remove ? "Delete server" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
