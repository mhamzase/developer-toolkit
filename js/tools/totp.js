/**
 * File: js/tools/totp.js
 * Module: Tool: TOTP Generator
 * Purpose: Generate and verify time-based one-time passwords
 *          locally. Secrets are never persisted or sent anywhere.
 * Notes: Implements RFC 4226 HOTP and RFC 6238 TOTP with
 *        Web Crypto HMAC. Authenticator setup QR codes reuse
 *        the local QR encoder from the QR tool.
 */

(function () {
  "use strict";

  const DT = (window.DT = window.DT || {});
  DT.tools = DT.tools || {};

  const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const listeners = [];
  let refs = null;
  let timer = null;
  let uriTimer = null;
  let updateToken = 0;

  function on(el, event, handler) {
    el.addEventListener(event, handler);
    listeners.push([el, event, handler]);
  }

  function normalizeSecret(value) {
    return String(value || "")
      .trim()
      .toUpperCase()
      .replace(/[\s-]+/g, "")
      .replace(/=+$/g, "");
  }

  function groupSecret(secret) {
    return normalizeSecret(secret).replace(/(.{4})/g, "$1 ").trim();
  }

  function decodeBase32(value) {
    const secret = normalizeSecret(value);
    if (!secret || !/^[A-Z2-7]+$/.test(secret)) return null;

    const remainder = secret.length % 8;
    if (remainder === 1 || remainder === 3 || remainder === 6) return null;

    const bytes = [];
    let buffer = 0;
    let bits = 0;

    for (let i = 0; i < secret.length; i++) {
      const index = BASE32_ALPHABET.indexOf(secret[i]);
      buffer = (buffer << 5) | index;
      bits += 5;
      if (bits >= 8) {
        bits -= 8;
        bytes.push((buffer >>> bits) & 0xff);
        buffer &= bits ? (1 << bits) - 1 : 0;
      }
    }

    return bytes.length ? new Uint8Array(bytes) : null;
  }

  function encodeBase32(bytes) {
    let output = "";
    let buffer = 0;
    let bits = 0;

    bytes.forEach(function (byte) {
      buffer = (buffer << 8) | byte;
      bits += 8;
      while (bits >= 5) {
        bits -= 5;
        output += BASE32_ALPHABET[(buffer >>> bits) & 31];
        buffer &= bits ? (1 << bits) - 1 : 0;
      }
    });

    if (bits > 0) {
      output += BASE32_ALPHABET[(buffer << (5 - bits)) & 31];
    }
    return output;
  }

  function counterBytes(counter) {
    const bytes = new Uint8Array(8);
    let value = BigInt(counter);
    for (let i = 7; i >= 0; i--) {
      bytes[i] = Number(value & 255n);
      value >>= 8n;
    }
    return bytes;
  }

  async function hotp(secretBytes, counter, digits, algorithm) {
    const hashName = algorithm === "SHA1"
      ? "SHA-1"
      : algorithm === "SHA256"
        ? "SHA-256"
        : "SHA-512";
    const key = await crypto.subtle.importKey(
      "raw",
      secretBytes,
      { name: "HMAC", hash: hashName },
      false,
      ["sign"],
    );
    const signature = new Uint8Array(
      await crypto.subtle.sign("HMAC", key, counterBytes(counter)),
    );
    const offset = signature[signature.length - 1] & 0x0f;
    const binary =
      ((signature[offset] & 0x7f) << 24) |
      ((signature[offset + 1] & 0xff) << 16) |
      ((signature[offset + 2] & 0xff) << 8) |
      (signature[offset + 3] & 0xff);
    const modulus = 10 ** digits;
    return String(binary % modulus).padStart(digits, "0");
  }

  async function codeAtTime(secret, timestampMs, digits, period, algorithm) {
    const secretBytes = decodeBase32(secret);
    if (!secretBytes) throw new Error("invalid-secret");
    const counter = Math.floor(timestampMs / 1000 / period);
    return hotp(secretBytes, counter, digits, algorithm);
  }

  function parseOtpAuthUri(value) {
    let url;
    try {
      url = new URL(String(value || "").trim());
    } catch (e) {
      return null;
    }
    if (url.protocol !== "otpauth:" || url.hostname !== "totp") return null;

    const secret = normalizeSecret(url.searchParams.get("secret") || "");
    if (!decodeBase32(secret)) return null;

    const label = decodeURIComponent(url.pathname.replace(/^\//, ""));
    let issuer = url.searchParams.get("issuer") || "";
    let account = label;
    const separator = label.indexOf(":");
    if (separator >= 0) {
      if (!issuer) issuer = label.slice(0, separator);
      account = label.slice(separator + 1);
    }

    const digits = parseInt(url.searchParams.get("digits") || "6", 10);
    const period = parseInt(url.searchParams.get("period") || "30", 10);
    const algorithm = (url.searchParams.get("algorithm") || "SHA1").toUpperCase();

    if (![6, 8].includes(digits)) return null;
    if (![30, 60].includes(period)) return null;
    if (!["SHA1", "SHA256", "SHA512"].includes(algorithm)) return null;

    return {
      secret: secret,
      issuer: issuer,
      account: account,
      digits: digits,
      period: period,
      algorithm: algorithm,
    };
  }

  function buildOtpAuthUri(settings, options) {
    const opts = options || {};
    const label = settings.issuer && settings.account
      ? settings.issuer + ":" + settings.account
      : settings.account || settings.issuer || "Account";
    const params = [
      "secret=" + encodeURIComponent(settings.secret),
    ];
    if (settings.issuer && !opts.omitIssuerParam) {
      params.push("issuer=" + encodeURIComponent(settings.issuer));
    }
    /* Defaults are omitted, as authenticator apps assume SHA1,
       6 digits and 30 seconds. This also keeps setup QR codes
       within the local QR encoder capacity in common cases. */
    if (settings.algorithm !== "SHA1") {
      params.push("algorithm=" + encodeURIComponent(settings.algorithm));
    }
    if (settings.digits !== 6) {
      params.push("digits=" + encodeURIComponent(String(settings.digits)));
    }
    if (settings.period !== 30) {
      params.push("period=" + encodeURIComponent(String(settings.period)));
    }
    return "otpauth://totp/" + encodeURIComponent(label) + "?" + params.join("&");
  }

  function formatCode(code) {
    if (!code) return "------";
    const half = Math.ceil(code.length / 2);
    return code.slice(0, half) + " " + code.slice(half);
  }

  DT.tools.totp = {
    id: "totp",
    name: "TOTP Generator",
    category: "Security",
    icon: "timer",
    description: "Generate and verify 2FA codes and authenticator setup QR codes locally.",
    keywords: "totp 2fa two factor authenticator otp otpauth secret code verify google authenticator",
    sensitive: true,

    /* Exposed for smoke tests and known-answer verification. */
    _internals: {
      normalizeSecret: normalizeSecret,
      decodeBase32: decodeBase32,
      encodeBase32: encodeBase32,
      codeAtTime: codeAtTime,
      parseOtpAuthUri: parseOtpAuthUri,
      buildOtpAuthUri: buildOtpAuthUri,
    },

    mount(container) {
      const dom = DT.ui.dom;
      const workspace = dom.el("div", { class: "dt-workspace" });

      const notice = dom.el("div", { class: "dt-alert dt-alert--info" }, [
        dom.el("div", { style: { fontWeight: "600" }, text: "Private by design" }),
        dom.el("div", {
          text: "Codes are generated on this device. The secret is never saved, persisted or sent anywhere. Clear it when you finish testing.",
        }),
      ]);

      const secretInput = dom.el("input", {
        type: "password",
        class: "dt-input dt-input--mono",
        id: "dt-totp-secret",
        autocomplete: "off",
        spellcheck: "false",
        placeholder: "Base32 secret or otpauth:// URI",
      });
      const btnShowSecret = dom.el("button", {
        type: "button",
        class: "dt-btn dt-btn--ghost dt-btn--sm",
        text: "Show",
        "aria-label": "Show TOTP secret",
        "aria-pressed": "false",
      });
      const btnGenerateSecret = dom.el("button", {
        type: "button",
        class: "dt-btn dt-btn--secondary dt-btn--sm",
        id: "dt-totp-generate-secret",
        text: "Generate secret",
      });
      const btnClearSecret = dom.el("button", {
        type: "button",
        class: "dt-btn dt-btn--ghost dt-btn--sm",
        id: "dt-totp-clear",
        text: "Clear",
      });

      const issuerInput = dom.el("input", {
        type: "text",
        class: "dt-input",
        id: "dt-totp-issuer",
        autocomplete: "off",
        placeholder: "Example: Zase",
      });
      const accountInput = dom.el("input", {
        type: "text",
        class: "dt-input",
        id: "dt-totp-account",
        autocomplete: "off",
        placeholder: "Example: user@example.com",
      });

      function select(id, options, value) {
        const el = dom.el(
          "select",
          { class: "dt-select dt-select--sm", id: id },
          options.map(function (option) {
            return dom.el("option", {
              value: String(option.value),
              text: option.label,
            });
          }),
        );
        el.value = String(value);
        return el;
      }

      const digitsSelect = select(
        "dt-totp-digits",
        [
          { value: 6, label: "6 digits" },
          { value: 8, label: "8 digits" },
        ],
        6,
      );
      const periodSelect = select(
        "dt-totp-period",
        [
          { value: 30, label: "30 seconds" },
          { value: 60, label: "60 seconds" },
        ],
        30,
      );
      const algorithmSelect = select(
        "dt-totp-algorithm",
        [
          { value: "SHA1", label: "SHA1" },
          { value: "SHA256", label: "SHA256" },
          { value: "SHA512", label: "SHA512" },
        ],
        "SHA1",
      );

      const setupPanel = dom.el("div", { class: "dt-panel" }, [
        DT.ui.panel.head("Secret and settings"),
        dom.el("div", { class: "dt-panel__body dt-totp-body" }, [
          dom.el("label", { class: "dt-field" }, [
            dom.el("span", { class: "dt-label", text: "Secret or otpauth URI" }),
            dom.el("div", { class: "dt-totp-secret-row" }, [
              secretInput,
              btnShowSecret,
            ]),
          ]),
          dom.el("div", { class: "dt-totp-actions" }, [
            btnGenerateSecret,
            btnClearSecret,
          ]),
          dom.el("div", { class: "dt-totp-meta" }, [
            dom.el("label", { class: "dt-field" }, [
              dom.el("span", { class: "dt-label", text: "Issuer" }),
              issuerInput,
            ]),
            dom.el("label", { class: "dt-field" }, [
              dom.el("span", { class: "dt-label", text: "Account" }),
              accountInput,
            ]),
          ]),
          dom.el("div", { class: "dt-totp-controls" }, [
            dom.el("label", { class: "dt-totp-control" }, [
              dom.el("span", { class: "dt-toolbar__label", text: "Digits" }),
              digitsSelect,
            ]),
            dom.el("label", { class: "dt-totp-control" }, [
              dom.el("span", { class: "dt-toolbar__label", text: "Period" }),
              periodSelect,
            ]),
            dom.el("label", { class: "dt-totp-control" }, [
              dom.el("span", { class: "dt-toolbar__label", text: "Algorithm" }),
              algorithmSelect,
            ]),
          ]),
        ]),
      ]);
      const setupError = DT.ui.panel.error(setupPanel);
      setupPanel.appendChild(setupError.el);

      const codeOutput = dom.el("div", {
        class: "dt-totp-code",
        id: "dt-totp-code",
        role: "status",
        "aria-label": "Current TOTP code",
        text: "------",
      });
      const remainingOutput = dom.el("div", {
        class: "dt-totp-remaining",
        id: "dt-totp-remaining",
        text: "Enter or generate a secret to see the current code.",
      });
      const progressFill = dom.el("div", { class: "dt-totp-progress-fill" });
      const progress = dom.el(
        "div",
        {
          class: "dt-totp-progress",
          role: "progressbar",
          "aria-label": "Time remaining for current code",
          "aria-valuemin": "0",
          "aria-valuemax": "100",
          "aria-valuenow": "0",
        },
        [progressFill],
      );
      const nextCodeOutput = dom.el("div", {
        class: "dt-totp-next",
        id: "dt-totp-next",
        text: "",
      });
      const btnCopyCode = dom.el("button", {
        type: "button",
        class: "dt-btn dt-btn--primary dt-btn--sm",
        id: "dt-totp-copy-code",
        text: "Copy code",
      });

      const codePanel = dom.el("div", { class: "dt-panel" }, [
        DT.ui.panel.head("Current code", [btnCopyCode]),
        dom.el("div", { class: "dt-panel__body dt-totp-body dt-totp-code-body" }, [
          codeOutput,
          remainingOutput,
          progress,
          nextCodeOutput,
        ]),
      ]);

      const qrPreview = dom.el("div", {
        class: "dt-totp-qr",
        id: "dt-totp-qr",
      });
      const uriOutput = dom.el("textarea", {
        class: "dt-textarea dt-textarea--code",
        id: "dt-totp-uri",
        rows: "3",
        readonly: "readonly",
        spellcheck: "false",
        placeholder: "The otpauth URI appears here.",
      });
      const btnCopyUri = dom.el("button", {
        type: "button",
        class: "dt-btn dt-btn--secondary dt-btn--sm",
        id: "dt-totp-copy-uri",
        text: "Copy URI",
      });
      const qrPanel = dom.el("div", { class: "dt-panel" }, [
        DT.ui.panel.head("Authenticator setup", [btnCopyUri]),
        dom.el("div", { class: "dt-panel__body dt-totp-body" }, [
          qrPreview,
          dom.el("label", { class: "dt-field" }, [
            dom.el("span", { class: "dt-label", text: "otpauth URI" }),
            uriOutput,
          ]),
          dom.el("div", {
            class: "dt-help",
            text: "Scan the QR code with an authenticator app, or copy the URI into your test setup.",
          }),
        ]),
      ]);

      const verifyInput = dom.el("input", {
        type: "text",
        class: "dt-input dt-input--mono",
        id: "dt-totp-verify-code",
        inputmode: "numeric",
        autocomplete: "one-time-code",
        spellcheck: "false",
        placeholder: "Code to verify",
      });
      const btnVerify = dom.el("button", {
        type: "button",
        class: "dt-btn dt-btn--primary dt-btn--sm",
        id: "dt-totp-verify",
        text: "Verify code",
      });
      const verifyResult = dom.el("div", {
        class: "dt-totp-result",
        id: "dt-totp-verify-result",
        role: "status",
      });
      const verifyPanel = dom.el("div", { class: "dt-panel" }, [
        DT.ui.panel.head("Verify"),
        dom.el("div", { class: "dt-panel__body dt-totp-body" }, [
          dom.el("div", { class: "dt-totp-verify-row" }, [
            verifyInput,
            btnVerify,
          ]),
          verifyResult,
        ]),
      ]);
      const verifyError = DT.ui.panel.error(verifyPanel);
      verifyPanel.appendChild(verifyError.el);

      workspace.appendChild(notice);
      workspace.appendChild(setupPanel);
      workspace.appendChild(codePanel);
      workspace.appendChild(qrPanel);
      workspace.appendChild(verifyPanel);
      container.appendChild(workspace);

      refs = {
        secretInput: secretInput,
        issuerInput: issuerInput,
        accountInput: accountInput,
        digitsSelect: digitsSelect,
        periodSelect: periodSelect,
        algorithmSelect: algorithmSelect,
        codeOutput: codeOutput,
        remainingOutput: remainingOutput,
        progress: progress,
        progressFill: progressFill,
        nextCodeOutput: nextCodeOutput,
        qrPreview: qrPreview,
        uriOutput: uriOutput,
        verifyInput: verifyInput,
        verifyResult: verifyResult,
        currentCode: "",
        cacheKey: "",
      };

      function settings() {
        return {
          secret: normalizeSecret(secretInput.value),
          issuer: issuerInput.value.trim(),
          account: accountInput.value.trim(),
          digits: parseInt(digitsSelect.value, 10) || 6,
          period: parseInt(periodSelect.value, 10) || 30,
          algorithm: algorithmSelect.value || "SHA1",
        };
      }

      function clearOutputs(message) {
        refs.currentCode = "";
        refs.cacheKey = "";
        codeOutput.textContent = formatCode("");
        remainingOutput.textContent = message;
        progressFill.style.width = "0%";
        progress.setAttribute("aria-valuenow", "0");
        nextCodeOutput.textContent = "";
        uriOutput.value = "";
        dom.clear(qrPreview);
        qrPreview.appendChild(dom.el("div", {
          class: "dt-totp-qr-empty",
          text: "QR code appears after a valid secret is entered.",
        }));
      }

      function renderQr(uri, currentSettings) {
        dom.clear(qrPreview);
        if (!DT.utils.qr || typeof DT.utils.qr.encode !== "function") {
          qrPreview.appendChild(dom.el("div", {
            class: "dt-totp-qr-empty",
            text: "QR preview is not available in this browser.",
          }));
          return;
        }
        let result = DT.utils.qr.encode(uri);
        if (!result && currentSettings && currentSettings.issuer) {
          /* The label already carries the issuer, so the QR copy
             can omit the duplicate issuer parameter when space is
             tight. The copied URI above remains the full form. */
          result = DT.utils.qr.encode(
            buildOtpAuthUri(currentSettings, { omitIssuerParam: true }),
          );
        }
        if (!result) {
          qrPreview.appendChild(dom.el("div", {
            class: "dt-totp-qr-empty",
            text: "This setup URI is too long for the local QR generator. Copy the URI instead.",
          }));
          return;
        }
        const holder = dom.el("div", { class: "dt-totp-qr-holder" });
        holder.innerHTML = DT.utils.qr.toSvg(result.grid, result.size, 220);
        qrPreview.appendChild(holder);
      }

      async function refresh(force) {
        if (!refs) return;
        const current = settings();
        const secretBytes = decodeBase32(current.secret);

        if (!current.secret) {
          setupError.clear();
          clearOutputs("Enter or generate a secret to see the current code.");
          return;
        }
        if (!secretBytes) {
          setupError.show(
            "That secret is not valid Base32",
            "Use letters A to Z and digits 2 to 7. Spaces and hyphens are ignored.",
          );
          clearOutputs("Fix the secret to see the current code.");
          return;
        }
        setupError.clear();

        const now = Date.now();
        const counter = Math.floor(now / 1000 / current.period);
        const elapsed = (now / 1000) % current.period;
        const remaining = Math.max(0, current.period - elapsed);
        const remainingWhole = Math.ceil(remaining);
        const percent = Math.round((remaining / current.period) * 100);
        remainingOutput.textContent =
          remainingWhole + (remainingWhole === 1 ? " second" : " seconds") +
          " remaining in this window.";
        progressFill.style.width = percent + "%";
        progress.setAttribute("aria-valuenow", String(percent));

        const cacheKey = [
          current.secret,
          current.digits,
          current.period,
          current.algorithm,
          counter,
        ].join("|");
        if (!force && cacheKey === refs.cacheKey) return;
        refs.cacheKey = cacheKey;

        const token = ++updateToken;
        try {
          const codes = await Promise.all([
            hotp(secretBytes, counter, current.digits, current.algorithm),
            hotp(secretBytes, counter + 1, current.digits, current.algorithm),
          ]);
          if (!refs || token !== updateToken) return;
          refs.currentCode = codes[0];
          codeOutput.textContent = formatCode(codes[0]);
          nextCodeOutput.textContent = "Next code: " + formatCode(codes[1]);

          const uri = buildOtpAuthUri(current);
          uriOutput.value = uri;
          renderQr(uri, current);
        } catch (e) {
          if (refs && token === updateToken) {
            setupError.show(
              "Code generation failed",
              "Web Crypto HMAC is not available in this browser context.",
            );
            clearOutputs("The current code could not be generated.");
          }
        }
      }

      function applyOtpAuthUri(value) {
        const parsed = parseOtpAuthUri(value);
        if (!parsed) {
          setupError.show(
            "That otpauth URI could not be read",
            "Check the secret, digits, period and algorithm in the URI.",
          );
          return false;
        }
        secretInput.value = groupSecret(parsed.secret);
        issuerInput.value = parsed.issuer;
        accountInput.value = parsed.account;
        digitsSelect.value = String(parsed.digits);
        periodSelect.value = String(parsed.period);
        algorithmSelect.value = parsed.algorithm;
        setupError.clear();
        refresh(true);
        DT.ui.toast.success("Authenticator setup loaded");
        return true;
      }

      function handleSecretInput() {
        const value = secretInput.value.trim();
        if (uriTimer) {
          window.clearTimeout(uriTimer);
          uriTimer = null;
        }
        if (/^otpauth:\/\//i.test(value)) {
          /* Wait briefly so a URI typed character by character is
             not parsed halfway through and replaced under the
             user's cursor. Paste is handled immediately below. */
          uriTimer = window.setTimeout(function () {
            uriTimer = null;
            if (refs && secretInput.value.trim() === value) {
              applyOtpAuthUri(value);
            }
          }, 700);
          return;
        }
        refresh(true);
      }

      async function verify() {
        verifyResult.className = "dt-totp-result";
        verifyResult.textContent = "";
        const current = settings();
        const secretBytes = decodeBase32(current.secret);
        const entered = verifyInput.value.replace(/\s+/g, "");

        if (!secretBytes) {
          verifyError.show("Enter a valid secret first", "The secret above must be valid Base32.");
          secretInput.focus();
          return;
        }
        if (!new RegExp("^\\d{" + current.digits + "}$").test(entered)) {
          verifyError.show(
            "Enter the full code",
            "The code must contain " + current.digits + " digits.",
          );
          verifyInput.focus();
          return;
        }

        verifyError.clear();
        verifyResult.textContent = "Checking the code on this device.";
        const counter = Math.floor(Date.now() / 1000 / current.period);
        try {
          const candidates = await Promise.all([-1, 0, 1].map(function (offset) {
            return hotp(
              secretBytes,
              counter + offset,
              current.digits,
              current.algorithm,
            ).then(function (code) {
              return { offset: offset, code: code };
            });
          }));
          if (!refs) return;
          const match = candidates.find(function (candidate) {
            return candidate.code === entered;
          });
          verifyResult.className =
            "dt-totp-result " + (match ? "dt-totp-result--match" : "dt-totp-result--mismatch");
          if (!match) {
            verifyResult.textContent = "No match. Check the secret, digits, period and device time.";
            DT.ui.toast.error("Code does not match");
            return;
          }
          const windowLabel = match.offset === 0
            ? "current window"
            : match.offset < 0
              ? "previous window"
              : "next window";
          verifyResult.textContent = "Match. This code belongs to the " + windowLabel + ".";
          DT.ui.toast.success("Code matches");
        } catch (e) {
          if (refs) {
            verifyError.show("Verification failed", "The code could not be checked in this browser.");
            verifyResult.textContent = "";
          }
        }
      }

      on(secretInput, "input", handleSecretInput);
      on(secretInput, "paste", function () {
        window.setTimeout(function () {
          if (!refs) return;
          const value = secretInput.value.trim();
          if (/^otpauth:\/\//i.test(value)) {
            if (uriTimer) {
              window.clearTimeout(uriTimer);
              uriTimer = null;
            }
            applyOtpAuthUri(value);
          }
        }, 0);
      });
      on(secretInput, "change", function () {
        const value = secretInput.value.trim();
        if (/^otpauth:\/\//i.test(value)) applyOtpAuthUri(value);
      });
      on(issuerInput, "input", function () { refresh(true); });
      on(accountInput, "input", function () { refresh(true); });
      on(digitsSelect, "change", function () { refresh(true); });
      on(periodSelect, "change", function () { refresh(true); });
      on(algorithmSelect, "change", function () { refresh(true); });
      on(btnShowSecret, "click", function () {
        const showing = secretInput.type === "text";
        secretInput.type = showing ? "password" : "text";
        btnShowSecret.textContent = showing ? "Show" : "Hide";
        btnShowSecret.setAttribute(
          "aria-label",
          (showing ? "Show" : "Hide") + " TOTP secret",
        );
        btnShowSecret.setAttribute("aria-pressed", showing ? "false" : "true");
        secretInput.focus();
      });
      on(btnGenerateSecret, "click", function () {
        const bytes = crypto.getRandomValues(new Uint8Array(20));
        secretInput.value = groupSecret(encodeBase32(bytes));
        refresh(true);
        secretInput.focus();
        DT.ui.toast.success("New TOTP secret generated");
      });
      on(btnClearSecret, "click", function () {
        secretInput.value = "";
        verifyInput.value = "";
        verifyResult.className = "dt-totp-result";
        verifyResult.textContent = "";
        refresh(true);
        secretInput.focus();
      });
      on(btnCopyCode, "click", function () {
        if (!refs.currentCode) {
          DT.ui.toast.info("Enter or generate a secret first");
          return;
        }
        DT.utils.clipboard.copy(refs.currentCode)
          .then(function () { DT.ui.toast.success("Code copied"); })
          .catch(function () { DT.ui.toast.error("Copy failed"); });
      });
      on(btnCopyUri, "click", function () {
        if (!uriOutput.value) {
          DT.ui.toast.info("Enter or generate a secret first");
          return;
        }
        DT.utils.clipboard.copy(uriOutput.value)
          .then(function () { DT.ui.toast.success("otpauth URI copied"); })
          .catch(function () { DT.ui.toast.error("Copy failed"); });
      });
      on(btnVerify, "click", verify);
      on(verifyInput, "keydown", function (event) {
        if (event.key === "Enter") verify();
      });

      clearOutputs("Enter or generate a secret to see the current code.");
      timer = window.setInterval(function () { refresh(false); }, 250);
      secretInput.focus();
    },

    unmount() {
      updateToken++;
      if (timer) {
        window.clearInterval(timer);
        timer = null;
      }
      if (uriTimer) {
        window.clearTimeout(uriTimer);
        uriTimer = null;
      }
      while (listeners.length) {
        const entry = listeners.pop();
        entry[0].removeEventListener(entry[1], entry[2]);
      }
      if (refs) {
        refs.secretInput.value = "";
        refs.verifyInput.value = "";
        refs.uriOutput.value = "";
        refs.currentCode = "";
      }
      refs = null;
    },
  };
})();
