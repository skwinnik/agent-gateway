# Reference

## Telegram commands

These commands are proposed and may change before release.

| Command     | Purpose                                       |
| ----------- | --------------------------------------------- |
| `/agents`   | Choose an agent available in this chat.       |
| `/new`      | Start a conversation with the selected agent. |
| `/sessions` | Find existing conversations.                  |
| `/attach`   | Show an existing conversation in a topic.     |
| `/pending`  | Review unanswered requests.                   |

See the [guides](guides.md) for examples of how to use these commands.

## Gateway image identity

Live image publication is still pending verification. Once an image is verified,
use `docker.io/<namespace>/agent-gateway@sha256:<checked-digest>`, replacing the
placeholders with its published namespace and verified digest. The digest selects
the checked content even if a tag later changes.

The publisher uses ordinary registry pull,push access and supports Docker Hub
creating the repository with the first real image push. Precreation and
server-side immutable tags are not required. Success requires anonymous manifest
readback of both the full-SHA tag and digest reference. Participating publishers
serialize across commits, but external writers can still race; immutable tags
are optional additional protection.

## Local application commands

See [local development](local-development.md) for verified build, start and probe
commands. The local gateway currently provides only `GET /healthz` and
`GET /revision` on port 8080.

Agent Host and Telegram provide offline usage with no arguments or `--help`.
Their explicit `check --gateway <origin>` command validates both gateway probes
within one five-second check deadline, with a 1 KiB limit per body. See the
[diagnostic commands](local-development.md#agent-host-and-telegram-diagnostics)
for origin syntax, examples and failure behavior.

Gateway Admin uses loopback port 5173 for development and 4173 for preview.
See the [standalone admin entry](local-development.md#standalone-admin-entry)
for commands and scaffold limitations.
