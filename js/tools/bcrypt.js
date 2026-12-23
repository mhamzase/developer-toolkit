/**
 * File: js/tools/bcrypt.js
 * Module: Tool: bcrypt Hash Generator and Verifier
 * Purpose: Create and verify PHP/Laravel compatible bcrypt hashes
 *          entirely on this device.
 * Notes: Pure JavaScript EksBlowfish implementation. Passwords are
 *        never persisted, logged, or sent anywhere.
 */

(function () {
  "use strict";

  const DT = (window.DT = window.DT || {});
  DT.tools = DT.tools || {};

  let refs = null;
  const listeners = [];
  let operationToken = 0;
  let constantsCache = null;

  const B64_ALPHABET =
    "./ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const CIPHER_TEXT = "OrpheanBeholderScryDoubt";
  const HASH_PATTERN =
    /^\$(2[aby])\$(\d{2})\$([./A-Za-z0-9]{22})([./A-Za-z0-9]{31})$/;

  function on(node, event, fn) {
    node.addEventListener(event, fn);
    listeners.push([node, event, fn]);
  }

  function tick() {
    return new Promise(function (resolve) {
      setTimeout(resolve, 0);
    });
  }

  /**
   * Blowfish starts from the hexadecimal digits of pi. Generating
   * the constants with BigInt fixed-point arithmetic keeps this
   * file self-contained instead of embedding a large table.
   */
  function blowfishConstants() {
    if (constantsCache) return constantsCache;

    const wordCount = 1042;
    const guardHexDigits = 64;
    const hexDigits = wordCount * 8 + guardHexDigits;
    const scale = 1n << BigInt(hexDigits * 4);

    function arctanInverse(x) {
      const bx = BigInt(x);
      const xSquared = bx * bx;
      let term = scale / bx;
      let sum = term;
      let sign = -1n;
      for (let n = 1; ; n++) {
        term /= xSquared;
        const add = term / BigInt(2 * n + 1);
        if (add === 0n) break;
        sum += sign * add;
        sign = -sign;
      }
      return sum;
    }

    const pi = 16n * arctanInverse(5) - 4n * arctanInverse(239);
    const fraction = pi - 3n * scale;
    const words = [];
    for (let i = 0; i < wordCount; i++) {
      const shift = BigInt((hexDigits - (i + 1) * 8) * 4);
      words.push(Number((fraction >> shift) & 0xffffffffn) >>> 0);
    }

    constantsCache = {
      p: words.slice(0, 18),
      s: [
        words.slice(18, 274),
        words.slice(274, 530),
        words.slice(530, 786),
        words.slice(786, 1042),
      ],
    };
    return constantsCache;
  }

  function blowfishF(sBoxes, x) {
    return (
      (((sBoxes[0][x >>> 24] + sBoxes[1][(x >>> 16) & 255]) >>> 0) ^
        sBoxes[2][(x >>> 8) & 255]) +
      sBoxes[3][x & 255]
    ) >>> 0;
  }

  function encipher(state, lr) {
    let left = lr[0] >>> 0;
    let right = lr[1] >>> 0;
    const p = state.p;
    const s = state.s;

    for (let i = 0; i < 16; i++) {
      left = (left ^ p[i]) >>> 0;
      right = (right ^ blowfishF(s, left)) >>> 0;
      const swap = left;
      left = right;
      right = swap;
    }

    const swap = left;
    left = right;
    right = swap;
    right = (right ^ p[16]) >>> 0;
    left = (left ^ p[17]) >>> 0;
    lr[0] = left;
    lr[1] = right;
  }

  function streamWord(bytes, stream) {
    let word = 0;
    for (let i = 0; i < 4; i++) {
      word = ((word << 8) | bytes[stream.offset]) >>> 0;
      stream.offset = (stream.offset + 1) % bytes.length;
    }
    return word >>> 0;
  }

  function expandKey(state, salt, key) {
    const keyStream = { offset: 0 };
    for (let i = 0; i < 18; i++) {
      state.p[i] = (state.p[i] ^ streamWord(key, keyStream)) >>> 0;
    }

    const lr = [0, 0];
    const saltStream = { offset: 0 };
    function run(values, index) {
      if (salt) {
        lr[0] = (lr[0] ^ streamWord(salt, saltStream)) >>> 0;
        lr[1] = (lr[1] ^ streamWord(salt, saltStream)) >>> 0;
      }
      encipher(state, lr);
      values[index] = lr[0];
      values[index + 1] = lr[1];
    }

    for (let i = 0; i < 18; i += 2) run(state.p, i);
    for (let box = 0; box < 4; box++) {
      for (let i = 0; i < 256; i += 2) run(state.s[box], i);
    }
  }

  function encodeBcryptBase64(data, length) {
    let out = "";
    let offset = 0;
    while (offset < length) {
      let c1 = data[offset++] & 255;
      out += B64_ALPHABET[(c1 >> 2) & 63];
      c1 = (c1 & 3) << 4;
      if (offset >= length) {
        out += B64_ALPHABET[c1 & 63];
        break;
      }

      let c2 = data[offset++] & 255;
      c1 |= (c2 >> 4) & 15;
      out += B64_ALPHABET[c1 & 63];
      c1 = (c2 & 15) << 2;
      if (offset >= length) {
        out += B64_ALPHABET[c1 & 63];
        break;
      }

      c2 = data[offset++] & 255;
      c1 |= (c2 >> 6) & 3;
      out += B64_ALPHABET[c1 & 63];
      out += B64_ALPHABET[c2 & 63];
    }
    return out;
  }

  function decodeBcryptBase64(text, length) {
    const values = Array.from(text, function (char) {
      return B64_ALPHABET.indexOf(char);
    });
    if (values.some(function (value) { return value < 0; })) return null;

    const out = [];
    let offset = 0;
    while (offset < values.length && out.length < length) {
      const c1 = values[offset++];
      const c2 = values[offset++];
      if (c2 === undefined) break;
      out.push(((c1 << 2) | ((c2 & 0x30) >> 4)) & 255);
      if (out.length >= length || offset >= values.length) break;

      const c3 = values[offset++];
      out.push((((c2 & 15) << 4) | ((c3 & 0x3c) >> 2)) & 255);
      if (out.length >= length || offset >= values.length) break;

      const c4 = values[offset++];
      out.push((((c3 & 3) << 6) | c4) & 255);
    }
    return out.length === length ? new Uint8Array(out) : null;
  }

  async function bcryptHash(password, cost, salt, token) {
    const passwordBytes = new TextEncoder().encode(password);
    const key = new Uint8Array(passwordBytes.length + 1);
    key.set(passwordBytes);
    key[passwordBytes.length] = 0;

    const constants = blowfishConstants();
    const state = {
      p: constants.p.slice(),
      s: constants.s.map(function (box) { return box.slice(); }),
    };

    expandKey(state, salt, key);
    const rounds = Math.pow(2, cost);
    for (let i = 0; i < rounds; i++) {
      expandKey(state, null, key);
      expandKey(state, null, salt);
      if (i % 32 === 31) {
        await tick();
        if (token !== operationToken) throw new Error("cancelled");
      }
    }

    const plain = new TextEncoder().encode(CIPHER_TEXT);
    const cipher = new Uint8Array(24);
    for (let block = 0; block < 3; block++) {
      const lr = [0, 0];
      for (let i = 0; i < 4; i++) {
        lr[0] = ((lr[0] << 8) | plain[block * 8 + i]) >>> 0;
        lr[1] = ((lr[1] << 8) | plain[block * 8 + 4 + i]) >>> 0;
      }
      for (let i = 0; i < 64; i++) encipher(state, lr);
      for (let i = 0; i < 4; i++) {
        cipher[block * 8 + i] = (lr[0] >>> (24 - i * 8)) & 255;
        cipher[block * 8 + 4 + i] = (lr[1] >>> (24 - i * 8)) & 255;
      }
    }

    return (
      "$2y$" + String(cost).padStart(2, "0") + "$" +
      encodeBcryptBase64(salt, 16) +
      encodeBcryptBase64(cipher, 23)
    );
  }

  function parseHash(hash) {
    const match = HASH_PATTERN.exec(String(hash || "").trim());
    if (!match) return null;
    const cost = parseInt(match[2], 10);
    const salt = decodeBcryptBase64(match[3], 16);
    if (!salt || cost < 4 || cost > 31) return null;
    return {
      version: match[1],
      cost: cost,
      salt: salt,
      encoded: match[3] + match[4],
    };
  }

  function sameText(a, b) {
    let diff = a.length ^ b.length;
    const length = Math.max(a.length, b.length);
    for (let i = 0; i < length; i++) {
      diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
    }
    return diff === 0;
  }

  function passwordByteLength(password) {
    return new TextEncoder().encode(password).length;
  }

  DT.tools.bcrypt = {
    id: "bcrypt",
    name: "bcrypt Hash Generator",
    category: "Security",
    icon: "shield",
    description: "Generate and verify PHP and Laravel compatible bcrypt hashes.",
    keywords: "bcrypt password hash verify php laravel crypt blowfish rounds cost",
    sensitive: true,

    mount(container) {
      const dom = DT.ui.dom;
      const workspace = dom.el("div", { class: "dt-workspace" });

      const notice = dom.el("div", { class: "dt-alert dt-alert--info" }, [
        dom.el("div", { style: { fontWeight: "600" }, text: "PHP and Laravel compatible" }),
        dom.el("div", {
          text: "Hashes use the $2y$ format and are created on this device. Passwords are never saved or sent anywhere. bcrypt uses only the first 72 bytes of a password.",
        }),
      ]);

      function passwordField(id, placeholder) {
        return dom.el("input", {
          type: "password",
          class: "dt-input dt-input--mono",
          id: id,
          autocomplete: "new-password",
          spellcheck: "false",
          placeholder: placeholder,
        });
      }

      function showButton(input, label) {
        const button = dom.el("button", {
          type: "button",
          class: "dt-btn dt-btn--ghost dt-btn--sm",
          text: "Show",
          "aria-label": "Show " + label,
          "aria-pressed": "false",
        });
        on(button, "click", function () {
          const showing = input.type === "text";
          input.type = showing ? "password" : "text";
          button.textContent = showing ? "Show" : "Hide";
          button.setAttribute("aria-label", (showing ? "Show " : "Hide ") + label);
          button.setAttribute("aria-pressed", showing ? "false" : "true");
          input.focus();
        });
        return button;
      }

      const genPassword = passwordField(
        "dt-bcrypt-password",
        "Password to hash",
      );
      const rounds = dom.el(
        "select",
        { class: "dt-select dt-select--sm", id: "dt-bcrypt-rounds" },
        [4, 6, 8, 10, 11, 12, 13, 14].map(function (cost) {
          return dom.el("option", {
            value: String(cost),
            text: cost + " rounds",
          });
        }),
      );
      rounds.value = "12";

      const btnGenerate = dom.el("button", {
        type: "button",
        class: "dt-btn dt-btn--primary dt-btn--sm",
        id: "dt-bcrypt-generate",
        text: "Generate hash",
      });
      const genOutput = dom.el("textarea", {
        class: "dt-textarea dt-textarea--code",
        id: "dt-bcrypt-output",
        rows: "3",
        readonly: "readonly",
        spellcheck: "false",
        placeholder: "The bcrypt hash appears here.",
      });
      const btnCopy = dom.el("button", {
        type: "button",
        class: "dt-btn dt-btn--secondary dt-btn--sm",
        id: "dt-bcrypt-copy",
        text: "Copy hash",
      });
      const genStatus = dom.el("div", {
        class: "dt-bcrypt-status",
        id: "dt-bcrypt-generate-status",
        role: "status",
      });

      const generatePanel = dom.el("div", { class: "dt-panel" }, [
        DT.ui.panel.head("Generate"),
        dom.el("div", { class: "dt-panel__body dt-bcrypt-body" }, [
          dom.el("label", { class: "dt-field" }, [
            dom.el("span", { class: "dt-label", text: "Password" }),
            dom.el("div", { class: "dt-bcrypt-password-row" }, [
              genPassword,
              showButton(genPassword, "password to hash"),
            ]),
          ]),
          dom.el("div", { class: "dt-bcrypt-controls" }, [
            dom.el("label", { class: "dt-bcrypt-control" }, [
              dom.el("span", { class: "dt-toolbar__label", text: "Cost" }),
              rounds,
            ]),
            btnGenerate,
            btnCopy,
          ]),
          genOutput,
          genStatus,
        ]),
      ]);
      const genError = DT.ui.panel.error(generatePanel);
      generatePanel.appendChild(genError.el);

      const verifyPassword = passwordField(
        "dt-bcrypt-verify-password",
        "Password to check",
      );
      const verifyHash = dom.el("textarea", {
        class: "dt-textarea dt-textarea--code",
        id: "dt-bcrypt-verify-hash",
        rows: "3",
        spellcheck: "false",
        autocomplete: "off",
        placeholder: "Paste a $2y$, $2b$ or $2a$ bcrypt hash",
      });
      const btnVerify = dom.el("button", {
        type: "button",
        class: "dt-btn dt-btn--primary dt-btn--sm",
        id: "dt-bcrypt-verify",
        text: "Verify password",
      });
      const verifyResult = dom.el("div", {
        class: "dt-bcrypt-result",
        id: "dt-bcrypt-verify-result",
        role: "status",
      });

      const verifyPanel = dom.el("div", { class: "dt-panel" }, [
        DT.ui.panel.head("Verify"),
        dom.el("div", { class: "dt-panel__body dt-bcrypt-body" }, [
          dom.el("label", { class: "dt-field" }, [
            dom.el("span", { class: "dt-label", text: "Password" }),
            dom.el("div", { class: "dt-bcrypt-password-row" }, [
              verifyPassword,
              showButton(verifyPassword, "password to check"),
            ]),
          ]),
          dom.el("label", { class: "dt-field" }, [
            dom.el("span", { class: "dt-label", text: "bcrypt hash" }),
            verifyHash,
          ]),
          dom.el("div", { class: "dt-bcrypt-controls" }, [btnVerify]),
          verifyResult,
        ]),
      ]);
      const verifyError = DT.ui.panel.error(verifyPanel);
      verifyPanel.appendChild(verifyError.el);

      workspace.appendChild(notice);
      workspace.appendChild(generatePanel);
      workspace.appendChild(verifyPanel);
      container.appendChild(workspace);

      refs = {
        genPassword: genPassword,
        rounds: rounds,
        btnGenerate: btnGenerate,
        genOutput: genOutput,
        genStatus: genStatus,
        genError: genError,
        verifyPassword: verifyPassword,
        verifyHash: verifyHash,
        btnVerify: btnVerify,
        verifyResult: verifyResult,
        verifyError: verifyError,
      };

      function setBusy(busy) {
        btnGenerate.disabled = busy;
        btnVerify.disabled = busy;
        btnGenerate.textContent = busy ? "Working" : "Generate hash";
        btnVerify.textContent = busy ? "Working" : "Verify password";
      }

      function longPasswordNote(password) {
        return passwordByteLength(password) > 72
          ? " Only the first 72 bytes were used, matching bcrypt and PHP."
          : "";
      }

      async function generate() {
        const password = genPassword.value;
        if (!password) {
          genError.show("Enter a password", "Type the password you want to hash.");
          genPassword.focus();
          return;
        }
        genError.clear();
        genOutput.value = "";
        genStatus.textContent = "Generating the hash on this device.";
        const token = ++operationToken;
        setBusy(true);
        try {
          const salt = crypto.getRandomValues(new Uint8Array(16));
          const cost = parseInt(rounds.value, 10) || 12;
          const hash = await bcryptHash(password, cost, salt, token);
          if (!refs || token !== operationToken) return;
          genOutput.value = hash;
          genStatus.textContent =
            "Ready. Cost " + cost + ", PHP and Laravel compatible." +
            longPasswordNote(password);
          DT.ui.toast.success("bcrypt hash generated");
        } catch (e) {
          if (e.message !== "cancelled" && refs && token === operationToken) {
            genError.show("Hash failed", "The hash could not be generated in this browser.");
          }
        } finally {
          if (refs && token === operationToken) setBusy(false);
        }
      }

      async function verify() {
        const password = verifyPassword.value;
        const parsed = parseHash(verifyHash.value);
        verifyResult.className = "dt-bcrypt-result";
        verifyResult.textContent = "";

        if (!password) {
          verifyError.show("Enter a password", "Type the password you want to check.");
          verifyPassword.focus();
          return;
        }
        if (!parsed) {
          verifyError.show(
            "That is not a valid bcrypt hash",
            "Paste the full 60 character hash, starting with $2y$, $2b$ or $2a$.",
          );
          verifyHash.focus();
          return;
        }
        if (parsed.cost > 14) {
          verifyError.show(
            "Cost is too high to verify here",
            "This hash uses cost " + parsed.cost + ". Browser verification is limited to cost 14 so the page does not freeze.",
          );
          return;
        }
        verifyError.clear();
        verifyResult.textContent = "Checking the password on this device.";
        const token = ++operationToken;
        setBusy(true);
        try {
          const computed = await bcryptHash(password, parsed.cost, parsed.salt, token);
          if (!refs || token !== operationToken) return;
          const computedEncoded = computed.slice(7);
          const matches = sameText(computedEncoded, parsed.encoded);
          verifyResult.className =
            "dt-bcrypt-result " + (matches ? "dt-bcrypt-result--match" : "dt-bcrypt-result--mismatch");
          verifyResult.textContent = matches
            ? "Match. This password belongs to the hash." + longPasswordNote(password)
            : "No match. This password does not belong to the hash.";
          DT.ui.toast[matches ? "success" : "error"](
            matches ? "Password matches" : "Password does not match",
          );
        } catch (e) {
          if (e.message !== "cancelled" && refs && token === operationToken) {
            verifyError.show("Verification failed", "The hash could not be checked in this browser.");
          }
        } finally {
          if (refs && token === operationToken) setBusy(false);
        }
      }

      on(btnGenerate, "click", generate);
      on(btnVerify, "click", verify);
      on(genPassword, "keydown", function (event) {
        if (event.key === "Enter") generate();
      });
      on(verifyPassword, "keydown", function (event) {
        if (event.key === "Enter") verify();
      });
      on(btnCopy, "click", function () {
        if (!genOutput.value) {
          DT.ui.toast.info("Generate a hash first");
          return;
        }
        DT.utils.clipboard.copy(genOutput.value)
          .then(function () { DT.ui.toast.success("Hash copied"); })
          .catch(function () { DT.ui.toast.error("Copy failed"); });
      });

      genPassword.focus();
    },

    unmount() {
      operationToken++;
      while (listeners.length) {
        const entry = listeners.pop();
        entry[0].removeEventListener(entry[1], entry[2]);
      }
      refs = null;
    },
  };
})();
