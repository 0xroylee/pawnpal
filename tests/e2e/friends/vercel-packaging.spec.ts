import { readFileSync, existsSync } from "node:fs";
import { dirname, posix, relative, resolve, sep } from "node:path";
import { expect, test } from "@playwright/test";

const root = process.cwd();

function relativeImports(entry: string): string[] {
  const visited = new Set<string>();

  function visit(file: string) {
    let path = resolve(root, file);
    if (!existsSync(path) && path.endsWith(".js")) {
      path = `${path.slice(0, -3)}.ts`;
    }
    if (visited.has(path)) return;
    visited.add(path);
    const source = readFileSync(path, "utf8");
    const imports =
      /\b(?:import|export)\s+(?:[^;]*?\s+from\s+)?["'](\.[^"']+)["']/g;
    for (const match of source.matchAll(imports)) {
      visit(resolve(dirname(path), match[1]));
    }
  }

  visit(entry);
  return [...visited]
    .map((path) => relative(root, path).split(sep).join("/"))
    .sort();
}

test("Vercel includes the friends function's relative imports", () => {
  const config = JSON.parse(
    readFileSync(resolve(root, "vercel.json"), "utf8"),
  ) as {
    functions: Record<string, { includeFiles?: string }>;
  };
  const glob = config.functions["api/friends.ts"].includeFiles;
  const missing = relativeImports("api/friends.ts").filter(
    (file) =>
      !file.startsWith("api/") && (!glob || !posix.matchesGlob(file, glob)),
  );
  expect(missing).toEqual([]);
});
