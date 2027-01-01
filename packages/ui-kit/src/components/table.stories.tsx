import {
  Skeleton,
  Badge,
  Button,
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
  parameters: { layout: "fullscreen" },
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

export const CompactRows = {
  parameters: { layout: "fullscreen" },
  render: () => (
    <Table aria-label="Workspaces" className="table-fixed">
      <TableHeader>
        <TableRow>
          <TableHead>Workspace</TableHead>
          <TableHead className="w-24">Status</TableHead>
          <TableHead className="w-24 text-right">Actions</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableRow>
          <TableCell>
            <Skeleton className="h-4 w-2/3" />
          </TableCell>
          <TableCell>
            <Skeleton className="h-4 w-14" />
          </TableCell>
          <TableCell>
            <Skeleton className="ml-auto h-7 w-14" />
          </TableCell>
        </TableRow>
        {["Development", "Integration and release verification for all application workspaces"].map(
          (name) => (
            <TableRow key={name}>
              <TableCell>{name}</TableCell>
              <TableCell>
                <Badge variant="dot" tone="success">
                  Online
                </Badge>
              </TableCell>
              <TableCell className="text-right">
                <Button variant="outline" size="sm">
                  Open
                </Button>
              </TableCell>
            </TableRow>
          ),
        )}
      </TableBody>
    </Table>
  ),
};
