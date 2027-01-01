import { expect, test } from "vite-plus/test";
import {
  Button,
  Dialog,
  Input,
  Select,
  Separator,
  Sheet,
  Switch,
  Table,
} from "@agent-gateway/ui-kit";

test("the public source entry exposes controls before a build", () => {
  for (const control of [Button, Dialog, Input, Select, Separator, Sheet, Switch, Table]) {
    expect(control).toBeDefined();
  }
});
