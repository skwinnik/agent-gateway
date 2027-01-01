# 4 · Combined

[The snapshot](combined.patch) preserves the approved clickable mockup, including its synthetic data, navigation and Daemons table. This is the only design reference for the change. The file is inert and outside Storybook discovery.

## At a glance

```text
 Agent Gateway      │  ◧  │  Agent Gateway  ›  Daemons  3                         ● Online
 v…                 ├─────────────────────────────────────────────────────────────────────
                    │  All   Online   Pending   Offline   [Search by name or ID] [+ Add daemon]
 ▣ Daemons          │  ━━━
   Agents           ├─────────────────────────────────────────────────────────────────────
   Chats            │  Daemon                 Status        OS          Version
                    ├─────────────────────────────────────────────────────────────────────
 Gateways           │  ▢  Build Mac           ● Online      linux       0.2.3    [Runtimes]  ⌫
   Telegram   ⌄     │  ▢  Build Mac           ● Pending     —           —        [Runtimes]  ⌫
  └ Users & Groups  │  ▢  Staging             ● Offline     —           —        [Runtimes]  ⌫
                    ├─────────────────────────────────────────────────────────────────────
                    │
 API reference      │
```

The sketch illustrates placement. Use the snapshot for exact icons, alignment and behavior. **Users & Groups** is one link. In the collapsed sidebar it appears only inside the Telegram menu.

## Visual checkpoints

Measured on Daemons in a 980 × 680 CSS pixel preview at default text size. These are comparison targets for ordinary single-line content. Allow extra height for wrapping, zoom, validation and touch.

| Surface             | Reference                                                                                                                                                                                                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sidebar             | 220 px white panel with a fine right border. Brand and version at the top, 32 px labelled rows, soft neutral active background, API reference at the foot.                                                                                                                |
| Rail                | 56 px pale background, centered icons with 36 px targets, soft blue active fill and blue glyph. Telegram opens a menu to the right with a vertical guide beside its child.                                                                                                |
| Header              | 48 px, bottom border. Toggle, vertical separator, muted ancestor links with chevrons, medium-weight current heading, small neutral total. Right-aligned gateway status.                                                                                                   |
| Toolbar             | About 54 px with 20 px side padding. Active filter has a dark 2 px underline. Search is 224 × 36 px, followed by an 8 px gap and the blue 140 × 36 px Add daemon action.                                                                                                  |
| Table               | Full white content width, flat edges, fine horizontal rules. Muted 36 px header, approximately 41 px rows, 16 px horizontal cell padding on wide tables. Outlined 24 px monitor tile, dot and text status, monospaced version, trailing outline and icon actions.         |
| Type and color      | Geist Variable. Use 14/20 px body text, 13 px status and filter labels, 12 px headers and secondary metadata. Foreground `#19212e`, muted text `#616d80`, border `#e1e6ed`, primary `#325adc`, soft blue `#e8eeff`.                                                       |
| Responsive behavior | Below 768 px viewport width use a drawer. Below 640 px omit the root crumb visually and retain an accessible gateway status label. When the table has less than 672 px, group platform and version below the name. Below 384 px table width move Runtimes below the name. |

## Check the interaction

1. Start on Daemons with two Build Mac entries and Staging. Select Pending and check that one row remains and the total stays at three. Clear the filter and search for the ID suffix `000000000002` to isolate the online entry.
2. Open Runtimes and return via Daemons. Toggle the Telegram chevron without navigating. Click the Telegram label to open the bot list.
3. Collapse the sidebar. Open Telegram with the keyboard, dismiss with Escape, then reopen it and choose Users & Groups. Check the highlighted Telegram icon and the trail **Agent Gateway › Telegram › Users & Groups**.
4. Switch to a phone width. Open the drawer, choose Daemons and check that filters, search, add, runtimes and delete remain reachable. Disconnect after loading data and compare the gateway warning with the individual daemon statuses.

## Replay the original mockup

Use a separate disposable checkout of this repository at `8570efd5e74e966b7bc6b6b3a3bf36bd8c2d5658`. From its root, set `snapshot` to the absolute path of this patch in the checkout containing the proposal.

```sh
snapshot=/absolute/path/to/openspec/changes/adopt-compact-dashboard-design/reference/combined.patch
git apply --check "$snapshot"
git apply "$snapshot"
pnpm install --frozen-lockfile
pnpm storybook
```

Open [4 · Combined](http://127.0.0.1:6006/?path=/story/design-daemons--combined) on the Storybook port shown in the terminal. The patch restores all five prototype files or edits together. Keep the patch out of the shipping checkout's source tree.

## Interpretation

The shell and Daemons establish the visual target. Linked feature pages demonstrate navigation using the components that existed when the prototype was recorded. They still need the same redesign. The local API dialog, demonstration runtime hash, synthetic fixtures and preview-only style overrides are scaffolding. Keep the live dashboard's real destinations, validation, onboarding, permissions and recovery behavior as described in the [design](../design.md).
