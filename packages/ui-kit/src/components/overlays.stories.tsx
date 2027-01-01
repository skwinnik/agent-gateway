import { useState } from "react";
import {
  Button,
  Input,
  Select,
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogClose,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@agent-gateway/ui-kit";

export default { title: "UI Kit/Overlays" };

export const ActionMenu = {
  render: function Actions() {
    const [archived, setArchived] = useState(false);
    return (
      <div className="flex items-center gap-3">
        <span>{archived ? "Archived" : "Current"}</span>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline">Actions</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem onSelect={() => setArchived(!archived)}>
              {archived ? "Restore" : "Archive"}
            </DropdownMenuItem>
            <DropdownMenuItem disabled>Delete</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    );
  },
};

export const SideSheet = {
  render: () => (
    <Sheet defaultOpen>
      <SheetTrigger asChild>
        <Button>Show details</Button>
      </SheetTrigger>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>Details</SheetTitle>
          <SheetDescription>Review the selected item.</SheetDescription>
        </SheetHeader>
        <SheetFooter>
          <SheetClose asChild>
            <Button variant="outline">Done</Button>
          </SheetClose>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  ),
};

export const LongForm = {
  render: function Settings() {
    const [region, setRegion] = useState("east");
    return (
      <Dialog defaultOpen>
        <DialogTrigger asChild>
          <Button>Open settings</Button>
        </DialogTrigger>
        <DialogContent>
          <DialogTitle>Connection settings</DialogTitle>
          <DialogDescription>Review the values for this connection.</DialogDescription>
          <Select
            label="Region"
            value={region}
            options={[
              { label: "East", value: "east" },
              { label: "Unavailable", value: "none", disabled: true },
              { label: "West", value: "west" },
            ]}
            onChange={setRegion}
          />
          {Array.from({ length: 14 }, (_, index) => (
            <label key={index} className="grid gap-1">
              Parameter {index + 1}
              <Input />
            </label>
          ))}
          <DialogFooter>
            <DialogClose asChild>
              <Button>Done</Button>
            </DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  },
};
