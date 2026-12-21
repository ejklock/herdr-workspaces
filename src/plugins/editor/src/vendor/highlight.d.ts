// Types for the highlight.js CDN build, which ships none: the diff pane imports it from the @highlightjs/cdn-assets
// package, and the bundler inlines it. Only the calls the pane makes are described.
declare module "@highlightjs/cdn-assets/es/highlight.js" {
  const hljs: import("../changes/syntax.ts").Highlighter;
  export default hljs;
}
