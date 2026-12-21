// Resolves the "herdr" module, which Herdr's runtime provides and Node cannot find, to a stand-in that records its calls.
const STUB = new URL("./herdr-stub.ts", import.meta.url).href;

export async function resolve(specifier, context, nextResolve) {
  if (specifier === "herdr") return { url: STUB, shortCircuit: true };
  return nextResolve(specifier, context);
}
