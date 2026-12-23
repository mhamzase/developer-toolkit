/**
 * File: js/tools/fakedata.js
 * Module: Tool: Fake Data Generator
 * Purpose: Create realistic test records locally and export them
 *          as JSON, CSV, or SQL INSERT statements.
 * Notes: Email addresses always use example.com and phone numbers
 *        use the reserved fictional 555-01xx range.
 */

(function () {
  "use strict";

  const DT = (window.DT = window.DT || {});
  DT.tools = DT.tools || {};

  let refs = null;
  const listeners = [];

  function on(node, event, fn) {
    node.addEventListener(event, fn);
    listeners.push([node, event, fn]);
  }

  const FIELDS = [
    { id: "name", label: "Name" },
    { id: "email", label: "Email" },
    { id: "phone", label: "Phone" },
    { id: "company", label: "Company" },
    { id: "city", label: "City" },
    { id: "country", label: "Country" },
    { id: "date", label: "Date" },
    { id: "uuid", label: "UUID" },
  ];

  const FIRST_NAMES = [
    "Aisha", "Ali", "Amelia", "Arham", "Ava", "Bilal", "Charlotte", "Daniel",
    "Elena", "Ethan", "Fatima", "Grace", "Hamza", "Hannah", "Hassan", "Ibrahim",
    "Isabella", "James", "Khadija", "Liam", "Mahnoor", "Maryam", "Mia", "Noah",
    "Olivia", "Omar", "Priya", "Rania", "Ryan", "Sara", "Sophia", "Usman",
    "Yusuf", "Zainab", "Zara", "Zoya",
  ];

  const LAST_NAMES = [
    "Ahmed", "Ali", "Anderson", "Brown", "Chen", "Clark", "Garcia", "Hall",
    "Hassan", "Iqbal", "Johnson", "Khan", "Kim", "Lee", "Malik", "Martinez",
    "Miller", "Moore", "Patel", "Qureshi", "Rahman", "Sharma", "Sheikh", "Smith",
    "Taylor", "Thomas", "Walker", "White", "Williams", "Wilson", "Yousaf", "Zafar",
  ];

  const COMPANIES = [
    "Blue Peak Studio", "Brightpath Labs", "Cedar Works", "Cloudhaven",
    "Delta Forge", "Everline Systems", "Falcon Ridge", "Greenfield Digital",
    "Harbor Tech", "Indigo Works", "Juniper Labs", "Keystone Studio",
    "Lakeside Systems", "Maple Cloud", "Northstar Labs", "Oceanbyte",
    "Pioneer Works", "Quartz Digital", "Riverbend Tech", "Silverline Labs",
    "Summit Forge", "Terra Systems", "Urban Nest", "Vertex Studio",
    "Willow Works", "Zenith Labs",
  ];

  const PLACES = [
    { city: "Karachi", country: "Pakistan" },
    { city: "Lahore", country: "Pakistan" },
    { city: "Islamabad", country: "Pakistan" },
    { city: "Dubai", country: "United Arab Emirates" },
    { city: "London", country: "United Kingdom" },
    { city: "Manchester", country: "United Kingdom" },
    { city: "New York", country: "United States" },
    { city: "Austin", country: "United States" },
    { city: "Toronto", country: "Canada" },
    { city: "Vancouver", country: "Canada" },
    { city: "Sydney", country: "Australia" },
    { city: "Melbourne", country: "Australia" },
    { city: "Berlin", country: "Germany" },
    { city: "Amsterdam", country: "Netherlands" },
    { city: "Singapore", country: "Singapore" },
    { city: "Kuala Lumpur", country: "Malaysia" },
    { city: "Mumbai", country: "India" },
    { city: "Bengaluru", country: "India" },
    { city: "Dhaka", country: "Bangladesh" },
    { city: "Colombo", country: "Sri Lanka" },
  ];

  /** Uniform random integer in [0, max), without modulo bias. */
  function randomInt(max) {
    if (max <= 0) return 0;
    const limit = Math.floor(0xffffffff / max) * max;
    const buf = new Uint32Array(1);
    do {
      crypto.getRandomValues(buf);
    } while (buf[0] >= limit);
    return buf[0] % max;
  }

  function pick(list) {
    return list[randomInt(list.length)];
  }

  function makeUuid() {
    if (crypto.randomUUID) return crypto.randomUUID();
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, function (b) {
      return b.toString(16).padStart(2, "0");
    }).join("");
    return (
      hex.slice(0, 8) + "-" + hex.slice(8, 12) + "-" + hex.slice(12, 16) +
      "-" + hex.slice(16, 20) + "-" + hex.slice(20)
    );
  }

  function makeDate() {
    const now = new Date();
    const start = Date.UTC(now.getUTCFullYear() - 5, 0, 1);
    const spanDays = Math.max(1, Math.floor((Date.now() - start) / 86400000));
    const date = new Date(start + randomInt(spanDays + 1) * 86400000);
    return date.toISOString().slice(0, 10);
  }

  function makeRecord() {
    const first = pick(FIRST_NAMES);
    const last = pick(LAST_NAMES);
    const place = pick(PLACES);
    const emailName =
      (first + "." + last).toLowerCase().replace(/[^a-z.]/g, "") +
      String(10 + randomInt(990));

    return {
      name: first + " " + last,
      email: emailName + "@example.com",
      phone: "+1 555-01" + String(randomInt(100)).padStart(2, "0"),
      company: pick(COMPANIES),
      city: place.city,
      country: place.country,
      date: makeDate(),
      uuid: makeUuid(),
    };
  }

  function selectedFields() {
    return FIELDS.filter(function (field) {
      return refs.fieldInputs[field.id].checked;
    }).map(function (field) {
      return field.id;
    });
  }

  function projectRows(rows, fields) {
    return rows.map(function (row) {
      const out = {};
      fields.forEach(function (field) {
        out[field] = row[field];
      });
      return out;
    });
  }

  function csvCell(value) {
    const text = String(value == null ? "" : value);
    return /[",\r\n]/.test(text)
      ? '"' + text.replace(/"/g, '""') + '"'
      : text;
  }

  function toCsv(rows, fields) {
    const lines = [fields.map(csvCell).join(",")];
    rows.forEach(function (row) {
      lines.push(fields.map(function (field) {
        return csvCell(row[field]);
      }).join(","));
    });
    return lines.join("\n");
  }

  function sqlValue(value) {
    return "'" + String(value == null ? "" : value).replace(/'/g, "''") + "'";
  }

  function cleanTableName(value) {
    const name = String(value || "").trim();
    return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : "users";
  }

  function toSql(rows, fields, tableName) {
    if (!rows.length || !fields.length) return "";
    const values = rows.map(function (row) {
      return "  (" + fields.map(function (field) {
        return sqlValue(row[field]);
      }).join(", ") + ")";
    });
    return (
      "INSERT INTO " + cleanTableName(tableName) +
      " (" + fields.join(", ") + ") VALUES\n" +
      values.join(",\n") + ";"
    );
  }

  function formatRows(rows, fields, format, tableName) {
    const projected = projectRows(rows, fields);
    if (format === "csv") return toCsv(projected, fields);
    if (format === "sql") return toSql(projected, fields, tableName);
    return JSON.stringify(projected, null, 2);
  }

  DT.tools.fakedata = {
    id: "fakedata",
    name: "Fake Data Generator",
    category: "Generators",
    icon: "users",
    description: "Create realistic test records and export JSON, CSV or SQL.",
    keywords: "fake data dummy test records seed users names emails fixtures mock",

    mount(container) {
      const dom = DT.ui.dom;
      const workspace = dom.el("div", { class: "dt-workspace" });

      const notice = dom.el("div", { class: "dt-alert dt-alert--info" }, [
        dom.el("div", { style: { fontWeight: "600" }, text: "Safe test data" }),
        dom.el("div", {
          text: "Records are generated on this device. Email addresses use example.com and phone numbers use the reserved fictional 555-01xx range.",
        }),
      ]);

      const rowsSelect = dom.el(
        "select",
        { class: "dt-select dt-select--sm", id: "dt-fakedata-rows" },
        [5, 10, 25, 50, 100].map(function (count) {
          return dom.el("option", {
            value: String(count),
            text: count + " rows",
          });
        }),
      );
      rowsSelect.value = "10";

      const formatSelect = dom.el(
        "select",
        { class: "dt-select dt-select--sm", id: "dt-fakedata-format" },
        [
          dom.el("option", { value: "json", text: "JSON" }),
          dom.el("option", { value: "csv", text: "CSV" }),
          dom.el("option", { value: "sql", text: "SQL insert" }),
        ],
      );

      const tableInput = dom.el("input", {
        type: "text",
        class: "dt-input dt-input--sm dt-fakedata-table",
        id: "dt-fakedata-table",
        value: "users",
        spellcheck: "false",
        autocomplete: "off",
        "aria-label": "SQL table name",
      });

      const btnGenerate = dom.el("button", {
        type: "button",
        class: "dt-btn dt-btn--primary dt-btn--sm",
        id: "dt-fakedata-generate",
        text: "Generate",
      });

      const controls = dom.el("div", { class: "dt-fakedata-controls" }, [
        dom.el("label", { class: "dt-fakedata-control" }, [
          dom.el("span", { class: "dt-toolbar__label", text: "Rows" }),
          rowsSelect,
        ]),
        dom.el("label", { class: "dt-fakedata-control" }, [
          dom.el("span", { class: "dt-toolbar__label", text: "Format" }),
          formatSelect,
        ]),
        dom.el("label", { class: "dt-fakedata-control" }, [
          dom.el("span", { class: "dt-toolbar__label", text: "SQL table" }),
          tableInput,
        ]),
        btnGenerate,
      ]);

      const fieldInputs = {};
      const fieldGrid = dom.el("div", { class: "dt-fakedata-fields" });
      FIELDS.forEach(function (field) {
        const input = dom.el("input", {
          type: "checkbox",
          id: "dt-fakedata-field-" + field.id,
          "data-field": field.id,
        });
        input.checked = true;
        fieldInputs[field.id] = input;
        fieldGrid.appendChild(
          dom.el("label", { class: "dt-fakedata-field" }, [
            input,
            dom.el("span", { text: field.label }),
          ]),
        );
      });

      const optionsPanel = dom.el("div", { class: "dt-panel" }, [
        DT.ui.panel.head("Test records"),
        dom.el("div", { class: "dt-panel__body dt-fakedata-options" }, [
          controls,
          dom.el("div", { class: "dt-toolbar__label", text: "Fields" }),
          fieldGrid,
        ]),
      ]);
      const optionsError = DT.ui.panel.error(optionsPanel);
      optionsPanel.appendChild(optionsError.el);

      const output = dom.el("textarea", {
        class: "dt-textarea dt-textarea--code",
        id: "dt-fakedata-output",
        rows: "14",
        readonly: "readonly",
        spellcheck: "false",
        placeholder: "Generated records appear here.",
      });
      const btnCopy = dom.el("button", {
        type: "button",
        class: "dt-btn dt-btn--secondary dt-btn--sm",
        id: "dt-fakedata-copy",
        text: "Copy",
      });
      const btnDownload = DT.ui.dlButton({
        getText: function () { return output.value; },
        filename: function () {
          const ext = formatSelect.value === "sql" ? "sql" : formatSelect.value;
          return DT.utils.download.withTimestamp("fake-data", ext);
        },
        mime: "text/plain;charset=utf-8",
        label: "Download",
        emptyMsg: "Generate some records first",
      });
      btnDownload.id = "dt-fakedata-download";

      const outputPanel = dom.el("div", { class: "dt-panel dt-panel--editor" }, [
        DT.ui.panel.head("Output", [DT.ui.panel.wrapBtn(output), btnCopy, btnDownload]),
        dom.el("div", { class: "dt-panel__body" }, [output]),
      ]);
      const outputStats = DT.ui.panel.stats();
      outputPanel.appendChild(dom.el("div", { class: "dt-panel__foot" }, [outputStats]));

      workspace.appendChild(notice);
      workspace.appendChild(optionsPanel);
      workspace.appendChild(outputPanel);
      container.appendChild(workspace);

      refs = {
        rowsSelect: rowsSelect,
        formatSelect: formatSelect,
        tableInput: tableInput,
        fieldInputs: fieldInputs,
        output: output,
        outputStats: outputStats,
        error: optionsError,
        records: [],
      };

      function render() {
        const fields = selectedFields();
        if (!fields.length) {
          output.value = "";
          DT.ui.panel.paintStats(outputStats, "");
          optionsError.show("Choose at least one field", "Tick a field above to build the records.");
          return;
        }
        optionsError.clear();
        output.value = formatRows(
          refs.records,
          fields,
          formatSelect.value,
          tableInput.value,
        );
        DT.ui.panel.paintStats(outputStats, output.value);
      }

      function generate(showToast) {
        const count = parseInt(rowsSelect.value, 10) || 10;
        refs.records = [];
        for (let i = 0; i < count; i++) refs.records.push(makeRecord());
        render();
        if (showToast && selectedFields().length) {
          DT.ui.toast.success("Generated " + count + " test records");
        }
      }

      on(btnGenerate, "click", function () { generate(true); });
      on(rowsSelect, "change", function () { generate(false); });
      on(formatSelect, "change", render);
      on(tableInput, "input", function () {
        if (formatSelect.value === "sql") render();
      });
      FIELDS.forEach(function (field) {
        on(fieldInputs[field.id], "change", render);
      });
      on(btnCopy, "click", function () {
        if (!output.value) {
          DT.ui.toast.info("Nothing to copy");
          return;
        }
        DT.utils.clipboard.copy(output.value)
          .then(function () { DT.ui.toast.success("Copied"); })
          .catch(function () { DT.ui.toast.error("Copy failed"); });
      });

      generate(false);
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
