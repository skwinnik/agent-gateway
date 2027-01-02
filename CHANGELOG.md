# Changelog

## [0.2.0](https://github.com/skwinnik/agent-gateway/compare/v0.1.0...v0.2.0) (2027-01-02)


### ⚠ BREAKING CHANGES

* **telegram:** simplify managed bot token rotation and sync rejected tokens ([#37](https://github.com/skwinnik/agent-gateway/issues/37))
* **telegram:** manage shared bot connections from agent pages ([#28](https://github.com/skwinnik/agent-gateway/issues/28))
* **runtimes:** rename daemon agents to runtimes and gateway bots to agents ([#22](https://github.com/skwinnik/agent-gateway/issues/22))

### refactor

* **runtimes:** rename daemon agents to runtimes and gateway bots to agents ([#22](https://github.com/skwinnik/agent-gateway/issues/22)) ([164e712](https://github.com/skwinnik/agent-gateway/commit/164e71254e8747ff9c4e1547ae0e1f7a883eed06))


### Features

* add live runtime debugging to Web and Telegram chats ([#45](https://github.com/skwinnik/agent-gateway/issues/45)) ([5eb8e58](https://github.com/skwinnik/agent-gateway/commit/5eb8e5808662b9132797db985cf5387e67769e5e))
* **agents:** add ACP agent management and restore daemon deletion ([#21](https://github.com/skwinnik/agent-gateway/issues/21)) ([0dea80e](https://github.com/skwinnik/agent-gateway/commit/0dea80edfa856cb5b116e9c2a7ae4dae8825fa90))
* align dashboard statuses and clarify Telegram assignment moves ([#39](https://github.com/skwinnik/agent-gateway/issues/39)) ([a1beb94](https://github.com/skwinnik/agent-gateway/commit/a1beb949bdf87193cbdc2a444b02606efcd905eb))
* **chats:** show MCP server and tool names alongside agent activity ([#53](https://github.com/skwinnik/agent-gateway/issues/53)) ([2a23352](https://github.com/skwinnik/agent-gateway/commit/2a233523e7c9df5fa30ab1bfc75cee3bf187a89a))
* **daemon:** add per-command help and validate CLI arguments ([#12](https://github.com/skwinnik/agent-gateway/issues/12)) ([107a0ca](https://github.com/skwinnik/agent-gateway/commit/107a0caaa52d050f09b304d2815f2beefe93f8c2))
* **dev:** isolate local gateways and daemons by worktree ([#29](https://github.com/skwinnik/agent-gateway/issues/29)) ([ee071a4](https://github.com/skwinnik/agent-gateway/commit/ee071a4f5cb0e378a17c1591cb78cdb393a01962))
* **gateway:** add agents and persistent Web chats ([#23](https://github.com/skwinnik/agent-gateway/issues/23)) ([501b2dd](https://github.com/skwinnik/agent-gateway/commit/501b2dd26a214a77cefd9045de690ca7211da28b))
* **gateway:** add the daemon dashboard and public management API ([#19](https://github.com/skwinnik/agent-gateway/issues/19)) ([8d953ca](https://github.com/skwinnik/agent-gateway/commit/8d953ca6373419de48e657d5bd86960ef1ac4e98))
* **gateway:** run live ACP v1 chats and queue follow-up messages ([#24](https://github.com/skwinnik/agent-gateway/issues/24)) ([b4a8540](https://github.com/skwinnik/agent-gateway/commit/b4a8540eec2cccdab4faa591003f2c1f4c1ce7e0))
* share MCP servers across agents with per-tool access ([#49](https://github.com/skwinnik/agent-gateway/issues/49)) ([745d85b](https://github.com/skwinnik/agent-gateway/commit/745d85b80ef0d53ba47409d904c85d2ee09bf052))
* ship built-in Pi with provider management and per-chat instructions ([#36](https://github.com/skwinnik/agent-gateway/issues/36)) ([26597a3](https://github.com/skwinnik/agent-gateway/commit/26597a3f3db2846eab53e004f0f63eac38627837))
* **telegram:** add managed bots and simplify dashboard navigation and controls ([#33](https://github.com/skwinnik/agent-gateway/issues/33)) ([91732b9](https://github.com/skwinnik/agent-gateway/commit/91732b97e0e4f4d1b02a9733671235e81b91a034))
* **telegram:** add Telegram gateway ([#25](https://github.com/skwinnik/agent-gateway/issues/25)) ([f3722e9](https://github.com/skwinnik/agent-gateway/commit/f3722e9ded65a4694d2bfe41a9cabba34b71c023))
* **telegram:** manage shared bot connections from agent pages ([#28](https://github.com/skwinnik/agent-gateway/issues/28)) ([56dfaae](https://github.com/skwinnik/agent-gateway/commit/56dfaae7635bf4a17364abce0023bda3be876539))
* **telegram:** simplify managed bot token rotation and sync rejected tokens ([#37](https://github.com/skwinnik/agent-gateway/issues/37)) ([875552c](https://github.com/skwinnik/agent-gateway/commit/875552c068ece47c621d6dfe980f5faaa218b3cb))
* **telegram:** stream replies and tool progress with a typing indicator ([#38](https://github.com/skwinnik/agent-gateway/issues/38)) ([65240f8](https://github.com/skwinnik/agent-gateway/commit/65240f8fc815041264c845df41fa0a418cf058ea))
* **ui:** adopt a compact dashboard layout and responsive navigation ([#34](https://github.com/skwinnik/agent-gateway/issues/34)) ([fa6290d](https://github.com/skwinnik/agent-gateway/commit/fa6290d0c6524f936dd57c34ecbab7a3d829e6c5))


### Bug fixes

* **ui:** keep long chat titles within the chat list ([#51](https://github.com/skwinnik/agent-gateway/issues/51)) ([189ceb5](https://github.com/skwinnik/agent-gateway/commit/189ceb5b82822d23c588283f3a8bf46b232c40c9))
* **ui:** simplify dashboard lists, status badges and integration settings ([#32](https://github.com/skwinnik/agent-gateway/issues/32)) ([8570efd](https://github.com/skwinnik/agent-gateway/commit/8570efd5e74e966b7bc6b6b3a3bf36bd8c2d5658))

## 0.1.0 (2026-12-30)


### Features

* implement daemon enrollment and service management ([24aa37e](https://github.com/skwinnik/agent-gateway/commit/24aa37e02d2cab6b120a504bac77bb15b7489b15))
* **release:** automate paired gateway and daemon releases ([#11](https://github.com/skwinnik/agent-gateway/issues/11)) ([a20a6d1](https://github.com/skwinnik/agent-gateway/commit/a20a6d1c5752d9c8e6f78c9b479f2042eea90bd6))


### Bug fixes

* **release:** accept npm tag updates during package scanning ([#15](https://github.com/skwinnik/agent-gateway/issues/15)) ([2e5045d](https://github.com/skwinnik/agent-gateway/commit/2e5045dc12b9955763a0ed07003587007c7f407e))
* **release:** accept npm uploads without waiting for public metadata ([#14](https://github.com/skwinnik/agent-gateway/issues/14)) ([1b60ac0](https://github.com/skwinnik/agent-gateway/commit/1b60ac03bef9b628a599674502945cf147a7fab6))
