# UI Kit verification

## Automated checks

- Ran `pnpm install --frozen-lockfile`, `pnpm check`, `pnpm test` and `pnpm build` in order in a clean copy with no existing `dist` directories. The application and lint tests import the kit from source.
- In an isolated checkout, adding a native `<select />` to a dashboard view made `pnpm check` exit with code 1. The error identified the JSX position and suggested `Select` from `@agent-gateway/ui-kit`. Replacing the element with the public control cleared the failure.
- Ran `node scripts/release/pack.ts <temporary-directory>`. The only release targets were gateway and daemon. Installed the gateway tarball offline outside the workspace, started it with a temporary home and compared every HTTP asset with its installed file. The delivered stylesheet included the select and menu sizing utilities, focus styles, brand colors, font and chat highlighting.

## Browser checks

Compared the Vite development server and the installed gateway at 1280 × 720 and 360 × 570. Both used the same read-only API fixtures with two daemons, 27 agents, a disabled Telegram bot and a Web chat. The fixture server forwarded the packaged dashboard and assets to the installed gateway. No live bot or credentials were used.

| View               | Observed in both builds                                                                                                                                                                                                                                                                                                   |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Add bot            | The list stayed within the viewport, capped at 320 px on desktop and about 295 px on mobile. Long labels wrapped inside the menu and truncated inside the trigger. End scrolled to the final entry. Escape returned focus to the trigger and left the dialog open. The keyboard focus ring was visible.                   |
| Bot settings       | Both Developer options showed distinct IDs. Selecting the second one updated the binding in the draft. Changing the private busy policy to Queue, restoring inheritance and then changing the bot policy to Queue updated the private field to `Inherit · bot · Queue`. Discarding the draft restored the original state. |
| Agents and Daemons | Tables fit their containers at both sizes. Agent rows switched to a grid on mobile. Neither page scrolled horizontally.                                                                                                                                                                                                   |
| Chats              | The action menu exposed Rename and Archive. Rename focused the current title in a dialog. Cancel returned to the chat list. Archive and restore writes were exercised in mocked component tests.                                                                                                                          |
