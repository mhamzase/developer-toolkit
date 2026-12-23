/**
 * File: tests/smoke.js
 * Purpose: Rendered smoke tests for the whole extension, run in jsdom.
 *
 * Usage:
 *   npm install   (once; installs jsdom, a dev-only dependency)
 *   npm test
 *
 * What it proves:
 *   - The app boots, the sidebar shell renders, every registered
 *     tool mounts without throwing, and the home grid lists them.
 *   - Known-answer checks for the tools with famous vectors
 *     (Hash MD5, JSON sort keys, Cron builder, QR SVG output).
 *   - manifest.json parses, declares the Phase 3 integrations, and
 *     the footer version matches the manifest version.
 *
 * What it cannot prove: real Chrome visuals, the EyeDropper API,
 * clipboard permission behavior, side panel and context menu
 * behavior inside Chrome. Those stay on the manual QA list.
 */

"use strict";

const fs = require("fs");
const path = require("path");

let JSDOM;
try {
  JSDOM = require("jsdom").JSDOM;
} catch (e) {
  console.error("jsdom is not installed. Run: npm install");
  process.exit(2);
}
const { webcrypto } = require("node:crypto");

const ROOT = path.join(__dirname, "..");
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
const html = fs.readFileSync(path.join(ROOT, "popup/popup.html"), "utf8");

let pass = 0;
let fail = 0;
const failed = [];
function check(name, cond) {
  if (cond) pass++;
  else {
    fail++;
    failed.push(name);
  }
}
const tick = (ms) => new Promise((r) => setTimeout(r, ms || 40));

async function main() {
  /* --- Manifest shape --- */
  check("manifest is MV3", manifest.manifest_version === 3);
  check("manifest has side_panel", !!manifest.side_panel);
  check("manifest omnibox keyword dt", manifest.omnibox && manifest.omnibox.keyword === "dt");
  check("manifest command open-toolkit", !!manifest.commands && !!manifest.commands["open-toolkit"]);
  check(
    "manifest permissions include contextMenus + sidePanel",
    manifest.permissions.includes("contextMenus") && manifest.permissions.includes("sidePanel"),
  );

  /* --- Boot the app in jsdom --- */
  const dom = new JSDOM(html, {
    url: "https://extension.local/popup/popup.html",
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  const { window } = dom;
  const store = {};
  window.chrome = {
    storage: {
      local: {
        get: (keys, cb) => {
          const out = {};
          (Array.isArray(keys) ? keys : [keys]).forEach((k) => {
            if (store[k] !== undefined) out[k] = store[k];
          });
          setTimeout(() => cb && cb(out), 0);
        },
        set: (obj, cb) => { Object.assign(store, obj); setTimeout(() => cb && cb(), 0); },
        remove: (keys, cb) => {
          (Array.isArray(keys) ? keys : [keys]).forEach((k) => delete store[k]);
          setTimeout(() => cb && cb(), 0);
        },
      },
      onChanged: { addListener: () => {} },
    },
    runtime: { getManifest: () => ({ version: manifest.version }) },
    tabs: { create: () => {} },
  };
  Object.defineProperty(window, "crypto", { value: webcrypto });
  window.matchMedia = (q) => ({
    matches: false, media: q, addEventListener() {}, removeEventListener() {},
  });
  window.HTMLElement.prototype.scrollIntoView = function () {};
  Object.defineProperty(window.navigator, "clipboard", {
    value: { writeText: async () => {}, readText: async () => "pasted!" },
    configurable: true,
  });

  const srcs = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]);
  for (const src of srcs) {
    window.eval(fs.readFileSync(path.join(ROOT, "popup", src), "utf8"));
  }
  await tick(200);

  const doc = window.document;
  const ids = window.eval("DT.core.registry.all().map(t => t.id)");
  check("sidebar shell renders", !!doc.querySelector(".dt-sidebar"));
  check("home grid lists all tools", doc.querySelectorAll(".dt-tool-card").length === ids.length);
  check("footer version matches manifest", doc.body.textContent.includes(manifest.version));
  check(
    "registry includes the new tools",
    ["fakedata", "snippets", "bcrypt", "totp", "env"].every((id) => ids.includes(id)),
  );

  const errs = [];
  for (const id of ids) {
    try {
      window.eval("DT.core.router.go('tool', { toolId: '" + id + "' })");
      await tick(10);
      if (!doc.querySelector(".dt-workspace")) errs.push(id);
    } catch (e) {
      errs.push(id + ": " + e.message);
    }
  }
  check("all tools mount (" + errs.join(", ") + ")", errs.length === 0);

  const btnByText = (root, text) =>
    [...root.querySelectorAll("button")].find((b) => b.textContent.trim() === text);
  const setVal = (el, v, ev) => {
    el.value = v;
    el.dispatchEvent(new window.Event(ev || "input", { bubbles: true }));
  };
  const ws = () => doc.querySelector(".dt-workspace");

  /* --- Hash MD5 known vector --- */
  window.eval("DT.core.router.go('tool', { toolId: 'hash' })");
  await tick(20);
  setVal(ws().querySelector("#dt-hash-algo"), "MD5", "change");
  setVal(ws().querySelector("#dt-hash-input"), "abc");
  await tick(350);
  check(
    "hash MD5 of abc",
    ws().querySelector("#dt-hash-output").value === "900150983cd24fb0d6963f7d28e17f72",
  );

  /* --- JSON sort keys --- */
  window.eval("DT.core.router.go('tool', { toolId: 'json' })");
  await tick(20);
  setVal(ws().querySelector("#dt-json-input"), '{"b":1,"a":2}');
  btnByText(ws(), "Sort keys").click();
  await tick(10);
  const sorted = ws().querySelector("#dt-json-output").value;
  check("json sort keys", sorted.indexOf('"a"') < sorted.indexOf('"b"'));

  /* --- Cron builder --- */
  window.eval("DT.core.router.go('tool', { toolId: 'cron' })");
  await tick(20);
  setVal(ws().querySelector("#dt-cron-b-freq"), "weekly", "change");
  setVal(ws().querySelector("#dt-cron-b-dow"), "1", "change");
  setVal(ws().querySelector("#dt-cron-b-hour"), "9", "change");
  setVal(ws().querySelector("#dt-cron-b-minute"), "30", "change");
  check(
    "cron builder composes 30 9 * * 1",
    ws().querySelector("#dt-cron-input").value === "30 9 * * 1",
  );

  /* --- QR renders an SVG --- */
  window.eval("DT.core.router.go('tool', { toolId: 'qr' })");
  await tick(20);
  setVal(ws().querySelector("#dt-qr-input"), "HELLO");
  await tick(400);
  check("qr preview has svg", !!ws().querySelector("#dt-qr-preview svg"));

  /* --- YAML: JSON to YAML and back --- */
  window.eval("DT.core.router.go('tool', { toolId: 'yaml' })");
  await tick(20);
  setVal(ws().querySelector("#dt-yaml-input"), '{"name":"test","tags":["a","b"],"nested":{"x":1}}');
  btnByText(ws(), "JSON to YAML").click();
  await tick(10);
  const yamlOut = ws().querySelector("#dt-yaml-output").value;
  check("yaml json to yaml", yamlOut.includes("name: test") && yamlOut.includes("- a") && yamlOut.includes("x: 1"));
  setVal(ws().querySelector("#dt-yaml-input"), "name: test\ncount: 3\n");
  btnByText(ws(), "YAML to JSON").click();
  await tick(10);
  check("yaml to json", ws().querySelector("#dt-yaml-output").value.includes('"count": 3'));

  /* --- XML format --- */
  window.eval("DT.core.router.go('tool', { toolId: 'xml' })");
  await tick(20);
  setVal(ws().querySelector("#dt-xml-input"), "<root><a>1</a><b><c>2</c></b></root>");
  btnByText(ws(), "Format").click();
  await tick(10);
  check("xml formats nested", ws().querySelector("#dt-xml-output").value.includes("\n  <a>1</a>"));

  /* --- JSONPath query --- */
  window.eval("DT.core.router.go('tool', { toolId: 'jsonpath' })");
  await tick(20);
  setVal(ws().querySelector("#dt-jsonpath-input"), '{"store":{"book":[{"title":"A"},{"title":"B"}]}}');
  setVal(ws().querySelector("#dt-jsonpath-query"), "$.store.book[*].title");
  btnByText(ws(), "Run query").click();
  await tick(10);
  check("jsonpath wildcard matches", ws().textContent.includes('$.store.book[1].title') && ws().textContent.includes('"B"'));

  /* --- HTML entities --- */
  window.eval("DT.core.router.go('tool', { toolId: 'entities' })");
  await tick(20);
  setVal(ws().querySelector("#dt-entities-input"), "Fish & Chips <3");
  btnByText(ws(), "Convert").click();
  await tick(10);
  check("entities encode named", ws().querySelector("#dt-entities-output").value === "Fish &amp; Chips &lt;3");
  setVal(ws().querySelector("#dt-entities-mode"), "decode", "change");
  setVal(ws().querySelector("#dt-entities-input"), "Fish &amp; Chips &#169;");
  btnByText(ws(), "Convert").click();
  await tick(10);
  check("entities decode", ws().querySelector("#dt-entities-output").value === "Fish & Chips ©");

  /* --- Slug generator (live) --- */
  window.eval("DT.core.router.go('tool', { toolId: 'slug' })");
  await tick(20);
  setVal(ws().querySelector("#dt-slug-input"), "Café Über: A Beginner's Guide!");
  await tick(10);
  check("slug transliterates", ws().querySelector("#dt-slug-output").value === "cafe-uber-a-beginner-s-guide");

  /* --- Fake Data Generator: fields, safe values, export formats --- */
  window.eval("DT.core.router.go('tool', { toolId: 'fakedata' })");
  await tick(20);
  const fakeRows = JSON.parse(ws().querySelector("#dt-fakedata-output").value);
  check("fake data generates selected rows", fakeRows.length === 10);
  check(
    "fake data emails and phones are safe",
    fakeRows.every(
      (row) =>
        row.email.endsWith("@example.com") &&
        /^\+1 555-01\d{2}$/.test(row.phone) &&
        /^[0-9a-f-]{36}$/.test(row.uuid),
    ),
  );
  const companyField = ws().querySelector("#dt-fakedata-field-company");
  companyField.checked = false;
  companyField.dispatchEvent(new window.Event("change", { bubbles: true }));
  check(
    "fake data field ticks change output",
    !("company" in JSON.parse(ws().querySelector("#dt-fakedata-output").value)[0]),
  );
  setVal(ws().querySelector("#dt-fakedata-format"), "csv", "change");
  check(
    "fake data CSV header follows fields",
    ws().querySelector("#dt-fakedata-output").value.startsWith("name,email,phone,city,country,date,uuid\n"),
  );
  setVal(ws().querySelector("#dt-fakedata-table"), "seed_users");
  setVal(ws().querySelector("#dt-fakedata-format"), "sql", "change");
  check(
    "fake data SQL insert uses table name",
    ws().querySelector("#dt-fakedata-output").value.startsWith(
      "INSERT INTO seed_users (name, email, phone, city, country, date, uuid) VALUES",
    ),
  );

  /* --- Saved Snippets: save, search, pin, edit, import, delete --- */
  window.eval("DT.core.router.go('tool', { toolId: 'snippets' })");
  await tick(40);
  setVal(ws().querySelector("#dt-snippets-title"), "Deploy command");
  setVal(ws().querySelector("#dt-snippets-tag"), "Laravel");
  setVal(ws().querySelector("#dt-snippets-content"), "php artisan migrate --force");
  btnByText(ws(), "Save snippet").click();
  await tick(20);
  check("snippets save to local storage", (store["dt:snippets:v1"] || []).length === 1);
  check("snippets list shows saved item", ws().textContent.includes("Deploy command"));
  setVal(ws().querySelector("#dt-snippets-search"), "missing");
  check("snippets search filters list", ws().textContent.includes("No matching snippets"));
  setVal(ws().querySelector("#dt-snippets-search"), "artisan");
  check("snippets search matches content", ws().textContent.includes("Deploy command"));
  ws().querySelector('button[data-action="pin"]').click();
  await tick(10);
  check("snippets pin persists", store["dt:snippets:v1"][0].pinned === true);
  ws().querySelector('button[data-action="edit"]').click();
  setVal(ws().querySelector("#dt-snippets-title"), "Production deploy");
  btnByText(ws(), "Update snippet").click();
  await tick(10);
  check("snippets edit updates title", ws().textContent.includes("Production deploy"));

  const importFile = new window.File(
    [JSON.stringify({
      version: 1,
      snippets: [{ title: "Imported note", tag: "Ops", content: "echo imported" }],
    })],
    "snippets.json",
    { type: "application/json" },
  );
  const importInput = ws().querySelector("#dt-snippets-import-file");
  Object.defineProperty(importInput, "files", {
    value: [importFile],
    configurable: true,
  });
  importInput.dispatchEvent(new window.Event("change", { bubbles: true }));
  await tick(60);
  setVal(ws().querySelector("#dt-snippets-search"), "");
  check(
    "snippets import merges backup",
    store["dt:snippets:v1"].length === 2 && ws().textContent.includes("Imported note"),
  );

  setVal(ws().querySelector("#dt-snippets-search"), "Production");
  ws().querySelector('button[data-action="delete"]').click();
  await tick(30);
  const confirmDelete = [...doc.querySelectorAll(".dt-confirm__actions button")]
    .find((b) => b.textContent.trim() === "Delete");
  check("snippets delete asks for confirmation", !!confirmDelete);
  confirmDelete.click();
  await tick(30);
  check(
    "snippets delete removes only confirmed item",
    store["dt:snippets:v1"].length === 1 &&
      store["dt:snippets:v1"][0].title === "Imported note",
  );

  /* --- bcrypt: generate, verify, and a PHP known-answer hash --- */
  window.eval("DT.core.router.go('tool', { toolId: 'bcrypt' })");
  await tick(20);
  check("bcrypt default cost is 12", ws().querySelector("#dt-bcrypt-rounds").value === "12");
  setVal(ws().querySelector("#dt-bcrypt-rounds"), "4", "change");
  setVal(ws().querySelector("#dt-bcrypt-password"), "correct horse battery staple");
  btnByText(ws(), "Generate hash").click();
  await tick(500);
  const generatedHash = ws().querySelector("#dt-bcrypt-output").value;
  check(
    "bcrypt generates a PHP style hash",
    /^\$2y\$04\$[./A-Za-z0-9]{53}$/.test(generatedHash) && generatedHash.length === 60,
  );
  setVal(ws().querySelector("#dt-bcrypt-verify-password"), "correct horse battery staple");
  setVal(ws().querySelector("#dt-bcrypt-verify-hash"), generatedHash);
  btnByText(ws(), "Verify password").click();
  await tick(300);
  check(
    "bcrypt verifies generated hash",
    ws().querySelector("#dt-bcrypt-verify-result").textContent.includes("Match."),
  );
  setVal(ws().querySelector("#dt-bcrypt-verify-password"), "wrong password");
  btnByText(ws(), "Verify password").click();
  await tick(300);
  check(
    "bcrypt rejects wrong password",
    ws().querySelector("#dt-bcrypt-verify-result").textContent.includes("No match."),
  );
  setVal(ws().querySelector("#dt-bcrypt-verify-password"), "abc");
  setVal(
    ws().querySelector("#dt-bcrypt-verify-hash"),
    "$2y$06$.rCVZVOThsIa97pEDOxvGuTzqYkdMztoXie/oZlqLnKvY4uyJRUAu",
  );
  btnByText(ws(), "Verify password").click();
  await tick(300);
  check(
    "bcrypt verifies PHP known-answer hash",
    ws().querySelector("#dt-bcrypt-verify-result").textContent.includes("Match."),
  );

  /* --- TOTP: RFC vectors, URI parsing, QR and verification --- */
  const totpSha1 = await window.eval(
    "DT.tools.totp._internals.codeAtTime('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 59000, 8, 30, 'SHA1')",
  );
  const totpSha256 = await window.eval(
    "DT.tools.totp._internals.codeAtTime('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZA', 59000, 8, 30, 'SHA256')",
  );
  const totpSha512 = await window.eval(
    "DT.tools.totp._internals.codeAtTime('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNA', 59000, 8, 30, 'SHA512')",
  );
  check(
    "totp matches RFC 6238 vectors",
    totpSha1 === "94287082" && totpSha256 === "46119246" && totpSha512 === "90693936",
  );

  window.eval("DT.core.router.go('tool', { toolId: 'totp' })");
  await tick(20);
  setVal(
    ws().querySelector("#dt-totp-secret"),
    "otpauth://totp/Zase:user%40example.com?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Zase&algorithm=SHA1&digits=6&period=30",
    "change",
  );
  await tick(100);
  check(
    "totp parses otpauth URI",
    ws().querySelector("#dt-totp-issuer").value === "Zase" &&
      ws().querySelector("#dt-totp-account").value === "user@example.com",
  );
  const currentTotp = ws().querySelector("#dt-totp-code").textContent.replace(/\s+/g, "");
  check("totp shows current code", /^\d{6}$/.test(currentTotp));
  check(
    "totp builds setup URI and QR",
    ws().querySelector("#dt-totp-uri").value.startsWith("otpauth://totp/") &&
      !!ws().querySelector("#dt-totp-qr svg"),
  );
  setVal(ws().querySelector("#dt-totp-verify-code"), currentTotp);
  btnByText(ws(), "Verify code").click();
  await tick(100);
  check(
    "totp verifies current code",
    ws().querySelector("#dt-totp-verify-result").textContent.includes("Match."),
  );
  setVal(
    ws().querySelector("#dt-totp-verify-code"),
    currentTotp === "000000" ? "111111" : "000000",
  );
  btnByText(ws(), "Verify code").click();
  await tick(100);
  check(
    "totp rejects wrong code",
    ws().querySelector("#dt-totp-verify-result").textContent.includes("No match."),
  );
  btnByText(ws(), "Generate secret").click();
  await tick(100);
  check(
    "totp generates a Base32 secret",
    ws().querySelector("#dt-totp-secret").value.replace(/\s+/g, "").length === 32,
  );

  /* --- .env: parse, validate, mask, edit, search and sort --- */
  window.eval("DT.core.router.go('tool', { toolId: 'env' })");
  await tick(20);
  setVal(ws().querySelector("#dt-env-source"), [
    "# App",
    "APP_NAME=\"Zase Demo\"",
    "DB_HOST=127.0.0.1",
    "DB_PASSWORD=super-secret",
    "DB_HOST=localhost",
    "EMPTY_VALUE=",
    "BROKEN LINE",
    "REFERENCE=${MISSING_KEY}",
  ].join("\n"));
  await tick(30);
  check(
    "env reports validation issues with lines",
    ws().querySelector("#dt-env-issues").textContent.includes("Duplicate key") &&
      ws().querySelector("#dt-env-issues").textContent.includes("Line 7") &&
      ws().querySelector("#dt-env-issues").textContent.includes("MISSING_KEY"),
  );
  check(
    "env masks values by default",
    ws().querySelector(".dt-env-value").type === "password" &&
      !ws().querySelector("#dt-env-output").value.includes("super-secret") &&
      ws().querySelector("#dt-env-output").value.includes("DB_PASSWORD=********"),
  );
  btnByText(ws(), "Show values").click();
  check(
    "env show values reveals output",
    ws().querySelector("#dt-env-output").value.includes("DB_PASSWORD=super-secret"),
  );
  const hostInputs = [...ws().querySelectorAll(".dt-env-row")]
    .filter((row) => row.querySelector(".dt-env-key").value === "DB_HOST")
    .map((row) => row.querySelector(".dt-env-value"));
  setVal(hostInputs[0], "db.internal");
  check(
    "env table edit updates source",
    ws().querySelector("#dt-env-source").value.includes("DB_HOST=db.internal"),
  );
  setVal(ws().querySelector("#dt-env-search"), "password");
  check(
    "env search filters variables",
    ws().querySelectorAll(".dt-env-row").length === 1 &&
      ws().querySelector(".dt-env-key").value === "DB_PASSWORD",
  );
  setVal(ws().querySelector("#dt-env-search"), "");
  btnByText(ws(), "Sort A to Z").click();
  check(
    "env sort orders variables",
    ws().querySelector(".dt-env-key").value === "APP_NAME",
  );
  btnByText(ws(), "Add variable").click();
  check(
    "env add variable creates a row",
    [...ws().querySelectorAll(".dt-env-key")].some((input) => input.value === "NEW_VARIABLE"),
  );
  const envJson = window.eval(
    "DT.tools.env._internals.entriesToJson(DT.tools.env._internals.parseEnv('A=1\\nB=\"two words\"'))",
  );
  check("env converts to JSON", JSON.parse(envJson).B === "two words");

  console.log("SMOKE PASS " + pass + " FAIL " + fail);
  if (failed.length) console.log("FAILED: " + failed.join(" | "));
  process.exit(fail ? 1 : 0);
}

main().catch((e) => {
  console.error("SMOKE ERROR", e);
  process.exit(2);
});
