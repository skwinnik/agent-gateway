# Dashboard UI Kit

Use the [shared theme setup](../../docs/architecture.md#dashboard-ui) once per application. Import controls through the package root. The kit handles presentation, focus and keyboard interaction. Features own requests, IDs, validation, messages and persistence.

## Add a control story

Run `pnpm storybook` from the repository root and open **UI Kit**. Put
examples beside the control in `src/components/*.stories.tsx`. Group related
parts in one example, such as [Select inside Dialog](src/components/select.stories.tsx).
Keep example data local to the kit and exercise the public API.

For a new control, start with a typed default and the states that change
its appearance or interaction. For example, [Button](src/components/button.stories.tsx)
uses the following pattern.

```tsx
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button } from "@agent-gateway/ui-kit";

const meta = {
  title: "UI Kit/Button",
  component: Button,
  args: { children: "Save changes" },
} satisfies Meta<typeof Button>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Primary: Story = {};
export const Disabled: Story = { args: { disabled: true } };
```

Change the story's args for a new variant. Use a render function for
controlled inputs, keyboard interactions or a combination of controls.

## Compact controls

The shared theme sets Geist at 14/20 px. Default buttons, icon actions, inputs, search, selects and field placeholders align at 36 px. Use `size="sm"` for row actions and `size="icon-sm"` with an accessible name for icon actions. Tables use 12 px headers, fine separators and wrapping cells. Give action columns enough room for their controls.

Use the underlined filter group in a list toolbar. Keep the filled group for form choices. Tab to a filter and use Space or Enter to select it. Left and Right move the selection, and Home and End select the first and last choices. Use `disabled` on individual select options to explain unavailable choices. Associate validation feedback with `invalid` and `describedBy` on Select or the corresponding ARIA attributes on native fields.

Dialogs and sheets scroll within the viewport. Keep long forms inside the content and put completion actions in the footer. Escape dismisses an open menu or select before the enclosing overlay.

## Filter and select

The caller keeps the query, status and selected ID. Set `value` to a stable, nonempty ID and use `detail` to distinguish duplicate names. Separate additional details with `\n` to put each on its own line in the list and the selected title. A feature decides which options to include, how to encode inheritance and when a missing value blocks submission.

```tsx
import { SearchInput, SegmentedControl, Select } from "@agent-gateway/ui-kit";

<SegmentedControl variant="underline" label="Status" options={["All", "Online"]} value={status} onChange={setStatus} />
<SearchInput label="Search hosts" value={query} onChange={(e) => setQuery(e.target.value)} />
<Select label="Host" placeholder="Choose a host" value={id} onChange={setId}
  options={hosts.map((host) => ({ value: host.id, label: host.name, detail: host.id }))} />
```

## Form fields

Keep check state, radio group values and command generation in the caller. Native fields accept refs, labels and disabled fieldsets. Give buttons an explicit type inside forms.

```tsx
import { Checkbox, Radio, Textarea } from "@agent-gateway/ui-kit";

<fieldset disabled={saving}>
  <label>
    <Checkbox checked={active} onChange={(e) => setActive(e.target.checked)} /> Active
  </label>
  <label>
    <Radio name="mode" value="local" checked={mode === "local"} onChange={() => setMode("local")} />{" "}
    Local
  </label>
  <Textarea
    ref={field}
    aria-label="Command"
    value={command}
    readOnly
    onFocus={(e) => e.target.select()}
  />
</fieldset>;
```

## Confirm a switch change

Give the switch a stable name. Keep the saved value in `checked` while the
caller reviews the request. Cancel by clearing the request. After confirmation,
update the saved value from the successful response.

```tsx
import { Switch } from "@agent-gateway/ui-kit";

<Switch
  label="Notifications"
  checked={saved.notifications}
  disabled={requested !== undefined || saving}
  onCheckedChange={setRequested}
/>;
```

## Row actions and hints

Mark one link or button with `data-row-primary` in a `primaryAction` row.
Clicking a passive cell activates it. Tab reaches each control once.
Wrap passive content in `Tooltip` for tap, hover or focus inspection.
Use `asChild` on a single action button to keep normal activation and
support touch inspection by pressing and holding. Escape dismisses the hint.

```tsx
import { Badge, Button, TableCell, TableRow, Tooltip } from "@agent-gateway/ui-kit";

<TableRow primaryAction>
  <TableCell>
    <a data-row-primary href={details}>
      Workspace
    </a>
  </TableCell>
  <TableCell>
    <Tooltip content="No updates received">
      <Badge>Offline</Badge>
    </Tooltip>
  </TableCell>
  <TableCell>
    <Tooltip asChild content="Request the latest status">
      <Button type="button" onClick={refresh}>
        Refresh
      </Button>
    </Tooltip>
  </TableCell>
</TableRow>;
```

## Actions

Use a menu for commands. Its content renders in a portal. Keep pending state and dialog state in the feature, and render any dialog outside the menu so closing the menu leaves the dialog mounted.

```tsx
import {
  Button,
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@agent-gateway/ui-kit";

<DropdownMenu>
  <DropdownMenuTrigger asChild>
    <Button type="button" disabled={pending}>
      Actions
    </Button>
  </DropdownMenuTrigger>
  <DropdownMenuContent align="end">
    <DropdownMenuItem onSelect={() => setRename(true)}>Rename</DropdownMenuItem>
  </DropdownMenuContent>
</DropdownMenu>;
```

## Loading and feedback

Use `variant="dot"` for an outlined status with a visible label. Use `variant="inline"` inside outlined buttons and under visible table headers. It keeps the marker aligned with the column heading. When a table switches to cards, apply `badge-frame` at the same container breakpoint that hides the header, for example `className="@max-3xl:badge-frame"`.

The default pill adds emphasis to a standalone badge. The caller maps request state to views and status to tone. `FieldSkeleton` announces a loading field. Wrap groups of decorative `Skeleton` elements in a single status region.

```tsx
import { Alert, Badge, Button, EmptyState, FieldSkeleton, Skeleton } from "@agent-gateway/ui-kit";

<FieldSkeleton label="hosts" />
<div role="status"><span className="sr-only">Loading details…</span><Skeleton className="h-4 w-24" /></div>
<Badge variant="dot" tone={online ? "success" : "neutral"}>{status}</Badge>
<Alert tone="danger">{message}</Alert>
<EmptyState title="No hosts" action={<Button type="button" onClick={add}>Add host</Button>}>
  Connect your first host.
</EmptyState>
```
