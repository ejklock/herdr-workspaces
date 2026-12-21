// Resolves the "herdr" module to the entry test's stand-in, and wraps the loop package so a test counts how many programs the
// roles start: the wrapper re-exports everything of the real package and counts each `startProgram` call in `globalThis.startedPrograms`.
const STUB = new URL("./herdr-entry-stub.ts", import.meta.url).href;

export async function resolve(specifier, context, nextResolve) {
  if (specifier === "herdr") return { url: STUB, shortCircuit: true };
  if (specifier === "@herdr-ade/view-program") {
    const real = JSON.stringify((await nextResolve(specifier, context)).url);
    const source = `
      import { startProgram as realStart } from ${real};
      export * from ${real};
      export const startProgram = (...args) => {
        globalThis.startedPrograms.push(args[0]);
        return realStart(...args);
      };`;
    return { url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
