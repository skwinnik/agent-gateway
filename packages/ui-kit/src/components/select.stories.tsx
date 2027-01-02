import { useState } from "react";
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Select,
} from "@agent-gateway/ui-kit";

export default { title: "UI Kit/Select" };

const options = [
  { value: "east", label: "Build host", detail: "East" },
  { value: "offline", label: "Unavailable host", disabled: true },
  { value: "west", label: "Build host", detail: "West" },
  {
    value: "long",
    label: "Integration and release verification for all application workspaces",
    detail: "Production\n/srv/workspaces/development/gateway/integration-tests",
  },
];

function Picker({ disabled = false }) {
  const [value, setValue] = useState<string>();
  return (
    <div className="grid min-w-0 gap-2">
      <Select
        label="Host"
        placeholder="Choose a host"
        disabled={disabled}
        options={options}
        value={value}
        onChange={setValue}
      />
      <output className="text-sm text-muted-foreground">{value ?? "No selection"}</output>
    </div>
  );
}

export const LongLabels = {
  render: () => (
    <div className="w-64">
      <Picker />
    </div>
  ),
};
export const Disabled = {
  render: () => (
    <div className="w-64">
      <Picker disabled />
    </div>
  ),
};
export const InsideDialog = {
  render: () => (
    <Dialog defaultOpen>
      <DialogTrigger asChild>
        <Button>Choose host</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Choose host</DialogTitle>
          <DialogDescription>
            Use the region to distinguish hosts with the same name.
          </DialogDescription>
        </DialogHeader>
        <Picker />
        <DialogFooter>
          <DialogClose asChild>
            <Button>Done</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  ),
};
