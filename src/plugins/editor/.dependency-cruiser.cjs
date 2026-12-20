module.exports = {
  "forbidden": [
    {
      "name": "no-cycles",
      "severity": "error",
      "from": {},
      "to": {
        "circular": true
      }
    }
  ],
  "options": {
    "doNotFollow": {
      "path": "node_modules"
    },
    "tsPreCompilationDeps": true,
    "tsConfig": {
      "fileName": "tsconfig.json"
    },
    "exclude": {
      "path": "^(?:mods/editor|mods/editor-files|mods/editor-diff|mods/editor-changes)(?:/|$)"
    }
  }
};
