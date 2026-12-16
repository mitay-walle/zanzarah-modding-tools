"use strict";
var __getOwnPropNames = Object.getOwnPropertyNames;
var __commonJS = (cb, mod) => function __require() {
  return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
};

// native.js
var require_native = __commonJS({
  "native.js"(exports2, module2) {
    function nativeScripts(commands, language) {
      const filename = (id) => "Data/_fb0x0" + id + ".fbs";
      const text = new TextDecoder("windows-1251");
      const encoder = new TextEncoder();
      function rows(bytes) {
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        let p = 0;
        function word() {
          const n = view.getUint32(p, true);
          p += 4;
          return n;
        }
        const out = [], seen = /* @__PURE__ */ new Set();
        for (let n = word(); n > 0; n--) {
          const uid = word().toString(16).padStart(8, "0").toUpperCase();
          if (seen.has(uid)) throw Error("Duplicate UID " + uid);
          seen.add(uid);
          const cells = [];
          for (let count = word(); count > 0; count--) {
            const type = word(), col = word(), size = word(), offset = p;
            p += size;
            if (p > bytes.length) throw Error("Truncated field " + uid);
            const value = type === 0 ? text.decode(bytes.subarray(offset, p)).replace(/\0$/, "") : "";
            cells.push({ type, col, offset, size, text: value });
          }
          out.push({ uid, cells });
        }
        if (p !== bytes.length) throw Error("Unsupported FBS layout");
        return out;
      }
      function catalog(tables) {
        const scripts = [], dialog = {}, api = Object.entries(commands).map(([op, name]) => ({ op, name, forms: [], examples: [] }));
        const textById = /* @__PURE__ */ new Map();
        if (tables[2]) try {
          for (const { uid, cells } of rows(tables[2])) {
            const value = cells[0]?.text.trim();
            if (value && /[\p{L}\p{N}]/u.test(value)) textById.set(uid, value);
          }
        } catch {
        }
        for (const { uid, cells } of rows(tables[6])) dialog[uid] = cells[0].text;
        for (const db of [5, 4]) for (const { uid, cells } of rows(tables[db])) {
          const ref = cells[0];
          const nameId = ref?.type === 3 && ref.col === 3 && ref.size >= 4 ? new DataView(tables[db].buffer, tables[db].byteOffset + ref.offset, 4).getUint32(0, true).toString(16).padStart(8, "0").toUpperCase() : void 0;
          const displayName = textById.get(nameId);
          for (const i of db === 5 ? [1, 2, 3, 4, 5] : [4]) {
            const cell = cells[i];
            if (!cell?.text.trim()) continue;
            if (cell.type !== 0 || !(db === 5 ? cell.col === 23 + i : [19, 32].includes(cell.col)) || tables[db][cell.offset + cell.size - 1] !== 0 || /[^\x01-\x7f]/.test(cell.text)) throw Error("Unsupported script field " + uid);
            const type = db === 4 ? "Item" : ["", "Trigger", "Init", "Update", "Defeated", "Victorious"][i];
            scripts.push({ id: db + "-" + uid + "-" + i, db, uid, type, displayName, name: db === 5 ? cells[6]?.text || uid : "Item " + uid, source: cell.text, offset: cell.offset, size: cell.size });
            for (const raw of cell.text.split(/\r?\n/)) {
              const line = raw.trim(), entry = api.find((c) => c.op === line[0]);
              if (!entry) continue;
              const count = (line.slice(1).match(/\.(?:"(?:\\.|[^"])*"|[^.]+)/g) || []).length;
              if (!entry.forms.includes(count)) entry.forms.push(count);
              if (entry.examples.length < 3 && !entry.examples.includes(line)) entry.examples.push(line);
            }
          }
        }
        return { scripts, dialog, api };
      }
      function compile(tables, project) {
        if (project?.version !== 1 || !Array.isArray(project.scripts) || !project.scripts.length) throw Error("Expected a version 1 script mod");
        const { scripts, dialog, api } = catalog(tables), lang = language(api, dialog);
        const patches = /* @__PURE__ */ new Map(), seen = /* @__PURE__ */ new Set();
        for (const { id, source, expected } of project.scripts) {
          const entry = scripts.find((s) => s.id === id);
          if (!entry || seen.has(id)) throw Error("Missing or duplicate script " + id);
          seen.add(id);
          if (typeof source !== "string" || source.length > 25e4) throw Error("Invalid source for " + id);
          const result = lang.analyze(source);
          const baseline = new Set(lang.analyze(entry.source).errors.map((e) => e.message));
          const problem = result.errors.find((e) => e.severity === "error" || !baseline.has(e.message));
          if (problem) throw Error(id + " line " + problem.line + ": " + problem.message);
          if (!result.compiled.trim() || /[^\x20-\x7e\n]/.test(result.compiled)) throw Error("Empty or non-ASCII instructions for " + id);
          const original = entry.source.replaceAll("\r", "");
          if (expected !== void 0 && original !== expected && original !== result.compiled) throw Error("Base script changed: " + id);
          if (original === result.compiled) continue;
          const lines = new Set(original.split("\n"));
          for (const line of result.compiled.trimEnd().split("\n")) {
            if (lines.has(line)) continue;
            const { entry: command, args } = lang.parse(line);
            if (!command?.forms.length) throw Error("No observed signature for " + line);
            if (!scripts.some((s) => s.type === entry.type && s.source.split("\n").some((l) => l[0] === command.op && lang.parse(l).args?.length === args.length))) throw Error("Wrong command context: " + line);
            if (command.op === ";" && !args.every((x) => /^-?\d+$/.test(x) && Number(x) >= -2147483648 && Number(x) <= 2147483647)) throw Error("Expected two integers for modifyWizform");
          }
          const data = encoder.encode(result.compiled.replaceAll("\n", entry.source.includes("\r\n") ? "\r\n" : "\n") + "\0");
          const group = patches.get(entry.db) ?? [];
          group.push({ ...entry, data });
          patches.set(entry.db, group);
        }
        const output = {};
        for (const [db, changes] of patches) {
          const base = tables[db];
          const dest = new Uint8Array(changes.reduce((n, c) => n + c.data.length - c.size, base.length));
          const view = new DataView(dest.buffer);
          let from = 0, to = 0;
          for (const c of changes.sort((a, b) => a.offset - b.offset)) {
            dest.set(base.subarray(from, c.offset), to);
            to += c.offset - from;
            view.setUint32(to - 4, c.data.length, true);
            dest.set(c.data, to);
            to += c.data.length;
            from = c.offset + c.size;
          }
          dest.set(base.subarray(from), to);
          rows(dest);
          output[filename(db)] = dest;
        }
        return output;
      }
      return { rows, filename, catalog, compile };
    }
    if (typeof module2 !== "undefined") module2.exports = nativeScripts;
  }
});

// commands.json
var require_commands = __commonJS({
  "commands.json"(exports2, module2) {
    module2.exports = {
      "!": "say",
      C: "setModel",
      '"': "choice",
      "#": "waitForUser",
      $: "label",
      "&": "setCamera",
      "%": "exit",
      "'": "wizform",
      "(": "spell",
      "8": "else",
      ")": "changeWaypoint",
      "*": "fight",
      "+": "lookAtPlayer",
      ",": "changeDatabase",
      "-": "removeNpc",
      ".": "catchWizform",
      "0": "killPlayer",
      "5": "tradingCurrency",
      "2": "tradingItem",
      "3": "tradingSpell",
      "4": "tradingWizform",
      "1": "givePlayerCards",
      B: "setupGambling",
      "6": "ifPlayerHasCards",
      "@": "ifPlayerHasSpecials",
      "=": "ifTriggerIsActive",
      "9": "removePlayerCards",
      ":": "moveSystem",
      "?": "movementSpeed",
      ";": "modifyWizform",
      "<": "lockUserInput",
      ">": "modifyTrigger",
      A: "playAnimation",
      D: "ifIsWizform",
      E: "startPrelude",
      F: "npcWizFormEscapes",
      G: "dance",
      H: "setGlobal",
      I: "beginIf_global",
      J: "talk",
      K: "goto",
      L: "gotoRandomLabel",
      M: "ask",
      N: "chafferWizForms",
      O: "setNpcType",
      P: "deployNpcAtTrigger",
      Q: "delay",
      R: "gotoLabelByRandom",
      S: "ifCloseToWaypoint",
      T: "removeWizForms",
      U: "ifNpcModifierHasValue",
      V: "setNpcModifier",
      W: "defaultWizForm",
      X: "idle",
      Y: "ifPlayerIsClose",
      Z: "ifNumberOfNpcsIs",
      "[": "startEffect",
      "\\": "setTalkLabels",
      "]": "setCollision",
      "^": "tradeWizform",
      _: "createDynamicItems",
      "`": "playVideo",
      a: "removeNpcAtTrigger",
      b: "revive",
      c: "lookAtTrigger",
      d: "ifTriggerIsEnabled",
      e: "playSound",
      f: "playInArena",
      g: "startActorEffect",
      h: "endActorEffect",
      i: "createSceneObjects",
      j: "evolveWizForm",
      k: "removeBehaviour",
      l: "unlockDoor",
      m: "endGame",
      n: "defaultDeck",
      o: "subGame",
      p: "modifyEffect",
      q: "playPlayerAnimation",
      s: "playAmyVoice",
      r: "createDynamicModel",
      t: "deploySound",
      u: "givePlayerPresent",
      "7": "endIf"
    };
  }
});

// language.js
var require_language = __commonJS({
  "language.js"(exports2, module2) {
    var scriptEnums = {
      animation: "Idle0 Jump Run RunForwardLeft RunForwardRight Back Dance Fall Rotate Right Left Idle1 Idle2 Talk0 Talk1 Talk2 Talk3 Walk0 Walk1 Walk2 SpecialIdle0 SpecialIdle1 SpecialIdle2 FlyForward FlyBack FlyLeft FlyRight Loadup Hit Joy ThudGround UseFairyPipe UseSeaShell Smith Astonished Surprise0 Surprise1 Stop ThudGround2 PixieFlounder JumpHigh".split(" "),
      npcType: ["Biped", "Pixie", "PlantBlocker", "Flying", "Item", "Dead"],
      cardType: ["Item", "Spell", "Fairy"],
      talkMode: ["Exit", "YesNo", "Continue"],
      gameType: ["ChestPuzzle", "ElfGame"],
      objectType: ["Platforms", "Items"],
      rotationMode: ["Hard", "Smooth", "Billboard"],
      waypointMode: ["FarthestFromPlayer", "LuckyNearest", "Random"],
      metalDoor: ["NonMetal", "Metal"],
      special: ["HasFivePixies", "HasAFairy", "HasAtLeastNFairies", "HasFairyOfClass"],
      silent: ["Spoken", "Silent"],
      solid: ["PassThrough", "Solid"],
      actor: ["Self", "Player"]
    };
    function language(api, dialog, arenas) {
      const names = new Map(api.map((a) => [a.name, a])), ops = new Map(api.map((a) => [a.op, a]));
      const params = {
        say: "dialogUID.silent",
        choice: "label.dialogUID",
        talk: "dialogUID.mode",
        label: "label",
        goto: "label",
        setCamera: "cameraMode",
        changeWaypoint: "waypoint.waypoint",
        fight: "arena.multipleEnemies",
        setModel: "model",
        createSceneObjects: "objectType",
        createDynamicItems: "item.count.trigger",
        unlockDoor: "id.metalDoor",
        moveSystem: "waypointMode.category",
        lookAtPlayer: "duration.rotationMode",
        ifPlayerHasSpecials: "special.value",
        delay: "duration",
        playAnimation: "animation.duration",
        playPlayerAnimation: "animation.duration",
        setNpcType: "npcType",
        playAmyVoice: "sound",
        setTalkLabels: "label.label.talkMode",
        ifTriggerIsActive: "trigger",
        ifTriggerIsEnabled: "trigger",
        modifyTrigger: "enable.scene.trigger",
        removeNpcAtTrigger: "trigger",
        lookAtTrigger: "duration.trigger",
        deployNpcAtTrigger: "trigger.actor",
        setNpcModifier: "scene.trigger.value",
        setCollision: "solid",
        subGame: "gameType.size.label",
        givePlayerCards: "count.cardType.id",
        removePlayerCards: "count.cardType.id",
        ifPlayerHasCards: "count.cardType.id"
      };
      const slot = (a, i) => params[a.name]?.split(".")[i];
      function category(source) {
        const models = new Set(Array.from(source.matchAll(/^C\.(\w+)\r?$/gm), (m) => m[1].toLowerCase()));
        const types = new Set(Array.from(source.matchAll(/^O\.([0-5])\r?$/gm), (m) => scriptEnums.npcType[m[1]]));
        const model = models.size === 1 ? [...models][0] : "";
        const type = types.size === 1 ? [...types][0] : "";
        const badges = [
          [/^d0[01]\ds/, "Dwarf", "#ffbc65", "M1 2h10L9 9l-3 3-3-3z M4 4v3h1V4z M7 4v3h1V4z"],
          [/^(g0[01]\d|u20[01])s/, "Goblin", "#abd467", "M0 1l4 3h4l4-3-2 6-4 4-4-4z M3 5l2 2V5z M9 5H7v2z"],
          [/^u0[01]\ds/, "Dark elf", "#ce9eff", "M10 1a5.5 5.5 0 1 0 1 9Q3 10 10 1"],
          [/^(g[23]0\d|w00[01])s/, "Elf", "#5ce4c3", "M11 1Q0 1 2 9l6-5-5 6q9 1 8-9"],
          [/^x00[02]s/, "Skeleton", "#e3dcc7", "M1 6a5 5 0 1 1 10 0L9 8v3H3V8z M3 5v2h2V5z M7 5v2h2V5z"],
          [/^i00[0-3]s/, "Object", "#f0b778", "M1 3l5-3 5 3-5 3z M1 5l4 2v5L1 9z M11 5L7 7v5l4-3z"]
        ];
        const match = badges.find(([re]) => re.test(model));
        if (match) return { label: match[1], color: match[2], path: match[3], ref: model };
        const other = {
          Flying: ["#75dafa", "M0 11Q1 1 12 1l-2 3H6l3 1-2 2H4l2 1z"],
          Pixie: ["#f5a1dd", "M0 1Q6 1 6 6Q6 1 12 1L9 7Q11 12 6 9Q1 12 3 7z"],
          PlantBlocker: ["#a4d16e", "M5 12V7Q0 7 0 2q6 0 6 4Q6 0 12 0q0 7-5 7v5z"],
          Item: ["#efc477", "M6 0l5 6-5 6-5-6z"],
          Dead: ["#c4c6ce", "M4 1h4v3h3v3H8v5H4V7H1V4h3z"]
        };
        if (other[type]) return { label: type, color: other[type][0], path: other[type][1], ref: model || type };
      }
      function tokens(line) {
        const text = line.trimStart();
        if (!text || text.startsWith("//")) return [];
        const parts = [], start = line.length - text.length;
        let from = start, quoted = false;
        for (let i = start + 1; i < line.length; i++) {
          if (quoted && line[i] === "\\") {
            i++;
            continue;
          }
          if (line[i] === '"') quoted = !quoted;
          if (!quoted && line[i] === ".") {
            parts.push({ value: line.slice(from, i), from, end: i });
            from = i + 1;
          }
        }
        parts.push({ value: line.slice(from), from, end: line.length });
        return parts;
      }
      function context(line, column) {
        const parts = tokens(line), command = parts[0]?.value, entry = names.get(command) || ops.get(command);
        if (!entry) return;
        const i = parts.findIndex((p) => p.end >= column - 1) - 1;
        return { entry, parts, i, key: slot(entry, i), value: parts[i + 1]?.value };
      }
      const literals = /* @__PURE__ */ new Map(), ids = /* @__PURE__ */ new Map();
      for (const [id, text] of Object.entries(dialog)) {
        let literal = JSON.stringify(text), n = 1;
        while (ids.has(literal)) literal = JSON.stringify(text + " [" + ++n + "]");
        ids.set(literal, id);
        literals.set(id, literal);
      }
      function translate(source, toIds = false) {
        return source.split("\n").map((line) => {
          const parts = tokens(line), cmd = parts[0]?.value, entry = names.get(cmd) || ops.get(cmd);
          if (!entry) return line;
          const part = parts.find((p, index) => slot(entry, index - 1) === "dialogUID");
          if (!part) return line;
          const replacement = toIds ? ids.get(part.value) : literals.get(part.value);
          return replacement ? line.slice(0, part.from) + replacement + line.slice(part.end) : line;
        }).join("\n");
      }
      function dialogue(value) {
        return dialog[value.trim().toUpperCase().padStart(8, "0")];
      }
      function explain(line, column, source, scripts, scene) {
        const ctx = context(line, column);
        if (!ctx) return;
        const { entry, parts, i, key, value } = ctx;
        const purposes = { say: "Show dialogue with optional voice playback", choice: "Offer a reply and jump to its label", talk: "Show a dialogue line", goto: "Jump to a label", label: "Define a jump target", setCamera: "Switch camera mode", setModel: "Assign an actor model", setNpcType: "Set NPC behaviour", changeWaypoint: "Change the NPC waypoint", delay: "Pause script execution", waitForUser: "Wait for player input", exit: "End this script", playAnimation: "Play an NPC animation", playPlayerAnimation: "Play a player animation", setCollision: "Set whether the NPC blocks movement" };
        let title = i < 0 ? entry.name : key || "Argument " + (i + 1);
        let detail = i < 0 ? purposes[entry.name] || signature(entry) : value;
        if (key === "dialogUID") {
          title = "Dialogue";
          detail = ids.has(value) ? "Linked to game dialogue" : dialogue(value) || "Choose an existing dialogue line";
        }
        if (arenas && entry.name === "fight" && i <= 0) detail = arenas.describe(parts[1]?.value, parts[2]?.value);
        const values = scriptEnums[key];
        if (values) {
          const n = values.includes(value) ? values.indexOf(value) : /^\d+$/.test(value) ? Number(value) : -1;
          if (values[n]) detail = values[n] + " \xB7 " + n + (key === "silent" ? n ? " \xB7 Skip voice playback" : " \xB7 Play available voice" : "");
        }
        if (key === "label" && value) {
          const n = source().split("\n").findIndex((l) => {
            const p = parse(l);
            return p.entry?.name === "label" && p.args[0] === value;
          });
          if (n >= 0) detail = value + " \xB7 Line " + (n + 1);
        }
        if (key === "actor") {
          const npc = scripts.find((s) => s.db === 5 && s.uid === value.toUpperCase().padStart(8, "0"));
          if (npc) detail = [npc.displayName, npc.name, npc.uid].filter(Boolean).join(" \xB7 ");
        }
        if (key === "trigger" || key === "waypoint") {
          const current = scene(), target = entry.name === "modifyTrigger" ? parts[2]?.value : entry.name === "setNpcModifier" ? parts[1]?.value : null;
          if (target == null || +target < 0 || +target === Number(current.number)) {
            const t = current.triggers?.find((t2) => String(t2.id) === value && (key === "trigger" || t2.kind === 5));
            if (t) detail = t.name + " \xB7 " + current.name;
          }
        }
        if (entry.name === "delay" && value && /^\d+$/.test(value)) detail = Number(value) / 10 + " s";
        return { title, detail, entry };
      }
      function format(parsed, raw) {
        const { entry, args } = parsed;
        return (raw ? entry.op : entry.name) + args.map((value, i) => {
          const values = scriptEnums[slot(entry, i)];
          if (!values) return "." + value;
          const index = values.indexOf(value);
          if (raw) return "." + (index < 0 ? value : index);
          return "." + (/^(0|[1-9]\d*)$/.test(value) ? values[value] ?? value : value);
        }).join("");
      }
      function hints(before, source, scripts, scene, raw) {
        const text = before.trimStart();
        if (text.startsWith("//")) return [];
        const parts = tokens(text).map((p) => p.value);
        const cmd = parts[0], entry = names.get(cmd) || ops.get(cmd);
        if (parts.length < 2) return complete(text).map((a) => ({ value: raw ? a.op : a.name, title: a.name, detail: signature(a), doc: a.examples.join("\n"), kind: "Function" }));
        if (!entry) return [];
        const i = parts.length - 2, key = slot(entry, i), items = [];
        if (key === "arena" && arenas) return arenas.items.slice();
        const add = (value, title, detail, kind = "Reference") => items.push({ value: String(value), title: String(title), detail, kind });
        const values = scriptEnums[key];
        if (values) values.forEach((v, n) => add(raw ? n : v, v, key + " \xB7 " + n, "EnumMember"));
        if (key === "dialogUID") for (const [uid, t] of Object.entries(dialog)) add(uid, t.replace(/\s+/g, " "), "", "Text");
        if (key === "label" && entry.name !== "label") {
          const labels = /* @__PURE__ */ new Set();
          for (const line of source.split("\n")) {
            const p = parse(line);
            if (p.entry?.name === "label") labels.add(p.args[0]);
          }
          for (const id of labels) if (id) add(id, "Label " + id, "Current script");
        }
        if (key === "actor") {
          const seen = /* @__PURE__ */ new Set();
          for (const s of scripts) if (s.db === 5 && !seen.has(s.uid)) {
            seen.add(s.uid);
            add(s.uid, (s.displayName || s.name) + " \xB7 " + s.uid, "NPC \xB7 " + s.name);
          }
        }
        if (key === "trigger" || key === "waypoint") {
          const sceneArg = entry.name === "modifyTrigger" ? parts[2] : entry.name === "setNpcModifier" ? parts[1] : null;
          if (sceneArg != null && +sceneArg >= 0 && +sceneArg !== Number(scene.number)) return items;
          for (const t of scene.triggers || []) if (key === "trigger" || t.kind === 5) add(t.id, t.name, scene.name);
        }
        if (key === "model") {
          const models = /* @__PURE__ */ new Set();
          for (const s of scripts) for (const m of s.source.matchAll(/^C\.(\w+)/gm)) models.add(m[1]);
          for (const name of models) add(name, name, "Actor model used by game scripts");
        }
        return items;
      }
      function complete(prefix = "") {
        return api.filter((a) => a.name.toLowerCase().includes(prefix.toLowerCase()) || a.op === prefix);
      }
      function signature(a) {
        return a.name + (params[a.name] ? "." + params[a.name] : a.examples[0]?.slice(1) || "");
      }
      function parse(raw) {
        const line = raw.trim(), cmd = line.match(/^.[a-zA-Z0-9_]*/)?.[0], entry = names.get(cmd) || ops.get(cmd);
        if (!entry) return { error: "Unknown command " + cmd };
        const rest = line.slice(cmd.length), args = rest.match(/\.(?:"(?:\\.|[^"\\])*"|-?\w+)/g) || [];
        if (args.join("") !== rest) return { error: "Use dot-separated arguments or a quoted string" };
        return { entry, args: args.map((s) => s.slice(1)), rest };
      }
      function analyze(source) {
        const errors = [], labels = /* @__PURE__ */ new Set(), jumps = [], output = [], long = [];
        const warn = (line, message, severity = "error") => errors.push({ line, message, severity });
        source.split(/\r?\n/).forEach((raw, index) => {
          const line = index + 1;
          if (!raw.trim() || raw.trim().startsWith("//")) return;
          const { error, entry: a, args } = parse(raw);
          if (error) return warn(line, error);
          const parsed = { entry: a, args };
          const numeric = format(parsed, true);
          output.push(numeric);
          long.push(format(parsed, false));
          args.forEach((value, i) => {
            const key = slot(a, i), values = scriptEnums[key];
            if (values && !values.includes(value) && !(/^-?\d+$/.test(value) || key === "actor" && /^[a-f0-9]{1,8}$/i.test(value))) warn(line, "Unknown " + key + " " + value);
          });
          if (a.forms.length && !a.forms.includes(args.length)) warn(line, "Observed argument count for " + a.name + " is " + a.forms.join(" or "), "warning");
          if (["!", "J", '"'].includes(a.op)) {
            const uid = args[a.op === '"' ? 1 : 0];
            if (!/^[a-f0-9]{1,8}$/i.test(uid || "")) warn(line, "Expected one to eight hexadecimal digits for dialogue UID");
            else if (!dialog[uid.toUpperCase().padStart(8, "0")]) warn(line, "Unknown dialogue UID " + uid, "warning");
          }
          if (["$", "K", '"'].includes(a.op)) {
            if (!/^-?\d+$/.test(args[0])) warn(line, "Expected numeric label");
            if (a.op === "$") {
              if (labels.has(args[0])) warn(line, "Duplicate label " + args[0], "warning");
              labels.add(args[0]);
            } else jumps.push([line, args[0]]);
          }
          if (a.op === "!" && !(/^-?\d+$/.test(args[1]) || scriptEnums.silent.includes(args[1]))) warn(line, "Missing or invalid silent flag");
        });
        for (const [line, id] of jumps) if (!labels.has(id)) warn(line, "Missing label " + id, "warning");
        return { errors, compiled: output.join("\n") + "\n", expanded: long.join("\n") + "\n" };
      }
      return { translate, literals, ids, category, context, dialogue, tokens, explain, analyze, complete, signature, parse, hints, format, slot };
    }
    if (typeof module2 !== "undefined") module2.exports = language;
  }
});

// campaign.cjs
var require_campaign = __commonJS({
  "campaign.cjs"(exports2, module2) {
    var fs2 = require("node:fs");
    var path2 = require("node:path");
    var { createHash } = require("node:crypto");
    var commands = require_commands();
    var language = require_language();
    var native2 = require_native()(commands, language);
    var parser = language(Object.entries(commands).map(([op, name]) => ({ op, name, forms: [] })), {});
    var names = ["", "Fairies", "Text", "Spells", "Items", "NPCs", "Dialogue"];
    var fields2 = [
      [],
      "mesh name class cardId secondary level0 level1 level2 level3 level4 level5 level6 level7 level8 level9 info hp evolutionId evolutionLevel speed jump critical sphere glow unknown24 levelUp wingSound",
      "text group define",
      "name type cardId priceA priceB priceC info mana loadup unknown missileEffect impactEffect damage behavior",
      "name cardId info special use unknown",
      "name trigger init update defeated victorious internalName",
      "text npc voice"
    ].map((x) => typeof x === "string" ? x.split(" ") : x);
    var hex = (n) => n.toString(16).toUpperCase().padStart(8, "0");
    var hash = (data) => createHash("sha256").update(data).digest("hex");
    var read = (p) => JSON.parse(fs2.readFileSync(p, "utf8"));
    var save = (p, x) => fs2.writeFileSync(p, JSON.stringify(x, null, 2) + "\n", { flag: "wx" });
    var event = (db, j) => db === 4 ? j === 4 : db === 5 && j >= 1 && j <= 5;
    var localized = (db, j) => j === 0 && (db === 2 || db === 6);
    function check2(ok, msg) {
      if (!ok) throw Error(msg);
    }
    function word(x) {
      check2(Number.isInteger(x) && x >= 0 && x <= 4294967295, "Invalid unsigned integer " + x);
      const b = Buffer.alloc(4);
      b.writeUInt32LE(x);
      return b;
    }
    function expand(script) {
      return script.split("\n").map((line) => {
        if (!line) return "";
        const cmd = commands[line[0]];
        if (!cmd || line.length > 1 && ![".", "\r"].includes(line[1])) return "raw " + line;
        return cmd + line.slice(1);
      });
    }
    function compile(lines) {
      check2(Array.isArray(lines), "Expected an array of instructions");
      return lines.map((line) => {
        check2(typeof line === "string" && !/[^\x20-\x7e\r]/.test(line), "Invalid instruction");
        if (!line) return "";
        if (line.startsWith("raw ")) return line.slice(4);
        const parsed = parser.parse(line);
        if (parsed.entry) return parsed.entry.op + parsed.rest + (line.endsWith("\r") ? "\r" : "");
        const [name] = line.split(/[.\r]/);
        const op = Object.keys(commands).find((k) => commands[k] === name);
        check2(op, "Unknown command " + line);
        return op + line.slice(name.length);
      }).join("\n");
    }
    function value(db, j, type, b) {
      if (localized(db, j)) return null;
      if (type === 0) {
        check2(b.at(-1) === 0, "Missing terminator");
        const s = b.subarray(0, -1).toString("latin1");
        return event(db, j) ? expand(s) : s;
      }
      if (type === 1) return b.readInt32LE();
      if (type === 3) return { uid: hex(b.readUInt32LE()), metadata: b.readUInt32LE(4) };
      if (type === 4) return b.readUInt8();
      throw Error("Unsupported FBS type " + type);
    }
    function encode(db, j, t, x) {
      if (t === 0) {
        const s = event(db, j) ? compile(x) : x;
        check2(typeof s === "string" && !/[\0\u0100-\uffff]/.test(s), "Invalid FBS string");
        return Buffer.from(s + "\0", "latin1");
      }
      if (t === 1) {
        check2(Number.isInteger(x), "Expected integer");
        const b = Buffer.alloc(4);
        b.writeInt32LE(x);
        return b;
      }
      if (t === 3) {
        check2(/^[A-F0-9]{8}$/.test(x.uid), "Invalid reference");
        return Buffer.concat([word(parseInt(x.uid, 16)), word(x.metadata)]);
      }
      if (t === 4) {
        check2(Number.isInteger(x) && x >= 0 && x <= 255, "Invalid byte");
        return Buffer.from([x]);
      }
      throw Error("Unknown field type " + t);
    }
    function unpack(db, data) {
      const rows = {};
      for (const { uid, cells } of native2.rows(data)) {
        check2(cells.length <= fields2[db].length, "Unknown schema " + uid);
        const row = { layout: cells.map((c) => [c.type, c.col]) };
        cells.forEach(({ type, offset, size }, j) => {
          if (!localized(db, j)) row[fields2[db][j]] = value(db, j, type, data.subarray(offset, offset + size));
        });
        rows[uid] = row;
      }
      return rows;
    }
    function diff(db, base, target) {
      const old = unpack(db, base), next = unpack(db, target);
      const layouts = [], records = {};
      for (const [uid, row] of Object.entries(next)) {
        const patch2 = {};
        for (const [k, v] of Object.entries(row)) {
          if (JSON.stringify(old[uid]?.[k]) === JSON.stringify(v)) continue;
          if (k === "layout") {
            let id = layouts.findIndex((x) => JSON.stringify(x) === JSON.stringify(v));
            if (id === -1) id = layouts.push(v) - 1;
            patch2.layout = id;
          } else patch2[k] = v;
        }
        if (Object.keys(patch2).length) records[uid] = patch2;
      }
      return { baseSHA256: hash(base), order: native2.rows(target).map((r) => r.uid), layouts, records };
    }
    function rebuild(db, base, source, text) {
      check2(hash(base) === source.baseSHA256, "Unexpected base for " + names[db]);
      const old = unpack(db, base), ids = new Set(source.order);
      check2(ids.size === source.order.length, "Duplicate UID");
      for (const uid of Object.keys(source.records)) check2(ids.has(uid), "Unordered record " + uid);
      const out = [word(ids.size)];
      for (const uid of ids) {
        check2(/^[A-F0-9]{8}$/.test(uid), "Invalid UID " + uid);
        const patch2 = source.records[uid] || {};
        const layout = patch2.layout === void 0 ? old[uid]?.layout : source.layouts[patch2.layout];
        check2(layout, "Missing layout " + uid);
        for (const key of Object.keys(patch2)) check2(key === "layout" || fields2[db].slice(0, layout.length).includes(key), "Unknown field " + uid + " " + key);
        const row = { ...old[uid], ...patch2 };
        out.push(word(parseInt(uid, 16)), word(layout.length));
        layout.forEach(([type, col], j) => {
          const key = fields2[db][j];
          try {
            const b = localized(db, j) ? Buffer.from(text[db + "-" + uid], "base64") : encode(db, j, type, row[key]);
            out.push(word(type), word(col), word(b.length), b);
          } catch (e) {
            throw Error(names[db] + " " + uid + " " + key + ": " + e.message);
          }
        });
      }
      const bytes = Buffer.concat(out);
      native2.rows(bytes);
      return bytes;
    }
    function run(action, sourceDir, baseDir, targetDir, textPath, localeDir) {
      check2(["import", "build"].includes(action), "Use import or build");
      const tables = {}, text = textPath ? read(textPath) : {};
      for (let db = 1; db <= 6; db++) {
        const source = path2.join(sourceDir, names[db] + ".json");
        const base = fs2.readFileSync(path2.join(baseDir, native2.filename(db)));
        const file = path2.join(targetDir, native2.filename(db));
        if (action === "import") {
          const target = fs2.readFileSync(file);
          save(source, diff(db, base, target));
        } else {
          const patch2 = read(source);
          const order = localeDir && path2.join(localeDir, names[db] + ".order.json");
          if (order && fs2.existsSync(order)) patch2.order = read(order);
          tables[db] = rebuild(db, base, patch2, text);
          fs2.writeFileSync(file, tables[db], { flag: "wx" });
        }
      }
      if (action === "build") console.log(native2.catalog(tables).scripts.length, "compiled event slots");
    }
    if (require.main === module2) run(...process.argv.slice(2));
    module2.exports = { diff, rebuild, expand, compile, fields: fields2, names, event, unpack, encode };
  }
});

// tables.cjs
var require_tables = __commonJS({
  "tables.cjs"(exports2, module2) {
    var fs2 = require("node:fs");
    var path2 = require("node:path");
    var { spawn } = require("node:child_process");
    var { createHash } = require("node:crypto");
    var native2 = require_native()(require_commands(), require_language());
    var { fields: fields2, names, event, unpack, encode } = require_campaign();
    var owner = fs2.existsSync(path2.join(__dirname, "profiler.mjs")) ? "../../.." : "../..";
    var home = path2.resolve(__dirname, owner);
    var adapter = path2.join(home, "GlobalMod/table_source.py");
    var hasCampaign = fs2.existsSync(adapter) && fs2.existsSync(path2.join(home, "ModdingTools/IDE/campaign.cjs")) && fs2.existsSync(path2.join(home, "GlobalMod/Campaign/Database/NPCs.json"));
    var ids = [1, 2, 3, 4, 5, 6];
    function project(root, request) {
      return new Promise((resolve, reject) => {
        const proc = spawn("python", [adapter], { windowsHide: true, env: { ...process.env, ZAN_GAME: root, PYTHONIOENCODING: "utf-8" } });
        let out = "", err = "";
        proc.stdout.setEncoding("utf8").on("data", (s) => out += s);
        proc.stderr.setEncoding("utf8").on("data", (s) => err += s);
        proc.on("error", reject);
        proc.stdin.on("error", reject);
        proc.once("close", (code) => {
          if (code) return reject(Error(err.trim().slice(-1100) || "Campaign compiler failed"));
          try {
            resolve(JSON.parse(out));
          } catch (e) {
            reject(e);
          }
        });
        proc.stdin.end(JSON.stringify(request));
      });
    }
    function codec(lang) {
      const decoder = new TextDecoder(lang === "ru" ? "windows-1251" : "windows-1252");
      const map = new Map(Array.from({ length: 256 }, (_, i) => [decoder.decode(Uint8Array.of(i)), i]));
      return { decode: (b) => decoder.decode(b), encode: (s) => Buffer.from([...s].map((c) => {
        if (!map.has(c) || c === "\0" || c === "\uFFFD") throw Error("Unsupported character U+" + c.codePointAt(0).toString(16).toUpperCase() + " for " + decoder.encoding);
        return map.get(c);
      }).concat(0)) };
    }
    function snapshot2(bytes, lang, source) {
      const tables = {}, code = codec(lang);
      for (const db of ids) {
        const data = bytes[db], values = unpack(db, data);
        const rows = native2.rows(data).map(({ uid, cells }) => {
          const row = values[uid], types = {};
          for (const [j, { type, offset, size }] of cells.entries()) {
            const key = fields2[db][j];
            if (type === 0 && !event(db, j)) {
              if (source && key === "text") {
                row.English = source.english[db + "-" + uid];
                row.Russian = source.russian[db + "-" + uid];
                types.English = types.Russian = "text";
                continue;
              }
              row[key] = code.decode(data.subarray(offset, offset + size - 1));
            }
            types[key] = event(db, j) ? "script" : { 0: "text", 1: "int", 3: "ref", 4: "byte" }[type];
          }
          delete row.layout;
          return { uid, types, row };
        });
        tables[db] = { name: names[db], rows };
      }
      const hash = createHash("sha256");
      for (const id of ids) hash.update(bytes[id]);
      return { tables, revision: source?.revision || hash.digest("hex"), hasCampaign };
    }
    function verify2(change, row) {
      let { value, key } = change;
      if (!row || !Object.hasOwn(row.types, key)) throw Error("Unknown field " + key);
      switch (row.types[key]) {
        case "ref":
          if (!/^[A-F0-9]{8}$/.test(value.uid) || value.metadata !== row.row[key].metadata) throw Error("Invalid reference");
          break;
        case "script":
          if (!Array.isArray(value) || !value.every((v) => typeof v === "string")) throw Error("Invalid script");
          break;
        case "byte":
        case "int":
          if (!Number.isInteger(value) || value < -2147483648 || value > 2147483647 || row.types[key] === "byte" && (value < 0 || value > 255)) throw Error("Invalid " + key + " for " + row.uid);
          break;
        case "text":
          if (typeof value !== "string" || value.includes("\0")) throw Error("Invalid string");
      }
    }
    function addRecords2(bytes, records, lang) {
      const code = codec(lang), files = {};
      const textIds = new Set(native2.rows(bytes[2]).map((r) => r.uid));
      for (const r of records) if (r.db === 2) textIds.add(r.uid);
      for (const db of ids) {
        const extra = records.filter((r) => r.db === db);
        if (!extra.length) continue;
        const base = bytes[db], rows = native2.rows(base), templates = new Map(rows.map((r) => [r.uid, r]));
        const columns = fields2[db].map((_, j) => new Set(rows.map((r) => r.cells[j]?.col)));
        if (db === 3) columns[13].add(8);
        const count = Buffer.alloc(4);
        count.writeUInt32LE(rows.length + extra.length);
        const chunks = [count, base.subarray(4)];
        let size = base.length;
        for (const record of extra) {
          const { uid, template, values, columns: overrides = {} } = record;
          const ref = templates.get(template);
          if (typeof template !== "string" || !ref || templates.has(uid) || !values || typeof values !== "object" || Array.isArray(values) || !overrides || typeof overrides !== "object" || Array.isArray(overrides) || Object.keys(record).some((k) => !["db", "uid", "template", "values", "columns"].includes(k)))
            throw Error("Invalid template or existing record " + db + "-" + uid);
          const types = {};
          ref.cells.forEach(({ type }, j) => {
            types[fields2[db][j]] = event(db, j) ? "script" : { 0: "text", 1: "int", 3: "ref", 4: "byte" }[type];
          });
          for (const key of [...Object.keys(values), ...Object.keys(overrides)])
            if (!Object.hasOwn(types, key)) throw Error("Unknown field " + key);
          const header = Buffer.alloc(8);
          header.writeUInt32LE(parseInt(uid, 16));
          header.writeUInt32LE(ref.cells.length, 4);
          chunks.push(header);
          size += 8;
          ref.cells.forEach(({ type, col, offset, size: length }, j) => {
            const key = fields2[db][j];
            if (Object.hasOwn(overrides, key)) {
              col = overrides[key];
              if (!columns[j].has(col)) throw Error("Invalid column " + key);
            }
            let data = base.subarray(offset, offset + length);
            if (Object.hasOwn(values, key)) {
              const value = values[key];
              if (type === 3) {
                if (!value || typeof value.uid !== "string" || !textIds.has(value.uid)) throw Error("Missing text reference " + uid + " " + key);
              } else verify2({ key, value }, { uid, types });
              try {
                data = type === 0 && !event(db, j) ? code.encode(value) : encode(db, j, type, value);
              } catch (e) {
                throw Error(db + "-" + uid + "-" + key + " " + e.message);
              }
            }
            size += 12 + data.length;
            if (size > 33554432) throw Error("Table too large " + db);
            const cell = Buffer.alloc(12);
            cell.writeUInt32LE(type);
            cell.writeUInt32LE(col, 4);
            cell.writeUInt32LE(data.length, 8);
            chunks.push(cell, data);
          });
        }
        bytes[db] = Buffer.concat(chunks);
        native2.rows(bytes[db]);
        files[native2.filename(db)] = bytes[db];
      }
      return files;
    }
    function patch2(bytes, changes, lang) {
      const files = {}, code = codec(lang);
      for (const db of ids) {
        const edits = changes.filter((c) => c.db === db);
        if (!edits.length) continue;
        const base = bytes[db], rows = new Map(native2.rows(base).map((r) => [r.uid, r]));
        const replacements = edits.map(({ uid, key, value }) => {
          const j = fields2[db].indexOf(key);
          const { offset, size, type } = rows.get(uid).cells[j];
          let b;
          try {
            b = type === 0 && !event(db, j) ? code.encode(value) : encode(db, j, type, value);
          } catch (e) {
            throw Error(db + "-" + uid + "-" + key + " " + e.message);
          }
          return { offset, size, b };
        }).sort((a, b) => a.offset - b.offset);
        let at = 0;
        const chunks = [];
        for (const { offset, size, b } of replacements) {
          if (offset - 4 < at) throw Error("Duplicate change");
          const length = Buffer.alloc(4);
          length.writeUInt32LE(b.length);
          chunks.push(base.subarray(at, offset - 4), length, b);
          at = offset + size;
        }
        const result = Buffer.concat([...chunks, base.subarray(at)]);
        native2.rows(result);
        files[native2.filename(db)] = result.toString("base64");
      }
      return files;
    }
    function markOverrides(root, bytes, tables) {
      let deployed;
      try {
        const manifest = JSON.parse(fs2.readFileSync(path2.join(root, "vortex.deployment.root.json"), "utf8"));
        deployed = new Map(manifest.files.map((f) => [f.relPath.replaceAll("\\", "/").toLowerCase(), f.source]));
      } catch {
        return;
      }
      for (const db of ids) {
        const file = native2.filename(db), source = deployed.get(file.toLowerCase());
        if (!source) continue;
        try {
          const backup = fs2.readFileSync(path2.join(root, file + ".vortex_backup"));
          if (backup.equals(bytes[db])) continue;
          const original = new Map(native2.rows(backup).map((r) => [r.uid, r.cells]));
          const table = tables[db];
          table.mod = source;
          for (const [i, { uid, cells }] of native2.rows(bytes[db]).entries()) {
            const before = original.get(uid);
            const keys = [];
            for (const [j, c] of cells.entries()) {
              const prev = before?.[j];
              if (!prev || prev.type !== c.type || !bytes[db].subarray(c.offset, c.offset + c.size).equals(backup.subarray(prev.offset, prev.offset + prev.size))) keys.push(fields2[db][j]);
            }
            if (keys.length) table.rows[i].modKeys = keys;
          }
        } catch {
          continue;
        }
      }
    }
    var saving = false;
    async function handle(root, request) {
      const { op, mode, lang, changes, revision } = request;
      const campaign = mode === "campaign";
      if (campaign && !hasCampaign) throw Error("Campaign project unavailable");
      if (!["en", "ru"].includes(lang)) throw Error("Invalid encoding");
      if (op === "build" && campaign) return project(root, { op, lang, revision });
      const src = campaign ? await project(root, { op: "open" }) : null;
      const bytes = Object.fromEntries(ids.map((i) => [i, src ? Buffer.from(src.tables[i], "base64") : fs2.readFileSync(path2.join(root, native2.filename(i)))]));
      const state = snapshot2(bytes, lang, src);
      if (op === "open") {
        if (!campaign) markOverrides(root, bytes, state.tables);
        return state;
      }
      if (revision !== state.revision) throw Error("Source changed on disk. Reload before editing.");
      if (op !== "save" || !Array.isArray(changes) || !changes.length) throw Error("Invalid changes");
      for (const c of changes) {
        if (!ids.includes(c.db)) throw Error("Unknown table");
        verify2(c, state.tables[c.db].rows.find((r) => r.uid === c.uid));
      }
      if (!campaign) return { files: patch2(bytes, changes, lang) };
      if (saving) throw Error("A campaign save is already running.");
      saving = true;
      try {
        return await project(root, { op, changes, revision });
      } finally {
        saving = false;
      }
    }
    module2.exports = { handle, snapshot: snapshot2, verify: verify2, addRecords: addRecords2, patch: patch2, hasCampaign };
  }
});

// author.cjs
var require_author = __commonJS({
  "author.cjs"(exports2, module2) {
    "use strict";
    function emit(name, arity, args) {
      if (args.length !== arity || !args.every((x) => Number.isInteger(x) && x >= -2147483648 && x <= 2147483647))
        throw Error("Invalid arguments for " + name);
      return [name, ...args].join(".");
    }
    function branch(test, yes, no) {
      if (!Array.isArray(yes) || no !== void 0 && !Array.isArray(no)) throw Error("Expected command lists");
      return [test, ...yes, ...no ? ["else", ...no] : [], "endIf"];
    }
    function randomDeck(options) {
      if (!Array.isArray(options) || options.length < 2 || options.length > 10) throw Error("Expected 2-10 decks");
      const init = ["gotoRandomLabel." + options.length + ".0"];
      for (const [i, { fairy, slot, level, spells = [] }] of options.entries()) {
        if (fairy < 0 || slot < 0 || slot > 4 || level < 1 || level > 61) throw Error("Invalid encounter");
        init.push("label." + i, emit("defaultWizForm", 3, [fairy, slot, level]));
        for (const [pos, id] of spells) init.push(emit("spell", 3, [slot, pos, id]));
        init.push("goto.10");
      }
      return [...init, "label.10", ""];
    }
    module2.exports = {
      randomDeck,
      ifState: (n, yes, no) => branch(emit("ifNpcModifierHasValue", 1, [n]), yes, no),
      setState: (n) => emit("setNpcModifier", 3, [-1, -1, n]),
      hasCards: (args, yes, no) => branch(emit("ifPlayerHasCards", 3, args), yes, no),
      reward: (...args) => emit("givePlayerCards", 3, args),
      fight: (...args) => emit("fight", 2, args)
    };
  }
});

// scenes.cjs
var require_scenes = __commonJS({
  "scenes.cjs"(exports2, module2) {
    "use strict";
    var fs2 = require("node:fs");
    var path2 = require("node:path");
    var { createHash } = require("node:crypto");
    var marker = Buffer.from("\n\0\0\0[Triggers]");
    var shapes = ["box", "sphere", "point"];
    var digest = (b) => createHash("sha256").update(b).digest("hex");
    function check2(ok, msg) {
      if (!ok) throw Error(msg);
    }
    function split(data) {
      const start = data.indexOf(marker);
      check2(start >= 0 && start === data.lastIndexOf(marker), "Missing or ambiguous triggers");
      const head = data.subarray(0, start + marker.length);
      let at = head.length;
      const word = () => {
        check2(at + 4 <= data.length, "Truncated trigger");
        const v = data.readUInt32LE(at);
        at += 4;
        return v;
      };
      const rows = /* @__PURE__ */ new Map(), seen = /* @__PURE__ */ new Map();
      const count = word();
      check2(count <= 65535, "Too many triggers");
      for (let n = 0; n < count; n++) {
        const pos = at, id = word(), shape = word();
        check2(shape < 3, "Invalid trigger shape");
        at += 36;
        const len = word();
        at += len + [24, 16, 12][shape];
        check2(at <= data.length, "Truncated trigger");
        const index = seen.get(id) || 0;
        seen.set(id, index + 1);
        rows.set(id + ":" + index, data.subarray(pos, at));
      }
      check2(data[at + 4] === 91, "Missing scene section");
      return { head, tail: data.subarray(at), rows };
    }
    function encode(row) {
      const parts = [];
      function word(x) {
        check2(Number.isInteger(x) && x >= 0 && x <= 4294967295, "Invalid trigger integer");
        const b = Buffer.alloc(4);
        b.writeUInt32LE(x);
        parts.push(b);
      }
      function float(x) {
        check2(Number.isFinite(x) && Number.isFinite(Math.fround(x)), "Invalid trigger float");
        const b = Buffer.alloc(4);
        b.writeFloatLE(x);
        parts.push(b);
      }
      function vector(x, n, write) {
        check2(Array.isArray(x) && x.length === n, "Invalid trigger vector");
        x.forEach(write);
      }
      word(row.id);
      word(shapes.indexOf(row.shape));
      word(row.look);
      vector(row.direction, 3, float);
      word(row.kind);
      vector(row.args, 4, word);
      check2(typeof row.text === "string" && !/[^\x00-\xff]/.test(row.text), "Invalid trigger text encoding");
      const text = Buffer.from(row.text, "latin1");
      word(text.length);
      parts.push(text);
      vector(row.position, 3, float);
      if (row.shape === "box") vector(row.end, 3, float);
      if (row.shape === "sphere") float(row.radius);
      return Buffer.concat(parts);
    }
    function combineScenes(root, mods, files, report, readBase) {
      const scenes = /* @__PURE__ */ new Map();
      for (const { modId, scenes: entries = [] } of mods) for (const { name, sha256, edits } of entries) {
        check2(typeof name === "string" && /^s[cd]_\d{4}( - [\p{L} ]+)?$/u.test(name) && name.length <= 90 && !name.endsWith(" "), "Invalid scene name");
        const file = "Resources/Worlds/" + name + ".scn";
        if (!scenes.has(file)) {
          const data = readBase ? readBase(file) : fs2.readFileSync(path2.join(root, file));
          scenes.set(file, { ...split(data), hash: digest(data), owners: /* @__PURE__ */ new Map() });
        }
        const { hash, rows, owners } = scenes.get(file);
        check2(sha256 === hash && Array.isArray(edits) && edits.length, "Scene base changed or missing edits " + name);
        for (const e of edits) {
          const key = e.key;
          check2(typeof key === "string" && /^(0|[1-9]\d{0,9}):(0|[1-9]\d{0,4})$/.test(key), "Invalid trigger key");
          const exists = rows.has(key);
          check2(exists || e.value != null, "Missing trigger " + key);
          check2(exists ? e.before === void 0 : e.before == null || rows.has(e.before), "Invalid insertion anchor " + key);
          check2(e.value === null || e.value.id === Number(key.split(":")[0]), "Trigger ID mismatch");
          const prev = owners.get(key);
          check2(!prev || readBase && prev.id !== modId, "Trigger conflict " + name + " " + key);
          if (prev) report.push(name + " " + key + " " + prev.id + " -> " + modId);
          owners.set(key, { id: modId, before: e.before ?? null, data: e.value === null ? null : encode(e.value) });
        }
      }
      for (const [file, { head, tail, rows, owners }] of scenes) {
        const before = /* @__PURE__ */ new Map(), result = [];
        for (const [key, e] of owners) if (!rows.has(key)) {
          if (!before.has(e.before)) before.set(e.before, []);
          before.get(e.before).push(e.data);
        }
        for (const [key, base] of rows) {
          result.push(...before.get(key) || []);
          const data2 = owners.has(key) ? owners.get(key).data : base;
          if (data2) result.push(data2);
        }
        result.push(...before.get(null) || []);
        check2(result.length <= 65535, "Too many merged triggers");
        const count = Buffer.alloc(4);
        count.writeUInt32LE(result.length);
        const data = Buffer.concat([head, count, ...result, tail]);
        split(data);
        files[file] = data;
      }
    }
    module2.exports = { combineScenes, split, encode };
  }
});

// rules.cjs
var require_rules = __commonJS({
  "rules.cjs"(exports2, module2) {
    "use strict";
    var api = require_author();
    var fail = (msg) => {
      throw Error(msg);
    };
    function fields2(value, names) {
      if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some((k) => !names.includes(k))) fail("Unknown rule field");
    }
    function number(x, min = -2147483648, max = 2147483647) {
      if (!Number.isInteger(x) || x < min || x > max) fail("Invalid rule number");
      return x;
    }
    function key(x) {
      if (typeof x !== "string" || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(x)) fail("Invalid variable name");
      return x;
    }
    function stateFile(mods) {
      const lines = [];
      for (const m of mods) {
        const keys = /* @__PURE__ */ new Set();
        for (const h of m.handlers || []) if (h.quest?.defeat) {
          const q = h.quest;
          if (m.modId.length > 57 || keys.has(q.key)) fail("Invalid or duplicate quest key");
          keys.add(key(q.key));
          lines.push([0, "script." + key(m.modId), q.key, "npc", number(q.scene, 1, 9999), "*", number(q.trigger, 0, 65535)].join(" "));
        }
        if (m.state === void 0) continue;
        if (!Array.isArray(m.state) || !m.state.length || m.state.length + keys.size > 128 || m.modId.length > 57) fail("Invalid state rules");
        for (const rule of m.state) {
          if (keys.has(rule.key)) fail("Quest mirror is read-only");
          fields2(rule, ["event", "key", "set", "add", "when"]);
          const event = ["", "NewGame", "LoadGame", "Saving"].indexOf(rule.event);
          if (event < 1 || "set" in rule === "add" in rule) fail("Expected one state action");
          const op = "set" in rule ? "set" : "add";
          if (rule.when !== void 0) fields2(rule.when, ["key", "equals"]);
          lines.push([
            event,
            "script." + key(m.modId),
            key(rule.key),
            op,
            number(rule[op]),
            rule.when ? key(rule.when.key) : "*",
            rule.when ? number(rule.when.equals) : 0
          ].join(" "));
        }
      }
      if (!lines.length) return;
      const data = Buffer.from("ZANRULES1\n" + lines.join("\n") + "\n");
      if (data.length > 65536 || lines.length > 512) fail("Too many state rules");
      return data;
    }
    function item(value, items) {
      fields2(value, ["item", "amount"]);
      const id = number(value.item, 0, 65535);
      if (!items?.has(id)) fail("Unknown item " + id);
      return [number(value.amount ?? 1, 1, 999), 0, id];
    }
    function interaction(handler, commands, catalog) {
      const { uid, quest, when } = handler;
      if (handler.event !== "NpcInteraction") fail("Conditions require NpcInteraction");
      if (quest !== void 0) {
        fields2(quest, ["from", "to", "reward"]);
        const from = number(quest.from, 0, 254), to = number(quest.to, 1, 255);
        if (from >= to) fail("Quest stage must advance");
        if (catalog.scripts.some((s) => s.uid === uid && /^[UV]\./m.test(s.source))) fail("Original NPC already uses quest state " + uid);
        if (quest.reward !== void 0) commands = [...commands, api.reward(...item(quest.reward, catalog.items))];
        commands = api.ifState(from, [...commands, api.setState(to)]);
      }
      if (when !== void 0) commands = api.hasCards(item(when, catalog.items), commands);
      return commands;
    }
    function linked(handler, commands, catalog) {
      const { uid, quest: q, when } = handler, d = q.defeat;
      fields2(q, ["key", "scene", "trigger", "defeat", "reward"]);
      fields2(d, ["uid", "scene", "trigger", "expected"]);
      key(q.key);
      if (handler.event !== "NpcInteraction" || typeof d.uid !== "string" || !/^[A-F0-9]{8}$/.test(d.uid) || uid === d.uid || q.scene === d.scene)
        fail("Expected distinct quest actors in different scenes");
      for (const actor of [q, d]) {
        number(actor.scene, 1, 9999);
        number(actor.trigger, 0, 65535);
        const target = actor === q ? uid : d.uid;
        if (catalog.scripts.some((s) => s.uid === target && /^[UV]\./m.test(s.source))) fail("Original NPC already uses quest state " + target);
        const write = "V." + actor.scene + "." + actor.trigger + ".";
        if (catalog.scripts.some((s) => s.source.split("\n").some((line) => line.startsWith(write)))) fail("Scene modifier in use " + target);
      }
      const set = (actor, value) => "setNpcModifier." + actor.scene + "." + actor.trigger + "." + value;
      const start = api.ifState(0, [...commands, api.setState(1), set(d, 1)]);
      const finish = api.ifState(2, [api.reward(...item(q.reward, catalog.items)), api.setState(3)]);
      return {
        giver: [...finish, ...when ? api.hasCards(item(when, catalog.items), start) : start],
        defeat: api.ifState(1, [set(q, 2), api.setState(2)])
      };
    }
    function checkPlacements(mods, read) {
      for (const m of mods) for (const h of m.handlers || []) if (h.quest?.defeat) {
        for (const a of [{ ...h.quest, uid: h.uid }, h.quest.defeat]) {
          const file = "Resources/Worlds/sc_" + String(a.scene).padStart(4, "0") + ".scn";
          const rows = require_scenes().split(read(file)).rows;
          const row = rows.get(a.trigger + ":0");
          if (!row || rows.has(a.trigger + ":1") || row.readUInt32LE(24) !== 3 || row.readUInt32LE(28) !== parseInt(a.uid, 16) || row.readUInt32LE(32) !== 0)
            fail("Quest placement changed " + file + " " + a.trigger);
        }
      }
    }
    module2.exports = { stateFile, interaction, linked, checkPlacements };
  }
});

// events.cjs
var require_events = __commonJS({
  "events.cjs"(exports2, module2) {
    "use strict";
    var events = /* @__PURE__ */ new Map([
      ["ItemUsed", { type: "Item", command: /^modifyWizform\.[01]\.[1-9]\d{0,8}$/ }],
      ["NpcInteraction", { type: "Trigger", command: /^say\.[0-9A-F]{8}\.[01]$/ }],
      ["NpcModelReady", { type: "Init", command: /^startActorEffect\.[01]$/ }],
      ["NpcDefeated", { type: "Defeated", command: /^(?:playSound\.0|say\.[0-9A-F]{8}\.[01])$/ }]
    ]);
    function fields2(value, allowed, where) {
      if (!value || typeof value !== "object" || Array.isArray(value))
        throw Error("Expected object at " + where);
      for (const key of Object.keys(value))
        if (!allowed.includes(key)) throw Error("Unknown field " + key + " at " + where);
    }
    function compose(catalog, mods) {
      if (!Array.isArray(mods) || !mods.length) throw Error("No event mods supplied");
      const slots = new Map(catalog.scripts.map((s) => [s.type + ":" + s.uid, s]));
      const owners = /* @__PURE__ */ new Set();
      const groups = /* @__PURE__ */ new Map(), quests = /* @__PURE__ */ new Set();
      for (const mod of mods) {
        fields2(mod, ["version", "modId", "handlers"], "event mod");
        const { version: version2, modId, handlers } = mod;
        if (version2 !== 1 || typeof modId !== "string" || !/^[a-z0-9][a-z0-9.-]{0,63}$/.test(modId) || !Array.isArray(handlers) || !handlers.length)
          throw Error("Invalid v1 event mod: " + modId);
        if (owners.has(modId)) throw Error("Duplicate mod: " + modId);
        owners.add(modId);
        const generated = /* @__PURE__ */ new Map();
        const queue = [...handlers];
        for (const handler of queue) {
          fields2(handler, ["event", "uid", "expected", "order", "commands", "when", "quest"], modId);
          const { event, uid, expected, order = 0, commands = [] } = handler;
          const where = modId + " / " + event + " / " + uid;
          const spec = events.get(event);
          if (!spec) throw Error("Unsupported event: " + where);
          const slot = slots.get(spec.type + ":" + uid);
          if (typeof uid !== "string" || !/^[0-9A-F]{8}$/.test(uid) || !slot)
            throw Error("Missing native script: " + where);
          const base = slot.source.replaceAll("\r\n", "\n");
          if (typeof expected !== "string" || expected.replaceAll("\r\n", "\n") !== base)
            throw Error("Base script changed or expected missing: " + where);
          if (!Number.isSafeInteger(order) || !Array.isArray(commands) || !commands.length && !handler.quest && !generated.has(handler))
            throw Error("Invalid order or commands: " + where);
          for (const line of commands) {
            if (typeof line !== "string" || !spec.command.test(line))
              throw Error("Unsupported event command at " + where + ": " + line);
          }
          let actions = generated.get(handler) || commands;
          if (handler.quest !== void 0 || handler.when !== void 0) {
            if (handler.quest !== void 0) {
              if (quests.has(uid)) throw Error("Quest state conflict " + uid);
              quests.add(uid);
            }
            if (handler.quest?.defeat) {
              const d = handler.quest.defeat;
              const pair = require_rules().linked(handler, commands, catalog);
              if (quests.has(d.uid)) throw Error("Quest state conflict " + d.uid);
              quests.add(d.uid);
              const next = { event: "NpcDefeated", uid: d.uid, expected: d.expected, order };
              generated.set(next, pair.defeat);
              queue.push(next);
              actions = pair.giver;
            } else actions = require_rules().interaction(handler, commands, catalog);
          }
          let offset = 0;
          if (event === "NpcModelReady") {
            const model = /^C\.[\w-]+\n/.exec(base);
            if (!model || /^(?:C|g)\./m.test(base.slice(model[0].length)))
              throw Error("Expected one leading model and no existing actor effect: " + where);
            offset = model[0].length;
          }
          if (!groups.has(slot.id)) groups.set(slot.id, { base, offset, subscribers: /* @__PURE__ */ new Map() });
          const { subscribers } = groups.get(slot.id);
          if (subscribers.has(modId)) throw Error("Duplicate handler: " + where);
          if (event === "NpcModelReady" && (subscribers.size || commands.length !== 1))
            throw Error("Actor effect conflict: " + [...subscribers.keys(), modId].join(", ") + " / " + uid);
          subscribers.set(modId, { modId, order, commands: actions });
        }
      }
      const scripts = [];
      for (const id of [...groups.keys()].sort()) {
        const { base, offset, subscribers } = groups.get(id);
        const ordered = [...subscribers.values()].sort((a, b) => a.order - b.order || (a.modId < b.modId ? -1 : a.modId > b.modId ? 1 : 0));
        const inserted = ordered.flatMap((s) => s.commands).join("\n") + "\n";
        scripts.push({ id, expected: base, offset, source: base.slice(0, offset) + inserted + base.slice(offset) });
      }
      return { version: 1, scripts };
    }
    module2.exports = { compose };
  }
});

// asset-merge.cjs
var require_asset_merge = __commonJS({
  "asset-merge.cjs"(exports2, module2) {
    "use strict";
    var fs2 = require("node:fs");
    var path2 = require("node:path");
    var hash = (b) => require("node:crypto").createHash("sha256").update(b).digest("hex");
    function base(root, name, readBase) {
      if (typeof name !== "string" || !/^Resources\/(?:Textures\/(?:[\w-]+\/)*[\w-]+\.(?:bmp|dds)|Audio\/(?:[\w-]+\/)*[\w-]+\.wav)$/i.test(name)) throw Error("Unsupported asset path " + name);
      if (readBase) return readBase(name);
      const file = path2.join(root, name);
      if (fs2.statSync(file).size > 33554432) throw Error("Asset exceeds 32 MiB");
      return fs2.readFileSync(file);
    }
    function layout(b, name) {
      if (/\.wav$/i.test(name)) {
        if (b.toString("latin1", 0, 4) !== "RIFF" || b.toString("latin1", 8, 12) !== "WAVE" || b.readUInt32LE(4) !== b.length - 8) throw Error("Invalid WAV");
        return null;
      }
      if (/\.bmp$/i.test(name) && b.toString("latin1", 0, 2) === "BM" && b.readUInt32LE(14) === 40 && b.readUInt32LE(30) === 0) {
        const start = b.readUInt32LE(10), unit = b.readUInt16LE(28) / 8, width = b.readInt32LE(18), height = Math.abs(b.readInt32LE(22));
        const stride = Math.ceil(width * unit / 4) * 4;
        if (start >= 54 && width > 0 && height > 0 && [3, 4].includes(unit) && start + stride * height <= b.length) return { start, unit, width, height, stride };
      }
      if (/\.dds$/i.test(name) && b.toString("latin1", 0, 4) === "DDS " && b.readUInt32LE(4) === 124 && b.readUInt32LE(84) === 0 && b.readUInt32LE(88) === 32 && b.length % 4 === 0 && b.length > 128)
        return { start: 128, unit: 4, width: (b.length - 128) / 4, height: 1, stride: b.length - 128 };
      throw Error("Expected uncompressed BMP or 32-bit DDS " + name);
    }
    function generate(root, modId, name, edited, out) {
      const original = base(root, name), b = fs2.readFileSync(edited), l = layout(original, name);
      const asset = { name, expected: hash(original) };
      if (!l) {
        layout(b, name);
        asset.audio = b.toString("base64");
      } else {
        const { start, width, height, stride, unit } = l;
        if (b.length !== original.length || !b.subarray(0, start).equals(original.subarray(0, start))) throw Error("Texture layout changed");
        const runs = asset.runs = [];
        for (let y = 0; y < height; y++) {
          let first = -1;
          for (let x = 0; x <= width; x++) {
            const at = start + y * stride + x * unit;
            if (x < width && !b.subarray(at, at + unit).equals(original.subarray(at, at + unit))) {
              if (first < 0) first = at;
            } else if (first >= 0) {
              runs.push([first, b.subarray(first, at).toString("base64")]);
              first = -1;
            }
          }
        }
        if (!runs.length) throw Error("No changed pixels");
      }
      fs2.writeFileSync(out, JSON.stringify({ version: 1, modId, assets: [asset] }), { flag: "wx" });
    }
    function combine(root, mods, files, report, readBase) {
      const seen = /* @__PURE__ */ new Map();
      let total = 0;
      for (const [index, { assets = [], modId }] of mods.entries()) for (const { name, expected, runs, audio } of assets) {
        const key = name.toLowerCase();
        if (!seen.has(key)) {
          const src = base(root, name, readBase), l2 = layout(src, name);
          total += src.length;
          if (total > 67108864) throw Error("Combined assets exceed 64 MiB");
          const data2 = Buffer.from(src);
          seen.set(key, { name, l: l2, data: data2, hash: hash(src), owners: l2 ? new Uint8Array(Math.ceil(src.length / l2.unit)) : null });
          files[name] = data2;
        }
        const item = seen.get(key), { l, data, owners } = item;
        if (expected !== item.hash) throw Error(modId + " asset base changed " + name);
        if (!l) {
          if (typeof audio !== "string" || runs !== void 0) throw Error("Expected one WAV");
          const wav = Buffer.from(audio, "base64");
          layout(wav, name);
          if ((!readBase || item.owner === modId) && item.owner && !files[item.name].equals(wav)) throw Error(name + " conflict: " + item.owner + " / " + modId);
          item.owner = modId;
          files[item.name] = wav;
          report.push(modId + " \xB7 " + name);
          continue;
        }
        if (!Array.isArray(runs) || !runs.length || audio !== void 0) throw Error("Missing pixels " + name);
        let count = 0;
        for (const [at, value] of runs) {
          const b = Buffer.from(value, "base64"), row = Math.floor((at - l.start) / l.stride), x = at - l.start - row * l.stride;
          if (!Number.isSafeInteger(at) || row < 0 || row >= l.height || x % l.unit || !b.length || b.length % l.unit || x + b.length > l.width * l.unit) throw Error("Invalid pixel range " + name);
          for (let j = 0; j < b.length; j += l.unit) {
            const p = at + j, k = Math.floor(p / l.unit), owner = owners[k];
            if ((!readBase || owner === index + 1) && owner && !data.subarray(p, p + l.unit).equals(b.subarray(j, j + l.unit))) throw Error(name + " byte " + p + " conflict: " + mods[owner - 1].modId + " / " + modId);
            owners[k] = index + 1;
            count++;
          }
          b.copy(data, at);
        }
        report.push(modId + " \xB7 " + name + " \xB7 " + count + " pixels");
      }
    }
    module2.exports = { generate, combine };
  }
});

// db.cjs
var require_db = __commonJS({
  "db.cjs"(exports2, module2) {
    var fs2 = require("node:fs");
    var path2 = require("node:path");
    var native2 = require_native()(require_commands(), require_language());
    var game = path2.resolve(__dirname, "../..");
    var root = process.env.ZAN_GAME || (fs2.existsSync(path2.join(game, native2.filename(4))) ? game : "G:/SteamLibrary/steamapps/common/ZanZarah");
    var tables = Object.fromEntries([4, 5, 6].map((id) => [id, fs2.readFileSync(path2.join(root, native2.filename(id)))]));
    try {
      tables[2] = fs2.readFileSync(path2.join(root, native2.filename(2)));
    } catch {
    }
    module2.exports = { ...native2.catalog(tables), tables, native: native2, root, rows: (id) => native2.rows(tables[id]) };
  }
});

// merge.cjs
var fs = require("node:fs");
var path = require("node:path");
var { isDeepStrictEqual: same } = require("node:util");
var { snapshot, verify, addRecords, patch } = require_tables();
var { fields } = require_campaign();
var native = require_native()(require_commands(), require_language());
var version = /^(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})$/;
var idPattern = /^[a-z0-9][a-z0-9.-]{0,63}$/;
function check(ok, msg) {
  if (!ok) throw Error(msg);
}
function supports(actual, min) {
  if (!actual || !version.test(min)) return false;
  const a = actual.split("."), b = min.split(".");
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return +a[i] > +b[i];
  return true;
}
function inputs(entries, ordered) {
  check(Array.isArray(entries) && entries.length && entries.length <= 128, "Select 1\u2013128 source files");
  const ids = /* @__PURE__ */ new Map();
  const mods = entries.map(({ name, mod }) => {
    const id = mod.modId ?? name.toLowerCase().replace(/\.(zan|events|mod)\.json$|\.json$/, "");
    check(typeof id === "string" && idPattern.test(id) && mod.version === 1, "Invalid v1 mod " + id);
    check(!ids.has(id), "Duplicate mod " + id);
    const release = mod.release ?? "1.0.0";
    check(typeof release === "string" && version.test(release), "Invalid release " + id);
    ids.set(id, release);
    for (const key of Object.keys(mod)) check(["version", "modId", "release", "requires", "handlers", "database", "scripts", "assets", "scenes", "state"].includes(key), id + " unknown field " + key);
    check(["scripts", "handlers", "assets", "scenes", "state"].some((k) => mod[k]?.length) || mod.database?.changes?.length || mod.database?.add?.length || mod.database?.sequence?.length, "Empty mod " + id);
    for (const k of ["scripts", "handlers", "assets", "scenes", "state"]) if (k in mod) check(Array.isArray(mod[k]), id + " invalid " + k);
    if (mod.database) {
      const { add = [], changes = [] } = mod.database;
      check(Array.isArray(add) && Array.isArray(changes) && (add.length + changes.length > 0 || mod.database.sequence?.length) && add.length <= 4096, id + " invalid database");
      const seen = /* @__PURE__ */ new Set();
      for (const { db, uid } of add) {
        check(Number.isInteger(db) && db >= 1 && db <= 6 && typeof uid === "string" && /^[A-F0-9]{8}$/.test(uid) && !seen.has(db + "-" + uid), id + " invalid or duplicate record " + uid);
        seen.add(db + "-" + uid);
      }
      return { ...mod, modId: id, database: { ...mod.database, add, changes } };
    }
    return { ...mod, modId: id };
  });
  if (!ordered) mods.sort((a, b) => a.modId < b.modId ? -1 : 1);
  for (const { modId, requires = {} } of mods) {
    check(requires && typeof requires === "object" && !Array.isArray(requires), "Invalid requirements " + modId);
    for (const [id, min] of Object.entries(requires))
      check(id !== modId && typeof min === "string" && supports(ids.get(id), min), modId + " needs " + id + " >= " + min + " (selected " + (ids.get(id) || "none") + ")");
  }
  return mods;
}
function resolveOrder(mods, report) {
  const owners = /* @__PURE__ */ new Map();
  const slots = { ItemUsed: "4-use", NpcInteraction: "5-trigger", NpcModelReady: "5-init", NpcDefeated: "5-defeated" };
  for (let order = mods.length - 1; order >= 0; order--) {
    const m = mods[order], seen = /* @__PURE__ */ new Set();
    const keep = (key, shared = false) => {
      check(!seen.has(key), m.modId + " duplicate " + key);
      seen.add(key);
      const prior = owners.get(key);
      if (!prior) owners.set(key, { id: m.modId, shared });
      else if (!shared || !prior.shared) {
        report.push(key + " \xB7 " + m.modId + " \u2192 " + prior.id);
        return false;
      }
      return true;
    };
    if (m.database) {
      const changes = m.database.changes.filter((c) => keep([c.db, c.key, c.uid].join("-")));
      m.database = { ...m.database, changes };
    }
    if (m.scripts) m.scripts = m.scripts.filter((s) => {
      const [db, uid, j] = s.id.split("-");
      check((db === "4" || db === "5") && fields[db][j], m.modId + " invalid script");
      return keep([db, fields[db][j], uid].join("-"));
    });
    if (m.handlers) m.handlers = m.handlers.filter((h) => {
      check(Object.hasOwn(slots, h.event), m.modId + " invalid event");
      if (h.quest?.defeat) {
        const target = h.quest.defeat.uid;
        const keys = ["5-quest-" + h.uid, "5-quest-" + target, "5-trigger-" + h.uid, "5-defeated-" + target];
        const collision = keys.find((k) => owners.has(k) && !owners.get(k).shared);
        if (collision) {
          check(owners.get(collision).id !== m.modId, "Duplicate quest owner " + collision);
          report.push(collision + " " + m.modId + " -> " + owners.get(collision).id);
          return false;
        }
        keep("5-quest-" + target);
        keep("5-defeated-" + target, true);
      }
      if (!keep(slots[h.event] + "-" + h.uid, h.event !== "NpcModelReady")) return false;
      return h.quest === void 0 || keep("5-quest-" + h.uid);
    }).map((h) => ({ ...h, order }));
  }
}
function sequence(bytes, mods, readBase, report) {
  const plans = /* @__PURE__ */ new Map();
  for (const m of mods) {
    const layouts = m.database?.sequence ?? [];
    check(Array.isArray(layouts), "Invalid table sequence");
    for (const plan of layouts) {
      const { db } = plan;
      check(Number.isInteger(db) && db >= 1 && db <= 6, "Invalid sequence table");
      const prior = plans.get(db);
      check(!prior || readBase && prior.id !== m.modId, "Table sequence conflict " + db);
      if (prior) report.push("sequence " + db + " " + prior.id + " -> " + m.modId);
      plans.set(db, { ...plan, id: m.modId });
    }
  }
  function reorder(db, order) {
    const data = bytes[db], parts = /* @__PURE__ */ new Map();
    for (const { uid, cells } of native.rows(data)) {
      const last = cells.at(-1);
      parts.set(uid, data.subarray(cells[0].offset - 20, last.offset + last.size));
    }
    const header = Buffer.alloc(4);
    header.writeUInt32LE(order.length);
    bytes[db] = Buffer.concat([header, ...order.map((uid) => parts.get(uid))]);
  }
  for (const [db, { sha256, remove = [], order }] of plans) {
    check(require("node:crypto").createHash("sha256").update(bytes[db]).digest("hex") === sha256, "Sequence base changed " + db);
    const ids = native.rows(bytes[db]).map((r) => r.uid), drop = new Set(remove);
    check(Array.isArray(remove) && drop.size === remove.length && remove.every((k) => ids.includes(k)), "Invalid removal " + db);
    check(Array.isArray(order) && order.length && new Set(order).size === order.length, "Invalid sequence " + db);
    reorder(db, ids.filter((k) => !drop.has(k)));
  }
  return (files) => {
    for (const [db, { order }] of plans) {
      const remaining = new Set(native.rows(bytes[db]).map((r) => r.uid));
      for (const k of order) check(remaining.delete(k), "Missing ordered record " + k);
      reorder(db, [...order, ...remaining]);
      files[native.filename(db)] = bytes[db];
    }
  };
}
function merge(root, entries, readBase) {
  const mods = inputs(entries, !!readBase), report = [], files = {}, claims = /* @__PURE__ */ new Map(), events = [], scripts = [], changes = [];
  const requestedMirror = mods.some((m) => m.handlers?.some((h) => h.quest?.defeat));
  if (readBase) resolveOrder(mods, report);
  const bytes = Object.fromEntries([1, 2, 3, 4, 5, 6].map((i) => [i, readBase ? readBase(native.filename(i)) : fs.readFileSync(path.join(root, native.filename(i)))]));
  const langs = new Set(mods.map((m) => m.database?.lang).filter(Boolean));
  check(langs.size <= 1, "Conflicting database encodings");
  const lang = [...langs][0] || "en";
  check(["en", "ru"].includes(lang), "Expected en or ru database encoding");
  const rules = require_rules().stateFile(mods);
  if (rules || requestedMirror) files["Configs/ZanState.rules"] = rules || Buffer.from("ZANRULES1\n");
  const records = /* @__PURE__ */ new Map();
  for (const m of mods) for (const r of m.database?.add || []) {
    const key = r.db + "-" + r.uid, prior = records.get(key);
    check(!prior || readBase, "Record conflict " + key + " " + prior?.id + " / " + m.modId);
    report.push(key + " record " + (prior ? prior.id + " -> " : "") + m.modId);
    records.set(key, { id: m.modId, row: r });
  }
  const revision = records.size || mods.some((m) => m.database?.sequence?.length) ? snapshot(bytes, lang).revision : void 0;
  const finishSequence = sequence(bytes, mods, readBase, report);
  Object.assign(files, addRecords(bytes, Array.from(records.values(), (x) => x.row), lang));
  finishSequence(files);
  const state = snapshot(bytes, lang), catalog = native.catalog(bytes);
  catalog.items = new Set(state.tables[4].rows.map((r) => r.row.cardId >>> 16));
  const rows = Object.fromEntries(Object.entries(state.tables).map(([id, t]) => [id, new Map(t.rows.map((r) => [r.uid, r]))]));
  function claim(key, owner, value, shared = true) {
    const prior = claims.get(key);
    if (prior) {
      check(shared && prior.shared && same(value, prior.value), key + " conflict: " + prior.owner + " " + JSON.stringify(prior.value).slice(0, 120) + " / " + owner + " " + JSON.stringify(value).slice(0, 120));
      if (!value?.event) report.push(owner + " \xB7 " + key + " = " + prior.owner);
      return false;
    }
    claims.set(key, { owner, value, shared });
    return true;
  }
  for (const mod of mods) {
    const { modId: id, database: d } = mod;
    if (d) {
      check(d.lang === lang, id + " invalid database");
      for (const c of d.changes) {
        const { db, uid, key, value } = c, slot = db + "-" + uid + "-" + key, row = rows[db]?.get(uid);
        check(Number.isInteger(db) && typeof key === "string" && row && Object.hasOwn(row.types, key), id + " unknown field " + slot);
        const base = row.row[key];
        check(Object.hasOwn(c, "expected") ? same(c.expected, base) : d.revision === (revision ?? state.revision) && !records.has(db + "-" + uid), id + " base changed or missing expected value at " + slot);
        verify(c, row);
        if (same(value, base)) continue;
        if (row.types[key] === "ref") check(typeof value.uid === "string" && rows[2].has(value.uid), id + " invalid reference " + slot);
        if (claim(slot, id, value)) {
          changes.push(c);
          report.push(id + " \xB7 " + slot + " " + JSON.stringify(base).slice(0, 100) + " \u2192 " + JSON.stringify(value).slice(0, 100));
        }
      }
    }
    for (const s of mod.scripts || []) {
      const original = catalog.scripts.find((x) => x.id === s.id);
      check(original && original.source.replaceAll("\r", "") === s.expected && typeof s.source === "string", id + " check script base " + s.id);
      const slot = s.id.split("-"), key = slot[0] + "-" + slot[1] + "-" + fields[slot[0]][slot[2]];
      if (claim(key, id, s.source)) {
        scripts.push(s);
        report.push(id + " \xB7 " + key + " script");
      }
    }
    if (mod.handlers?.length) {
      events.push({ version: 1, modId: id, handlers: mod.handlers });
      for (const h of mod.handlers) {
        const [db, key] = { ItemUsed: [4, "use"], NpcInteraction: [5, "trigger"], NpcModelReady: [5, "init"], NpcDefeated: [5, "defeated"] }[h.event] || [];
        const slot = db + "-" + h.uid + "-" + key;
        claim(slot, id, { event: h.event });
        report.push(id + " \xB7 " + slot + " " + h.event + " " + (h.commands || []).join(", "));
      }
    }
  }
  for (const m of events) for (const h of m.handlers) if (h.quest) {
    if (h.quest.defeat) {
      const target = h.quest.defeat.uid;
      claim("5-" + target + "-defeated", m.modId, { event: "NpcDefeated" });
      check(!changes.some((c) => c.db === 5 && [target, h.uid].includes(c.uid) && ["trigger", "init", "update", "defeated", "victorious"].includes(c.key)) && !scripts.some((s) => s.id.startsWith("5-" + target + "-")), "Quest state conflict " + target);
    }
    const prefix = "5-" + h.uid + "-";
    check(!changes.some((c) => c.db === 5 && c.uid === h.uid && ["init", "update", "defeated", "victorious"].includes(c.key) && c.value.some((x) => /^(ifNpcModifierHasValue|setNpcModifier|raw )/.test(x))) && !scripts.some((s) => s.id.startsWith(prefix)), "Quest state conflict " + h.uid);
  }
  const composed = events.length ? require_events().compose(catalog, events).scripts : [];
  scripts.push(...composed);
  if (scripts.length) {
    Object.assign(files, native.compile(bytes, { version: 1, scripts }));
    for (const id of [4, 5]) {
      const name = native.filename(id);
      if (files[name]) files[name] = bytes[id] = Buffer.from(files[name]);
    }
    const result = new Map(native.catalog(bytes).scripts.map((s) => [s.id, s.source.replaceAll("\r", "")]));
    for (const { id, expected, offset } of composed) {
      const text = result.get(id);
      check(text && text.length > expected.length && text.startsWith(expected.slice(0, offset)) && text.endsWith("\n" + expected.slice(offset)), "Cannot preserve original " + id);
    }
  }
  for (const [name, data] of Object.entries(patch(bytes, changes, lang))) files[name] = Buffer.from(data, "base64");
  for (const db of [1, 3, 4]) {
    if (!records.size || !files[native.filename(db)]) continue;
    const cards = /* @__PURE__ */ new Map();
    for (const [uid, row] of Object.entries(require_campaign().unpack(db, files[native.filename(db)]))) {
      const other = cards.get(row.cardId);
      check(!other, "Duplicate card ID " + row.cardId + " in table " + db + " " + other + " / " + uid);
      cards.set(row.cardId, uid);
    }
  }
  require_scenes().combineScenes(root, mods, files, report, readBase);
  require_rules().checkPlacements(mods, (rel) => files[rel] || (readBase ? readBase(rel) : fs.readFileSync(path.join(root, rel))));
  require_asset_merge().combine(root, mods, files, report, readBase);
  check(Object.keys(files).length, "No changes");
  return { report, files };
}
async function archive(files) {
  const JSZip = fs.existsSync(path.join(__dirname, "jszip.min.js")) ? require("./jszip.min.js") : require("jszip/dist/jszip.min.js");
  const zip = new JSZip();
  for (const name of Object.keys(files).sort()) zip.file(name, files[name], { date: /* @__PURE__ */ new Date("2000-01-01T00:00:00Z"), createFolders: false });
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
module.exports = { merge, archive };
if (require.main === module) (async () => {
  const [output, ...paths] = process.argv.slice(2);
  const root = process.env.ZAN_GAME || require_db().root;
  if (output === "--asset") return require_asset_merge().generate(root, ...paths);
  check(output === "--check" || output?.toLowerCase().endsWith(".zip"), "Expected --check or a new ZIP path");
  const { report, files } = merge(root, paths.map((p) => ({ name: path.basename(p), mod: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(fs.readFileSync(p))) })));
  console.log(report.join("\n"), Object.keys(files));
  if (output !== "--check") {
    const data = await archive(files);
    const tmp = fs.mkdtempSync(path.join(path.dirname(output), ".zan-"));
    const file = path.join(tmp, "output.zip");
    try {
      fs.writeFileSync(file, data, { flag: "wx" });
      fs.linkSync(file, output);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
})().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
