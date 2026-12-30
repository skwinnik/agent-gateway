# Agent Gateway overview

Connect a macOS or Linux host to a gateway over an outbound secure WebSocket.
The gateway tracks each host by a stable daemon ID and shows whether it is online.

[Choose a release](releases.md) to run a matching gateway and daemon from
npm or Docker Hub.

[Add your first daemon in the dashboard](daemon-setup.md#add-a-daemon-in-the-dashboard)
or [manage daemons over HTTP](management-api.md). Both show live connection
changes. Keep management access private. Anyone who can reach the dashboard
or API can create daemons without a login.

[Set up a daemon](daemon-setup.md) to try it in a terminal, run it in a
container or install a background service. The macOS LaunchAgent starts
at desktop login without sudo. The Linux systemd service starts at boot.
