import { useEffect, useId, useRef, useState } from "react";
import { ArrowRight, ArrowUpRight, Plus, RefreshCw, X } from "lucide-react";
import {
  RuntimeError,
  runtimeId,
  selection,
  type Discovery,
  type RegistryChoice,
  type Selection,
} from "@agent-gateway/protocol";
import { client } from "../client";
import type { Daemon } from "../contract";
import {
  Alert,
  Button,
  DialogDescription,
  DialogTitle,
  Input,
  Radio,
  SearchInput,
  SegmentedControl,
} from "@agent-gateway/ui-kit";
import { ChoicesSkeleton, LoadFailure } from "./loading";

type Choice = {
  input: Selection;
  title: string;
  details: [string, string][];
  summary?: string;
  link?: { label: string; href: string };
  reason?: string;
};
function launchDetails(command: string, args: string[]): [string, string][] {
  return [
    ["Command", command],
    ...args.map((arg, i): [string, string] => [`Argument ${i + 1}`, JSON.stringify(arg)]),
  ];
}
function detected({ id, command, args, fingerprint }: Discovery["candidates"][number]): Choice {
  return {
    input: { kind: "detected", id, fingerprint },
    title: id,
    summary: [command, ...args].join(" "),
    details: launchDetails(command, args),
  };
}
function distributionLink({ distribution, reference }: RegistryChoice): Choice["link"] {
  if (distribution === "npx") {
    const pkg = reference.match(
      /^((?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*)@(\d+\.\d+\.\d+(?:-[\w.-]+)?)$/,
    );
    if (!pkg) return;
    return { label: "View on npm", href: `https://www.npmjs.com/package/${pkg[1]}/v/${pkg[2]}` };
  }
  if (distribution === "uvx") {
    const pkg = reference.match(/^([a-zA-Z0-9][\w.-]*)@(\d+(?:\.\d+)+(?:[a-z]+\d+)?)$/);
    if (!pkg) return;
    return { label: "View on PyPI", href: `https://pypi.org/project/${pkg[1]}/${pkg[2]}/` };
  }
  const url = URL.parse(reference);
  if (url?.origin !== "https://github.com") return;
  const match = url.pathname.match(/^\/([^/]+\/[^/]+)\/releases\/download\/([^/]+)\/[^/]+$/);
  if (match)
    return {
      label: "View release",
      href: `https://github.com/${match[1]}/releases/tag/${match[2]}`,
    };
}
function distribution(c: RegistryChoice): Choice {
  const { registryId, version, distribution, fingerprint } = c;
  const details: Choice["details"] = [
    ["Registry ID", registryId],
    ["Version", version],
    ["Distribution", distribution],
  ];
  if (c.target) details.push(["Target", c.target]);
  details.push([distribution === "binary" ? "Archive" : "Package", c.reference]);
  if (distribution === "binary")
    details.push(["SHA-256", c.sha256 ?? "No SHA-256 digest provided"]);
  return {
    input: { kind: "registry", registryId, version, distribution, fingerprint },
    title: c.name,
    details,
    link: distributionLink(c),
    reason: c.reason,
  };
}

function Custom({ edit }: { edit: (choice: Choice) => void }) {
  const [command, setCommand] = useState("");
  const [args, setArgs] = useState<string[]>([]);
  const [env, setEnv] = useState<{ key: string; value: string }[]>([]);
  useEffect(() => {
    const names = env.map((e) => e.key);
    edit({
      input: {
        kind: "custom",
        command,
        args,
        env: Object.fromEntries(env.map((e) => [e.key, e.value])),
      },
      title: "Custom command",
      details: [
        ...launchDetails(command, args),
        ...names.map((name, i): [string, string] => [`Environment key ${i + 1}`, name]),
      ],
      reason: new Set(names).size === names.length ? undefined : "Use each environment name once.",
    });
  }, [command, args, env, edit]);
  return (
    <div className="grid gap-3">
      <label className="grid gap-1.5 font-medium">
        Executable
        <Input
          placeholder="/opt/tools/my-agent"
          value={command}
          onChange={(e) => setCommand(e.target.value)}
        />
      </label>
      {args.map((arg, i) => (
        <div key={i} className="flex gap-2">
          <Input
            aria-label={"Argument " + (i + 1)}
            placeholder="Literal argument"
            value={arg}
            onChange={(e) => setArgs(args.with(i, e.target.value))}
          />
          <Button
            variant="ghost"
            size="icon"
            aria-label="Remove argument"
            onClick={() => setArgs(args.toSpliced(i, 1))}
          >
            <X />
          </Button>
        </div>
      ))}
      {env.map((entry, i) => (
        <div key={i} className="flex gap-2">
          <Input
            aria-label={"Environment name " + (i + 1)}
            autoComplete="off"
            placeholder="Name"
            value={entry.key}
            onChange={(e) => setEnv(env.with(i, { ...entry, key: e.target.value }))}
          />
          <Input
            type="password"
            autoComplete="new-password"
            aria-label={"Environment value " + (i + 1)}
            placeholder="Value"
            value={entry.value}
            onChange={(e) => setEnv(env.with(i, { ...entry, value: e.target.value }))}
          />
          <Button
            variant="ghost"
            size="icon"
            aria-label="Remove environment variable"
            onClick={() => setEnv(env.toSpliced(i, 1))}
          >
            <X />
          </Button>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={() => setArgs([...args, ""])}>
          <Plus />
          Argument
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => setEnv([...env, { key: "", value: "" }])}
        >
          <Plus />
          Environment variable
        </Button>
      </div>
    </div>
  );
}

const sources = ["Detected", "ACP Registry", "Custom"] as const;
type Source = (typeof sources)[number];
type Props = {
  host: Daemon;
  existing: string[];
  replace?: string;
  busy: boolean;
  save: (id: string, choice: Selection) => void;
  cancel: () => void;
};

export function RuntimeWizard({ host, existing, replace, busy, save, cancel }: Props) {
  const [id, setId] = useState(replace ?? "");
  const [validateId, setValidateId] = useState(false);
  const idInput = useRef<HTMLInputElement>(null);
  const idErrorId = useId();
  const [source, setSource] = useState<Source>("Detected");
  const [scan, setScan] = useState(0);
  const [choices, setChoices] = useState<Choice[]>();
  const [hints, setHints] = useState<Discovery["hints"]>([]);
  const [choice, setChoice] = useState<Choice>();
  const [error, setError] = useState("");
  const [review, setReview] = useState(false);
  const [filter, setFilter] = useState("");
  const daemonId = host.daemonId;
  function change(next: Source, search = "") {
    setSource(next);
    setChoices(undefined);
    setChoice(undefined);
    setHints([]);
    setError("");
    setFilter(search);
    setScan((n) => n + 1);
  }
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        if (source === "Detected") {
          const data = await client.runtimes(daemonId, "runtimes.discover", {});
          if (active) {
            setChoices(data.candidates.map(detected));
            setHints(data.hints);
          }
        } else if (source === "ACP Registry") {
          const data = await client.runtimes(daemonId, "runtimes.registry", {});
          if (active) setChoices(data.choices.map(distribution));
        }
      } catch (problem) {
        if (active)
          setError(
            problem instanceof RuntimeError ? problem.message : "Source unavailable. Try again.",
          );
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [daemonId, scan, source]);
  function validateRuntimeId() {
    if (!id) return "Enter a Runtime ID.";
    if (!runtimeId.safeParse(id).success)
      return "Use 1–64 lowercase letters, digits, hyphens or underscores. Start with a letter or digit.";
    if (!replace && existing.includes(id))
      return "This Runtime ID is already in use. Choose another or select Edit on the existing runtime.";
  }
  const idError = validateRuntimeId();
  function next() {
    setValidateId(true);
    if (idError) {
      idInput.current?.focus();
      return;
    }
    if (!choice || choice.reason || !selection.safeParse(choice.input).success)
      return setError(choice?.reason ?? "Check the executable, arguments and environment names.");
    setError("");
    setReview(true);
  }
  const visible = choices?.filter((c) =>
    [c.title, ...c.details.map(([, value]) => value)]
      .join(" ")
      .toLowerCase()
      .includes(filter.toLowerCase()),
  );
  return (
    <>
      <div className="grid min-w-0 gap-1">
        <DialogTitle>
          {review ? "Review runtime" : replace ? "Edit runtime" : "Add runtime"}
        </DialogTitle>
        <DialogDescription>{host.name}</DialogDescription>
      </div>
      <div hidden={review}>
        <label className="grid gap-1.5 font-medium">
          Runtime ID
          <Input
            ref={idInput}
            aria-invalid={validateId && !!idError}
            aria-describedby={validateId && idError ? idErrorId : undefined}
            disabled={!!replace}
            value={id}
            onChange={(e) => setId(e.target.value)}
            placeholder="e.g. work"
            autoComplete="off"
          />
        </label>
        {validateId && idError && (
          <Alert id={idErrorId} tone="danger" className="mt-1.5 text-xs">
            {idError}
          </Alert>
        )}
        <SegmentedControl
          label="Runtime source"
          className="my-2"
          stretch
          options={sources}
          value={source}
          onChange={change}
        />
        {source === "Custom" ? (
          <Custom edit={setChoice} />
        ) : (
          <>
            <div className="mb-2 flex items-center justify-end gap-2">
              {source === "ACP Registry" && (
                <SearchInput
                  className="w-full"
                  label="Search Registry"
                  placeholder="Search Registry"
                  value={filter}
                  onChange={(e) => {
                    setFilter(e.target.value);
                    setChoice(undefined);
                  }}
                />
              )}
              <Button variant="outline" size="sm" onClick={() => change(source, filter)}>
                <RefreshCw />
                {source === "Detected" ? "Rescan" : "Reload"}
              </Button>
            </div>
            {visible?.length === 0 && !hints.length && (
              <p className="text-muted-foreground">No matching programs. Try another source.</p>
            )}
            <div className="grid max-h-[34dvh] gap-2 overflow-y-auto p-1">
              {!choices && !error && <ChoicesSkeleton />}
              {visible?.map((c) => (
                <div
                  key={JSON.stringify(c.input)}
                  className="flex items-center rounded-md border has-checked:border-primary has-checked:bg-secondary/60 has-focus-visible:ring-2 has-focus-visible:ring-ring"
                >
                  <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2 p-2 has-disabled:cursor-default">
                    <Radio
                      name="choice"
                      className="mt-1"
                      disabled={!!c.reason}
                      checked={choice === c}
                      onChange={() => setChoice(c)}
                    />
                    <span className="grid min-w-0 gap-1 font-medium">
                      <span>{c.title}</span>
                      {c.input.kind === "registry" && (
                        <span className="flex flex-wrap gap-x-2 text-xs font-normal text-muted-foreground">
                          <span>{c.input.version}</span>
                          <span>{c.input.distribution}</span>
                        </span>
                      )}
                      {c.summary && (
                        <span className="text-xs font-normal text-muted-foreground">
                          {c.summary}
                        </span>
                      )}
                      {c.reason && <span className="text-xs text-amber-800">{c.reason}</span>}
                    </span>
                  </label>
                  {c.link && (
                    <Button asChild variant="link" size="sm" className="mr-3 px-0">
                      <a
                        href={c.link.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`${c.link.label} for ${c.title}`}
                      >
                        {c.link.label} <ArrowUpRight />
                      </a>
                    </Button>
                  )}
                </div>
              ))}
              {hints.map(({ base, registryId }) => (
                <div key={base} className="flex items-start gap-3 rounded-md border p-3">
                  <Radio disabled aria-label={base} className="mt-1" />
                  <div className="flex min-w-0 grow flex-wrap items-center justify-between gap-x-3 gap-y-1">
                    <div className="grid gap-1">
                      <span className="font-medium">{base}</span>
                      <span className="text-xs text-amber-800">ACP adapter missing</span>
                    </div>
                    <Button
                      variant="link"
                      size="sm"
                      className="px-0"
                      aria-label={`View ${registryId} in ACP Registry`}
                      onClick={() => change("ACP Registry", registryId)}
                    >
                      View adapter <ArrowRight />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
      {review && choice && (
        <>
          <div className="grid min-w-0 gap-2 rounded-md border bg-muted p-3 wrap-anywhere">
            <strong>{id}</strong>
            <dl className="grid gap-1.5">
              {[
                ["Source", source],
                ...(choice.input.kind === "registry" ? [["Program", choice.title]] : []),
                ...choice.details,
              ].map(([label, value]) => (
                <div key={label} className="grid gap-x-2 sm:grid-cols-[8rem_minmax(0,1fr)]">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="font-mono text-xs whitespace-pre-wrap">{value}</dd>
                </div>
              ))}
            </dl>
          </div>
          <p>
            {replace && "This replaces all settings for this ID. "}
            {source === "ACP Registry" && "The daemon may download software. "}This runs software as
            the daemon account.
          </p>
        </>
      )}
      {error &&
        (source !== "Custom" && !choices ? (
          <LoadFailure retry={() => change(source, filter)}>{error}</LoadFailure>
        ) : (
          <Alert tone="danger">{error}</Alert>
        ))}
      <div className="flex flex-wrap justify-end gap-2 border-t pt-3">
        <Button disabled={busy} variant="ghost" onClick={cancel}>
          Cancel
        </Button>
        {review && choice ? (
          <>
            <Button variant="outline" disabled={busy} onClick={() => setReview(false)}>
              Back
            </Button>
            <Button disabled={busy} onClick={() => save(id, choice.input)}>
              {busy ? "Checking…" : replace ? "Save and check" : "Add and check"}
            </Button>
          </>
        ) : (
          <Button disabled={!choice} onClick={next}>
            Review
          </Button>
        )}
      </div>
    </>
  );
}
