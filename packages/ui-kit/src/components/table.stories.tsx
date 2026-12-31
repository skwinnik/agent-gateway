import {
  Separator,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@agent-gateway/ui-kit";

export default { title: "UI Kit/Layout" };

export const Dividers = {
  render: () => (
    <div className="grid gap-3 text-sm">
      <div className="flex gap-3">
        Profile
        <Separator orientation="vertical" />
        Settings
      </div>
      <Separator />
      Notifications
    </div>
  ),
};

export const DataTable = {
  render: () => (
    <Table>
      <TableCaption>Storage by workspace</TableCaption>
      <TableHeader>
        <TableRow>
          <TableHead>Workspace</TableHead>
          <TableHead>Files</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableRow>
          <TableCell>Development</TableCell>
          <TableCell>28</TableCell>
        </TableRow>
        <TableRow>
          <TableCell>Review</TableCell>
          <TableCell>14</TableCell>
        </TableRow>
      </TableBody>
      <TableFooter>
        <TableRow>
          <TableCell>Total</TableCell>
          <TableCell>42</TableCell>
        </TableRow>
      </TableFooter>
    </Table>
  ),
};
