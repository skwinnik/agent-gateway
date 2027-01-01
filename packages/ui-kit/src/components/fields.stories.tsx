import { useState } from "react";
import {
  Button,
  Select,
  Checkbox,
  Input,
  Radio,
  SearchInput,
  SegmentedControl,
  Switch,
  Textarea,
} from "@agent-gateway/ui-kit";

export default { title: "UI Kit/Fields" };

function ExampleSwitch({
  label,
  initial,
  disabled,
}: {
  label: string;
  initial: boolean;
  disabled?: boolean;
}) {
  const [checked, setChecked] = useState(initial);
  return (
    <div className="flex items-center gap-3">
      <Switch label={label} checked={checked} disabled={disabled} onCheckedChange={setChecked} />
      {label}
    </div>
  );
}

export const Switches = {
  render: () => (
    <div className="grid gap-3 text-sm">
      <ExampleSwitch label="Notifications" initial={false} />
      <ExampleSwitch label="Daily summary" initial />
      <ExampleSwitch label="Disabled" initial={false} disabled />
      <ExampleSwitch label="Pending confirmation" initial disabled />
    </div>
  ),
};

export const TextInput = {
  render: () => (
    <div className="grid w-64 gap-3">
      <Input aria-label="Name" placeholder="Name" />
      <Input
        aria-label="Invalid path"
        aria-invalid
        aria-describedby="path-error"
        defaultValue="relative/path"
      />
      <p id="path-error" className="text-xs text-destructive">
        Use an absolute path.
      </p>
      <Input aria-label="Locked name" disabled defaultValue="Personal workspace" />
    </div>
  ),
};

export const Search = {
  render: () => <SearchInput className="w-64" label="Search" placeholder="Search by name or ID" />,
};

export const Multiline = {
  render: () => (
    <div className="grid w-64 gap-3">
      <Textarea aria-label="Description" placeholder="Add a description" />
      <Textarea aria-label="Command" readOnly value="echo 'Example command'" />
    </div>
  ),
};

export const Checkboxes = {
  render: () => (
    <div className="grid gap-3 text-sm">
      <label>
        <Checkbox defaultChecked /> Show archived items
      </label>
      <label>
        <Checkbox /> Include empty folders
      </label>
      <label>
        <Checkbox disabled /> Include hidden files
      </label>
    </div>
  ),
};

export const Radios = {
  render: () => (
    <fieldset className="grid gap-3 text-sm">
      <legend className="mb-3 font-medium">Access</legend>
      <label>
        <Radio name="access" defaultChecked /> Private
      </label>
      <label>
        <Radio name="access" /> Team
      </label>
      <label>
        <Radio name="access" disabled /> Public
      </label>
    </fieldset>
  ),
};

export const Segments = {
  render: function Filter() {
    const [value, setValue] = useState("All");
    return (
      <SegmentedControl
        label="Status"
        options={["All", "Online", "Offline"]}
        value={value}
        onChange={setValue}
      />
    );
  },
};

export const Toolbar = {
  parameters: { layout: "fullscreen" },
  render: function Toolbar() {
    const [filter, setFilter] = useState("Online");
    const [host, setHost] = useState("all");
    return (
      <div className="flex flex-wrap items-center gap-2 border-b px-5 py-2">
        <SegmentedControl
          label="Status"
          variant="underline"
          value={filter}
          onChange={setFilter}
          options={["All", "Online", "Pending", "Offline"]}
        />
        <SearchInput
          className="min-w-36 flex-1"
          label="Find workspace"
          placeholder="Search workspaces"
        />
        <div className="w-36">
          <Select
            label="Host"
            options={[
              { value: "all", label: "All hosts" },
              { value: "local", label: "Local" },
            ]}
            value={host}
            onChange={setHost}
          />
        </div>
        <Button variant="outline">Export</Button>
        <Button>Add workspace</Button>
      </div>
    );
  },
};
