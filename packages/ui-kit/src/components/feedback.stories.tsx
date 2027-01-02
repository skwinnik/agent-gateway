import {
  Alert,
  Badge,
  Button,
  EmptyState,
  FieldSkeleton,
  Skeleton,
  Tooltip,
} from "@agent-gateway/ui-kit";
import { useState } from "react";

export default { title: "UI Kit/Feedback" };

export const Alerts = {
  render: () => (
    <div className="grid gap-3 text-sm">
      <Alert>Changes saved.</Alert>
      <Alert tone="warning">Updates have been interrupted.</Alert>
      <Alert tone="danger" className="flex flex-wrap items-center justify-between gap-2">
        Unable to save changes.
        <Button variant="outline" size="sm">
          Retry
        </Button>
      </Alert>
    </div>
  ),
};

export const Badges = {
  render: function Badges() {
    const [checks, setChecks] = useState(0);
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="dot">Offline</Badge>
        <Badge variant="dot" tone="info">
          Checking
        </Badge>
        <Badge variant="dot" tone="success">
          Online
        </Badge>
        <Badge variant="dot" tone="warning">
          Pending
        </Badge>
        <Tooltip content="The check failed. Review the settings and try again.">
          <Badge variant="dot" tone="danger">
            Error
          </Badge>
        </Tooltip>
        <Tooltip asChild content="Run another check">
          <Button size="sm" variant="outline" onClick={() => setChecks((n) => n + 1)}>
            <Badge variant="inline" tone="success">
              Ready
            </Badge>
          </Button>
        </Tooltip>
        <Badge>Default pill</Badge>
        <span role="status" className="text-xs">
          Checks run {checks}
        </span>
      </div>
    );
  },
};

export const Loading = {
  render: () => (
    <div className="grid w-64 gap-3">
      <Skeleton className="h-4 w-24" />
      <FieldSkeleton label="options" />
    </div>
  ),
};

export const Empty = {
  render: function Results() {
    const [filtered, setFiltered] = useState(true);
    return filtered ? (
      <EmptyState
        title="No matches"
        action={
          <Button variant="outline" onClick={() => setFiltered(false)}>
            Clear filters
          </Button>
        }
      >
        Try another name or clear the current filters.
      </EmptyState>
    ) : (
      <Button onClick={() => setFiltered(true)}>Apply filters</Button>
    );
  },
};
