import { useState, type ReactNode } from "react";
import { validAgentId } from "./channel-client.ts";
import type { ChannelView } from "./channel-lifecycle.ts";
function Grants({
  view,
  channelId,
  chatId,
  agentIds,
}: {
  readonly view: ChannelView;
  readonly channelId: string;
  readonly chatId: string;
  readonly agentIds: readonly string[];
}): ReactNode {
  const [input, setInput] = useState(agentIds.join("\n"));
  const parsed = input.split(/[\s,]+/).filter(Boolean);
  const valid =
    parsed.length <= 64 && parsed.every(validAgentId) && new Set(parsed).size === parsed.length;
  return (
    <form
      className="channel-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid) view.grants(channelId, chatId, [...parsed].sort());
      }}
    >
      <label htmlFor={`grants-${chatId}`}>Agent UUID grants for {chatId} (one per line)</label>
      <textarea
        id={`grants-${chatId}`}
        value={input}
        onChange={(event) => setInput(event.target.value)}
        rows={Math.min(6, Math.max(2, parsed.length + 1))}
        spellCheck={false}
        autoComplete="off"
      />
      <p>
        Enter canonical agent UUIDs. An empty list denies access. Save replaces the entire list.
      </p>
      <button type="submit" disabled={view.busy || !valid}>
        Save grants for {chatId}
      </button>
    </form>
  );
}
function CreateChannel({ view }: { readonly view: ChannelView }): ReactNode {
  const [id, setId] = useState("");
  return (
    <div className="registry-group">
      <h3>Create channel</h3>
      <form
        className="channel-form"
        onSubmit={(event) => {
          event.preventDefault();
          view.create(id, true);
          setId("");
        }}
      >
        <label htmlFor="channel-id">Channel ID</label>
        <input
          id="channel-id"
          value={id}
          onChange={(event) => setId(event.target.value)}
          pattern="[a-z0-9]+(-[a-z0-9]+)*"
          maxLength={64}
          required
          autoComplete="off"
        />
        <button type="submit" disabled={view.busy}>
          Create enabled channel
        </button>
      </form>
    </div>
  );
}
function CreateChat({
  view,
  channelId,
}: {
  readonly view: ChannelView;
  readonly channelId: string;
}): ReactNode {
  const [chatId, setChatId] = useState("");
  return (
    <form
      className="channel-form"
      onSubmit={(event) => {
        event.preventDefault();
        view.addChat(channelId, chatId);
        setChatId("");
      }}
    >
      <label htmlFor="chat-id">New chat ID</label>
      <input
        id="chat-id"
        value={chatId}
        onChange={(event) => setChatId(event.target.value)}
        pattern="[A-Za-z0-9._:\-]+"
        maxLength={128}
        required
        autoComplete="off"
      />
      <button type="submit" disabled={view.busy}>
        Create chat
      </button>
    </form>
  );
}
export function ChannelPanel({ view }: { readonly view: ChannelView }): ReactNode {
  return (
    <section className="channels registry" aria-labelledby="channels-title" aria-busy={view.busy}>
      <p className="eyebrow">03 / Destinations</p>
      <h2 id="channels-title">Channels and chats</h2>
      <p className="registry-message" role="status">
        {view.message}
      </p>
      <button type="button" onClick={view.refresh} disabled={view.busy}>
        Refresh channels
      </button>
      {view.channels && (
        <>
          <CreateChannel view={view} />
          <div className="registry-group">
            <h3>Registered channels</h3>
            {view.channels.length === 0 ? (
              <p>No channels registered.</p>
            ) : (
              <ul>
                {view.channels.map((channel) => (
                  <li key={channel.id}>
                    <span className="registry-id">{channel.id}</span>
                    <span>
                      {channel.enabled ? "Enabled" : "Disabled"} ·{" "}
                      {channel.hasCredential ? "Credential set" : "No credential"}
                    </span>
                    <button
                      type="button"
                      onClick={() => view.select(channel.id)}
                      disabled={view.busy}
                      aria-label={`View chats for ${channel.id}`}
                    >
                      View chats
                    </button>
                    <button
                      type="button"
                      onClick={() => view.state(channel.id, !channel.enabled)}
                      disabled={view.busy}
                      aria-label={`${channel.enabled ? "Disable" : "Enable"} channel ${channel.id}`}
                    >
                      {channel.enabled ? "Disable" : "Enable"}
                    </button>
                    <button
                      type="button"
                      onClick={() => view.rotate(channel.id)}
                      disabled={view.busy}
                      aria-label={`Rotate credential for ${channel.id}`}
                    >
                      Rotate credential
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {view.credential && (
            <div className="issued-link" role="group" aria-label="New channel credential">
              <label htmlFor="channel-bearer">Bearer for {view.credential.id}</label>
              <textarea
                id="channel-bearer"
                value={view.credential.bearer}
                readOnly
                rows={2}
                autoComplete="off"
                spellCheck={false}
                onFocus={(event) => event.currentTarget.select()}
              />
              <p>Shown once. Copy it now; rotating again invalidates it.</p>
              <button type="button" onClick={view.clearCredential}>
                Clear bearer
              </button>
            </div>
          )}
          {view.selected && (
            <div className="registry-group">
              <h3>
                Chats in <span className="registry-id">{view.selected}</span>
              </h3>
              <CreateChat key={view.selected} view={view} channelId={view.selected} />
              {view.chats.length === 0 ? (
                <p>No chats on this page.</p>
              ) : (
                <ul>
                  {view.chats.map((chat) => (
                    <li className="channel-chat" key={chat.id}>
                      <span className="registry-id">{chat.id}</span>
                      <span>{chat.agentIds.length} agent grants</span>
                      <Grants
                        key={`${view.selected}:${chat.id}:${chat.agentIds.join(",")}`}
                        view={view}
                        channelId={view.selected ?? ""}
                        chatId={chat.id}
                        agentIds={chat.agentIds}
                      />
                    </li>
                  ))}
                </ul>
              )}
              {view.nextAfter && (
                <button type="button" onClick={view.more} disabled={view.busy}>
                  Load more chats
                </button>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
