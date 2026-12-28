export function renderPage({ icon, styles, script = "", gateway = false }) {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="theme-color" content="#f4f1e9" />
    <title>Gateway Admin — ${gateway ? "Live status" : "Local entry"}</title>
    <link rel="icon" type="image/svg+xml" href="${icon}" />
    ${styles}
  </head>
  <body${gateway ? ' class="gateway"' : ""}>
    <a class="skip" href="#main">Skip to content</a>
    <div class="page">
      <header>
        <a class="wordmark" href="#main" aria-label="Gateway Admin, main content">
          <img src="${icon}" alt="" width="36" height="36" />
          <span>AG / Gateway Admin</span>
        </a>
        <span class="edition">${gateway ? "Status" : "Local"} <span aria-hidden="true">/</span> 001</span>
      </header>
      <main id="main">
        <section class="intro" aria-labelledby="title">
          <div class="copy">
            <p class="eyebrow">${gateway ? "Read-only / Live status" : "Local scaffold"}</p>
            <h1 id="title">Gateway Admin</h1>
            ${
              gateway
                ? `<p class="lead">Your gateway, at a glance.</p>
            <p class="description">Inspect the running revision and storage mode.</p>
            <section id="admin-status" class="status-panel" aria-live="polite" aria-labelledby="status-title">
              <h2 id="status-title">Current status</h2>
              <dl>
                <div><dt>Revision</dt><dd id="admin-revision"></dd></div>
                <div><dt>Storage mode</dt><dd id="admin-storage-mode"></dd></div>
              </dl>
              <p id="admin-message">Status unavailable. Reload the page after access is restored.</p>
            </section>
            <button id="admin-refresh" type="button" hidden>Refresh</button>`
                : `<p class="lead">Administration is not implemented.</p>
            <p class="description">
              Build, develop and preview this standalone page. No credentials or connected services
              are needed.
            </p>
            <a class="text-link" href="#scope"
              >View current scope <span aria-hidden="true">↘</span></a
            >`
            }
          </div>
          <div class="art" aria-hidden="true">
            <div class="arch arch-back"></div>
            <div class="arch arch-front"></div>
            <div class="threshold"></div>
            <span class="art-note">AG / ${gateway ? "Live status" : "Local entry"}</span>
          </div>
        </section>
        ${
          gateway
            ? `<section class="scope" aria-labelledby="scope-title">
          <p class="eyebrow">01 / About this view</p>
          <div><h2 id="scope-title">A clear view. Read-only.</h2>
            <p>Revision identifies the running build. Storage mode shows whether the gateway
              started with a configured store or runs diskless. It does not indicate storage health.</p>
          </div>
        </section>`
            : `<section id="scope" class="scope" aria-labelledby="scope-title">
          <p class="eyebrow">01 / Current scope</p>
          <div>
            <h2 id="scope-title">Available locally.</h2>
            <p>
              Administration is not implemented. This page runs independently of the gateway and
              offers no administrative operations.
            </p>
            <details>
              <summary>What is available today?</summary>
              <p>
                A local page you can build, develop and preview. No credentials are needed. This
                entry makes no gateway or provider requests. Agent execution, Telegram polling and
                the admin dashboard are future work.
              </p>
            </details>
          </div>
        </section>`
        }
      </main>
      <footer><span>Agent Gateway</span><span>${gateway ? "Live status / Read-only" : "Local scaffold / No connected services"}</span></footer>
    </div>
    ${script}
  </body>
</html>
`;
}
