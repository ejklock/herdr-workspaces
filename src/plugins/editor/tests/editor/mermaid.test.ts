import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  diagramNames,
  diagramConfig,
  diagramLabel,
  createDiagramRenderer,
  type DiagramExec,
  type DiagramWrite,
} from "../../src/editor/mermaid.ts";

const HOME = "/home/u/.config/herdr-app";
const ok = { code: 0, stdout: "", stderr: "" };
const PALETTE = {
  background: "#101010",
  raised: "#202020",
  surface: "#303030",
  border: "#404040",
  foreground: "#f0f0f0",
  dim: "#909090",
};

/** A fake host: files that exist, every call in order, and per-command behaviours. */
function host(
  options: {
    existing?: string[];
    mmdc?: (args: string[]) => ReturnType<DiagramExec>;
    mkdir?: () => ReturnType<DiagramExec>;
    mv?: () => ReturnType<DiagramExec>;
    write?: DiagramWrite;
  } = {},
) {
  const files = new Set(options.existing ?? []);
  const calls: string[] = [];
  const exec: DiagramExec = async (command, args = []) => {
    calls.push(`${command} ${args.join(" ")}`);
    if (command === "test") return { ...ok, code: files.has(String(args[1])) ? 0 : 1 };
    if (command === "mkdir") return options.mkdir ? options.mkdir() : ok;
    if (command === "mmdc") return options.mmdc ? options.mmdc(args) : ok;
    if (command === "mv") return options.mv ? options.mv() : ok;
    throw new Error(`unexpected command ${command}`);
  };
  const write: DiagramWrite = async (path, text, expected) => {
    calls.push(`write ${path}`);
    if (options.write) return options.write(path, text, expected);
    files.add(path);
    return null;
  };
  return { exec, write, calls, files };
}

describe("diagram cache", () => {
  const sha = (config: unknown, source: string) =>
    createHash("sha256")
      .update(`${JSON.stringify(config)}\0${source}`)
      .digest("hex");

  it("names the files by the hash of the config, a NUL and the source", () => {
    const hash = sha(diagramConfig(PALETTE, "Inter"), "graph TD\nA-->B\n");
    assert.deepEqual(diagramNames("graph TD\nA-->B\n", PALETTE, "Inter"), {
      svg: `editor-preview/mermaid-${hash}.svg`,
      input: `editor-preview/mermaid-${hash}.mmd`,
      config: `editor-preview/mermaid-${hash}.json`,
    });
  });

  it("gives two palettes that differ in one color two names", () =>
    assert.notEqual(diagramNames("A", PALETTE).svg, diagramNames("A", { ...PALETTE, dim: "#909091" }).svg));

  it("gives the same palette and source the same name", () =>
    assert.equal(diagramNames("A", { ...PALETTE }).svg, diagramNames("A", PALETTE).svg));

  it("gives a one-character change another name", () =>
    assert.notEqual(diagramNames("graph TD\nA-->B\n", PALETTE).svg, diagramNames("graph TD\nA-->C\n", PALETTE).svg));

  it("never puts the source in the name", () =>
    assert.match(diagramNames("graph TD\n../../etc\n", PALETTE).svg, /^editor-preview\/mermaid-[0-9a-f]{64}\.svg$/));

  it("returns the cached picture without running mmdc or writing", async () => {
    const names = diagramNames("A", PALETTE);
    const fake = host({ existing: [`${HOME}/${names.svg}`] });
    const result = await createDiagramRenderer({ appHome: HOME, exec: fake.exec, write: fake.write })("A", PALETTE);
    assert.deepEqual(result, { kind: "svg", path: names.svg });
    assert.deepEqual(fake.calls, [`test -s ${HOME}/${names.svg}`]);
  });
});

describe("diagram config", () => {
  it("draws text labels on Mermaid's base theme with the palette's colors", () => {
    assert.deepEqual(diagramConfig(PALETTE, "Inter"), {
      htmlLabels: false,
      flowchart: { htmlLabels: false },
      theme: "base",
      themeVariables: {
        background: "transparent",
        primaryColor: "#202020",
        primaryBorderColor: "#404040",
        primaryTextColor: "#f0f0f0",
        textColor: "#f0f0f0",
        lineColor: "#909090",
        secondaryColor: "#303030",
        tertiaryColor: "#101010",
        mainBkg: "#202020",
        nodeBorder: "#404040",
        clusterBkg: "#303030",
        edgeLabelBackground: "#101010",
        noteBkgColor: "#303030",
        noteTextColor: "#f0f0f0",
        noteBorderColor: "#404040",
        fontFamily: "Inter",
      },
    });
  });

  it("leaves out the font family when none is given", () =>
    assert.ok(!("fontFamily" in diagramConfig(PALETTE).themeVariables)));

  it("leaves out a variable whose color is missing", () => {
    const { raised: _raised, ...rest } = PALETTE;
    const config = diagramConfig(rest);
    assert.ok(!JSON.stringify(config).includes("undefined"));
    assert.ok(!("primaryColor" in config.themeVariables) && !("mainBkg" in config.themeVariables));
    assert.equal(config.themeVariables["textColor"], "#f0f0f0");
  });
});

describe("diagram label", () => {
  it("joins the title and the description", () =>
    assert.equal(
      diagramLabel("flowchart LR\n  accTitle: Dev loop\n  accDescr: frame then plan\n  A-->B\n"),
      "Dev loop. frame then plan",
    ));

  it("uses the title alone", () =>
    assert.equal(diagramLabel("flowchart LR\n  accTitle: Dev loop\n  A-->B\n"), "Dev loop"));

  it("uses the description alone", () =>
    assert.equal(diagramLabel("flowchart LR\n  accDescr: frame then plan\n  A-->B\n"), "frame then plan"));

  it("names the diagram type when there is no title or description", () => {
    const cases: Array<[string, string]> = [
      ["graph TD", "Mermaid flowchart diagram"],
      ["flowchart LR", "Mermaid flowchart diagram"],
      ["sequenceDiagram", "Mermaid sequence diagram"],
      ["classDiagram", "Mermaid class diagram"],
      ["stateDiagram", "Mermaid state diagram"],
      ["stateDiagram-v2", "Mermaid state diagram"],
      ["erDiagram", "Mermaid entity relationship diagram"],
      ["gantt", "Mermaid gantt diagram"],
      ["pie", "Mermaid pie diagram"],
      ["mindmap", "Mermaid mindmap diagram"],
      ["timeline", "Mermaid timeline diagram"],
      ["gitGraph", "Mermaid git graph diagram"],
      ["quadrantChart", "Mermaid diagram"],
    ];
    for (const [line, label] of cases) assert.equal(diagramLabel(`${line}\n  A-->B\n`), label, line);
  });

  it("skips leading blank lines and comment lines", () =>
    assert.equal(diagramLabel("\n\n%% note\n  \nsequenceDiagram\n  A->>B: hi\n"), "Mermaid sequence diagram"));

  it("joins the lines of a description block with spaces", () =>
    assert.equal(
      diagramLabel("flowchart LR\n  accDescr {\n    frame\n    then plan\n  }\n  A-->B\n"),
      "frame then plan",
    ));

  it("reads a one-line description block", () =>
    assert.equal(diagramLabel("classDiagram\n  accDescr { Animals }\n  class A {\n    +x\n  }\n"), "Animals"));

  it("starts a description block with the text after the brace", () =>
    assert.equal(diagramLabel("flowchart LR\n  accDescr { first\n  second }\n"), "first second"));

  it("stops an unclosed description block at the end of its line", () =>
    assert.equal(diagramLabel("flowchart LR\n  accDescr { only this\n  A-->B\n"), "only this"));

  it("reads the diagram type behind a front matter block", () =>
    assert.equal(diagramLabel("---\ntitle: Pets\n---\nflowchart LR\n  A-->B\n"), "Mermaid flowchart diagram"));

  it("falls back to the generic label when a front matter block never closes", () =>
    assert.equal(diagramLabel("---\ntitle: Pets\nflowchart LR\n  A-->B\n"), "Mermaid diagram"));
});

describe("diagram render", () => {
  const names = diagramNames("A-->B\n", PALETTE);
  const render = (fake: ReturnType<typeof host>, palette: Record<string, string> = PALETTE) =>
    createDiagramRenderer({ appHome: HOME, exec: fake.exec, write: fake.write })("A-->B\n", palette);

  const stagedOf = (fake: ReturnType<typeof host>): string => {
    const call = fake.calls.find((c) => c.startsWith("mmdc "));
    return String(call?.match(/ -o (\S+) /)?.[1]);
  };

  it("makes the folder, writes the source, draws to a staged name and moves it over the picture", async () => {
    const fake = host();
    assert.deepEqual(await render(fake), { kind: "svg", path: names.svg });
    const staged = stagedOf(fake);
    assert.match(staged, new RegExp(`^${HOME}/editor-preview/mermaid-[0-9a-f]{64}\\.[0-9a-z]+\\.svg$`));
    assert.notEqual(staged, `${HOME}/${names.svg}`);
    assert.deepEqual(fake.calls, [
      `test -s ${HOME}/${names.svg}`,
      `mkdir -p -- ${HOME}/editor-preview`,
      `write ${HOME}/${names.input}`,
      `write ${HOME}/${names.config}`,
      `mmdc -i ${HOME}/${names.input} -o ${staged} -c ${HOME}/${names.config} -b transparent`,
      `mv -f -- ${staged} ${HOME}/${names.svg}`,
    ]);
  });

  it("uses another staged name for each render of the same source", async () => {
    const first = host();
    const second = host();
    await render(first);
    await render(second);
    assert.notEqual(stagedOf(first), stagedOf(second));
  });

  it("fails when the staged picture cannot be moved", async () => {
    const fake = host({ mv: async () => ({ code: 1, stdout: "", stderr: "mv: denied" }) });
    assert.deepEqual(await render(fake), { kind: "failed", message: "mv: denied" });
  });

  it("fails when the move rejects", async () => {
    const fake = host({
      mv: async () => {
        throw new Error("no shell");
      },
    });
    assert.deepEqual(await render(fake), { kind: "failed", message: "no shell" });
  });

  it("does not move anything when mmdc fails", async () => {
    const fake = host({ mmdc: async () => ({ code: 1, stdout: "", stderr: "bad" }) });
    await render(fake);
    assert.ok(!fake.calls.some((call) => call.startsWith("mv ")));
  });

  it("reports mmdc as missing when the shell says command not found", async () => {
    const fake = host({
      mmdc: async () => {
        throw new Error("mmdc: command not found");
      },
    });
    assert.deepEqual(await render(fake), { kind: "missing" });
  });

  it("fails, not missing, when mmdc times out", async () => {
    const fake = host({
      mmdc: async () => {
        throw new Error("timed out after 120000 ms");
      },
    });
    assert.deepEqual(await render(fake), { kind: "failed", message: "timed out after 120000 ms" });
  });

  it("runs mmdc with the config file and a transparent background, never a theme", async () => {
    const fake = host();
    await render(fake);
    const call = fake.calls.find((c) => c.startsWith("mmdc ")) ?? "";
    assert.ok(call.includes(` -c ${HOME}/${names.config} -b transparent`));
    assert.ok(!call.split(" ").includes("-t"));
  });

  it("writes the config before mmdc runs", async () => {
    let seen: unknown[] = [];
    const fake = host({
      write: async (...args) => {
        if (String(args[0]).endsWith(".json")) seen = args;
        return null;
      },
    });
    await render(fake);
    assert.deepEqual(seen, [`${HOME}/${names.config}`, JSON.stringify(diagramConfig(PALETTE)), null]);
    assert.ok(fake.calls.indexOf(`write ${HOME}/${names.config}`) < fake.calls.findIndex((c) => c.startsWith("mmdc ")));
  });

  it("writes the source only when the file is new", async () => {
    let seen: unknown[] = [];
    const fake = host({
      write: async (...args) => {
        if (String(args[0]).endsWith(".mmd")) seen = args;
        return null;
      },
    });
    await render(fake);
    assert.deepEqual(seen, [`${HOME}/${names.input}`, "A-->B\n", null]);
  });

  it("is not an error when the input and config files already exist", async () => {
    const fake = host({
      existing: [`${HOME}/${names.input}`, `${HOME}/${names.config}`],
      write: async () => {
        throw new Error("file exists");
      },
    });
    assert.deepEqual(await render(fake), { kind: "svg", path: names.svg });
  });

  it("reports mmdc as missing when it cannot start", async () => {
    const fake = host({
      mmdc: async () => {
        throw new Error("spawn mmdc ENOENT");
      },
    });
    assert.deepEqual(await render(fake), { kind: "missing" });
  });

  it("reports mmdc as missing when the shell exits 127", async () => {
    const fake = host({ mmdc: async () => ({ code: 127, stdout: "", stderr: "mmdc: not found" }) });
    assert.deepEqual(await render(fake), { kind: "missing" });
  });

  it("fails with mmdc's trimmed stderr on another non-zero exit", async () => {
    const fake = host({ mmdc: async () => ({ code: 1, stdout: "out", stderr: "  Parse error on line 2\n" }) });
    assert.deepEqual(await render(fake), { kind: "failed", message: "Parse error on line 2" });
  });

  it("falls back to stdout when stderr is empty", async () => {
    const fake = host({ mmdc: async () => ({ code: 2, stdout: " bad diagram \n", stderr: "" }) });
    assert.deepEqual(await render(fake), { kind: "failed", message: "bad diagram" });
  });

  it("fails without running mmdc when the folder cannot be made", async () => {
    const fake = host({ mkdir: async () => ({ code: 1, stdout: "", stderr: "mkdir: denied" }) });
    const result = await render(fake);
    assert.equal(result.kind, "failed");
    assert.ok(!fake.calls.some((call) => call.startsWith("mmdc")));
  });

  it("fails without running mmdc when the folder step rejects", async () => {
    const fake = host({
      mkdir: async () => {
        throw new Error("no shell");
      },
    });
    assert.deepEqual(await render(fake), { kind: "failed", message: "no shell" });
    assert.ok(!fake.calls.some((call) => call.startsWith("mmdc")));
  });

  it("fails without running mmdc when the source cannot be written", async () => {
    const fake = host({
      write: async () => {
        throw new Error("disk full");
      },
    });
    assert.deepEqual(await render(fake), { kind: "failed", message: "disk full" });
    assert.ok(!fake.calls.some((call) => call.startsWith("mmdc")));
  });
});

describe("failure line", () => {
  const render = (message: string) => {
    const fake = host({ mmdc: async () => ({ code: 3, stdout: "", stderr: message }) });
    return createDiagramRenderer({ appHome: HOME, exec: fake.exec, write: fake.write })("A-->B\n", PALETTE);
  };

  it("shows the first non-empty line of a stack trace", async () => {
    assert.deepEqual(await render("\n\nError: Parse error on line 2\n    at x (y.js:1)\n"), {
      kind: "failed",
      message: "Error: Parse error on line 2",
    });
  });

  it("keeps a one-line message", async () =>
    assert.deepEqual(await render("boom"), { kind: "failed", message: "boom" }));

  it("names the exit code when the message is empty", async () =>
    assert.deepEqual(await render("  \n"), { kind: "failed", message: "mmdc exited with 3" }));
});
