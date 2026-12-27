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
