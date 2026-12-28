import type { ReactNode } from "react";

function Art({ gateway }: { readonly gateway: boolean }): ReactNode {
  return (
    <div className="art" aria-hidden="true">
      <div className="arch arch-back" />
      <div className="arch arch-front" />
      <div className="threshold" />
      <span className="art-note">AG / {gateway ? "Live status" : "Local entry"}</span>
    </div>
  );
}

export function Frame({
  gateway,
  managed = false,
  icon,
  children,
}: {
  readonly gateway: boolean;
  readonly managed?: boolean;
  readonly icon: string;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <div className="page">
        <header>
          <a className="wordmark" href="#main" aria-label="Gateway Admin, main content">
            <img src={icon} alt="" width="36" height="36" />
            <span>AG / Gateway Admin</span>
          </a>
          <span className="edition">
            {gateway ? "Status" : "Local"} <span aria-hidden="true">/</span> 001
          </span>
        </header>
        <main id="main">{children}</main>
        <footer>
          <span>Agent Gateway</span>
          <span>
            {gateway
              ? managed
                ? "Live status / Registry"
                : "Live status / Read-only"
              : "Local scaffold / No connected services"}
          </span>
        </footer>
      </div>
    </>
  );
}

export function Intro({
  gateway,
  managed = false,
  children,
}: {
  readonly gateway: boolean;
  readonly managed?: boolean;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <section className="intro" aria-labelledby="title">
      <div className="copy">
        <p className="eyebrow">
          {gateway
            ? managed
              ? "Registry / Live status"
              : "Read-only / Live status"
            : "Local scaffold"}
        </p>
        <h1 id="title">Gateway Admin</h1>
        {children}
      </div>
      <Art gateway={gateway} />
    </section>
  );
}

export function LocalPage({ icon }: { readonly icon: string }): ReactNode {
  return (
    <Frame gateway={false} icon={icon}>
      <Intro gateway={false}>
        <p className="lead">Administration is not implemented.</p>
        <p className="description">
          Build, develop and preview this standalone page. No credentials or connected services are
          needed.
        </p>
        <a className="text-link" href="#scope">
          View current scope <span aria-hidden="true">↘</span>
        </a>
      </Intro>
      <LocalDisclosure />
    </Frame>
  );
}

export function LocalDisclosure(): ReactNode {
  return (
    <section id="scope" className="scope" aria-labelledby="scope-title">
      <p className="eyebrow">01 / Current scope</p>
      <div>
        <h2 id="scope-title">Available locally.</h2>
        <p>
          Administration is not implemented. This page runs independently of the gateway and offers
          no administrative operations.
        </p>
        <details>
          <summary>What is available today?</summary>
          <p>
            A local page you can build, develop and preview. No credentials are needed. This entry
            makes no gateway or provider requests. Agent execution, Telegram polling and the admin
            dashboard are future work.
          </p>
        </details>
      </div>
    </section>
  );
}
