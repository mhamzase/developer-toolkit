/**
 * File: js/tools/snippets.js
 * Module: Tool: Saved Snippets
 * Purpose: Save reusable code and text locally with a title, tag,
 *          search, pinning, one-click copy, and JSON backup.
 * Notes: Storage is device-local through DT.core.storage. On the
 *        website that maps to the browser localStorage shim.
 */

(function () {
  "use strict";

  const DT = (window.DT = window.DT || {});
  DT.tools = DT.tools || {};

  const STORAGE_KEY = "dt:snippets:v1";
  const MAX_SNIPPETS = 1000;
  const MAX_TITLE = 120;
  const MAX_TAG = 40;
  const MAX_CONTENT = 100000;

  let refs = null;
  const listeners = [];

  function on(node, event, fn) {
    node.addEventListener(event, fn);
    listeners.push([node, event, fn]);
  }

  function makeId() {
    if (crypto.randomUUID) return crypto.randomUUID();
    return (
      "snippet-" + Date.now().toString(36) + "-" +
      Math.random().toString(36).slice(2, 10)
    );
  }

  function cleanText(value, max) {
    return String(value == null ? "" : value).slice(0, max);
  }

  function cleanDate(value, fallback) {
    const time = Date.parse(value);
    return Number.isFinite(time) ? new Date(time).toISOString() : fallback;
  }

  function normalizeSnippet(raw, keepId) {
    if (!raw || typeof raw !== "object") return null;
    const content = cleanText(raw.content, MAX_CONTENT);
    if (!content.trim()) return null;

    const now = new Date().toISOString();
    const firstLine = content.trim().split(/\r?\n/)[0].trim();
    const title = cleanText(raw.title, MAX_TITLE).trim() ||
      cleanText(firstLine, MAX_TITLE) ||
      "Untitled snippet";

    return {
      id: keepId && typeof raw.id === "string" && raw.id ? raw.id : makeId(),
      title: title,
      tag: cleanText(raw.tag, MAX_TAG).trim(),
      content: content,
      pinned: raw.pinned === true,
      createdAt: cleanDate(raw.createdAt, now),
      updatedAt: cleanDate(raw.updatedAt, cleanDate(raw.createdAt, now)),
    };
  }

  function normalizeList(raw) {
    const list = Array.isArray(raw)
      ? raw
      : raw && Array.isArray(raw.snippets)
        ? raw.snippets
        : [];
    const seen = {};
    const out = [];

    list.slice(0, MAX_SNIPPETS).forEach(function (item) {
      const snippet = normalizeSnippet(item, true);
      if (!snippet || seen[snippet.id]) return;
      seen[snippet.id] = true;
      out.push(snippet);
    });
    return out;
  }

  function sortSnippets(list) {
    return list.slice().sort(function (a, b) {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
    });
  }

  function formatDate(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleDateString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  }

  DT.tools.snippets = {
    id: "snippets",
    name: "Saved Snippets",
    category: "Text",
    icon: "bookmark",
    description: "Save code and text snippets locally, then copy them in one click.",
    keywords: "snippets saved code text notes clipboard library pin tag backup",

    mount(container) {
      const dom = DT.ui.dom;
      const workspace = dom.el("div", { class: "dt-workspace" });

      const notice = dom.el("div", { class: "dt-alert dt-alert--info" }, [
        dom.el("div", { style: { fontWeight: "600" }, text: "Stored only on this device" }),
        dom.el("div", {
          text: "Snippets stay in local browser storage. Export a JSON backup when you want a copy you can keep or move.",
        }),
      ]);

      const titleInput = dom.el("input", {
        type: "text",
        class: "dt-input",
        id: "dt-snippets-title",
        maxlength: String(MAX_TITLE),
        autocomplete: "off",
        placeholder: "Snippet title",
      });
      const tagInput = dom.el("input", {
        type: "text",
        class: "dt-input",
        id: "dt-snippets-tag",
        maxlength: String(MAX_TAG),
        autocomplete: "off",
        placeholder: "Tag, for example Laravel",
      });
      const contentInput = dom.el("textarea", {
        class: "dt-textarea dt-textarea--code",
        id: "dt-snippets-content",
        rows: "7",
        spellcheck: "false",
        placeholder: "Paste the code or text you want to reuse.",
      });
      const editorTitle = dom.el("div", {
        class: "dt-panel__title",
        id: "dt-snippets-editor-title",
        text: "New snippet",
      });
      const btnSave = dom.el("button", {
        type: "button",
        class: "dt-btn dt-btn--primary dt-btn--sm",
        id: "dt-snippets-save",
        text: "Save snippet",
      });
      const btnCancel = dom.el("button", {
        type: "button",
        class: "dt-btn dt-btn--ghost dt-btn--sm",
        id: "dt-snippets-cancel",
        text: "Cancel edit",
      });
      btnCancel.style.display = "none";

      const editorPanel = dom.el("div", { class: "dt-panel" }, [
        dom.el("div", { class: "dt-panel__head" }, [editorTitle]),
        dom.el("div", { class: "dt-panel__body dt-snippets-editor" }, [
          dom.el("div", { class: "dt-snippets-meta" }, [
            dom.el("label", { class: "dt-field" }, [
              dom.el("span", { class: "dt-label", text: "Title" }),
              titleInput,
            ]),
            dom.el("label", { class: "dt-field" }, [
              dom.el("span", { class: "dt-label", text: "Tag" }),
              tagInput,
            ]),
          ]),
          dom.el("label", { class: "dt-field" }, [
            dom.el("span", { class: "dt-label", text: "Snippet" }),
            contentInput,
          ]),
          dom.el("div", { class: "dt-snippets-editor-actions" }, [btnSave, btnCancel]),
        ]),
      ]);
      const editorError = DT.ui.panel.error(editorPanel);
      editorPanel.appendChild(editorError.el);

      const searchInput = dom.el("input", {
        type: "search",
        class: "dt-input",
        id: "dt-snippets-search",
        autocomplete: "off",
        placeholder: "Search title, tag or content",
        "aria-label": "Search saved snippets",
      });
      const btnExport = dom.el("button", {
        type: "button",
        class: "dt-btn dt-btn--secondary dt-btn--sm",
        id: "dt-snippets-export",
        text: "Export JSON",
      });
      const btnImport = dom.el("button", {
        type: "button",
        class: "dt-btn dt-btn--secondary dt-btn--sm",
        id: "dt-snippets-import",
        text: "Import JSON",
      });
      const importInput = dom.el("input", {
        type: "file",
        class: "dt-visually-hidden",
        id: "dt-snippets-import-file",
        accept: ".json,application/json",
        tabindex: "-1",
        "aria-hidden": "true",
      });

      const list = dom.el("div", {
        class: "dt-snippets-list",
        id: "dt-snippets-list",
      });
      const libraryStats = dom.el("div", {
        class: "dt-panel__stats",
        id: "dt-snippets-stats",
        text: "Loading snippets",
      });
      const libraryPanel = dom.el("div", { class: "dt-panel" }, [
        DT.ui.panel.head("Saved snippets", [btnExport, btnImport]),
        dom.el("div", { class: "dt-panel__body dt-snippets-library" }, [
          searchInput,
          list,
          importInput,
        ]),
        dom.el("div", { class: "dt-panel__foot" }, [libraryStats]),
      ]);

      btnSave.disabled = true;
      btnExport.disabled = true;
      btnImport.disabled = true;

      workspace.appendChild(notice);
      workspace.appendChild(editorPanel);
      workspace.appendChild(libraryPanel);
      container.appendChild(workspace);

      refs = {
        titleInput: titleInput,
        tagInput: tagInput,
        contentInput: contentInput,
        editorTitle: editorTitle,
        btnSave: btnSave,
        btnCancel: btnCancel,
        editorError: editorError,
        searchInput: searchInput,
        list: list,
        libraryStats: libraryStats,
        snippets: [],
        editingId: null,
        loaded: false,
      };

      function persist() {
        return DT.core.storage.set(STORAGE_KEY, refs.snippets);
      }

      function resetEditor() {
        refs.editingId = null;
        titleInput.value = "";
        tagInput.value = "";
        contentInput.value = "";
        editorTitle.textContent = "New snippet";
        btnSave.textContent = "Save snippet";
        btnCancel.style.display = "none";
        editorError.clear();
      }

      function visibleSnippets() {
        const query = searchInput.value.trim().toLowerCase();
        const sorted = sortSnippets(refs.snippets);
        if (!query) return sorted;
        return sorted.filter(function (snippet) {
          return (
            snippet.title.toLowerCase().includes(query) ||
            snippet.tag.toLowerCase().includes(query) ||
            snippet.content.toLowerCase().includes(query)
          );
        });
      }

      function actionButton(action, label, snippet, className) {
        return dom.el("button", {
          type: "button",
          class: className || "dt-btn dt-btn--secondary dt-btn--sm",
          text: label,
          dataset: { action: action, id: snippet.id },
          "aria-label": label + " " + snippet.title,
        });
      }

      function render() {
        dom.clear(list);
        const visible = visibleSnippets();
        const pinnedCount = refs.snippets.filter(function (s) { return s.pinned; }).length;
        libraryStats.textContent = refs.loaded
          ? refs.snippets.length + (refs.snippets.length === 1 ? " snippet" : " snippets") +
            " · " + pinnedCount + " pinned"
          : "Loading snippets";

        if (!refs.loaded) {
          list.appendChild(dom.el("div", {
            class: "dt-snippets-empty",
            text: "Loading your saved snippets.",
          }));
          return;
        }

        if (!visible.length) {
          list.appendChild(dom.el("div", { class: "dt-snippets-empty" }, [
            dom.el("div", {
              class: "dt-snippets-empty-title",
              text: refs.snippets.length ? "No matching snippets" : "No snippets yet",
            }),
            dom.el("div", {
              text: refs.snippets.length
                ? "Try a different search."
                : "Save your first reusable command, query, or text block above.",
            }),
          ]));
          return;
        }

        visible.forEach(function (snippet) {
          const meta = [];
          if (snippet.pinned) {
            meta.push(dom.el("span", {
              class: "dt-badge dt-badge--accent",
              text: "Pinned",
            }));
          }
          if (snippet.tag) {
            meta.push(dom.el("span", {
              class: "dt-badge",
              text: snippet.tag,
            }));
          }
          meta.push(dom.el("span", {
            class: "dt-snippets-date",
            text: "Updated " + formatDate(snippet.updatedAt),
          }));

          const card = dom.el("article", {
            class: "dt-snippet-card",
            dataset: { id: snippet.id },
          }, [
            dom.el("div", { class: "dt-snippet-card-head" }, [
              dom.el("h3", { class: "dt-snippet-title", text: snippet.title }),
              dom.el("div", { class: "dt-snippet-meta" }, meta),
            ]),
            dom.el("pre", { class: "dt-snippet-preview", text: snippet.content }),
            dom.el("div", { class: "dt-snippet-actions" }, [
              actionButton("copy", "Copy", snippet, "dt-btn dt-btn--primary dt-btn--sm"),
              actionButton("pin", snippet.pinned ? "Unpin" : "Pin", snippet),
              actionButton("edit", "Edit", snippet),
              actionButton("delete", "Delete", snippet, "dt-btn dt-btn--danger dt-btn--sm"),
            ]),
          ]);
          list.appendChild(card);
        });
      }

      function findSnippet(id) {
        return refs.snippets.find(function (snippet) {
          return snippet.id === id;
        });
      }

      function saveSnippet() {
        const title = titleInput.value.trim();
        const content = contentInput.value;
        if (!title) {
          editorError.show("Add a title", "A short title makes the snippet easy to find later.");
          titleInput.focus();
          return;
        }
        if (!content.trim()) {
          editorError.show("Add the snippet", "Paste the code or text before saving.");
          contentInput.focus();
          return;
        }
        if (content.length > MAX_CONTENT) {
          editorError.show("Snippet is too large", "Keep each snippet under 100,000 characters.");
          return;
        }
        editorError.clear();

        const now = new Date().toISOString();
        if (refs.editingId) {
          const existing = findSnippet(refs.editingId);
          if (!existing) {
            resetEditor();
            DT.ui.toast.error("That snippet no longer exists");
            return;
          }
          existing.title = cleanText(title, MAX_TITLE);
          existing.tag = cleanText(tagInput.value, MAX_TAG).trim();
          existing.content = content;
          existing.updatedAt = now;
          DT.ui.toast.success("Snippet updated");
        } else {
          if (refs.snippets.length >= MAX_SNIPPETS) {
            editorError.show("Snippet limit reached", "Export a backup and delete older snippets before adding more.");
            return;
          }
          refs.snippets.unshift({
            id: makeId(),
            title: cleanText(title, MAX_TITLE),
            tag: cleanText(tagInput.value, MAX_TAG).trim(),
            content: content,
            pinned: false,
            createdAt: now,
            updatedAt: now,
          });
          DT.ui.toast.success("Snippet saved");
        }

        persist();
        resetEditor();
        render();
        titleInput.focus();
      }

      function startEdit(snippet) {
        refs.editingId = snippet.id;
        titleInput.value = snippet.title;
        tagInput.value = snippet.tag;
        contentInput.value = snippet.content;
        editorTitle.textContent = "Edit snippet";
        btnSave.textContent = "Update snippet";
        btnCancel.style.display = "";
        editorError.clear();
        editorPanel.scrollIntoView({ behavior: "smooth", block: "start" });
        titleInput.focus();
      }

      function deleteSnippet(snippet) {
        const ask = DT.ui.confirm && typeof DT.ui.confirm.open === "function"
          ? DT.ui.confirm.open({
              title: "Delete this snippet?",
              message: '"' + snippet.title + '" will be removed from this device. This cannot be undone.',
              confirmText: "Delete",
              cancelText: "Cancel",
              danger: true,
            })
          : Promise.resolve(false);

        ask.then(function (ok) {
          if (!ok || !refs) return;
          refs.snippets = refs.snippets.filter(function (item) {
            return item.id !== snippet.id;
          });
          if (refs.editingId === snippet.id) resetEditor();
          persist();
          render();
          DT.ui.toast.success("Snippet deleted");
        });
      }

      function exportSnippets() {
        if (!refs.snippets.length) {
          DT.ui.toast.info("No snippets to export");
          return;
        }
        const backup = {
          version: 1,
          exportedAt: new Date().toISOString(),
          snippets: sortSnippets(refs.snippets),
        };
        const ok = DT.utils.download.text(
          JSON.stringify(backup, null, 2),
          DT.utils.download.withTimestamp("saved-snippets", "json"),
          "application/json;charset=utf-8",
        );
        DT.ui.toast[ok ? "success" : "error"](ok ? "Backup exported" : "Export failed");
      }

      function importText(text) {
        let parsed;
        try {
          parsed = JSON.parse(text);
        } catch (e) {
          DT.ui.toast.error("That file is not valid JSON");
          return;
        }

        const incoming = normalizeList(parsed);
        if (!incoming.length) {
          DT.ui.toast.error("No valid snippets found in that backup");
          return;
        }

        const existingIds = {};
        refs.snippets.forEach(function (snippet) {
          existingIds[snippet.id] = true;
        });
        let imported = 0;
        incoming.forEach(function (snippet) {
          if (refs.snippets.length >= MAX_SNIPPETS) return;
          if (existingIds[snippet.id]) snippet.id = makeId();
          existingIds[snippet.id] = true;
          refs.snippets.push(snippet);
          imported++;
        });

        if (!imported) {
          DT.ui.toast.error("Snippet limit reached");
          return;
        }
        persist();
        render();
        DT.ui.toast.success(
          "Imported " + imported + (imported === 1 ? " snippet" : " snippets"),
        );
      }

      on(btnSave, "click", saveSnippet);
      on(btnCancel, "click", function () {
        resetEditor();
        titleInput.focus();
      });
      on(searchInput, "input", render);
      on(btnExport, "click", exportSnippets);
      on(btnImport, "click", function () { importInput.click(); });
      on(importInput, "change", function () {
        const file = importInput.files && importInput.files[0];
        importInput.value = "";
        if (!file) return;
        if (file.size > 5 * 1024 * 1024) {
          DT.ui.toast.error("Backup file is too large");
          return;
        }
        const read = typeof file.text === "function"
          ? file.text()
          : new Promise(function (resolve, reject) {
              const reader = new FileReader();
              reader.onload = function () { resolve(String(reader.result || "")); };
              reader.onerror = reject;
              reader.readAsText(file);
            });
        read.then(importText).catch(function () {
          DT.ui.toast.error("Could not read that backup file");
        });
      });

      on(list, "click", function (event) {
        const button = event.target.closest("button[data-action]");
        if (!button) return;
        const snippet = findSnippet(button.dataset.id);
        if (!snippet) return;

        if (button.dataset.action === "copy") {
          DT.utils.clipboard.copy(snippet.content)
            .then(function () { DT.ui.toast.success("Copied"); })
            .catch(function () { DT.ui.toast.error("Copy failed"); });
        } else if (button.dataset.action === "pin") {
          snippet.pinned = !snippet.pinned;
          persist();
          render();
          DT.ui.toast.success(snippet.pinned ? "Snippet pinned" : "Snippet unpinned");
        } else if (button.dataset.action === "edit") {
          startEdit(snippet);
        } else if (button.dataset.action === "delete") {
          deleteSnippet(snippet);
        }
      });

      render();
      DT.core.storage.get(STORAGE_KEY, []).then(function (saved) {
        if (!refs) return;
        refs.snippets = normalizeList(saved);
        refs.loaded = true;
        btnSave.disabled = false;
        btnExport.disabled = false;
        btnImport.disabled = false;
        render();
      });
    },

    unmount() {
      while (listeners.length) {
        const entry = listeners.pop();
        entry[0].removeEventListener(entry[1], entry[2]);
      }
      refs = null;
    },
  };
})();
