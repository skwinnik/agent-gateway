import { expect, test, vi } from "vite-plus/test";
import { account } from "./local";
import { checkService, type Execute } from "./system";

const user = { uid: 501, username: "builder", homedir: "/home/builder" };

test("macOS checks only the user's GUI domain", () => {
  const run = vi.fn<Execute>().mockReturnValue(true);
  checkService(account(user, "darwin"), run);
  expect(run.mock.calls).toEqual([["/bin/launchctl", ["print", "gui/501"]]]);
});

test("macOS suggests foreground mode when no desktop session is active", () => {
  const run = vi.fn<Execute>().mockReturnValue(false);
  expect(() => checkService(account(user, "darwin"), run)).toThrow(/macOS desktop.*run/);
  expect(run).toHaveBeenCalledOnce();
});

test("Linux checks systemd before requesting sudo access", () => {
  const host = account(user, "linux");
  const run = vi.fn<Execute>().mockReturnValue(false);
  expect(() => checkService(host, run)).toThrow("systemd");
  expect(run.mock.calls).toEqual([["/usr/bin/systemctl", ["show", "--property=Version"]]]);
  run.mockReturnValueOnce(true);
  expect(() => checkService(host, run)).toThrow("sudo");
  expect(run).toHaveBeenLastCalledWith("/usr/bin/sudo", ["-v"]);
});
