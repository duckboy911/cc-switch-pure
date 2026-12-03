import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import en from "@/i18n/locales/en.json";

const localeFiles = import.meta.glob<unknown>("../../src/i18n/locales/*.json", {
  eager: true,
  import: "default",
});
const locales = Object.entries(localeFiles)
  .map(([file, tree]) => [path.basename(file, ".json"), tree] as const)
  .filter(([name]) => name !== "en");

function flattenStrings(
  value: unknown,
  path: string[] = [],
  result = new Map<string, string>(),
): Map<string, string> {
  if (typeof value === "string") {
    result.set(path.join("."), value);
  } else if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      flattenStrings(child, [...path, key], result);
    }
  }
  return result;
}

function variables(value: string): string[] {
  return Array.from(
    value.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g),
    ([, name]) => name,
  );
}

function tags(value: string): string {
  return Array.from(value.matchAll(/<\/?\d+>/g), ([m]) => m)
    .sort()
    .join(" ");
}

const reference = flattenStrings(en);

// These phrasings take different variables than English, and the callers
// pass all of them. Every other key uses exactly English's variables.
const ownVariables: Record<string, string[]> = {
  zh: [
    "providerPreset.matchedVersions",
    "prompts.updatedOn",
    "quota.tierLeft",
    "quota.tierUsed",
    "quota.tierUsedUp",
  ],
};

describe("locale parity", () => {
  it.each(locales)("defines every English key in %s", (_name, tree) => {
    const translations = flattenStrings(tree);
    expect(
      [...reference.keys()].filter((key) => !translations.has(key)),
    ).toEqual([]);
  });

  it.each(locales)("has no keys that English removed in %s", (_name, tree) => {
    const translations = flattenStrings(tree);
    expect(
      [...translations.keys()].filter((key) => !reference.has(key)),
    ).toEqual([]);
  });

  it.each(locales)("keeps every translation non-empty in %s", (_name, tree) => {
    expect(
      [...flattenStrings(tree)]
        .filter(([key, value]) => reference.get(key)?.trim() && !value.trim())
        .map(([key]) => key),
    ).toEqual([]);
  });

  const intentionallyEmpty = new Set([
    "providerForm.modelPlaceholder",
    "providerForm.smallModelPlaceholder",
    "providerForm.haikuModelPlaceholder",
  ]);
  it("keeps every English string non-empty", () => {
    expect(
      [...reference]
        .filter(([key, value]) => !value.trim() && !intentionallyEmpty.has(key))
        .map(([key]) => key),
    ).toEqual([]);
  });

  const all = [["en", en] as const, ...locales].map(
    ([name, tree]) => [name, flattenStrings(tree)] as const,
  );
  it.each(locales)("uses only known interpolation variables in %s", (name) => {
    const own = all.find(([n]) => n === name)![1];
    const exempt = new Set(ownVariables[name] ?? []);
    const unknown: string[] = [];
    for (const [key, value] of own) {
      if (exempt.has(key)) continue;
      const known = new Set(
        all
          .filter(([n]) => n !== name)
          .flatMap(([, strings]) => variables(strings.get(key) ?? "")),
      );
      for (const variable of variables(value)) {
        if (!known.has(variable)) unknown.push(`${key}: {{${variable}}}`);
      }
    }
    expect(unknown).toEqual([]);
  });

  it.each(locales)("uses English's interpolation variables in %s", (name) => {
    const own = all.find(([n]) => n === name)![1];
    const exempt = new Set(ownVariables[name] ?? []);
    const key = (value: string) => variables(value).sort().join(" ");
    expect(
      [...own]
        .filter(([k, value]) => {
          const expected = reference.get(k);
          return (
            expected !== undefined &&
            !exempt.has(k) &&
            key(value) !== key(expected)
          );
        })
        .map(([k]) => k),
    ).toEqual([]);
  });

  it.each(locales)("keeps rich-text tags in %s", (_name, tree) => {
    expect(
      [...flattenStrings(tree)]
        .filter(([key, value]) => {
          const expected = reference.get(key);
          return expected !== undefined && tags(value) !== tags(expected);
        })
        .map(([key]) => key),
    ).toEqual([]);
  });
});

describe("translation keys used in code", () => {
  const src = path.resolve(__dirname, "../../src");
  const KEY = `["'\`]([\\w-]+(?:\\.[\\w-]+)+)["'\`]`;
  const keyPatterns = [
    new RegExp(`(?<![\\w.])(?:i18n\\.)?t\\(\\s*${KEY}`, "g"),
    new RegExp(`(?<![\\w.])t\\([^()]*?\\?\\s*${KEY}\\s*:\\s*${KEY}`, "g"),
    new RegExp(`i18nKey=${KEY}`, "g"),
  ];
  const exists = (key: string) =>
    reference.has(key) ||
    reference.has(`${key}_one`) ||
    reference.has(`${key}_other`);

  it("defines every literal key passed to t() or i18nKey in English", () => {
    const missing: string[] = [];
    let checked = 0;
    const files = readdirSync(src, { recursive: true, encoding: "utf8" });
    for (const file of files.filter((f) => /\.tsx?$/.test(f))) {
      const text = readFileSync(path.join(src, file), "utf8");
      const keys = keyPatterns.flatMap((pattern) =>
        [...text.matchAll(pattern)].flatMap((match) => match.slice(1)),
      );
      for (const key of keys.filter(Boolean)) {
        checked += 1;
        if (!exists(key)) {
          missing.push(`${file}: ${key}`);
        }
      }
    }
    expect(checked).toBeGreaterThan(100);
    expect(missing).toEqual([]);
  });
});

describe("UI text in JSX", () => {
  const src = path.resolve(__dirname, "../../src");
  const cjk = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;

  const jsxString = (node: ts.Node): string | undefined => {
    if (ts.isJsxText(node)) return node.text;
    if (ts.isJsxAttribute(node) && node.initializer) {
      if (ts.isStringLiteral(node.initializer)) return node.initializer.text;
    }
    if (ts.isJsxExpression(node) && node.expression) {
      if (ts.isStringLiteralLike(node.expression)) return node.expression.text;
    }
    return undefined;
  };

  it("has no CJK text in JSX", () => {
    const found: string[] = [];
    const files = readdirSync(src, { recursive: true, encoding: "utf8" });
    for (const file of files.filter((f) => f.endsWith(".tsx"))) {
      const source = ts.createSourceFile(
        file,
        readFileSync(path.join(src, file), "utf8"),
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TSX,
      );
      const visit = (node: ts.Node) => {
        const text = jsxString(node);
        if (text !== undefined && cjk.test(text)) {
          const { line } = source.getLineAndCharacterOfPosition(
            node.getStart(source),
          );
          found.push(`${file}:${line + 1}: ${text.trim()}`);
        }
        node.forEachChild(visit);
      };
      visit(source);
    }
    expect(found).toEqual([]);
  });
});
