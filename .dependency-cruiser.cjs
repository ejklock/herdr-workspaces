/**
 * The architecture boundaries as dependency-cruiser rules, run from the repository root over `src`.
 *
 * The layers are paths: code in none of them is bound only by the rules that name no layer. Tests are exempt from
 * every layer rule; two rules bind them: no-cross-plugin-import and packages-through-exports-only. The agent packages
 * under `src/agents/` (the port and one package per harness) are bound by their own rules, tests included.
 * The modules Herdr's runtime provides (`herdr`, `gpui-kit`, `gpui-base`) do not resolve on disk, so they are matched
 * by name among the unresolvable dependencies. The known violations sit in `.dependency-cruiser-known-violations.json`.
 */

/**
 * Picks the parser that reads the TypeScript files, and fails the run when there is none. Without a parser the cruiser
 * reads only the JavaScript files and ends green over a handful of modules, so a missing parser must stop the run.
 *
 * @returns {"swc" | "tsc"} The swc parser when installed, otherwise the TypeScript compiler's own API below its
 *   unsupported major.
 */
function typeScriptParser() {
  try {
    require.resolve("@swc/core");
    return "swc";
  } catch {
    // No swc: the TypeScript compiler's own API serves, up to its last supported major.
  }
  let major = Number.POSITIVE_INFINITY;
  try {
    major = Number.parseInt(require("typescript/package.json").version, 10);
  } catch {
    // No TypeScript either: the major stays out of range.
  }
  if (major >= 7) {
    throw new Error(
      "dependency-cruiser needs @swc/core or typescript below 7 to read the .ts files; neither is installed",
    );
  }
  return "tsc";
}

const PLUGIN = "^src/plugins/[^/]+";

// The layers, as the paths that hold them.
const KERNEL = `^src/core/kernel/src/|${PLUGIN}/src/kernel/`;
const PORT = "^src/agents/port/src/";
// Every file of a program's folder is pure but the ones that build elements (`view.ts`, `view/`), assemble the program
// (`program.ts`) and name what it exports (`index.ts`).
const PROGRAM_LOGIC = `${PLUGIN}/src/ui/[^/]+/(?!view\\.ts$|view/|program\\.ts$|index\\.ts$)`;
// The files of a program's folder that assemble it and name what it exports: they read from Herdr only through the loop.
const PROGRAM_ASSEMBLY = `${PLUGIN}/src/ui/[^/]+/(program|index)\\.ts$`;
const VIEW = `${PLUGIN}/src/ui/[^/]+/(view\\.ts$|view/)`;
const ADAPTER = `${PLUGIN}/src/adapters/`;
const ENTRY = `${PLUGIN}/src/mods/`;
const LOOP = "^src/core/view-program/src/";
const LOOK = "^src/core/look/src/";
const TEST = "(^|/)tests(-heavy)?/";

// What a layer must not reach.
const HERDR = "^herdr$";
const KIT = "^(gpui-kit|gpui-base)$";
const HOST = "^(herdr|gpui-kit|gpui-base)$";
const EFFECT = "(^|/)node_modules/effect(/|$)|^effect(/|$)";

// A core or agent package folder, and the dependency types that reach into a folder by its path; an import by package
// name resolves through the package's exports and is never of these types.
const SHARED_PACKAGE = "^src/(core|agents)/[^/]+/";
const BY_PATH = ["local", "localmodule"];

const forbidden = [
  {
    name: "no-cycles",
    severity: "error",
    comment:
      "A cycle makes the files in it impossible to read, test or load alone. Move what both sides need into a third file both import, or pass it in as an argument.",
    from: {},
    to: { circular: true },
  },
  {
    name: "pure-code-reaches-no-host",
    severity: "error",
    comment:
      "A kernel, a port contract and a program's logic (every file of its folder but the view, the program and the index) are pure: they import no Herdr, kit, Effect, adapter, entry or loop. Receive the value as an argument, or move the code that needs the host into an adapter.",
    from: { path: [KERNEL, PORT, PROGRAM_LOGIC] },
    to: { path: [HOST, EFFECT, ADAPTER, ENTRY, LOOP] },
  },
  {
    name: "view-builds-elements-only",
    severity: "error",
    comment:
      "A view builds elements from a model and imports only the kit. Read from Herdr or run Effect in an adapter and hand the result to the view through the model.",
    from: { path: VIEW },
    to: { path: [HERDR, EFFECT, ADAPTER, ENTRY] },
  },
  {
    name: "update-imports-no-view",
    severity: "error",
    comment:
      "A program's logic does not know how the model is drawn. Keep the drawing in the view and let the view import the model, never the reverse.",
    from: { path: PROGRAM_LOGIC },
    to: { path: VIEW },
  },
  {
    name: "herdr-only-in-adapters-entries-and-loop",
    severity: "error",
    comment:
      "Herdr is imported only by adapters, mod entries and the loop. Move the host call into an adapter and reach it as a command or a subscription.",
    from: { path: [KERNEL, PORT, PROGRAM_LOGIC, VIEW, PROGRAM_ASSEMBLY, LOOK] },
    to: { couldNotResolve: true, path: HERDR },
  },
  {
    name: "kit-only-in-views-and-loop",
    severity: "error",
    comment:
      "The kit (gpui-kit, gpui-base) is imported only by views and the loop; the cruiser cannot tell a type import of an unresolvable module from a value import, so both count. Move the drawing into a view.",
    from: { path: [KERNEL, PORT, PROGRAM_LOGIC, ADAPTER, ENTRY, LOOK] },
    to: { couldNotResolve: true, path: KIT },
  },
  {
    name: "effect-only-in-adapters",
    severity: "error",
    comment:
      "Effect runs only inside an adapter, as the body of a source or the runner of one command. Move the Effect code into an adapter and hand its result back as plain data.",
    from: { path: [KERNEL, PORT, PROGRAM_LOGIC, VIEW, ENTRY, LOOP, LOOK] },
    to: { path: EFFECT },
  },
  {
    name: "adapters-wired-only-by-entries",
    severity: "error",
    comment:
      "An adapter is imported only by the entries of its plugin and by other adapters of it. Let the entry import the adapter and pass it down as an argument.",
    from: { path: [KERNEL, PORT, PROGRAM_LOGIC, VIEW, LOOP, LOOK] },
    to: { path: ADAPTER },
  },
  {
    name: "entries-are-roots",
    severity: "error",
    comment:
      "A mod entry is where the host starts the code, so nothing imports it. Move what another file needs out of the entry into a module both import.",
    from: { path: "^src/", pathNot: TEST },
    to: { path: ENTRY },
  },
  {
    name: "look-is-a-leaf",
    severity: "error",
    comment:
      "The look holds tokens and imports nothing outside its own package. Pass any value it needs in as an argument.",
    from: { path: LOOK },
    to: { pathNot: "^src/core/look/" },
  },
  {
    name: "kernel-package-depends-on-nothing",
    severity: "error",
    comment:
      "The shared kernel depends on nothing outside its own package, not even a library. Keep the contract plain types and functions, and put what needs a dependency in the package that uses it.",
    from: { path: "^src/core/kernel/src/" },
    to: { pathNot: "^src/core/kernel/" },
  },
  {
    name: "loop-knows-no-look-and-no-kernel",
    severity: "error",
    comment:
      "The loop runs any program and knows neither the look nor the shared kernel. Let the mod entry pass the tokens and the contracts in as arguments.",
    from: { path: LOOP },
    to: { path: ["^src/core/(look|kernel)/", "^@herdr-ade/(look|kernel)(/|$)"] },
  },
  {
    name: "core-knows-no-plugin",
    severity: "error",
    comment:
      "A core package serves every plugin and names none. Move the plugin-specific code into the plugin and let it pass what the core needs in as an argument.",
    from: { path: "^src/core/[^/]+/src/" },
    to: { path: "^src/plugins/" },
  },
  {
    name: "agent-knows-no-other-agent",
    severity: "error",
    comment:
      "An agent package serves one harness and imports no other harness, by path or by package name; only the port is shared. Move what two harnesses need into the port (@herdr-ade/agent-port), or let the plugin pass it in as an argument.",
    from: { path: "^src/agents/([^/]+)/" },
    to: {
      path: ["^src/agents/[^/]+/", "^@herdr-ade/agent-[^/]+(/|$)"],
      pathNot: ["^src/agents/$1/", "^src/agents/port/", "^@herdr-ade/agent-$1(/|$)", "^@herdr-ade/agent-port(/|$)"],
    },
  },
  {
    name: "agent-knows-no-host-and-no-plugin",
    severity: "error",
    comment:
      "An agent package reads one harness's files and imports no Herdr, kit, Effect or plugin. Return plain data from the package and let the plugin's adapter call the host and run Effect.",
    from: { path: "^src/agents/" },
    to: { path: [HOST, EFFECT, "^src/plugins/"] },
  },
  {
    name: "no-cross-plugin-import",
    severity: "error",
    comment:
      "A plugin imports no other plugin, tests included. Move what both need into a core package, or read it through a shared key.",
    from: { path: "^src/plugins/([^/]+)/" },
    to: { path: "^src/plugins/[^/]+/", pathNot: "^src/plugins/$1/" },
  },
  {
    name: "packages-through-exports-only",
    severity: "error",
    comment:
      "A core or agent package is reached only through its exports. Import it by its package name (@herdr-ade/<name>), never by a path into its folder; export what is missing from the package's index.",
    from: { path: "^src/(core|agents)/([^/]+)/" },
    to: { path: SHARED_PACKAGE, pathNot: "^src/$1/$2/", dependencyTypes: BY_PATH },
  },
  {
    name: "packages-through-exports-only",
    severity: "error",
    comment:
      "A core or agent package is reached only through its exports. Import it by its package name (@herdr-ade/<name>), never by a path into its folder; export what is missing from the package's index.",
    from: { path: "^src/", pathNot: "^src/(core|agents)/" },
    to: { path: SHARED_PACKAGE, dependencyTypes: BY_PATH },
  },
  {
    name: "folders-through-aliases",
    severity: "error",
    comment:
      "Inside a package, a file reaches another top-level folder of its src through a # import declared in the package's imports, not through ../. Replace the relative path with the alias (#kernel/*, #ui/*, #adapters/*).",
    from: { path: "^(src/(?:core|agents|plugins)/[^/]+/src)/([^/]+)/" },
    to: {
      path: "^$1/",
      pathNot: "^$1/$2/",
      dependencyTypes: ["local"],
      dependencyTypesNot: ["aliased-subpath-import"],
    },
  },
  {
    name: "shipped-code-imports-no-test",
    severity: "error",
    comment:
      "Shipped code does not import a test or a test helper. Move the helper out of the tests folder, next to the code it serves.",
    from: { path: "^src/", pathNot: TEST },
    to: { path: TEST },
  },
];

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden,
  options: {
    doNotFollow: { path: "node_modules" },
    exclude: { path: "^src/plugins/[^/]+/(types|src/vendor)/" },
    parser: typeScriptParser(),
    tsPreCompilationDeps: true,
    moduleSystems: ["es6", "cjs"],
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "require", "node", "default", "types"],
      mainFields: ["module", "main", "types", "typings"],
    },
    skipAnalysisNotInRules: false,
    reporterOptions: {
      text: { highlightFocused: true },
    },
  },
};
