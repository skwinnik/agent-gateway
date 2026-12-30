# Agent Gateway overview

Connect a macOS or Linux host to a gateway over an outbound secure WebSocket.
The gateway tracks each host by a stable daemon ID and shows whether it is online.

[Set up a daemon](daemon-setup.md) to try it in a terminal, run it in a
container or install a background service. The macOS LaunchAgent starts
at desktop login without sudo. The Linux systemd service starts at boot.
