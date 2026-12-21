// The one bundler of the repository's mods: it bundles an entry and everything it imports into a single ES module for
// Herdr's mod runtime, and sends Effect's own files through a build-time shim that runtime needs.
//
// Herdr's mod runtime freezes the prototypes of Object, Function, Array, String and Number, so an assignment of a property
// they hold (`toString`, `name`, `constructor`, ...) to an object that inherits it throws "read-only", which Effect does at
// load (`Object.assign(Object.create(Proto), { toString() {} })`). The shim therefore rewrites, in Effect's own files only
// and only in the bundle (the files on disk stay as installed): every `a.<property> = v` whose property is one the frozen
// prototypes hold becomes `__herdrShim_set(a, "<property>", v)`, every `a[key] = v` whose key is an expression (it may be any of those
// names) becomes `__herdrShim_set(a, key, v)`, and every `Object.assign(...)` becomes `__herdrShim_assign(...)`; they assign as before and fall
// back to `Object.defineProperty` only when the assignment would hit an inherited read-only property. Writes it does not
// rewrite (compound, logical, `++`, `--`, destructuring targets) are listed, not changed.
// The bundle's banner holds those helpers (and the one they share), each named with the prefix `__herdrShim_` so that no name
// a mod declares at its top level can clash with one: the banner is raw text in the bundle's top-level scope, which esbuild
// does not rename.
//
// The runtime also lacks TextEncoder, TextDecoder, AbortController and AbortSignal, which Effect's files use. They come from
// maintained packages (polyfills.mjs names them and the runtime's own class wins when there is one) through esbuild's
// `inject` option: each free reference to one of them becomes an import in the bundle's own scope, so no global is written.
//
// esbuild and acorn are found from the working directory's node_modules, so a project with an install of its own (the
// Effect proof's) and a workspace of this repository (the agents plugin's) each use theirs.
// usage: node bin/plugin/bundle.mjs [--no-shim] [--external <module>]... --outfile <file> <entry>
//   --no-shim  leaves Effect as installed, to show the failure the shim removes
//   --external keeps the module an import of the output, as the mod runtime provides it
// Exits 2 on any other argument.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

// The standard prototypes Herdr's runtime freezes, as the control mod's record in the Effect proof's log lists them.
export const FROZEN_PROTOTYPES = [
  Object.prototype,
  Function.prototype,
  Array.prototype,
  String.prototype,
  Number.prototype,
];
// The data properties the frozen prototypes hold: assigning one to an object that inherits it throws once they are frozen.
const READ_ONLY_WHEN_FROZEN = new Set(
  FROZEN_PROTOTYPES.flatMap((prototype) =>
    Object.getOwnPropertyNames(prototype).filter((name) => "value" in Object.getOwnPropertyDescriptor(prototype, name)),
  ),
);
const EFFECT_FILES = /[\\/]node_modules[\\/]effect[\\/]dist[\\/].*\.js$/;

// The banner's helper names, with a prefix no mod plausibly declares.
export const DEFINE_HELPER = "__herdrShim_define";
export const SET_HELPER = "__herdrShim_set";
export const ASSIGN_HELPER = "__herdrShim_assign";

export const BANNER = `
const ${DEFINE_HELPER} = (object, key, value) => {
  Object.defineProperty(object, key, { value, writable: true, enumerable: true, configurable: true });
  return value;
};
const ${SET_HELPER} = (object, key, value) => {
  try {
    object[key] = value;
    return value;
  } catch (error) {
    if (object === null || object === undefined || !Object.isExtensible(object) || Object.getOwnPropertyDescriptor(object, key)) throw error;
    for (let prototype = Object.getPrototypeOf(object); prototype !== null; prototype = Object.getPrototypeOf(prototype)) {
      const found = Object.getOwnPropertyDescriptor(prototype, key);
      if (found) {
        if (found.writable === false) return ${DEFINE_HELPER}(object, key, value);
        throw error;
      }
    }
    throw error;
  }
};
const ${ASSIGN_HELPER} = (target, ...sources) => {
  if (target === null || target === undefined) throw new TypeError("Cannot convert undefined or null to object");
  const to = Object(target);
  for (const source of sources) {
    if (source === null || source === undefined) continue;
    const from = Object(source);
    for (const key of Reflect.ownKeys(from)) {
      const described = Object.getOwnPropertyDescriptor(from, key);
      if (described && described.enumerable) ${SET_HELPER}(to, key, from[key]);
    }
  }
  return to;
};
`;

const POLYFILLS_ENTRY = join(import.meta.dirname, "polyfills.mjs");
// The names polyfills.mjs exports, by the package that gives them: a bundle that names one group carries only that package.
const POLYFILL_GROUPS = { text: ["TextEncoder", "TextDecoder"], abort: ["AbortController", "AbortSignal"] };
const POLYFILL_PACKAGES = /^(@exodus\/bytes|abortcontroller-polyfill)(\/|$)/;

/**
 * The polyfills (`polyfills.mjs`) as an esbuild plugin, the `inject` entries that name it and the source of each module
 * (`modules`, by group: `text` and `abort`). The packages are bundled on their own first and the result is what `inject`
 * gets: injected into the packages' own code too, a package's reference to one of the names would import polyfills.mjs
 * from inside it, and a runtime that has the class would be given `undefined` while the package loads. The packages load
 * with no side effect, which the build says so that a group no code names is left out. They are found from the working
 * directory's node_modules as well as from this folder and `nodePaths`.
 */
export async function polyfills({ nodePaths = [] } = {}) {
  const { build } = installed("esbuild");
  const packagesWithoutSideEffects = {
    name: "packages-without-side-effects",
    setup(builder) {
      builder.onResolve({ filter: POLYFILL_PACKAGES }, async (args) => {
        if (args.pluginData) return undefined;
        const found = await builder.resolve(args.path, {
          resolveDir: args.resolveDir,
          kind: args.kind,
          pluginData: true,
        });
        return { ...found, sideEffects: false };
      });
    },
  };
  const modules = {};
  for (const [group, names] of Object.entries(POLYFILL_GROUPS)) {
    const built = await build({
      stdin: {
        contents: `export { ${names.join(", ")} } from ${JSON.stringify(POLYFILLS_ENTRY)};`,
        resolveDir: process.cwd(),
      },
      outfile: `${group}.js`,
      write: false,
      bundle: true,
      format: "esm",
      platform: "neutral",
      target: "es2022",
      nodePaths: [join(process.cwd(), "node_modules"), ...nodePaths],
      plugins: [packagesWithoutSideEffects],
      // abortcontroller-polyfill reads Node's `global` when `self` is missing, as it loads; the runtime has neither.
      define: { global: "globalThis" },
      logLevel: "warning",
    });
    modules[group] = built.outputFiles[0].text;
  }
  const plugin = {
    name: "polyfills",
    setup(builder) {
      builder.onResolve({ filter: /^bundle-polyfills:/ }, (args) => ({
        path: args.path.slice("bundle-polyfills:".length),
        namespace: "polyfills",
        sideEffects: false,
      }));
      builder.onLoad({ filter: /.*/, namespace: "polyfills" }, (args) => ({
        contents: modules[args.path],
        loader: "js",
      }));
    },
  };
  return { plugin, inject: Object.keys(modules).map((group) => `bundle-polyfills:${group}`), modules };
}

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
  if (!member.computed)
    return property.type === "Identifier" && READ_ONLY_WHEN_FROZEN.has(property.name) ? property.name : null;
  if (property.type === "Literal")
    return typeof property.value === "string" && READ_ONLY_WHEN_FROZEN.has(property.value) ? property.value : null;
  return computedKeys ? COMPUTED : null;
}

/** Whether the callee is `Object.assign`. */
function isObjectAssign(callee) {
  return (
    callee.type === "MemberExpression" &&
    !callee.computed &&
    callee.object.type === "Identifier" &&
    callee.object.name === "Object" &&
    callee.property.name === "assign"
  );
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
    return {
      edits: [{ start: node.callee.start, end: node.callee.end, text: ASSIGN_HELPER }],
      site: { file, property: "Object.assign" },
    };
  }
  const target = writeTarget(node);
  const property = target === null ? null : writtenProperty(target, computedKeys);
  if (property === null) return { edits: [] };
  if (node.type === "UpdateExpression" || node.operator !== "=")
    return { edits: [], skip: { file, property, operator: node.operator } };
  return { edits: setEdits(node, property), site: { file, property } };
}

/** The member expression an update or an assignment writes to, or null when the node writes to none (or to `super`'s). */
function writeTarget(node) {
  let target = null;
  if (node.type === "UpdateExpression") target = node.argument;
  else if (node.type === "AssignmentExpression") target = node.left;
  return target !== null && target.type === "MemberExpression" && target.object.type !== "Super" ? target : null;
}

/** The edits that turn the assignment `a.property = v` or `a[key] = v` into the call of `__herdrShim_set`. */
function setEdits(assignment, property) {
  const { left, right } = assignment;
  const edits = [{ start: left.start, end: left.start, text: `${SET_HELPER}(` }];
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
 * `external` stays an import of the output, as the runtime provides it. `shim` false leaves Effect as installed (the
 * polyfills stay).
 * `nodePaths` are further folders where bare imports resolve; `esbuild` holds more options for esbuild's build call.
 * Resolves with what the shim rewrote, `{ sites, skipped }`: both empty without it.
 */
export async function bundle({ entry, outfile, external = [], shim = true, nodePaths = [], esbuild = {} }) {
  const { build } = installed("esbuild");
  const effect = effectShim();
  const classes = await polyfills({ nodePaths });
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
    inject: classes.inject,
    plugins: [classes.plugin, ...(shim ? [effect.plugin] : [])],
    ...(shim ? { banner: { js: effect.banner } } : {}),
    ...esbuild,
  });
  return shim ? effect.found : { sites: [], skipped: [] };
}

/** Bundles as the command line says; any other argument is a usage error. */
async function main(args) {
  const parsed = parsedArguments(args);
  if (parsed === null) {
    process.stderr.write(
      "usage: node bin/plugin/bundle.mjs [--no-shim] [--external <module>]... --outfile <file> <entry>\n",
    );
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
      options: {
        "no-shim": { type: "boolean" },
        external: { type: "string", multiple: true },
        outfile: { type: "string" },
      },
    });
    if (positionals.length !== 1 || values.outfile === undefined) return null;
    return {
      entry: positionals[0],
      outfile: values.outfile,
      external: values.external ?? [],
      shim: !values["no-shim"],
    };
  } catch {
    return null;
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === import.meta.filename)
  await main(process.argv.slice(2));
