import { asFunction } from "awilix/browser";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { version } from "../package.json";
import { runtimesCLI } from "./runtimes/cli";
import { runCli } from "./cli";
import { Diagnostic } from "./connection";
import { createCliContainer } from "./container";
import { control } from "./control";
import { launch } from "./launch";
import { account } from "./local";
import { setup } from "./setup";

vi.mock("./control");
vi.mock("./runtimes/cli");
vi.mock("./launch");
vi.mock("./setup");

const host = account({ username: "builder", uid: 501, homedir: "/Users/builder" }, "darwin");
const controls = ["status", "logs", "start", "stop", "restart", "uninstall"];

function fixture() {
  const container = createCliContainer();
  const lookup = vi.fn(() => host);
  const dispose = vi.fn();
  container.register({ host: asFunction(lookup).singleton().disposer(dispose) });
  return { container, lookup, dispose };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

test.each(controls)("%s prints the result for the injected account", async (action) => {
  const { container } = fixture();
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  vi.mocked(control).mockResolvedValue("local");
  await runCli([action], container);
  expect(control).toHaveBeenCalledExactlyOnceWith(host, action);
  expect(log).toHaveBeenCalledExactlyOnceWith("local");
  expect(launch).not.toHaveBeenCalled();
  expect(setup).not.toHaveBeenCalled();
});

const url = "wss://example.test/gateway";
const token = "st_" + "a".repeat(43);
const header = ["X-A: a", "X-B: b"];
const flags = ["--url", url, "--token", token, "--header", header[0], "--header", header[1]];

test("run forwards the connection options and preserves header order", async () => {
  await runCli(["run", ...flags], fixture().container);
  expect(launch).toHaveBeenCalledExactlyOnceWith(
    host,
    { url, token, header },
    expect.any(AbortSignal),
    undefined,
  );
  expect(setup).not.toHaveBeenCalled();
});

test("setup accepts the same flags and prints the online daemon ID", async () => {
  const id = crypto.randomUUID();
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  vi.mocked(setup).mockResolvedValue(id);
  await runCli(["setup", ...flags], fixture().container);
  expect(setup).toHaveBeenCalledExactlyOnceWith(
    host,
    { url, token, header },
    expect.any(String),
    expect.any(AbortSignal),
  );
  expect(log).toHaveBeenCalledExactlyOnceWith("Service online", id);
  expect(launch).not.toHaveBeenCalled();
});

test("service forwards only the installation ID and uses saved credentials", async () => {
  const id = crypto.randomUUID();
  await runCli(["service", id], fixture().container);
  expect(launch).toHaveBeenCalledExactlyOnceWith(host, {}, expect.any(AbortSignal), id);
});

function expectNoAction() {
  expect(runtimesCLI).not.toHaveBeenCalled();
  expect(control).not.toHaveBeenCalled();
  expect(launch).not.toHaveBeenCalled();
  expect(setup).not.toHaveBeenCalled();
}

async function expectRejected(args: string[], message: string) {
  const { container, lookup } = fixture();
  const stdout = vi.spyOn(process.stdout, "write").mockReturnValue(true);
  const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
  await expect(runCli(args, container)).rejects.toThrow(new Diagnostic(message));
  expect(stdout).not.toHaveBeenCalled();
  expect(stderr).not.toHaveBeenCalled();
  expect(lookup).not.toHaveBeenCalled();
  expectNoAction();
}

for (const action of ["run", "setup"]) {
  test.each(["--url", "--token"])(
    `${action} rejects duplicate %s in either syntax`,
    async (flag) => {
      const message = `Duplicate ${flag}.`;
      await expectRejected([action, flag, "first", flag, "second"], message);
      await expectRejected([action, `${flag}=first`, `${flag}=second`], message);
      await expectRejected([action, flag, "first", `${flag}=second`], message);
    },
  );
}

test.each([
  ["unknown"],
  ["status", "extra"],
  ["uninstall", "--unknown=private"],
  ["agents", "list"],
  ["runtimes", "unknown"],
  ["runtimes", "check", "work", "extra"],
  ["runtimes", "remove"],
  ["runtimes", "configure", "--unknown=private"],
  ["run", ...flags, "--unknown=private"],
  ["setup", ...flags, "extra"],
  ["run", "--url"],
  ["run", "--token"],
  ["setup", "--header"],
  ["service"],
  ["service", crypto.randomUUID(), crypto.randomUUID()],
])("rejects malformed %s arguments before dispatch", async (...args) => {
  await expectRejected(args, "Invalid arguments. See --help.");
});

test.each(["private", "123e4567-e89b-12d3-a456-426614174000"])(
  "service rejects installation ID %s unless it is a UUIDv4",
  async (id) => {
    await expectRejected(["service", id], "Invalid installation ID.");
  },
);

test.each(["--url", "--token", "--header"])("service rejects %s", async (flag) => {
  await expectRejected(
    ["service", crypto.randomUUID(), flag, "private"],
    "Invalid arguments. See --help.",
  );
});

async function informationalOutput(...args: string[]) {
  const { container, lookup } = fixture();
  const stdout = vi.spyOn(process.stdout, "write").mockReturnValue(true);
  await runCli(args, container);
  expect(lookup).not.toHaveBeenCalled();
  expectNoAction();
  return stdout.mock.calls.map(([chunk]) => String(chunk)).join("");
}

test.each([[], ["--help"]])(
  "root help lists the public commands and hides service",
  async (...args) => {
    const output = await informationalOutput(...args);
    for (const command of ["run", "setup", "runtimes", ...controls])
      expect(output).toMatch(new RegExp("^ +" + command + "\\s", "m"));
    expect(output).not.toMatch(/^ +service\s/m);
  },
);

test.each(["run", "setup", "runtimes", ...controls])(
  "%s --help shows command usage without performing the operation",
  async (action) => {
    const output = await informationalOutput(action, "--help");
    expect(output).toContain(`Usage: agent-gateway-daemon ${action} `);
    if (action === "run" || action === "setup") {
      for (const flag of ["--url", "--token", "--header"]) expect(output).toContain(flag);
      expect(output).toMatch(/--header .*repeatable/);
    }
  },
);

test.each([["list"], ["configure"], ["check"], ["check", "work"], ["remove", "work"]])(
  "runtimes %s uses the injected host and a cancellation signal",
  async (...args) => {
    await runCli(["runtimes", ...args], fixture().container);
    expect(runtimesCLI).toHaveBeenCalledExactlyOnceWith(host, args, expect.any(AbortSignal));
    expect(launch).not.toHaveBeenCalled();
  },
);

test("runtimes help lists available actions without accessing the account", async () => {
  const help = await informationalOutput("runtimes");
  for (const action of ["list", "configure", "check", "remove"]) expect(help).toContain(action);
});

test.each(["list", "configure", "check", "remove"])("runtimes %s provides help", async (action) => {
  expect(await informationalOutput("runtimes", action, "--help")).toContain("runtimes " + action);
});

test("runtimes remove rejects invalid IDs before accessing the account", async () => {
  await expectRejected(["runtimes", "remove", "private!"], "Invalid runtime ID.");
});

test("version prints only the package version", async () => {
  expect(await informationalOutput("--version")).toBe(version + "\n");
});

test("failed launches remove signal handlers and dispose resolved dependencies", async () => {
  const { container, dispose } = fixture();
  const interrupt = process.listeners("SIGINT");
  const terminate = process.listeners("SIGTERM");
  vi.mocked(launch).mockRejectedValue(Error("Launch failed"));
  await expect(runCli(["run"], container)).rejects.toThrow("Launch failed");
  expect(launch).toHaveBeenCalledExactlyOnceWith(host, {}, expect.any(AbortSignal), undefined);
  expect(process.listeners("SIGINT")).toEqual(interrupt);
  expect(process.listeners("SIGTERM")).toEqual(terminate);
  expect(dispose).toHaveBeenCalledExactlyOnceWith(host);
});
