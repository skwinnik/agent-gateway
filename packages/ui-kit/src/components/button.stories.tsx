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
export const Variants: Story = {
  render: () => (
    <div className="flex flex-wrap items-center gap-3">
      <Button>Save</Button>
      <Button variant="secondary">Edit</Button>
      <Button variant="outline">Cancel</Button>
      <Button variant="ghost">More</Button>
      <Button variant="link">Details</Button>
      <Button variant="destructive">Delete</Button>
    </div>
  ),
};

export const Saving: Story = { args: { "aria-busy": true, disabled: true, children: "Saving…" } };
