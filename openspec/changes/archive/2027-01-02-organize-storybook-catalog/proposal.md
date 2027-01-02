# Proposal

## Why

Finding a failed model lookup requires scanning 38 Agents stories, and 15 of the 55 Telegram stories actually open agent views. As [issue #41](https://github.com/skwinnik/agent-gateway/issues/41) describes, names such as **Pending** and **Failed Read** give reviewers little help choosing the right preview.

## What Changes

- Organize **Pages** by dashboard area, then by the screen, tab or dialog a reviewer sees. Nest Runtimes under Daemons, keep shared navigation under **Pages / Navigation** and leave shared controls under **UI Kit**.
- Give each distinct scenario one home. Place Telegram connections under **Agents / Gateways**, MCP tool access under **Agents / Integrations** and conversation reviews under **Chats**.
- Use searchable screen names and short state labels. Show the usual state first, followed by variations, loading and failures.
- **BREAKING** Moved stories get new Storybook URLs. Update repository references without maintaining aliases or redirects for old bookmarks.
- Preserve direct opening, reload, isolated data and the Backend and viewport controls. Document where contributors should add new states.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `system/dashboard-catalog` gains requirements for finding, grouping and ordering dashboard previews.

## Impact

Contributors will see a new Storybook sidebar and can share links to individual states. The work affects the gateway's stories, Storybook configuration, catalog helpers and test examples, plus the preview guidance in `README.md` and `docs/architecture.md`. The shipped dashboard, UI Kit controls, APIs and dependencies stay unchanged. No operator documentation in `public-docs/` needs revision.
