import { readdir, readFile } from "node:fs/promises";
import { relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

type Finding = { file: string; line: number; message: string };

const defaultRoot = resolve(fileURLToPath(new URL("../../", import.meta.url)));
const translatableAttributes = new Set([
  "aria-label",
  "title",
  "alt",
  "placeholder",
]);
const nonWords = /^[^\p{L}]*$/u;

async function tsxFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await tsxFiles(path)));
    else if (entry.isFile() && entry.name.endsWith(".tsx")) files.push(path);
  }
  return files;
}

export async function scanWebStrings(root = defaultRoot): Promise<Finding[]> {
  const locales = ["en", "zh-Hans"] as const;
  const messages = await Promise.all(
    locales.map(
      async (locale) =>
        JSON.parse(
          await readFile(resolve(root, `src/web/i18n/${locale}.json`), "utf8"),
        ) as Record<string, string>,
    ),
  );
  const files = (
    await Promise.all(
      ["src/web", "site"].map((directory) =>
        tsxFiles(resolve(root, directory)),
      ),
    )
  ).flat();
  const findings: Finding[] = [];
  const [en, zh] = messages;
  const placeholders = (message: string) =>
    [
      ...new Set(
        [...message.matchAll(/\{([\w.-]+)\}/g)].map((match) => match[1]),
      ),
    ]
      .sort()
      .join(",");
  for (const key of new Set([...Object.keys(en), ...Object.keys(zh)])) {
    for (const [index, locale] of locales.entries()) {
      if (!Object.hasOwn(messages[index]!, key)) {
        findings.push({
          file: `src/web/i18n/${locale}.json`,
          line: 1,
          message: `Missing ${locale} message key: ${key}`,
        });
      }
    }
    if (
      Object.hasOwn(en, key) &&
      Object.hasOwn(zh, key) &&
      placeholders(en[key]!) !== placeholders(zh[key]!)
    ) {
      findings.push({
        file: "src/web/i18n/zh-Hans.json",
        line: 1,
        message: `Placeholder mismatch: ${key}`,
      });
    }
  }

  for (const file of files) {
    const text = await readFile(file, "utf8");
    const source = ts.createSourceFile(
      file,
      text,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    const addFinding = (node: ts.Node, message: string) => {
      const { line } = source.getLineAndCharacterOfPosition(
        node.getStart(source),
      );
      findings.push({ file: relative(root, file), line: line + 1, message });
    };

    const visit = (node: ts.Node) => {
      if (ts.isJsxText(node) && /\p{L}/u.test(node.text.trim())) {
        addFinding(node, `Untranslated JSX text: ${node.text.trim()}`);
      }
      if (
        ts.isJsxAttribute(node) &&
        ts.isIdentifier(node.name) &&
        translatableAttributes.has(node.name.text)
      ) {
        const value = node.initializer;
        if (value && ts.isStringLiteral(value) && !nonWords.test(value.text)) {
          addFinding(node, `Untranslated ${node.name.text}: ${value.text}`);
        }
      }
      if (
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === "t" &&
        node.arguments[0] &&
        ts.isStringLiteral(node.arguments[0])
      ) {
        const key = node.arguments[0].text;
        for (const [index, locale] of locales.entries()) {
          if (!Object.hasOwn(messages[index]!, key)) {
            addFinding(node, `Missing ${locale} message key: ${key}`);
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }

  return findings;
}
