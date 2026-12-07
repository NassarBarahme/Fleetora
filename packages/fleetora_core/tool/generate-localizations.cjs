#!/usr/bin/env node
// Generates a consuming app's ARB files from its translation sources.
// Mirrors apps/merchant_app/tool/generate-localizations.cjs; the copy itself stays in the app.
//
//   node packages/fleetora_core/tool/generate-localizations.cjs --app apps/<app>
//
// Sources (each `{ "<key>": { "en": "...", "ar": "..." } }`):
//   <app>/l10n/translations.json        app-wide copy (optional)
//   <app>/lib/features/**/translations.json   feature copy
// Output: <app>/lib/l10n/app_en.arb and app_ar.arb, one ICU `select` message
// named `text`, read in Dart as `AppLocalizations.of(context).text(key)`.
// Then run `flutter gen-l10n` in the app.
const fs = require("node:fs");
const path = require("node:path");

const LOCALES = ["en", "ar"];
const FALLBACK = { en: "Not available", ar: "غير متاح" };

function appRoot(argv) {
  const index = argv.indexOf("--app");
  const value = index >= 0 ? argv[index + 1] : undefined;
  if (!value) throw new Error("Usage: generate-localizations.cjs --app <app directory>");
  const root = path.resolve(value);
  if (!fs.statSync(root, { throwIfNoEntry: false })?.isDirectory())
    throw new Error(`App directory not found: ${value}`);
  return root;
}

function sources(root) {
  const files = [];
  const base = path.join(root, "l10n/translations.json");
  if (fs.existsSync(base)) files.push(base);
  const visit = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(file);
      else if (entry.name === "translations.json") files.push(file);
    }
  };
  visit(path.join(root, "lib/features"));
  return files;
}

function collect(files, root) {
  const translations = new Map();
  for (const file of files) {
    const where = path.relative(root, file);
    const entries = JSON.parse(fs.readFileSync(file, "utf8"));
    for (const [key, value] of Object.entries(entries)) {
      if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(key)) throw new Error(`${where}: invalid key "${key}"`);
      if (translations.has(key)) throw new Error(`${where}: duplicate key "${key}" (first in ${translations.get(key).where})`);
      for (const locale of LOCALES)
        if (typeof value?.[locale] !== "string" || value[locale].length === 0)
          throw new Error(`${where}: "${key}" is missing its ${locale} text`);
      translations.set(key, { ...value, where });
    }
  }
  return translations;
}

// ICU escaping, unchanged from the merchant tool.
const quote = (s) => s.replaceAll("'", "''").replaceAll("{", "'{' ").replaceAll("}", " '}'");

function write(root, translations) {
  const outDir = path.join(root, "lib/l10n");
  fs.mkdirSync(outDir, { recursive: true });
  for (const locale of LOCALES) {
    const cases = [...translations].map(([key, value]) => `${key}{${quote(value[locale])}}`).join(" ");
    const arb = {
      "@@locale": locale,
      text: `{key, select, ${cases} other{${FALLBACK[locale]}}}`,
      "@text": {
        description: "Localized app copy and server status labels.",
        placeholders: { key: { type: "String" } },
      },
    };
    fs.writeFileSync(path.join(outDir, `app_${locale}.arb`), JSON.stringify(arb, null, 2) + "\n");
  }
}

try {
  const root = appRoot(process.argv.slice(2));
  write(root, collect(sources(root), root));
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exit(1);
}
