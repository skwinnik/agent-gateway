import { posix } from "node:path";
import { definePlugin, defineRule, type ESTree, type Scope } from "vite-plus/lint/plugins";

const kit = "@agent-gateway/ui-kit";

// Keep React out of the linter. The test compares this list with the runtime entry.
export const reserved = new Set([
  "Alert",
  "Badge",
  "Button",
  "Checkbox",
  "Dialog",
  "DialogClose",
  "DialogContent",
  "DialogDescription",
  "DialogFooter",
  "DialogHeader",
  "DialogOverlay",
  "DialogPortal",
  "DialogTitle",
  "DialogTrigger",
  "DropdownMenu",
  "DropdownMenuContent",
  "DropdownMenuItem",
  "DropdownMenuTrigger",
  "EmptyState",
  "FieldSkeleton",
  "Input",
  "Radio",
  "SearchInput",
  "SegmentedControl",
  "Select",
  "Separator",
  "Sheet",
  "SheetClose",
  "SheetContent",
  "SheetDescription",
  "SheetFooter",
  "SheetHeader",
  "SheetTitle",
  "SheetTrigger",
  "Skeleton",
  "Switch",
  "Table",
  "TableBody",
  "TableCaption",
  "TableCell",
  "TableFooter",
  "TableHead",
  "TableHeader",
  "TableRow",
  "Textarea",
  "Tooltip",
]);

function nameOf(node: ESTree.ModuleExportName) {
  return node.type === "Literal" ? node.value : node.name;
}

function imported(scope: Scope | null, name: string) {
  for (let current = scope; current; current = current.upper) {
    const variable = current.set.get(name);
    if (!variable) continue;
    const binding = variable.defs[0]?.node;
    if (binding?.type !== "ImportSpecifier" && binding?.type !== "ImportNamespaceSpecifier") return;
    if (binding.parent.type !== "ImportDeclaration" || binding.parent.importKind === "type") return;
    if (binding.type === "ImportSpecifier" && binding.importKind === "type") return;
    return {
      source: binding.parent.source.value,
      name: binding.type === "ImportNamespaceSpecifier" ? "*" : nameOf(binding.imported),
    };
  }
}

const origin = defineRule({
  create(context) {
    const { sourceCode } = context;
    const imports = sourceCode.ast.body.filter((node) => node.type === "ImportDeclaration");
    const ui =
      context.filename.endsWith(".tsx") ||
      imports.some(
        (node) =>
          node.importKind !== "type" &&
          ["react", "react/jsx-runtime", kit].includes(node.source.value),
      );
    const aliases = new Map<string, string>();
    for (const node of imports) {
      if (node.source.value !== kit || node.importKind === "type") continue;
      for (const spec of node.specifiers) {
        if (spec.type === "ImportSpecifier" && spec.importKind !== "type") {
          aliases.set(spec.local.name, nameOf(spec.imported));
        }
      }
    }

    function report(node: ESTree.Node, name: string) {
      context.report({
        node,
        message: `Import { ${name} } directly from "${kit}". Give feature wrappers a distinct name.`,
      });
    }
    function declaration(node: ESTree.Node) {
      if (!ui) return;
      for (const variable of sourceCode.getDeclaredVariables(node)) {
        if (reserved.has(variable.name)) report(variable.identifiers[0] ?? node, variable.name);
      }
    }

    function barrel(node: ESTree.Node) {
      context.report({
        node,
        message: `Import components directly from "${kit}" instead of re-exporting them in an application.`,
      });
    }

    // no-restricted-imports does not inspect import() or require() arguments.
    function checkPath(node: ESTree.Node) {
      const value =
        node.type === "Literal"
          ? node.value
          : node.type === "TemplateLiteral" && !node.expressions.length
            ? node.quasis[0].value.cooked
            : null;
      if (typeof value !== "string") return;
      const path = posix.normalize(value);
      if (path === kit || path === kit + "/theme.css") return;
      if (
        /^(?:radix-ui(?:\/|$)|@radix-ui\/)/.test(path) ||
        path.startsWith(kit + "/") ||
        /(?:^|\/)(?:components\/ui|packages\/ui-kit)(?:\/|$)/.test(path) ||
        /^(?:\.\.?\/)+ui(?:\/|$)/.test(value)
      ) {
        context.report({
          node,
          message: `Use public controls from "${kit}" instead of "${value}".`,
        });
      }
    }

    return {
      ImportExpression(node) {
        checkPath(node.source);
      },
      CallExpression(node) {
        if (
          node.callee.type === "Identifier" &&
          node.callee.name === "require" &&
          node.arguments[0]
        )
          checkPath(node.arguments[0]);
      },
      TSExternalModuleReference(node) {
        checkPath(node.expression);
      },
      VariableDeclarator: declaration,
      FunctionDeclaration: declaration,
      ClassDeclaration: declaration,
      FunctionExpression: declaration,
      ClassExpression: declaration,
      ExportAllDeclaration(node) {
        if (node.exportKind === "type") return;
        if (node.source.value === kit || (node.exported && reserved.has(nameOf(node.exported))))
          barrel(node);
      },
      ExportNamedDeclaration(node) {
        if (node.exportKind === "type") return;
        for (const spec of node.specifiers) {
          if (spec.exportKind === "type") continue;
          const local = nameOf(spec.local);
          const binding = !node.source ? imported(sourceCode.getScope(node), local) : undefined;
          if (
            node.source?.value === kit ||
            binding?.source === kit ||
            (binding && reserved.has(binding.name)) ||
            reserved.has(local) ||
            reserved.has(nameOf(spec.exported))
          )
            barrel(spec);
        }
      },
      ExportDefaultDeclaration(node) {
        const value = node.declaration;
        const scope = sourceCode.getScope(node);
        if (value.type === "Identifier") {
          const binding = imported(scope, value.name);
          if (
            reserved.has(value.name) ||
            binding?.source === kit ||
            (binding && reserved.has(binding.name))
          )
            barrel(value);
        }
        if (
          value.type === "MemberExpression" &&
          value.object.type === "Identifier" &&
          imported(scope, value.object.name)?.source === kit
        )
          barrel(value);
      },
      ImportDeclaration(node) {
        if (!ui || node.importKind === "type") return;
        for (const spec of node.specifiers) {
          if (spec.type === "ImportSpecifier" && spec.importKind === "type") continue;
          const original = spec.type === "ImportSpecifier" ? nameOf(spec.imported) : "";
          const local = spec.local.name;
          if (reserved.has(local) && (node.source.value !== kit || original !== local))
            report(spec, local);
          else if (reserved.has(original) && node.source.value !== kit) report(spec, original);
        }
      },
      JSXOpeningElement(node) {
        const { name } = node;
        if (name.type === "JSXNamespacedName") return;
        const scope = sourceCode.getScope(node);
        if (name.type === "JSXIdentifier") {
          const expected = reserved.has(name.name) ? name.name : aliases.get(name.name);
          if (!expected) return;
          const binding = imported(scope, name.name);
          if (binding?.source !== kit || binding.name !== expected) report(name, expected);
          return;
        }
        const member = name.property.name;
        if (!reserved.has(member)) return;
        const binding =
          name.object.type === "JSXIdentifier" ? imported(scope, name.object.name) : undefined;
        if (binding?.source === kit && binding.name === "*") return;
        if (
          member === "Input" &&
          binding?.source === "@assistant-ui/react" &&
          binding.name === "ComposerPrimitive" &&
          context.filename
            .replaceAll("\\", "/")
            .endsWith("/apps/gateway/src/components/chat-composer.tsx")
        )
          return;
        report(name, member);
      },
    };
  },
});

export default definePlugin({ meta: { name: "ui-kit" }, rules: { "component-origin": origin } });
