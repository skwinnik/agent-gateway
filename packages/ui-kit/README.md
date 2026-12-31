# Dashboard UI Kit

Use the [shared theme setup](../../docs/architecture.md#dashboard-ui) once per application. Import controls through the package root. The kit handles presentation, focus and keyboard interaction. Features own requests, IDs, validation, messages and persistence.

## Filter and select

The caller keeps the query, status and selected ID. Set `value` to a stable, nonempty ID and use `detail` to distinguish duplicate names. A feature decides which options to include, how to encode inheritance and when a missing value blocks submission.

```tsx
import { SearchInput, SegmentedControl, Select } from "@agent-gateway/ui-kit";

<SegmentedControl label="Status" options={["All", "Online"]} value={status} onChange={setStatus} />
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

The caller maps request state to views and status to tone. `FieldSkeleton` announces a loading field. Wrap groups of decorative `Skeleton` elements in a single status region.

```tsx
import { Alert, Badge, Button, EmptyState, FieldSkeleton, Skeleton } from "@agent-gateway/ui-kit";

<FieldSkeleton label="hosts" />
<div role="status"><span className="sr-only">Loading details…</span><Skeleton className="h-4 w-24" /></div>
<Badge tone={online ? "success" : "neutral"}>{status}</Badge>
<Alert tone="danger">{message}</Alert>
<EmptyState title="No hosts" action={<Button type="button" onClick={add}>Add host</Button>}>
  Connect your first host.
</EmptyState>
```
