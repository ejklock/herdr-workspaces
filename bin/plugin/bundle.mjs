// The one bundler of the repository's mods: it bundles an entry and everything it imports into a single ES module for
// Herdr's mod runtime, and sends Effect's own files through a build-time shim that runtime needs.
//
// Herdr's mod runtime freezes the prototypes of Object, Function, Array, String and Number, so an assignment of a property
// they hold (`toString`, `name`, `constructor`, ...) to an object that inherits it throws "read-only", which Effect does at
// load (`Object.assign(Object.create(Proto), { toString() {} })`). The shim therefore rewrites, in Effect's own files only
// and only in the bundle (the files on disk stay as installed): every `a.<property> = v` whose property is one the frozen
// prototypes hold becomes `__set(a, "<property>", v)`, every `a[key] = v` whose key is an expression (it may be any of those
// names) becomes `__set(a, key, v)`, and every `Object.assign(...)` becomes `__assign(...)`; they assign as before and fall
// back to `Object.defineProperty` only when the assignment would hit an inherited read-only property. Writes it does not
// rewrite (compound, logical, `++`, `--`, destructuring targets) are listed, not changed.
// The bundle's banner holds those two helpers and, for the runtime that has none, a TextEncoder, a TextDecoder (UTF-8 only,
// no streaming), an AbortController and an AbortSignal (no `once` listener option, no static methods), each declared in the
// bundle's own scope so no global is written.
//
// esbuild and acorn are found from the working directory's node_modules, so a project with an install of its own (the
// Effect proof's) and a workspace of this repository (the agents plugin's) each use theirs.
// usage: node bin/plugin/bundle.mjs [--no-shim] [--external <module>]... --outfile <file> <entry>
//   --no-shim  leaves Effect as installed, to show the failure the shim removes
//   --external keeps the module an import of the output, as the mod runtime provides it
// Exits 2 on any other argument.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { parseArgs } from "node:util";

// The standard prototypes Herdr's runtime freezes, as the control mod's record in the Effect proof's log lists them.
export const FROZEN_PROTOTYPES = [Object.prototype, Function.prototype, Array.prototype, String.prototype, Number.prototype];
// The data properties the frozen prototypes hold: assigning one to an object that inherits it throws once they are frozen.
const READ_ONLY_WHEN_FROZEN = new Set(
  FROZEN_PROTOTYPES.flatMap((prototype) => Object.getOwnPropertyNames(prototype).filter((name) => "value" in Object.getOwnPropertyDescriptor(prototype, name))),
);
const EFFECT_FILES = /[\\/]node_modules[\\/]effect[\\/]dist[\\/].*\.js$/;

export const BANNER = `
const __define = (object, key, value) => {
  Object.defineProperty(object, key, { value, writable: true, enumerable: true, configurable: true });
  return value;
};
const __set = (object, key, value) => {
  try {
    object[key] = value;
    return value;
  } catch (error) {
    if (object === null || object === undefined || !Object.isExtensible(object) || Object.getOwnPropertyDescriptor(object, key)) throw error;
    for (let prototype = Object.getPrototypeOf(object); prototype !== null; prototype = Object.getPrototypeOf(prototype)) {
      const found = Object.getOwnPropertyDescriptor(prototype, key);
      if (found) {
        if (found.writable === false) return __define(object, key, value);
        throw error;
      }
    }
    throw error;
  }
};
const __assign = (target, ...sources) => {
  if (target === null || target === undefined) throw new TypeError("Cannot convert undefined or null to object");
  const to = Object(target);
  for (const source of sources) {
    if (source === null || source === undefined) continue;
    const from = Object(source);
    for (const key of Reflect.ownKeys(from)) {
      const described = Object.getOwnPropertyDescriptor(from, key);
      if (described && described.enumerable) __set(to, key, from[key]);
    }
  }
  return to;
};
const TextEncoder = globalThis.TextEncoder ?? class TextEncoder {
  get encoding() {
    return "utf-8";
  }
  encode(input = "") {
    const bytes = [];
    for (const symbol of String(input)) {
      let code = symbol.codePointAt(0);
      if (code >= 0xd800 && code <= 0xdfff) code = 0xfffd;
      if (code < 0x80) bytes.push(code);
      else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 63));
      else if (code < 0x10000) bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
      else bytes.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 63), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
    }
    return new Uint8Array(bytes);
  }
};
const TextDecoder = globalThis.TextDecoder ?? class TextDecoder {
  constructor(label = "utf-8", options = {}) {
    if (!["utf-8", "utf8"].includes(String(label).trim().toLowerCase())) throw new RangeError("The encoding label provided ('" + label + "') is invalid.");
    this.encoding = "utf-8";
    this.fatal = Boolean(options.fatal);
    this.ignoreBOM = Boolean(options.ignoreBOM);
  }
  // UTF-8 decoding as the WHATWG Encoding standard states it: a bad sequence gives one U+FFFD for each maximal subpart
  // (or throws a TypeError when fatal is set). Streaming (the stream option) is not supported.
  decode(input) {
    const bytes = input === undefined ? new Uint8Array(0) : ArrayBuffer.isView(input) ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength) : new Uint8Array(input);
    let out = "";
    let code = 0;
    let needed = 0;
    let seen = 0;
    let lower = 0x80;
    let upper = 0xbf;
    const bad = () => {
      if (this.fatal) throw new TypeError("The encoded data was not valid for encoding utf-8");
      out += "\\ufffd";
    };
    for (let at = 0; at < bytes.length; at += 1) {
      const byte = bytes[at];
      if (needed === 0) {
        if (byte <= 0x7f) out += String.fromCharCode(byte);
        else if (byte >= 0xc2 && byte <= 0xdf) [needed, code] = [1, byte & 0x1f];
        else if (byte >= 0xe0 && byte <= 0xef) {
          if (byte === 0xe0) lower = 0xa0;
          if (byte === 0xed) upper = 0x9f;
          [needed, code] = [2, byte & 0x0f];
        } else if (byte >= 0xf0 && byte <= 0xf4) {
          if (byte === 0xf0) lower = 0x90;
          if (byte === 0xf4) upper = 0x8f;
          [needed, code] = [3, byte & 0x07];
        } else bad();
      } else if (byte < lower || byte > upper) {
        [code, needed, seen, lower, upper] = [0, 0, 0, 0x80, 0xbf];
        bad();
        at -= 1;
      } else {
        [lower, upper] = [0x80, 0xbf];
        code = (code << 6) | (byte & 0x3f);
        seen += 1;
        if (seen === needed) {
          out += String.fromCodePoint(code);
          [code, needed, seen] = [0, 0, 0];
        }
      }
    }
    if (needed !== 0) bad();
    return !this.ignoreBOM && out.charCodeAt(0) === 0xfeff ? out.slice(1) : out;
  }
};
const AbortSignal = globalThis.AbortSignal ?? class AbortSignal {
  constructor() {
    this.aborted = false;
    this.reason = undefined;
    this.onabort = null;
    this.listeners = [];
  }
  addEventListener(type, listener) {
    if (type === "abort") this.listeners.push(listener);
  }
  removeEventListener(type, listener) {
    this.listeners = this.listeners.filter((each) => each !== listener);
  }
  throwIfAborted() {
    if (this.aborted) throw this.reason;
  }
};
const AbortController = globalThis.AbortController ?? class AbortController {
  constructor() {
    this.signal = new AbortSignal();
  }
  abort(reason) {
    const signal = this.signal;
    if (signal.aborted) return;
    signal.aborted = true;
    signal.reason = reason === undefined ? new Error("This operation was aborted") : reason;
    const event = { type: "abort", target: signal };
    if (typeof signal.onabort === "function") signal.onabort(event);
    for (const listener of signal.listeners.slice()) listener.call(signal, event);
  }
};
`;

/** The module `name` as the working directory's project installs it. */
function installed(name) {
  return createRequire(resolve(process.cwd(), "package.json"))(name);
}

/** Whether `value` is a syntax tree node. */
function isNode(value) {
  return Boolean(value) && typeof value.type === "string";
}

/** Calls `each` on the node and every node below it. */
function visit(node, each) {
  if (!isNode(node)) return;
  each(node);
  for (const value of Object.values(node)) {
    for (const child of Array.isArray(value) ? value : [value]) visit(child, each);
  }
}

const COMPUTED = "[computed]";

/**
 * What a member expression writes to: its static name (`a.name`, `a["name"]`) when that is a property a frozen prototype
 * holds, COMPUTED when the key is an expression (`a[key]` may be any name), or null when the write cannot hit one (another
 * static name, a number).
 */
function writtenProperty(member, computedKeys) {
  const { property } = member;
  if (!member.computed) return property.type === "Identifier" && READ_ONLY_WHEN_FROZEN.has(property.name) ? property.name : null;
  if (property.type === "Literal") return typeof property.value === "string" && READ_ONLY_WHEN_FROZEN.has(property.value) ? property.value : null;
  return computedKeys ? COMPUTED : null;
}

/** Whether the callee is `Object.assign`. */
function isObjectAssign(callee) {
  return callee.type === "MemberExpression" && !callee.computed && callee.object.type === "Identifier" && callee.object.name === "Object" && callee.property.name === "assign";
}

/**
 * The source with the shim's rewrites applied: the text of the file, the rewrites made as `{file, property}` and the
 * writes to the same properties it left alone (compound, logical, `++` and `--`) as `{file, property, operator}`.
 * `computedKeys` false leaves `a[key] = v` alone (the cost measurement builds that way). `parse` is acorn's.
 */
function rewrite(text, file, computedKeys, parse) {
  const ast = parse(text, { ecmaVersion: "latest", sourceType: "module", preserveParens: true });
  const edits = [];
  const sites = [];
  const skipped = [];
  visit(ast, (node) => {
    const found = inspect(node, file, computedKeys);
    edits.push(...found.edits);
    if (found.site) sites.push(found.site);
    if (found.skip) skipped.push(found.skip);
  });
  const out = applyEdits(text, edits);
  parse(out, { ecmaVersion: "latest", sourceType: "module" });
  return { out, sites, skipped };
}

/**
 * What the shim does with one node: the `edits` it makes, the `site` it rewrites and the write to a frozen prototype's
 * property it leaves alone (`skip`: a compound, logical, `++` or `--` write), each absent when the node needs none.
 */
function inspect(node, file, computedKeys) {
  if (node.type === "CallExpression" && isObjectAssign(node.callee)) {
    return { edits: [{ start: node.callee.start, end: node.callee.end, text: "__assign" }], site: { file, property: "Object.assign" } };
  }
  const target = writeTarget(node);
  const property = target === null ? null : writtenProperty(target, computedKeys);
  if (property === null) return { edits: [] };
  if (node.type === "UpdateExpression" || node.operator !== "=") return { edits: [], skip: { file, property, operator: node.operator } };
  return { edits: setEdits(node, property), site: { file, property } };
}

/** The member expression an update or an assignment writes to, or null when the node writes to none (or to `super`'s). */
function writeTarget(node) {
  let target = null;
  if (node.type === "UpdateExpression") target = node.argument;
  else if (node.type === "AssignmentExpression") target = node.left;
  return target !== null && target.type === "MemberExpression" && target.object.type !== "Super" ? target : null;
}

/** The edits that turn the assignment `a.property = v` or `a[key] = v` into the call of `__set`. */
function setEdits(assignment, property) {
  const { left, right } = assignment;
  const edits = [{ start: left.start, end: left.start, text: "__set(" }];
  if (left.computed) {
    edits.push({ start: left.object.end, end: left.property.start, text: ", (" });
    edits.push({ start: left.property.end, end: right.start, text: "), " });
  } else {
    edits.push({ start: left.object.end, end: right.start, text: `, ${JSON.stringify(property)}, ` });
  }
  edits.push({ start: right.end, end: right.end, text: ")" });
  return edits;
}

/** The text with each edit applied: the part from `start` to `end` is replaced by `text`. */
function applyEdits(text, edits) {
  let out = "";
  let at = 0;
  for (const edit of edits.toSorted((a, b) => a.start - b.start || a.end - b.end)) {
    out += text.slice(at, edit.start) + edit.text;
    at = edit.end;
  }
  return out + text.slice(at);
}

/**
 * The shim as an esbuild plugin that rewrites Effect's own files as `rewrite` says, the banner that goes with it, and
 * what it rewrote (`found`: `sites` and `skipped`, filled as esbuild loads the files). `computedKeys` false leaves
 * `a[key] = v` alone.
 */
export function effectShim({ computedKeys = true } = {}) {
  const found = { sites: [], skipped: [] };
  const plugin = {
    name: "effect-frozen-prototypes",
    setup(builder) {
      const { parse } = installed("acorn");
      builder.onLoad({ filter: EFFECT_FILES }, (args) => {
        const file = args.path.split(/[\\/]node_modules[\\/]effect[\\/]dist[\\/]/).pop();
        const { out, sites, skipped } = rewrite(readFileSync(args.path, "utf8"), file, computedKeys, parse);
        found.sites.push(...sites);
        found.skipped.push(...skipped);
        return { contents: out, loader: "js" };
      });
    },
  };
  return { plugin, banner: BANNER, found };
}

/**
 * Bundles `entry` into the ES module `outfile`, readable (not minified) and without a source map. Each name in
 * `external` stays an import of the output, as the runtime provides it. `shim` false leaves Effect as installed.
 * `nodePaths` are further folders where bare imports resolve; `esbuild` holds more options for esbuild's build call.
 * Resolves with what the shim rewrote, `{ sites, skipped }`: both empty without it.
 */
export async function bundle({ entry, outfile, external = [], shim = true, nodePaths = [], esbuild = {} }) {
  const { build } = installed("esbuild");
  const effect = effectShim();
  await build({
    entryPoints: [entry],
    outfile,
    external,
    nodePaths,
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: "es2022",
    sourcemap: false,
    minify: false,
    logLevel: "warning",
    // A plugin's tsconfig points `herdr` at its type file for tsc; esbuild only strips the types, as tsc's
    // verbatimModuleSyntax leaves the imports that remain.
    tsconfigRaw: { compilerOptions: { verbatimModuleSyntax: true } },
    ...(shim ? { plugins: [effect.plugin], banner: { js: effect.banner } } : {}),
    ...esbuild,
  });
  return shim ? effect.found : { sites: [], skipped: [] };
}

/** Bundles as the command line says; any other argument is a usage error. */
async function main(args) {
  const parsed = parsedArguments(args);
  if (parsed === null) {
    process.stderr.write("usage: node bin/plugin/bundle.mjs [--no-shim] [--external <module>]... --outfile <file> <entry>\n");
    process.exit(2);
  }
  await bundle(parsed);
}

/** The options of `bundle` the command line asks for, or null when it is not one entry, an `--outfile` and the known flags. */
function parsedArguments(args) {
  try {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: { "no-shim": { type: "boolean" }, external: { type: "string", multiple: true }, outfile: { type: "string" } },
    });
    if (positionals.length !== 1 || values.outfile === undefined) return null;
    return { entry: positionals[0], outfile: values.outfile, external: values.external ?? [], shim: !values["no-shim"] };
  } catch {
    return null;
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === import.meta.filename) await main(process.argv.slice(2));
