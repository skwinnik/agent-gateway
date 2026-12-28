import type { ReactNode } from "react";
import { Frame, Intro } from "./components.tsx";

export interface StatusView {
  readonly revision: string;
  readonly storageMode: string;
  readonly message: string;
  readonly busy: boolean;
  readonly ready: boolean;
  readonly refresh: () => void;
}

export function StatusPanel({ status }: { readonly status: StatusView }): ReactNode {
  return (
    <section
      id="admin-status"
      className="status-panel"
      aria-live="polite"
      aria-labelledby="status-title"
      aria-busy={status.busy}
    >
      <h2 id="status-title">Current status</h2>
      <dl>
        <div>
          <dt>Revision</dt>
          <dd id="admin-revision">{status.revision}</dd>
        </div>
        <div>
          <dt>Storage mode</dt>
          <dd id="admin-storage-mode">{status.storageMode}</dd>
        </div>
      </dl>
      <p id="admin-message">{status.message}</p>
    </section>
  );
}

export function Refresh({ status }: { readonly status: StatusView }): ReactNode {
  return (
    <button id="admin-refresh" type="button" hidden={!status.ready} onClick={status.refresh}>
      Refresh
    </button>
  );
}

export function GatewayPage({
  icon,
  status,
  registry = null,
  channels = null,
}: {
  readonly icon: string;
  readonly status: StatusView;
  readonly registry?: ReactNode;
  readonly channels?: ReactNode;
}): ReactNode {
  return (
    <Frame gateway managed={registry !== null || channels !== null} icon={icon}>
      <Intro gateway managed={registry !== null || channels !== null}>
        <p className="lead">Your gateway, at a glance.</p>
        <p className="description">Inspect the running revision and storage mode.</p>
        <StatusPanel status={status} />
        <Refresh status={status} />
      </Intro>
      <section className="scope" aria-labelledby="scope-title">
        <p className="eyebrow">01 / About this view</p>
        <div>
          <h2 id="scope-title">
            {registry !== null && channels !== null
              ? "Status, enrollment and destinations."
              : registry !== null
                ? "Status and enrollment."
                : channels !== null
                  ? "Status and destinations."
                  : "A clear view. Read-only."}
          </h2>
          <p>
            Revision identifies the running build. Storage mode shows whether the gateway started
            with a configured store or runs diskless. It does not indicate storage health.
          </p>
        </div>
      </section>
      {registry}
      {channels}
    </Frame>
  );
}
