/**
 * File: js/tools/env.js
 * Module: Tool: .env Editor & Validator
 * Purpose: Edit and validate dotenv files locally, with masked
 *          values, duplicate checks and cleaned exports.
 * Notes: Content is sensitive and is never persisted or sent
 *        anywhere. Comments and blank lines are preserved in
 *        cleaned output.
 */

(function () {
  "use strict";

  const DT = (window.DT = window.DT || {});
  DT.tools = DT.tools || {};

  const SAMPLE = [
    "APP_NAME=\"Zase Demo\"",
    "APP_ENV=local",
    "APP_KEY=base64:demo-key-change-me",
    "APP_DEBUG=true",
    "APP_URL=http://localhost:8000",
    "",
    "# Database",
    "DB_CONNECTION=mysql",
    "DB_HOST=127.0.0.1",
    "DB_PORT=3306",
    "DB_DATABASE=zase_demo",
    "DB_USERNAME=root",
    "DB_PASSWORD=",
    "",
    "# Mail",
    "MAIL_MAILER=log",
    "MAIL_FROM_ADDRESS=\"hello@example.com\"",
    "MAIL_FROM_NAME=\"${APP_NAME}\"",
  ].join("\n");

  const listeners = [];
  let refs = null;

  function on(el, event, handler) {
    el.addEventListener(event, handler);
    listeners.push([el, event, handler]);
  }

  function issue(severity, message) {
    return { severity: severity, message: message };
  }

  function decodeDoubleQuoted(value) {
    return value.replace(/\\(n|r|t|\\|"|$)/g, function (match, escaped) {
      if (escaped === "n") return "\n";
      if (escaped === "r") return "\r";
      if (escaped === "t") return "\t";
      return escaped;
    });
  }

  function parseValue(rawValue, entry) {
    const value = rawValue.trim();
    entry.quote = "none";
    entry.inlineComment = "";

    if (!value) {
      entry.value = "";
      return;
    }

    const first = value[0];
    if (first === '"' || first === "'") {
      entry.quote = first === '"' ? "double" : "single";
      let closing = -1;
      for (let i = 1; i < value.length; i++) {
        if (first === '"' && value[i - 1] === "\\") continue;
        if (value[i] === first) {
          closing = i;
          break;
        }
      }
      if (closing < 0) {
        entry.value = value.slice(1);
        entry.issues.push(issue("error", "Mismatched quote. Add the closing " + first + " quote."));
        return;
      }
      const inside = value.slice(1, closing);
      entry.value = first === '"' ? decodeDoubleQuoted(inside) : inside;
      const rest = value.slice(closing + 1).trim();
      if (rest) {
        if (rest[0] === "#") {
          entry.inlineComment = rest.slice(1).trim();
        } else {
          entry.issues.push(issue("error", "Unexpected text after the closing quote."));
        }
      }
      return;
    }

    const commentMatch = value.match(/\s+#(.*)$/);
    if (commentMatch) {
      entry.inlineComment = commentMatch[1].trim();
      entry.value = value.slice(0, commentMatch.index).trim();
    } else {
      entry.value = value;
    }

    if (/\s/.test(entry.value)) {
      entry.issues.push(issue("warning", "Unquoted value contains spaces. Wrap it in quotes."));
    }
    if (entry.value.includes("#")) {
      entry.issues.push(issue("warning", "Unquoted value contains #. Quote it if # is part of the value."));
    }
    if (/["']$/.test(entry.value)) {
      entry.issues.push(issue("warning", "Value ends with a quote but does not start with one."));
    }
  }

  function parseEnv(text) {
    const source = String(text || "").replace(/\r\n?/g, "\n");
    const lines = source === "" ? [] : source.split("\n");
    const entries = lines.map(function (raw, index) {
      const entry = {
        id: "line-" + (index + 1) + "-" + Math.random().toString(36).slice(2, 8),
        type: "invalid",
        raw: raw,
        line: index + 1,
        key: "",
        value: "",
        quote: "none",
        exportPrefix: false,
        inlineComment: "",
        issues: [],
      };

      if (/^\s*$/.test(raw)) {
        entry.type = "blank";
        return entry;
      }
      if (/^\s*#/.test(raw)) {
        entry.type = "comment";
        return entry;
      }

      const match = raw.match(/^(\s*)(export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)(\s*)=(\s*)(.*)$/);
      if (!match) {
        entry.issues.push(issue("error", "Invalid line. Expected KEY=value, a comment, or a blank line."));
        return entry;
      }

      entry.type = "variable";
      entry.exportPrefix = !!match[2];
      entry.key = match[3];
      parseValue(match[6], entry);

      if (match[1]) {
        entry.issues.push(issue("warning", "Line starts with spaces. Cleaned output removes them."));
      }
      if (match[4] || match[5]) {
        entry.issues.push(issue("warning", "Spaces around = can break some parsers. Cleaned output removes them."));
      }
      if (/[.-]/.test(entry.key)) {
        const item = issue("warning", "Key contains a dot or hyphen. Most apps expect letters, numbers and underscores.");
        item.generated = true;
        entry.issues.push(item);
      }
      if (entry.key !== entry.key.toUpperCase()) {
        const item = issue("warning", "Key is not uppercase. Uppercase keys are the dotenv convention.");
        item.generated = true;
        entry.issues.push(item);
      }
      if (entry.value === "") {
        const item = issue("warning", "Value is empty.");
        item.generated = true;
        entry.issues.push(item);
      }
      return entry;
    });

    validateEntries(entries);
    return entries;
  }

  function validateEntries(entries) {
    const seen = new Map();
    const seenFolded = new Map();
    const keys = new Set();

    entries.forEach(function (entry) {
      if (entry.type !== "variable") return;
      keys.add(entry.key);
      if (seen.has(entry.key)) {
        const duplicate = issue(
          "error",
          "Duplicate key. It was first defined on line " + seen.get(entry.key) + ".",
        );
        duplicate.generated = true;
        entry.issues.push(duplicate);
      } else {
        seen.set(entry.key, entry.line);
      }

      const folded = entry.key.toUpperCase();
      if (seenFolded.has(folded) && seenFolded.get(folded).key !== entry.key) {
        const foldedIssue = issue(
          "warning",
          "Key differs only by letter case from line " + seenFolded.get(folded).line + ".",
        );
        foldedIssue.generated = true;
        entry.issues.push(foldedIssue);
      } else if (!seenFolded.has(folded)) {
        seenFolded.set(folded, entry);
      }
    });

    entries.forEach(function (entry) {
      if (entry.type !== "variable") return;
      const references = entry.value.match(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g) || [];
      references.forEach(function (reference) {
        const name = reference.slice(2, -1);
        if (!keys.has(name)) {
          const missing = issue(
            "warning",
            "Value references ${" + name + "}, but that key is not defined in this file.",
          );
          missing.generated = true;
          entry.issues.push(missing);
        }
      });
    });
  }

  function refreshIssues(entries) {
    entries.forEach(function (entry) {
      entry.issues = entry.issues.filter(function (item) {
        return !item.generated;
      });
      if (entry.type === "variable") {
        const checks = [];
        if (/[.-]/.test(entry.key)) {
          checks.push(issue("warning", "Key contains a dot or hyphen. Most apps expect letters, numbers and underscores."));
        }
        if (entry.key && entry.key !== entry.key.toUpperCase()) {
          checks.push(issue("warning", "Key is not uppercase. Uppercase keys are the dotenv convention."));
        }
        if (!entry.key) {
          checks.push(issue("error", "Key is empty."));
        } else if (!/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(entry.key)) {
          checks.push(issue("error", "Key format is invalid."));
        }
        if (entry.value === "") {
          checks.push(issue("warning", "Value is empty."));
        }
        checks.forEach(function (item) {
          item.generated = true;
          entry.issues.push(item);
        });
      }
    });

    const seen = new Map();
    const seenFolded = new Map();
    const keys = new Set(entries
      .filter(function (entry) { return entry.type === "variable"; })
      .map(function (entry) { return entry.key; }));

    entries.forEach(function (entry) {
      if (entry.type !== "variable") return;
      if (seen.has(entry.key)) {
        const duplicate = issue(
          "error",
          "Duplicate key. It was first defined on line " + seen.get(entry.key) + ".",
        );
        duplicate.generated = true;
        entry.issues.push(duplicate);
      } else {
        seen.set(entry.key, entry.line);
      }

      const folded = entry.key.toUpperCase();
      if (seenFolded.has(folded) && seenFolded.get(folded).key !== entry.key) {
        const foldedIssue = issue(
          "warning",
          "Key differs only by letter case from line " + seenFolded.get(folded).line + ".",
        );
        foldedIssue.generated = true;
        entry.issues.push(foldedIssue);
      } else if (!seenFolded.has(folded)) {
        seenFolded.set(folded, entry);
      }

      const references = entry.value.match(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g) || [];
      references.forEach(function (reference) {
        const name = reference.slice(2, -1);
        if (!keys.has(name)) {
          const missing = issue(
            "warning",
            "Value references ${" + name + "}, but that key is not defined in this file.",
          );
          missing.generated = true;
          entry.issues.push(missing);
        }
      });
    });
  }

  function formatValue(entry, masked) {
    const value = masked && entry.value ? "********" : entry.value;
    if (value === "") return "";
    const needsQuotes =
      entry.quote !== "none" ||
      /[\s#"'\\]/.test(value) ||
      value.includes("\n") ||
      value.includes("\r") ||
      value.includes("\t");

    if (!needsQuotes) return value;
    if (entry.quote === "single" && !value.includes("'") && !/[\n\r]/.test(value)) {
      return "'" + value + "'";
    }
    return '"' + value
      .replace(/\\/g, "\\\\")
      .replace(/"/g, '\\"')
      .replace(/\n/g, "\\n")
      .replace(/\r/g, "\\r")
      .replace(/\t/g, "\\t") + '"';
  }

  function serializeEntries(entries, masked) {
    return entries.map(function (entry) {
      if (entry.type !== "variable") return entry.raw;
      let line = (entry.exportPrefix ? "export " : "") +
        entry.key + "=" + formatValue(entry, masked);
      if (entry.inlineComment) line += " # " + entry.inlineComment;
      return line;
    }).join("\n");
  }

  function entriesToJson(entries) {
    const output = {};
    entries.forEach(function (entry) {
      if (entry.type === "variable" && entry.key) {
        output[entry.key] = entry.value;
      }
    });
    return JSON.stringify(output, null, 2);
  }

  function sortEntries(entries) {
    const blocks = [];
    let prefix = [];

    entries.forEach(function (entry) {
      if (entry.type === "blank" || entry.type === "comment") {
        prefix.push(entry);
        return;
      }
      blocks.push({ prefix: prefix, entry: entry });
      prefix = [];
    });

    blocks.sort(function (a, b) {
      const aInvalid = a.entry.type !== "variable";
      const bInvalid = b.entry.type !== "variable";
      if (aInvalid !== bInvalid) return aInvalid ? 1 : -1;
      return a.entry.key.localeCompare(b.entry.key);
    });

    const sorted = [];
    blocks.forEach(function (block) {
      sorted.push.apply(sorted, block.prefix);
      sorted.push(block.entry);
    });
    sorted.push.apply(sorted, prefix);
    sorted.forEach(function (entry, index) {
      entry.line = index + 1;
    });
    refreshIssues(sorted);
    return sorted;
  }

  DT.tools.env = {
    id: "env",
    name: ".env Editor & Validator",
    category: "Data",
    icon: "sliders",
    description: "Edit and validate dotenv files locally with masked values and duplicate checks.",
    keywords: "env dotenv environment variables laravel config editor validator duplicate masked",
    sensitive: true,

    /* Exposed for smoke tests and parser verification. */
    _internals: {
      parseEnv: parseEnv,
      serializeEntries: serializeEntries,
      entriesToJson: entriesToJson,
      sortEntries: sortEntries,
    },

    mount(container) {
      const dom = DT.ui.dom;
      const workspace = dom.el("div", { class: "dt-workspace" });

      const notice = dom.el("div", { class: "dt-alert dt-alert--info" }, [
        dom.el("div", { style: { fontWeight: "600" }, text: "Secrets stay on this device" }),
        dom.el("div", {
          text: "Paste or upload a .env file to edit and validate it locally. Values are masked by default and nothing is saved or sent anywhere.",
        }),
      ]);

      const sourceInput = dom.el("textarea", {
        class: "dt-textarea dt-textarea--code dt-env-source",
        id: "dt-env-source",
        rows: "12",
        spellcheck: "false",
        autocomplete: "off",
        placeholder: "APP_NAME=\"My App\"\nAPP_ENV=local\nDB_PASSWORD=secret",
      });
      const btnSample = dom.el("button", {
        type: "button",
        class: "dt-btn dt-btn--secondary dt-btn--sm",
        id: "dt-env-sample",
        text: "Load Laravel sample",
      });
      const btnClear = dom.el("button", {
        type: "button",
        class: "dt-btn dt-btn--ghost dt-btn--sm",
        id: "dt-env-clear",
        text: "Clear",
      });
      const stats = dom.el("div", {
        class: "dt-panel__stats",
        id: "dt-env-stats",
        text: "No variables loaded.",
      });

      const fileDrop = DT.ui.fileDrop({
        accept: ".env,.txt,text/plain",
        maxBytes: 1024 * 1024,
        label: "Drop a .env file here, or click to browse",
        onFile: function (file) {
          readFile(file);
        },
      });

      const sourcePanel = dom.el("div", { class: "dt-panel" }, [
        DT.ui.panel.head(".env content", [btnSample, btnClear]),
        dom.el("div", { class: "dt-panel__body dt-env-body" }, [
          fileDrop.el,
          sourceInput,
        ]),
        dom.el("div", { class: "dt-panel__foot" }, [stats]),
      ]);

      const searchInput = dom.el("input", {
        type: "search",
        class: "dt-input",
        id: "dt-env-search",
        autocomplete: "off",
        placeholder: "Search keys or values",
      });
      const btnToggleValues = dom.el("button", {
        type: "button",
        class: "dt-btn dt-btn--secondary dt-btn--sm",
        id: "dt-env-toggle-values",
        text: "Show values",
        "aria-pressed": "false",
      });
      const btnAdd = dom.el("button", {
        type: "button",
        class: "dt-btn dt-btn--primary dt-btn--sm",
        id: "dt-env-add",
        text: "Add variable",
      });
      const btnSort = dom.el("button", {
        type: "button",
        class: "dt-btn dt-btn--secondary dt-btn--sm",
        id: "dt-env-sort",
        text: "Sort A to Z",
      });
      const variablesList = dom.el("div", {
        class: "dt-env-list",
        id: "dt-env-list",
      });
      const issuesList = dom.el("div", {
        class: "dt-env-issues",
        id: "dt-env-issues",
      });

      const editorPanel = dom.el("div", { class: "dt-panel" }, [
        DT.ui.panel.head("Variables", [btnToggleValues, btnSort, btnAdd]),
        dom.el("div", { class: "dt-panel__body dt-env-body" }, [
          searchInput,
          variablesList,
          issuesList,
        ]),
      ]);

      const output = dom.el("textarea", {
        class: "dt-textarea dt-textarea--code dt-env-output",
        id: "dt-env-output",
        rows: "10",
        readonly: "readonly",
        spellcheck: "false",
        placeholder: "Cleaned .env output appears here.",
      });
      const btnCopyClean = dom.el("button", {
        type: "button",
        class: "dt-btn dt-btn--primary dt-btn--sm",
        id: "dt-env-copy-clean",
        text: "Copy cleaned",
      });
      const btnDownload = dom.el("button", {
        type: "button",
        class: "dt-btn dt-btn--secondary dt-btn--sm",
        id: "dt-env-download",
        text: "Download .env",
      });
      const btnCopyMasked = dom.el("button", {
        type: "button",
        class: "dt-btn dt-btn--secondary dt-btn--sm",
        id: "dt-env-copy-masked",
        text: "Copy masked",
      });
      const btnCopyJson = dom.el("button", {
        type: "button",
        class: "dt-btn dt-btn--secondary dt-btn--sm",
        id: "dt-env-copy-json",
        text: "Copy JSON",
      });

      const outputPanel = dom.el("div", { class: "dt-panel" }, [
        DT.ui.panel.head("Cleaned output"),
        dom.el("div", { class: "dt-panel__body dt-env-body" }, [
          output,
          dom.el("div", {
            class: "dt-help",
            text: "The preview follows the Show values setting. Copy cleaned and Download always use the real values.",
          }),
          dom.el("div", { class: "dt-env-actions" }, [
            btnCopyClean,
            btnDownload,
            btnCopyMasked,
            btnCopyJson,
          ]),
        ]),
      ]);

      workspace.appendChild(notice);
      workspace.appendChild(sourcePanel);
      workspace.appendChild(editorPanel);
      workspace.appendChild(outputPanel);
      container.appendChild(workspace);

      refs = {
        sourceInput: sourceInput,
        searchInput: searchInput,
        variablesList: variablesList,
        issuesList: issuesList,
        output: output,
        stats: stats,
        btnToggleValues: btnToggleValues,
        entries: [],
        showValues: false,
      };

      function readFile(file) {
        const done = function (text) {
          if (!refs) return;
          sourceInput.value = String(text || "");
          parseAndRender();
          DT.ui.toast.success(".env file loaded locally");
        };
        if (typeof file.text === "function") {
          file.text().then(done).catch(function () {
            DT.ui.toast.error("Could not read that file");
          });
          return;
        }
        const reader = new FileReader();
        reader.onload = function () { done(reader.result); };
        reader.onerror = function () {
          DT.ui.toast.error("Could not read that file");
        };
        reader.readAsText(file);
      }

      function issueCounts() {
        let errors = 0;
        let warnings = 0;
        refs.entries.forEach(function (entry) {
          entry.issues.forEach(function (item) {
            if (item.severity === "error") errors++;
            else warnings++;
          });
        });
        return { errors: errors, warnings: warnings };
      }

      function updateDerived() {
        refreshIssues(refs.entries);
        const variables = refs.entries.filter(function (entry) {
          return entry.type === "variable";
        }).length;
        const comments = refs.entries.filter(function (entry) {
          return entry.type === "comment";
        }).length;
        const counts = issueCounts();
        stats.textContent = variables
          ? variables + (variables === 1 ? " variable" : " variables") + " · " +
            comments + (comments === 1 ? " comment" : " comments") + " · " +
            counts.errors + (counts.errors === 1 ? " error" : " errors") + " · " +
            counts.warnings + (counts.warnings === 1 ? " warning" : " warnings")
          : "No variables loaded.";
        output.value = refs.entries.length
          ? serializeEntries(refs.entries, !refs.showValues)
          : "";
        renderIssues();
      }

      function syncSourceFromEntries() {
        refs.entries.forEach(function (entry) {
          if (entry.type === "variable") {
            entry.issues = entry.issues.filter(function (item) {
              return item.generated;
            });
          }
        });
        sourceInput.value = serializeEntries(refs.entries, false);
        updateDerived();
      }

      function renderIssues() {
        dom.clear(issuesList);
        const issues = [];
        refs.entries.forEach(function (entry) {
          entry.issues.forEach(function (item) {
            issues.push({ entry: entry, item: item });
          });
        });

        if (!refs.entries.length) return;
        if (!issues.length) {
          issuesList.appendChild(dom.el("div", {
            class: "dt-env-ok",
            text: "No validation issues found.",
          }));
          return;
        }

        issues.forEach(function (record) {
          const button = dom.el("button", {
            type: "button",
            class: "dt-env-issue dt-env-issue--" + record.item.severity,
            dataset: { line: String(record.entry.line) },
          }, [
            dom.el("span", {
              class: "dt-env-issue-line",
              text: "Line " + record.entry.line,
            }),
            dom.el("span", { text: record.item.message }),
          ]);
          issuesList.appendChild(button);
        });
      }

      function focusSourceLine(lineNumber) {
        const lines = sourceInput.value.split("\n");
        let start = 0;
        for (let i = 0; i < lineNumber - 1 && i < lines.length; i++) {
          start += lines[i].length + 1;
        }
        const end = start + (lines[lineNumber - 1] || "").length;
        sourceInput.focus();
        sourceInput.setSelectionRange(start, end);
      }

      function renderVariables() {
        dom.clear(variablesList);
        const query = searchInput.value.trim().toLowerCase();
        const variables = refs.entries.filter(function (entry) {
          if (entry.type !== "variable") return false;
          if (!query) return true;
          return entry.key.toLowerCase().includes(query) ||
            entry.value.toLowerCase().includes(query);
        });

        if (!refs.entries.some(function (entry) { return entry.type === "variable"; })) {
          variablesList.appendChild(dom.el("div", {
            class: "dt-env-empty",
            text: "Paste .env content, upload a file, load the sample, or add a variable.",
          }));
          return;
        }
        if (!variables.length) {
          variablesList.appendChild(dom.el("div", {
            class: "dt-env-empty",
            text: "No variables match your search.",
          }));
          return;
        }

        variables.forEach(function (entry) {
          const keyInput = dom.el("input", {
            type: "text",
            class: "dt-input dt-input--mono dt-env-key",
            value: entry.key,
            autocomplete: "off",
            spellcheck: "false",
            "aria-label": "Variable key on line " + entry.line,
            dataset: { id: entry.id, field: "key" },
          });
          const valueInput = dom.el("input", {
            type: refs.showValues ? "text" : "password",
            class: "dt-input dt-input--mono dt-env-value",
            value: entry.value,
            autocomplete: "off",
            spellcheck: "false",
            placeholder: "Value",
            "aria-label": "Value for " + (entry.key || "variable"),
            dataset: { id: entry.id, field: "value" },
          });
          const btnRemove = dom.el("button", {
            type: "button",
            class: "dt-btn dt-btn--ghost dt-btn--sm dt-env-remove",
            text: "Remove",
            "aria-label": "Remove " + (entry.key || "variable"),
            dataset: { id: entry.id, action: "remove" },
          });
          const row = dom.el("div", { class: "dt-env-row" }, [
            dom.el("span", {
              class: "dt-env-line",
              text: String(entry.line),
              title: "Line " + entry.line,
            }),
            keyInput,
            valueInput,
            btnRemove,
          ]);
          variablesList.appendChild(row);
        });
      }

      function parseAndRender() {
        refs.entries = parseEnv(sourceInput.value);
        renderVariables();
        updateDerived();
      }

      function findEntry(id) {
        return refs.entries.find(function (entry) {
          return entry.id === id;
        });
      }

      function copyText(text, message) {
        if (!text) {
          DT.ui.toast.info("Load or add a variable first");
          return;
        }
        DT.utils.clipboard.copy(text)
          .then(function () { DT.ui.toast.success(message); })
          .catch(function () { DT.ui.toast.error("Copy failed"); });
      }

      on(issuesList, "click", function (event) {
        const button = event.target.closest("[data-line]");
        if (button) focusSourceLine(parseInt(button.dataset.line, 10) || 1);
      });
      on(sourceInput, "input", parseAndRender);
      on(searchInput, "input", renderVariables);
      on(btnSample, "click", function () {
        sourceInput.value = SAMPLE;
        parseAndRender();
        DT.ui.toast.success("Laravel sample loaded");
      });
      on(btnClear, "click", function () {
        sourceInput.value = "";
        searchInput.value = "";
        fileDrop.clear();
        parseAndRender();
        sourceInput.focus();
      });
      on(btnToggleValues, "click", function () {
        refs.showValues = !refs.showValues;
        btnToggleValues.textContent = refs.showValues ? "Hide values" : "Show values";
        btnToggleValues.setAttribute("aria-pressed", refs.showValues ? "true" : "false");
        renderVariables();
        updateDerived();
      });
      on(btnAdd, "click", function () {
        const entry = {
          id: "new-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8),
          type: "variable",
          raw: "",
          line: refs.entries.length + 1,
          key: "NEW_VARIABLE",
          value: "",
          quote: "none",
          exportPrefix: false,
          inlineComment: "",
          issues: [],
        };
        searchInput.value = "";
        refs.entries.push(entry);
        refs.entries.forEach(function (item, index) {
          item.line = index + 1;
        });
        syncSourceFromEntries();
        renderVariables();
        const input = variablesList.querySelector(
          '[data-id="' + entry.id + '"][data-field="key"]',
        );
        if (input) {
          input.focus();
          input.select();
        }
      });
      on(btnSort, "click", function () {
        if (!refs.entries.length) {
          DT.ui.toast.info("Load or add a variable first");
          return;
        }
        refs.entries = sortEntries(refs.entries);
        syncSourceFromEntries();
        renderVariables();
        DT.ui.toast.success("Variables sorted A to Z");
      });

      on(variablesList, "input", function (event) {
        const input = event.target.closest("[data-id][data-field]");
        if (!input) return;
        const entry = findEntry(input.dataset.id);
        if (!entry) return;
        entry[input.dataset.field] = input.value;
        if (input.dataset.field === "key") {
          entry.key = input.value.trim();
        }
        syncSourceFromEntries();
      });
      on(variablesList, "change", function (event) {
        if (event.target.closest("[data-id][data-field]")) {
          renderVariables();
        }
      });
      on(variablesList, "click", function (event) {
        const button = event.target.closest('[data-action="remove"]');
        if (!button) return;
        const entry = findEntry(button.dataset.id);
        refs.entries = refs.entries.filter(function (item) {
          return item.id !== button.dataset.id;
        });
        refs.entries.forEach(function (item, index) {
          item.line = index + 1;
        });
        syncSourceFromEntries();
        renderVariables();
        DT.ui.toast.success(
          entry && entry.key ? entry.key + " removed" : "Variable removed",
        );
      });

      on(btnCopyClean, "click", function () {
        copyText(serializeEntries(refs.entries, false), "Cleaned .env copied");
      });
      on(btnCopyMasked, "click", function () {
        copyText(serializeEntries(refs.entries, true), "Masked .env copied");
      });
      on(btnCopyJson, "click", function () {
        copyText(entriesToJson(refs.entries), "JSON copied");
      });
      on(btnDownload, "click", function () {
        const text = serializeEntries(refs.entries, false);
        if (!text) {
          DT.ui.toast.info("Load or add a variable first");
          return;
        }
        DT.utils.download.text(text, ".env", "text/plain;charset=utf-8");
        DT.ui.toast.success(".env download started");
      });

      parseAndRender();
      sourceInput.focus();
    },

    unmount() {
      while (listeners.length) {
        const entry = listeners.pop();
        entry[0].removeEventListener(entry[1], entry[2]);
      }
      if (refs) {
        refs.sourceInput.value = "";
        refs.output.value = "";
        refs.entries = [];
      }
      refs = null;
    },
  };
})();
