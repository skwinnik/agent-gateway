import { useState } from "react";
import {
  Checkbox,
  Input,
  Radio,
  SearchInput,
  SegmentedControl,
  Textarea,
} from "@agent-gateway/ui-kit";

export default { title: "UI Kit/Fields" };

export const TextInput = {
  render: () => (
    <div className="grid w-64 gap-3">
      <Input aria-label="Name" placeholder="Name" />
      <Input aria-label="Invalid path" aria-invalid defaultValue="relative/path" />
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
