# Agent Gateway overview

Connect a macOS or Linux host to a gateway over an outbound secure WebSocket.
The gateway tracks each host by a stable daemon ID and shows whether it is online.

[Choose a release](releases.md) to run a matching gateway and daemon from
npm or Docker Hub.

[Add your first daemon in the dashboard](daemon-setup.md#add-a-daemon-in-the-dashboard)
or [manage daemons over HTTP](management-api.md). Both show live connection
changes. Keep management access private. Anyone who can reach the dashboard
or API can create and permanently delete daemons and run software as connected daemon accounts
without a login.

[Configure agents on a host](agents.md) before enrollment or
[use the dashboard](agents.md#use-the-dashboard) after the host connects.
You can also [manage agents over HTTP](management-api.md#manage-agents-on-one-connected-host).
A successful check confirms ACP v1 compatibility. You manage provider
access on the host.

[Delete a daemon from the gateway](daemon-setup.md#delete-a-daemon-from-the-gateway)
to retire a host or discard a pending registration. To keep the ID for
later use, [revoke access](daemon-setup.md#check-or-restore-access).

[Set up a daemon](daemon-setup.md) to try it in a terminal, run it in a
container or install a background service. The macOS LaunchAgent starts
at desktop login without sudo. The Linux systemd service starts at boot.
