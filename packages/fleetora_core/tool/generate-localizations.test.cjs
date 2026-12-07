// Run: node --test packages/fleetora_core/tool/generate-localizations.test.cjs
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const tool = path.join(__dirname, "generate-localizations.cjs");

function app(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "fleetora-l10n-"));
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(content));
  }
  return root;
}
const run = (root) => execFileSync(process.execPath, [tool, "--app", root], { stdio: "pipe" });
const arb = (root, locale) =>
  JSON.parse(fs.readFileSync(path.join(root, "lib/l10n", `app_${locale}.arb`), "utf8"));

test("merges the app base copy with feature translations into one select ARB per locale", () => {
  const root = app({
    "l10n/translations.json": { appName: { en: "Fleetora Driver", ar: "فليتورا للسائق" } },
    "lib/features/tasks/translations.json": { tasks: { en: "Tasks {today}", ar: "المهام" } },
  });
  run(root);
  const en = arb(root, "en");
  const ar = arb(root, "ar");
  assert.equal(en["@@locale"], "en");
  assert.equal(ar["@@locale"], "ar");
  assert.match(en.text, /^\{key, select, appName\{Fleetora Driver\} tasks\{Tasks '\{' today '\}'\} other\{Not available\}\}$/);
  assert.match(ar.text, /appName\{فليتورا للسائق\}.*other\{غير متاح\}/);
  assert.deepEqual(en["@text"].placeholders, { key: { type: "String" } });
});

test("rejects a missing locale, a duplicate key and an invalid key", () => {
  for (const files of [
    { "l10n/translations.json": { a: { en: "A" } } },
    {
      "l10n/translations.json": { a: { en: "A", ar: "أ" } },
      "lib/features/x/translations.json": { a: { en: "A2", ar: "أ2" } },
    },
    { "l10n/translations.json": { "bad-key": { en: "A", ar: "أ" } } },
  ]) {
    const root = app(files);
    assert.throws(() => run(root));
    assert.equal(fs.existsSync(path.join(root, "lib/l10n/app_en.arb")), false);
  }
});

test("requires --app", () => {
  assert.throws(() => execFileSync(process.execPath, [tool], { stdio: "pipe" }));
});
