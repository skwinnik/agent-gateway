import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { expect, test } from "vite-plus/test";
import * as controls from "../../packages/ui-kit/src/index.ts";
import { reserved } from "./ui-kit.ts";

test("the lint rule reserves every public runtime component and no type-only names", () => {
  expect([...reserved].sort()).toEqual(Object.keys(controls).sort());
});
const root = resolve(import.meta.dirname, "../..");
const app = "apps/gateway/src/";
const composer = app + "components/chat-composer.tsx";
const kit = "@agent-gateway/ui-kit";

type Diagnostic = {
  code: string;
  filename: string;
  message: string;
  help?: string;
  labels: { span: { line: number; column: number } }[];
};

// Run the project's actual CLI and config, without adding invalid files to the checkout.
function lint(files: Record<string, string>, expectedExit: number) {
  const cwd = mkdtempSync(join(tmpdir(), "ui-kit-lint-"));
  try {
    mkdirSync(join(cwd, "scripts/lint"), { recursive: true });
    for (const path of ["vite.config.ts", "scripts/lint/ui-kit.ts"]) {
      copyFileSync(join(root, path), join(cwd, path));
    }
    symlinkSync(join(root, "node_modules"), join(cwd, "node_modules"), "junction");
    writeFileSync(join(cwd, "package.json"), JSON.stringify({ type: "module" }));
    // Fixtures model unresolved foreign modules. Isolate rule diagnostics from type checking.
    writeFileSync(
      join(cwd, "tsconfig.json"),
      JSON.stringify({ compilerOptions: { noCheck: true, jsx: "preserve" } }),
    );
    writeFileSync(join(cwd, "styles.d.ts"), 'declare module "*.css";');
    for (const [file, contents] of Object.entries(files)) {
      mkdirSync(dirname(join(cwd, file)), { recursive: true });
      writeFileSync(join(cwd, file), contents);
    }
    const result = spawnSync(
      join(root, "node_modules/.bin/vp"),
      ["lint", "-f", "json", ...Object.keys(files)],
      { cwd, encoding: "utf8" },
    );
    expect(result.status, result.stderr + result.stdout.slice(0, 1200)).toBe(expectedExit);
    const { diagnostics }: { diagnostics: Diagnostic[] } = JSON.parse(result.stdout);
    return diagnostics;
  } finally {
    rmSync(cwd, { force: true, recursive: true });
  }
}

test("public aliases, namespaces, feature wrappers, types and structural markup pass", () => {
  expect(
    lint(
      {
        [app + "page.tsx"]: `
      import { Select as AgentPicker } from "${kit}";
      import * as Kit from "${kit}";
      import "${kit}/theme.css";
      export function AgentField() {
        return <main><h1>Agents</h1><a href="/">Home</a><form><label>Agent
          <AgentPicker label="Agent" options={[]} onChange={() => {}} />
          <Kit.Button>Apply</Kit.Button>
        </label></form></main>;
      }
    `,
        [app + "data.tsx"]: `
      import type { Button } from "./data-types";
      export type Select = Button;
      export const text = ({ Input }: { Input: string }) => Input;
      export const label = (item: {Select:string}) => item.Select;
    `,
        [app + "terminal.ts"]:
          'import { Separator } from "prompts"; export const rule = new Separator();',
        [composer]:
          'import { ComposerPrimitive as Messages } from "@assistant-ui/react"; export const field = <Messages.Input />;',
        "packages/ui-kit/src/controls.tsx":
          'import { Dialog } from "radix-ui"; export const view = <Dialog.Root><button /><select /></Dialog.Root>;',
      },
      0,
    ),
  ).toEqual([]);
});

test("each covered native tag reports its public replacement at the JSX location", () => {
  const replacements = {
    button: "Button",
    input: "Input",
    textarea: "Textarea",
    select: "Select",
    dialog: "Dialog",
    table: "Table",
    thead: "TableHeader",
    tbody: "TableBody",
    tfoot: "TableFooter",
    tr: "TableRow",
    td: "TableCell",
    th: "TableHead",
    caption: "TableCaption",
  };
  const path = app + "controls.tsx";
  const tags = Object.keys(replacements)
    .map((tag) => `<${tag} />`)
    .join("\n");
  const errors = lint({ [path]: `export const page = <>\n${tags}\n</>;` }, 1);
  Object.values(replacements).forEach((name, index) => {
    const error = errors.find((d) => d.filename === path && d.labels[0].span.line === index + 2);
    expect(error?.code).toBe("react(forbid-elements)");
    expect(error?.help).toContain(name);
    expect(error?.help).toContain(kit);
  });
});

test("imports and re-exports cannot reach private paths through aliases or helpers", () => {
  const bad = [
    'import { Select as Primitive } from "radix-ui";',
    'export * from "radix-ui/select";',
    'export { Root } from "@radix-ui/react-select";',
    'import type { Option } from "./ui/select";',
    'export * from "../components/ui/button";',
    'export * from "@/components/ui";',
    'export * from "../../../packages/ui-kit/src/index";',
    'export * from "@agent-gateway/ui-kit/src/components/select";',
    'export * from "@agent-gateway/ui-kit/internal";',
    'export const load = () => import("radix-ui");',
    'export const other = require("./ui/button");',
  ];
  const paths = [app + "helper.ts", app + "components/view.tsx"];
  const errors = lint(Object.fromEntries(paths.map((path) => [path, bad.join("\n")])), 1);
  for (const path of paths) {
    bad.forEach((source, index) => {
      expect(
        errors.some(
          (d) =>
            d.filename === path &&
            d.labels[0].span.line === index + 1 &&
            (d.help ?? d.message).includes(kit),
        ),
        source,
      ).toBe(true);
    });
  }
});

test("substitutes, shadowed imports, application barrels and composer lookalikes fail", () => {
  const bad = {
    "foreign.tsx": 'import { Select as Picker } from "foreign"; export const x = <Picker />;',
    "alias.tsx": 'import { Widget as Select } from "foreign"; export const x = <Select />;',
    "mismatch.tsx":
      'import { Button as Select } from "@agent-gateway/ui-kit"; export const x = <Select />;',
    "members.tsx": 'import * as Other from "foreign"; export const x = <Other.Select />;',
    "local.tsx": "export function Select() { return null; }",
    "variable.tsx": "export const DropdownMenu = () => null;",
    "class.tsx": "export class Dialog {}",
    "shadow-named.tsx":
      'import { Select } from "@agent-gateway/ui-kit"; export const Form = (Select) => <Select />;',
    "shadow.tsx":
      'import * as Kit from "@agent-gateway/ui-kit"; export const Page = (Kit) => <Kit.Select />;',
    "shadow-alias.tsx":
      'import { Select as Picker } from "@agent-gateway/ui-kit"; export const Page = (Picker) => <Picker />;',
    "foreign-barrel.ts": 'import { Select as Fake } from "./foreign"; export { Fake };',
    "barrel.ts": 'export { Button as Send } from "@agent-gateway/ui-kit";',
    "export-all.ts": 'export * from "@agent-gateway/ui-kit";',
    "reexport.ts": 'import { Button as Send } from "@agent-gateway/ui-kit"; export { Send };',
    "default.ts": 'import * as Kit from "@agent-gateway/ui-kit"; export default Kit.Input;',
    "replacement.ts": 'export { Widget as Select } from "./replacement";',
    "elsewhere.tsx":
      'import { ComposerPrimitive } from "@assistant-ui/react"; export const x = <ComposerPrimitive.Input />;',
    "components/chat-composer.tsx":
      'import { ComposerPrimitive } from "foreign"; export const x = <ComposerPrimitive.Input />;',
  };
  const files = Object.fromEntries(
    Object.entries(bad).map(([file, source]) => [app + file, source]),
  );
  const errors = lint(files, 1);
  for (const path of Object.keys(files)) {
    const error = errors.find((d) => d.filename === path && d.code === "ui-kit(component-origin)");
    expect(error?.message, path).toContain(kit);
    expect(error?.labels[0].span.column).toBeGreaterThan(0);
  }
});
test("shadowing the message binding inside the composer removes the exemption", () => {
  const errors = lint(
    {
      [composer]:
        'import { ComposerPrimitive } from "@assistant-ui/react"; export const Page = (ComposerPrimitive) => <ComposerPrimitive.Input />;',
    },
    1,
  );
  expect(errors.find((d) => d.code === "ui-kit(component-origin)")?.message).toContain("Input");
});
