import { useState, type ReactNode } from "react";
import type { RegistryView } from "./registry-lifecycle.ts";

function Lifetime({ view }: { readonly view: RegistryView }): ReactNode {
  const [minutes, setMinutes] = useState(String(view.snapshot?.defaultTtlMinutes ?? 15));
  return (
    <form
      className="registry-form"
      onSubmit={(event) => {
        event.preventDefault();
        view.defaults(Number(minutes));
      }}
    >
      <label htmlFor="registry-ttl">Link lifetime in minutes (1–60)</label>
      <input
        id="registry-ttl"
        type="number"
        min="1"
        max="60"
        step="1"
        required
        value={minutes}
        onChange={(event) => setMinutes(event.target.value)}
      />
      <button type="submit" disabled={view.busy}>
        Save lifetime
      </button>
    </form>
  );
}
export function RegistryPanel({ view }: { readonly view: RegistryView }): ReactNode {
  return (
    <section className="registry" aria-labelledby="registry-title" aria-busy={view.busy}>
      <p className="eyebrow">02 / Enrollment</p>
      <h2 id="registry-title">Agent registry</h2>
      <p className="registry-message" role="status">
        {view.message}
      </p>
      <button type="button" onClick={view.refresh} disabled={view.busy}>
        Refresh registry
      </button>
      {view.snapshot && (
        <>
          <div className="registry-group">
            <h3>Enrollment links</h3>
            <p>Current lifetime: {view.snapshot.defaultTtlMinutes} minutes</p>
            <Lifetime key={view.snapshot.defaultTtlMinutes} view={view} />
            <button type="button" onClick={view.issue} disabled={view.busy}>
              Issue link
            </button>
            {view.issued && (
              <div className="issued-link">
                <label htmlFor="issued-url">Enrollment link</label>
                <textarea
                  id="issued-url"
                  value={view.issued.url}
                  readOnly
                  autoComplete="off"
                  spellCheck={false}
                  rows={3}
                  onFocus={(event) => event.currentTarget.select()}
                />
                <p>Shown once. Share it through a trusted channel.</p>
              </div>
            )}
            {view.snapshot.links.length ? (
              <ul>
                {view.snapshot.links.map((link) => (
                  <li key={link.id}>
                    <span className="registry-id">{link.id}</span>
                    <span>Expires {new Date(link.expiresAt).toLocaleString()}</span>
                    <button
                      type="button"
                      onClick={() => view.revoke(link.id)}
                      disabled={view.busy}
                      aria-label={`Revoke link ${link.id}`}
                    >
                      Revoke
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p>No active links.</p>
            )}
          </div>
          <div className="registry-group">
            <h3>Agents</h3>
            {view.snapshot.agents.length ? (
              <ul>
                {view.snapshot.agents.map((agent) => (
                  <li key={agent.id}>
                    <span className="registry-id">{agent.id}</span>
                    <span>
                      {agent.online ? "Online" : "Offline"}
                      {agent.disabled ? " · Disabled" : ""}
                    </span>
                    <button
                      type="button"
                      onClick={() => view.disable(agent.id, !agent.disabled)}
                      disabled={view.busy}
                      aria-label={`${agent.disabled ? "Re-enable" : "Disable"} agent ${agent.id}`}
                    >
                      {agent.disabled ? "Re-enable" : "Disable"}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p>No agents enrolled.</p>
            )}
          </div>
        </>
      )}
    </section>
  );
}
