import { styleText } from "node:util";
import { confirm, input, password, search, select, Separator } from "@inquirer/prompts";
import {
  RuntimeError,
  runtimeId,
  launchDefinition,
  selection,
  type RuntimeCall,
  type Check,
  type RuntimeList,
  type RegistryChoice,
  type Selection,
} from "@agent-gateway/protocol";

const accent = (s: string) => styleText(["bold", "cyan"], s);
const dim = (s: string) => styleText("dim", s);
const bold = (s: string) => styleText("bold", s);
const warn = (s: string) => styleText("yellow", s);
const ok = (s: string) => styleText("green", s);
const theme = {
  prefix: "",
  icon: { cursor: "❯" },
  style: {
    message: (s: string) => s,
    error: (s: string) => "  " + warn(s),
    highlight: accent,
    keysHelpTip: () => dim("  ↑↓ move  enter select  esc back  ^C cancel"),
  },
};

type ExecutionContext = { account: string; home: string; mode: string };

export function contextRows(context: ExecutionContext) {
  return row("Account", context.account) + row("Home", context.home) + row("Mode", context.mode);
}

export function checkRows(check: Check, builtin = false) {
  return (
    (check.name && !builtin ? row("Program", check.name) : "") +
    (check.version ? row("Version", check.version) : "") +
    (check.capabilities.length ? row("Capabilities", check.capabilities.join(", ")) : "") +
    row("Instructions", (check.instructionModes?.join(", ") ?? "unknown") || "context")
  );
}

function banner(context: ExecutionContext, title: string) {
  return [
    "",
    `  ${accent("◆")}  ${bold("Agent Gateway")}${dim("  /  " + title)}`,
    contextRows(context),
    "",
  ].join("\n");
}

function heading(context: ExecutionContext, step: number, id = "") {
  const steps = ["Runtime", "Source", "Review"].map((label, index) => {
    if (index < step) return ok("✓ " + (index === 0 ? id : label));
    const text = `${index + 1} ${label}`;
    return index === step ? accent(text) : dim(text);
  });
  return banner(context, "Configure runtime") + "  " + steps.join(dim("  ──  ")) + "\n\n";
}

export function row(label: string, value: string) {
  const width = Math.max(12, (process.stdout.columns || 80) - 16);
  const lines = value.match(new RegExp(`.{1,${width}}`, "gsu")) ?? [];
  return "  " + dim(label.padEnd(13)) + lines.join("\n" + " ".repeat(15)) + "\n";
}

type Streams = { input: NodeJS.ReadableStream; output: NodeJS.WritableStream };
type Item<T> = { name: string; value: T; disabled?: string | false };

function terminal(signal: AbortSignal, streams: Streams) {
  async function ask<T>(
    open: (context: Streams & { signal: AbortSignal; clearPromptOnDone: boolean }) => Promise<T>,
  ) {
    const escape = new AbortController();
    const keypress = (_: string, key: { name?: string }) => {
      if (key.name === "escape") escape.abort();
    };
    streams.input.on("keypress", keypress);
    try {
      return await open({
        ...streams,
        signal: AbortSignal.any([signal, escape.signal]),
        clearPromptOnDone: true,
      });
    } catch (error) {
      if (escape.signal.aborted) return;
      throw error;
    } finally {
      streams.input.off("keypress", keypress);
    }
  }

  function menu<T>(header: string, title: string, choices: (Item<T> | Separator)[], root = false) {
    const message = header + "  " + bold(title) + "\n";
    const style = root
      ? { ...theme.style, keysHelpTip: () => dim("  ↑↓ move  enter select  esc exit") }
      : theme.style;
    return ask((ctx) => select<T>({ theme: { ...theme, style }, message, choices }, ctx));
  }

  function field(
    header: string,
    label: string,
    validate: (s: string) => true | string,
    initial = "",
  ) {
    const message = header + "  " + bold(label) + "  ›";
    return ask((ctx) =>
      input({ theme, message, validate, default: initial, prefill: "editable" }, ctx),
    );
  }

  async function progress<T>(message: string, work: Promise<T>) {
    const frames = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏";
    let frame = 0;
    const timer = setInterval(() => {
      streams.output.write("\r  " + accent(frames[frame++ % frames.length]) + "  " + message);
    }, 100);
    try {
      return await work;
    } finally {
      clearInterval(timer);
      if (frame) streams.output.write("\r\x1b[2K");
    }
  }
  return { ask, menu, field, progress };
}

type Wizard = {
  ui: ReturnType<typeof terminal>;
  call: RuntimeCall;
  header: () => string;
  review: (input: Selection, details: string) => Promise<Selection | false | undefined>;
};

function registryRows(choices: RegistryChoice[], term = "") {
  const words = term.toLowerCase().trim().split(/\s+/);
  const width = Math.min(26, Math.max(12, (process.stdout.columns || 80) - 42));
  return choices.flatMap((c) => {
    const name = `${c.name.padEnd(width)}  ${c.distribution.padEnd(6)}  ${c.version}`;
    const text = [name, c.registryId, c.reference].join(" ").toLowerCase();
    if (!words.every((word) => text.includes(word))) return [];
    return [{ name, value: c, short: c.name, disabled: c.reason }];
  });
}

async function registry({ ui, call, header, review }: Wizard, filter = "") {
  const { choices } = await ui.progress("Loading ACP Registry…", call("runtimes.registry", {}));
  let selected: RegistryChoice | undefined;
  for (;;) {
    const message = header() + "  " + bold("Search ACP Registry") + "  " + accent("›");
    const result = await ui.ask((ctx) =>
      search<RegistryChoice>(
        {
          theme,
          message,
          initialValue: filter,
          default: selected,
          pageSize: Math.min(9, Math.max(3, (process.stdout.rows || 24) - 12)),
          source(term) {
            filter = term ?? "";
            return registryRows(choices, term);
          },
        },
        ctx,
      ),
    );
    if (!result || result.reason) return;
    selected = result;
    const { registryId, version, distribution, fingerprint, target, reference, sha256 } = result;
    const binary = distribution === "binary";
    const details =
      row("Source", "ACP Registry") +
      row("Registry ID", registryId) +
      row("ACP program", result.name) +
      row("Version", version) +
      row(binary ? "Build" : "Runner", distribution) +
      (target ? row("Target", target) : "") +
      row(binary ? "Archive" : "Package", reference) +
      (binary
        ? sha256
          ? row("SHA-256", sha256)
          : "  " + warn("No SHA-256 digest provided.") + "\n"
        : "");
    const decision = await review(
      { kind: "registry", registryId, version, distribution, fingerprint },
      details,
    );
    if (decision !== undefined) return decision;
  }
}

function argumentRows(args: string[]) {
  return args.map((arg, i) => row("Argument " + (i + 1), JSON.stringify(arg))).join("");
}

async function detected(wizard: Wizard) {
  const { ui, call, header, review } = wizard;
  for (;;) {
    const { candidates, hints } = await call("runtimes.discover", {});
    const choices = [
      ...candidates.map((c) => ({
        name: c.id + "  " + dim([c.command, ...c.args].join(" ")),
        value: c,
      })),
      ...hints.map((h) => ({
        name: h.base + "  " + warn("ACP adapter missing") + dim("  " + h.registryId),
        value: h,
      })),
      { name: "Rescan", value: "rescan" as const },
      { name: "ACP Registry", value: "registry" as const },
    ];
    const title =
      candidates.length || hints.length ? "Detected on this host" : "No programs detected";
    const answer = await ui.menu<(typeof choices)[number]["value"]>(header(), title, choices);
    if (!answer) return;
    if (answer === "rescan") continue;
    if (answer === "registry" || "registryId" in answer) {
      const match = await registry(wizard, answer === "registry" ? "" : answer.registryId);
      if (match !== undefined) return match;
      continue;
    }
    const { id, fingerprint, command, args } = answer;
    const details =
      row("Source", "Detected") + row("Program", id) + row("Command", command) + argumentRows(args);
    const decision = await review({ kind: "detected", id, fingerprint }, details);
    if (decision !== undefined) return decision;
  }
}

async function custom({ ui, header, review }: Wizard) {
  const hint = "Use a command name or an absolute path.";
  const command = await ui.field(
    header() + "  " + dim(hint) + "\n",
    "Executable",
    (value) => launchDefinition.safeParse({ command: value }).success || hint,
  );
  if (!command) return;
  const args: string[] = [];
  const env: Record<string, string> = Object.create(null);
  const limit = "Use up to 8192 characters without NUL.";
  for (;;) {
    const keys = Object.keys(env);
    const details =
      row("Executable", command) +
      argumentRows(args) +
      (keys.length ? row("Environment", keys.join(", ")) : "");
    const summary = header() + details + "\n";
    const action = await ui.menu(summary, "Custom command", [
      { value: "review", name: "Review command" },
      { value: "arg", name: "Add argument", disabled: args.length >= 128 && "Limit reached" },
      {
        value: "env",
        name: "Add environment variable",
        disabled: keys.length >= 128 && "Limit reached",
      },
    ]);
    if (!action) return;
    if (action === "review") {
      const decision = await review(
        { kind: "custom", command, args, env },
        row("Source", "Custom") + details,
      );
      if (decision !== undefined) return decision;
      continue;
    }
    if (action === "arg") {
      const arg = await ui.field(
        summary,
        `Argument ${args.length + 1}`,
        (value) => launchDefinition.safeParse({ command, args: [value] }).success || limit,
      );
      if (arg !== undefined) args.push(arg);
      continue;
    }
    const key = await ui.field(summary, "Environment name", (value) => {
      if (Object.hasOwn(env, value)) return "That name is already in use.";
      return (
        launchDefinition.safeParse({ command, env: { [value]: "" } }).success ||
        "Use letters, digits and underscores. Start with a letter or underscore."
      );
    });
    if (!key) continue;
    const message = summary + "  " + bold(key) + dim("  (hidden)") + "  ›";
    const value = await ui.ask((ctx) =>
      password(
        {
          theme,
          message,
          toggleMask: false,
          mask: "•",
          validate: (value) =>
            launchDefinition.safeParse({ command, env: { [key]: value } }).success || limit,
        },
        ctx,
      ),
    );
    if (value !== undefined) env[key] = value;
  }
}

async function choose(wizard: Wizard) {
  let notice = "";
  for (;;) {
    const source = await wizard.ui.menu(wizard.header() + notice, "Choose a source", [
      { value: "detected", name: "Detected      " + dim("Find installed programs") },
      { value: "registry", name: "ACP Registry  " + dim("Search packages and builds") },
      { value: "custom", name: "Custom        " + dim("Enter a command") },
    ]);
    if (!source) return;
    notice = "";
    try {
      const pick = source === "detected" ? detected : source === "registry" ? registry : custom;
      const decision = await pick(wizard);
      if (decision !== undefined) return decision;
    } catch (error) {
      if (!(error instanceof RuntimeError) || error.code !== "registry_unavailable") throw error;
      notice = "  " + warn(error.message) + "\n\n";
    }
  }
}

type Session = {
  call: RuntimeCall;
  context: () => ExecutionContext;
  ui: Wizard["ui"];
  list: RuntimeList;
};

async function configure({ call, context, ui, list }: Session, existing?: string) {
  let draftId = "";
  for (;;) {
    const id =
      existing ??
      (await ui.field(
        heading(context(), 0) + "  " + dim("Use a unique ID like work or personal.") + "\n\n",
        "Runtime ID",
        (value) => {
          if (!value) return "Enter a Runtime ID.";
          if (!runtimeId.safeParse(value).success)
            return "Use 1–64 lowercase letters, digits, - or _.\n  Start with a letter or digit.";
          if (list.runtimes.some((a) => a.runtimeId === value))
            return "This ID is in use. Select the existing runtime to replace it.";
          return true;
        },
        draftId,
      ));
    if (!id) return;
    draftId = id;
    const selected = await choose({
      call,
      ui,
      header: () => heading(context(), 1, id),
      async review(option, details) {
        const checked = selection.safeParse(option);
        if (!checked.success) throw new RuntimeError("invalid_request");
        const action = existing ? "Replace and check" : "Add and check";
        const message =
          heading(context(), 2, id) +
          row("Runtime ID", id) +
          details +
          "\n" +
          (existing ? "  " + warn(`This replaces all settings for ${id}.`) + "\n" : "") +
          (option.kind === "registry"
            ? "  " + warn("The selected software may be downloaded.") + "\n"
            : "") +
          dim("  esc back  ^C cancel") +
          "\n\n  " +
          bold(action + "?");
        const proceed = await ui.ask((ctx) => confirm({ theme, message, default: false }, ctx));
        return proceed && checked.data;
      },
    });
    if (selected === undefined && !existing) continue;
    if (!selected) return;
    const { check } = await ui.progress(
      "Checking ACP compatibility…",
      call(existing ? "runtimes.replace" : "runtimes.add", {
        runtimeId: id,
        revision: list.revision,
        selection: selected,
      }),
    );
    return (
      `${bold(id)} ${existing ? "replaced" : "added"}\n` +
      row("Check", "ACP v1 compatible") +
      checkRows(check).trimEnd()
    );
  }
}

type Runtime = RuntimeList["runtimes"][number];

function summary(runtime: Runtime) {
  if ("builtin" in runtime) return "Read-only";
  return runtime.source?.registryId ?? runtime.command;
}

export function registryDetails(runtime: Runtime) {
  if ("builtin" in runtime || !runtime.source) return "";
  const { registryId, version, distribution } = runtime.source;
  return (
    row("Registry ID", registryId) + row("Version", version) + row("Distribution", distribution)
  );
}

async function manage(session: Session, runtime: Runtime) {
  const { ui, call, context, list } = session;
  if ("builtin" in runtime) {
    const action = await ui.menu(
      banner(context(), "Built-in") + row("Runtime ID", runtime.runtimeId),
      "Read-only runtime",
      [
        { value: "check", name: "Check Built-in" },
        { value: "back", name: "Back" },
      ],
    );
    if (action === "check") {
      const { check } = await call("runtimes.check", { runtimeId: runtime.runtimeId });
      return "Built-in is ACP v1 compatible\n" + checkRows(check, true).trimEnd();
    }
    return;
  }
  const { runtimeId, command } = runtime;
  const header =
    banner(context(), "Runtimes") +
    row("Runtime ID", runtimeId) +
    registryDetails(runtime) +
    row("Command", command) +
    "\n";
  for (;;) {
    const action = await ui.menu(header, "Manage runtime", [
      { value: "replace", name: "Replace runtime" },
      { value: "remove", name: "Remove runtime" },
      { value: "back", name: "Back" },
    ]);
    if (!action || action === "back") return;
    if (action === "replace") {
      const status = await configure(session, runtimeId);
      if (status) return status;
      continue;
    }
    const message =
      header +
      "  " +
      dim("Installed software will be kept.") +
      "\n\n  " +
      warn(`Remove runtime "${runtimeId}"?`);
    const confirmed = await ui.ask((ctx) => confirm({ theme, message, default: false }, ctx));
    if (!confirmed) continue;
    await call("runtimes.remove", { runtimeId, revision: list.revision });
    return bold(runtimeId) + " removed";
  }
}

export async function configureRuntime(
  call: RuntimeCall,
  context: () => ExecutionContext,
  signal: AbortSignal,
  streams: Streams = { input: process.stdin, output: process.stdout },
) {
  const ui = terminal(signal, streams);
  try {
    for (;;) {
      const list = await call("runtimes.list", {});
      const { runtimes } = list;
      const title = runtimes.length
        ? `Configured runtimes (${runtimes.length})`
        : "No runtimes configured";
      const choice = await ui.menu<Runtime | "add" | "exit">(
        banner(context(), "Runtimes"),
        title,
        [
          ...runtimes.map((runtime) => ({
            value: runtime,
            name:
              ("builtin" in runtime ? "Built-in" : runtime.runtimeId).padEnd(14) +
              "  " +
              dim(summary(runtime)) +
              (runtime.lastCheck
                ? "  " + (runtime.lastCheck.status === "passed" ? ok("Passed") : warn("Failed"))
                : ""),
          })),
          ...(runtimes.length ? [new Separator(dim(" ──────────────────"))] : []),
          { value: "add", name: "+ Add runtime" },
          { value: "exit", name: "Exit" },
        ],
        true,
      );
      if (!choice || choice === "exit") return;
      const session = { ui, call, context, list };
      const status = choice === "add" ? await configure(session) : await manage(session, choice);
      if (status) streams.output.write(`\n  ${ok("✓")}  ${status}\n`);
    }
  } catch (error) {
    if (!(error instanceof Error && ["ExitPromptError", "AbortPromptError"].includes(error.name)))
      throw error;
    streams.output.write(dim("  Cancelled.") + "\n");
  }
}
