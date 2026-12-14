import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";

import { analyze } from "./architecture.mjs";

function inspect(sources) {
  const root = mkdtempSync(join(tmpdir(), "horner-graph-"));
  try {
    writeFileSync(join(root, "tsconfig.json"), '{"compilerOptions":{"moduleResolution":"Bundler","jsx":"react-jsx"}}');
    for (const [file, source] of Object.entries(sources)) {
      const path = join(root, "src", file);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, source);
    }
    return analyze(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

it("follows .js specifiers, type imports, re-exports and lazy edges back to their origin", () => {
  const { issues } = inspect({
    "A.tsx": 'import type { B } from "./B.js";',
    "B.ts": 'export * from "./C";',
    "C.ts": 'void import("./A.js");',
  });
  expect(issues).toEqual(["Cycle: A.tsx -> B.ts -> C.ts -> A.tsx"]);
});

it("keeps browser state, clocks and adapters out of the engine, even via type imports", () => {
  const { issues } = inspect({
    "domain/plan.ts": `
      type Store = typeof import("../data/database.js");
      new Date(); Date.now(); window.localStorage;
    `,
    "data/database.ts": 'import Dexie from "dexie";',
  });
  expect(issues.join("\n")).toContain("self-contained");
  expect(issues.filter(issue => issue.includes("pass time"))).toHaveLength(2);
  expect(issues.join("\n")).toContain("pass window");
});

it("keeps views and adapters separate and makes dynamic dependencies inspectable", () => {
  const { issues } = inspect({
    "App.tsx": 'import "./data/cloud.js";',
    "View.tsx": 'import "./data/database.js"; import("firebase/auth"); import(path);',
    "data/database.ts": 'import "../View.js";',
    "data/cloud.ts": 'import "firebase/app";',
  });
  const errors = issues.join("\n");
  for (const message of ["lazily", "callbacks", "cloud adapter", "literal module", "cannot import UI"]) {
    expect(errors).toContain(message);
  }
});

it("allows explicit time, lazy cloud loading and separate test dependencies", () => {
  const { graph, issues } = inspect({
    "domain/date.ts": "export const copy = (now: Date) => new Date(now);",
    "domain/date.test.ts": 'import "vitest"; new Date();',
    "data/cloud.ts": 'import "firebase/auth";',
    "App.tsx": 'type Cloud = typeof import("./data/cloud.js"); import("./data/cloud.js");',
  });
  expect(issues).toEqual([]);
  expect(graph.size).toBe(3);
  expect([...graph.get("App.tsx")]).toEqual(["data/cloud.ts"]);
});

it("catches implicit JSX imports, Vite globs and untracked root paths", () => {
  const { issues } = inspect({
    "domain/Example.tsx": "export const row = <div />;",
    "View.tsx": 'import.meta.glob("./data/*.ts"); import "/src/data/store.ts";',
  });
  expect(issues.join("\n")).toContain("keep JSX in views");
  expect(issues.join("\n")).toContain("glob dependencies");
  expect(issues.join("\n")).toContain("outside the production");
});

it("rejects captured clocks and randomness before they can be called through aliases", () => {
  const { issues } = inspect({
    "domain/time.ts": `
      const clock = Date.now;
      const sample = Math["random"];
      const { now: read } = Date;
      const { random } = Math;
      clock(); sample(); read(); random();
    `,
  });
  expect(issues.filter(issue => issue.includes("pass time"))).toHaveLength(4);
});

it("allows deterministic Date and Math operations and unrelated properties", () => {
  const { issues } = inspect({
    "domain/time.ts": `
      const { floor } = Math;
      const epoch = Date.UTC(2026, 7, 3);
      const { now } = inputs;
      const value = tools.random(seed);
      new Date(epoch);
    `,
  });
  expect(issues).toEqual([]);
});
