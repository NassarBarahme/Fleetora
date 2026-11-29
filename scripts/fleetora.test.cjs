const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const LAUNCHER = path.join(__dirname, "fleetora.ps1");

function git(cwd, ...args) {
  const result = spawnSync(
    "git",
    ["-c", "user.name=fleetora-test", "-c", "user.email=test@example.invalid", ...args],
    { cwd, encoding: "utf8", windowsHide: true },
  );
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

/** A throwaway repository shaped like Fleetora's build contexts. */
function createRepository() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "fleetora-launcher-"));
  const files = {
    "docker-compose.yml": "name: fleetora\n",
    "docker-compose.neon.yml": "services: {}\n",
    ".gitignore": ".fleetora/\n.env\n",
    "frontend/Dockerfile": "FROM scratch\n",
    "frontend/app/page.tsx": "export default function Page() { return null; }\n",
    "backend/Dockerfile": "FROM scratch\n",
    "backend/src/main.ts": "export {};\n",
  };
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), content);
  }
  fs.mkdirSync(path.join(root, "scripts"));
  fs.copyFileSync(LAUNCHER, path.join(root, "scripts", "fleetora.ps1"));
  git(root, "init", "-q");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "init");
  return root;
}

function readStamps(root) {
  const file = path.join(root, ".fleetora", "build-stamps.json");
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
}

/**
 * Runs the launcher with Docker, the browser, and HTTP mocked. Docker calls are
 * reported as BUILT=, UP=, and DESKTOP= lines so tests assert on decisions only.
 */
function launch(root, options = {}) {
  const {
    mode = "",
    origin = "http://localhost:3000",
    environment = "development",
    infoFailures = 0,
    missingImages = [],
    buildExit = 0,
    upExit = 0,
  } = options;
  const configuration = JSON.stringify({
    name: "fleetora",
    services: {
      backend: {
        environment: { DATABASE_URL: "test-only", FRONTEND_URL: origin, NODE_ENV: environment },
      },
      frontend: { environment: {} },
      migrate: { environment: {} },
    },
  });
  const script = [
    // Profiles commonly set a BOM-writing pipe encoding; hashing must not depend on it.
    "$OutputEncoding = New-Object System.Text.UTF8Encoding $true",
    "$env:FRONTEND_URL = '" + origin + "'",
    "$global:InfoFailures = " + infoFailures,
    "$global:MissingImages = @(" + missingImages.map((name) => "'" + name + "'").join(",") + ")",
    "function global:docker {",
    "  $global:LASTEXITCODE = 0",
    "  if ($args[0] -eq 'info') { if ($global:InfoFailures -gt 0) { $global:InfoFailures--; $global:LASTEXITCODE = 1 }; return }",
    "  if ($args[0] -eq 'image' -and $args[1] -eq 'inspect') { if ($global:MissingImages -contains $args[-1]) { $global:LASTEXITCODE = 1 }; return }",
    "  if ($args -contains 'config') { '" + configuration + "'; return }",
    "  if ($args -contains 'build') { $i = [array]::IndexOf($args, 'build'); Write-Host ('BUILT=' + (($args[($i + 1)..($args.Count - 1)] | Sort-Object) -join ',')); $global:LASTEXITCODE = " + buildExit + "; return }",
    "  if ($args -contains 'up') { Write-Host ('ACTIVATION_ORIGIN=' + $env:FRONTEND_URL); Write-Host ('UP=' + ($args -join ' ')); $global:LASTEXITCODE = " + upExit + "; return }",
    "}",
    "function global:Start-Sleep { param($Seconds, $Milliseconds) }",
    'function global:Invoke-WebRequest { param($Uri, $TimeoutSec, [switch] $UseBasicParsing) Write-Host ("PROBED=" + $Uri); return @{ StatusCode = 200 } }',
    "function global:Start-Process { param($FilePath) if ($FilePath -like '*Docker Desktop.exe') { Write-Host ('DESKTOP=' + $FilePath) } else { Write-Host ('OPENED=' + $FilePath) } }",
    "& '" + path.join(root, "scripts", "fleetora.ps1") + "' -Action start " + mode,
  ].join("\n");
  // The repository has no real .env; the launcher only checks that it exists.
  fs.writeFileSync(path.join(root, ".env"), "");
  if (mode.includes("-Neon")) {
    fs.mkdirSync(path.join(root, "backend"), { recursive: true });
    fs.writeFileSync(path.join(root, "backend", ".env"), "");
  }
  const result = spawnSync(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script],
    { encoding: "utf8", windowsHide: true, timeout: 60000 },
  );
  const built = /BUILT=(\S*)/.exec(result.stdout)?.[1];
  return {
    ...result,
    built: built === undefined ? null : built.split(",").filter(Boolean),
    up: /UP=(.*)/.exec(result.stdout)?.[1]?.trim() ?? null,
  };
}

for (const { mode, origin, environment, expectedOrigin } of [
  ...["", "-Neon", "-Neon -Rebuild"].map((mode) => ({
    mode,
    origin: "http://localhost:3000",
    environment: "development",
    expectedOrigin: "http://127.0.0.1:3000",
  })),
  { mode: "-Neon", origin: "http://[::1]:3000", environment: "development", expectedOrigin: "http://127.0.0.1:3000" },
  { mode: "-Neon", origin: "https://app.example.test", environment: "production", expectedOrigin: "https://app.example.test" },
  { mode: "-Neon", origin: "http://localhost:4100", environment: "development", expectedOrigin: "http://localhost:4100" },
]) {
  test("launcher uses the verified endpoint: " + (mode || "local") + " " + origin, () => {
    const result = launch(createRepository(), { mode, origin, environment });
    assert.equal(result.status, 0, result.stderr + result.stdout);
    const probe = /PROBED=(\S+)/.exec(result.stdout)?.[1];
    const opened = /OPENED=(\S+)/.exec(result.stdout)?.[1];
    assert.ok(probe, "readiness endpoint was probed");
    assert.equal(opened, probe, "browser must reach the verified Docker endpoint even with an IPv6 dev server");
    assert.equal(new URL(opened).hostname, "127.0.0.1");
    assert.equal(/ACTIVATION_ORIGIN=(\S+)/.exec(result.stdout)?.[1], expectedOrigin);
  });
}

test("first start builds every local image; an unchanged second start only runs up", () => {
  const root = createRepository();
  const first = launch(root);
  assert.equal(first.status, 0, first.stderr + first.stdout);
  assert.deepEqual(first.built, ["backend", "frontend", "migrate"]);
  assert.equal(first.up, "compose -f docker-compose.yml up -d");
  assert.deepEqual(Object.keys(readStamps(root)).sort(), ["backend", "frontend", "migrate"]);

  const second = launch(root);
  assert.equal(second.status, 0, second.stderr + second.stdout);
  assert.equal(second.built, null, "no build when nothing changed");
  assert.equal(second.up, "compose -f docker-compose.yml up -d");
});

test("an uncommitted one-line frontend change rebuilds only the frontend", () => {
  const root = createRepository();
  assert.equal(launch(root).status, 0);
  fs.appendFileSync(path.join(root, "frontend", "app", "page.tsx"), "// changed\n");
  const result = launch(root);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.deepEqual(result.built, ["frontend"]);

  const untracked = path.join(root, "frontend", "app", "new.tsx");
  fs.writeFileSync(untracked, "export {};\n");
  assert.deepEqual(launch(root).built, ["frontend"], "untracked source files count as changes");
  assert.equal(launch(root).built, null);
});

test("a committed backend change (for example a migration) rebuilds backend and migrate", () => {
  const root = createRepository();
  assert.equal(launch(root).status, 0);
  fs.mkdirSync(path.join(root, "backend", "migrations"));
  fs.writeFileSync(path.join(root, "backend", "migrations", "001.sql"), "select 1;\n");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "migration");
  const result = launch(root);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.deepEqual(result.built, ["backend", "migrate"]);
});

test("Neon builds never mark the migrate image current", () => {
  const root = createRepository();
  assert.equal(launch(root).status, 0);
  fs.appendFileSync(path.join(root, "backend", "src", "main.ts"), "// changed\n");
  const neon = launch(root, { mode: "-Neon" });
  assert.equal(neon.status, 0, neon.stderr + neon.stdout);
  assert.deepEqual(neon.built, ["backend"]);
  assert.equal(neon.up, "compose -f docker-compose.yml -f docker-compose.neon.yml up -d backend frontend");

  const local = launch(root);
  assert.deepEqual(local.built, ["migrate"], "stale migrate image is rebuilt for the next local start");
});

test("a missing image is built even when its sources are unchanged", () => {
  const root = createRepository();
  assert.equal(launch(root).status, 0);
  const result = launch(root, { missingImages: ["fleetora-frontend"] });
  assert.deepEqual(result.built, ["frontend"]);
});

test("rebuild forces every image for the selected mode", () => {
  const root = createRepository();
  assert.equal(launch(root).status, 0);
  assert.deepEqual(launch(root, { mode: "-Rebuild" }).built, ["backend", "frontend", "migrate"]);
  assert.deepEqual(launch(root, { mode: "-Neon -Rebuild" }).built, ["backend", "frontend"]);
});

test("failed builds and failed starts do not record a stamp", () => {
  const root = createRepository();
  const failedBuild = launch(root, { buildExit: 1 });
  assert.notEqual(failedBuild.status, 0);
  assert.equal(failedBuild.up, null, "up is not attempted after a failed build");
  assert.equal(readStamps(root), null);

  const failedUp = launch(root, { upExit: 1 });
  assert.notEqual(failedUp.status, 0);
  assert.equal(readStamps(root), null);
  assert.deepEqual(launch(root).built, ["backend", "frontend", "migrate"]);
});

test("Docker Desktop is started and awaited when the engine is not running", () => {
  const root = createRepository();
  const result = launch(root, { infoFailures: 3 });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /DESKTOP=.*Docker Desktop\.exe/);
  assert.ok(result.up, "stack starts once the engine answers");

  const never = launch(createRepository(), { infoFailures: 1000 });
  assert.equal(never.status, 1);
  assert.match(never.stdout, /Docker Desktop did not become ready/);
  assert.equal(never.up, null);
});
