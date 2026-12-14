import { readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

// Type-only edges count too. A dependency on an adapter's types still couples changes.
function boundary(source, target, specifier, lazy) {
  if (source.startsWith("domain/") && !target?.startsWith("domain/")) {
    return "keep the reading engine self-contained, pass inputs from the caller";
  }
  if (["data/reconcile.ts", "data/cloud-codec.ts"].includes(source) && !target?.startsWith("domain/")) {
    return "keep reconciliation and encoding independent of storage and SDKs";
  }
  if (target === "data/cloud.ts" && !(source === "App.tsx" && specifier === "./data/cloud.js" && lazy)) {
    return "load Firebase lazily from App via ./data/cloud.js (see vite.qa.config.ts)";
  }
  if (target?.startsWith("data/") && !source.startsWith("data/") && source !== "App.tsx") {
    return "pass state and callbacks from App instead of accessing data in a view";
  }
  if (source.startsWith("data/") && target && !/^(data|domain)\//.test(target)
      && !(source === "data/database.ts" && target === "qa-preview.ts")) {
    return "data modules cannot import UI code";
  }
  if (!target) {
    if (/^@?firebase(\/|$)/.test(specifier) && source !== "data/cloud.ts") return "use the cloud adapter";
    if (/^dexie(\/|$)/.test(specifier) && source !== "data/database.ts") return "use the database adapter";
    if (source.startsWith("data/") && !/^(firebase\/|dexie$)/.test(specifier)) {
      return "keep framework dependencies out of data modules";
    }
  }
}

function detectCycles(graph, issues) {
  const done = new Set();
  const path = [];
  function visit(file) {
    if (done.has(file)) return;
    const index = path.indexOf(file);
    if (index >= 0) {
      issues.push("Cycle: " + [...path.slice(index), file].join(" -> "));
      return;
    }
    path.push(file);
    for (const target of graph.get(file)) visit(target);
    path.pop();
    done.add(file);
  }
  for (const file of graph.keys()) visit(file);
}

const ambient = new Set(["document", "window", "navigator", "localStorage", "sessionStorage",
  "indexedDB", "fetch", "globalThis", "process", "performance", "setTimeout", "setInterval"]);

function readsImplicitInput(node) {
  if (ts.isNewExpression(node) && ts.isIdentifier(node.expression)) {
    return node.expression.text === "Date" && !node.arguments?.length;
  }
  if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
    return node.expression.text === "Date";
  }

  // Check the property read itself. The caller may save it for later.
  function forbidden(owner, key) {
    return owner && ts.isIdentifier(owner)
      && ((owner.text === "Date" && key === "now") || (owner.text === "Math" && key === "random"));
  }
  if (ts.isPropertyAccessExpression(node)) return forbidden(node.expression, node.name.text);
  if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) {
    return forbidden(node.expression, node.argumentExpression.text);
  }
  if (ts.isVariableDeclaration(node) && ts.isObjectBindingPattern(node.name)) {
    return node.name.elements.some(element =>
      forbidden(node.initializer, (element.propertyName ?? element.name).text));
  }
  return false;
}

export function analyze(root = process.cwd()) {
  const dir = join(root, "src");
  const key = file => relative(dir, file).split(sep).join("/");
  const config = ts.readConfigFile(join(root, "tsconfig.json"), ts.sys.readFile);
  const { options } = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
  const files = ts.sys.readDirectory(dir, [".ts", ".tsx", ".mts", ".cts"])
    .filter(file => !/\.(?:test|spec|d)\.[cm]?tsx?$/.test(file)).sort();
  const graph = new Map(files.map(file => [key(file), new Set()]));
  const issues = [];

  for (const file of files) {
    const from = key(file);
    const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
    function report(node, message) {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart());
      issues.push(`${from}:${line + 1} ${message}`);
    }
    function dependency(node, lazy = false) {
      if (!node || !ts.isStringLiteralLike(node)) {
        report(node ?? source, "use a literal module path so dependency checks can follow it");
        return;
      }
      const name = node.text;
      const { resolvedModule } = ts.resolveModuleName(name, file, options, ts.sys);
      const target = resolvedModule && !resolvedModule.isExternalLibraryImport
        ? key(resolvedModule.resolvedFileName) : undefined;
      if (target && graph.has(target)) graph.get(from).add(target);
      else if (target || (/^[./]/.test(name) && !name.endsWith(".css"))) {
        report(node, `${name} is outside the production TypeScript graph`);
      }
      const violation = boundary(from, target, name, lazy);
      if (violation) report(node, `${name} — ${violation}`);
    }
    function visit(node) {
      // With react-jsx even a file with no imports can pull in React.
      if (/^(domain|data)\//.test(from) && (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)
          || ts.isJsxFragment(node))) report(node, "keep JSX in views");
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
        if (node.moduleSpecifier) dependency(node.moduleSpecifier);
      } else if (ts.isImportTypeNode(node)) dependency(node.argument.literal, true);
      else if (ts.isExternalModuleReference(node)) dependency(node.expression);
      else if (ts.isCallExpression(node)) {
        if (node.expression.kind === ts.SyntaxKind.ImportKeyword) dependency(node.arguments[0], true);
        else if (node.expression.getText(source) === "require") dependency(node.arguments[0]);
        else if (node.expression.getText(source).startsWith("import.meta.glob")) {
          report(node, "use literal imports instead of opaque glob dependencies");
        }
      }
      if (from.startsWith("domain/")) {
        if (ts.isIdentifier(node) && ambient.has(node.text) && node.parent.name !== node) {
          report(node, `pass ${node.text} inputs explicitly`);
        }
        if (readsImplicitInput(node)) {
          report(node, "pass time and other non-deterministic inputs explicitly");
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  detectCycles(graph, issues);
  return { graph, issues };
}

export function diagram(graph) {
  const files = [...graph.keys()];
  // Stable names keep unrelated edges out of the diff when a file is added.
  const id = name => "m_" + name.replace(/[^a-zA-Z0-9]/g, "_");
  if (new Set(files.map(id)).size !== files.length) throw new Error("Duplicate Mermaid module ID");
  const lines = ["graph LR"];
  for (const name of files) lines.push(`  ${id(name)}["${name}"]`);
  for (const [name, targets] of graph) {
    for (const target of [...targets].sort()) lines.push(`  ${id(name)} --> ${id(target)}`);
  }
  return ["```mermaid", ...lines, "```"].join("\n");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { graph, issues } = analyze();
  const path = "docs/dependencies.md";
  const content = "# Production dependencies\n\nGenerated by `npm run graph`. Arrows point from importer to dependency.\n"
    + "Includes type and lazy imports under `src`. See the [audit](architecture-audit.md) for the baseline.\n\n"
    + diagram(graph) + "\n";
  if (process.argv.includes("--write")) writeFileSync(path, content);
  else if (readFileSync(path, "utf8").replaceAll("\r\n", "\n") !== content) {
    issues.push("Dependency diagram changed. Run npm run graph and review the diff.");
  }
  for (const issue of issues) console.error(issue);
  if (issues.length) process.exitCode = 1;
  else console.log(`Checked ${graph.size} production modules.`);
}
