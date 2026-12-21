// An `Exec` that plays the machine a search runs rg on: it answers the start, poll and stop scripts of a search run the way the
// machine does, from output a test hands each run by hand. It records the order in which runs were started, polled and stopped.
import type { Exec } from "@herdr-ade/kernel";

type Reply = { code: number; stdout: string; stderr: string };

/** The mark a poll's reply puts between rg's stderr and its output. */
const POLL_MARK = "herdr-search-poll-end";

/** One rg the fake machine started. */
export class FakeRun {
  readonly number: number;
  /** The script that started it, which holds the arguments rg got. */
  readonly script: string;
  readonly pid: number;
  readonly dir: string;
  /** Everything rg printed so far. */
  output = "";
  ended = false;
  stopped = false;

  constructor(number: number, script: string) {
    this.number = number;
    this.script = script;
    this.pid = 4000 + number;
    this.dir = `/tmp/herdr-search-fake${number}`;
  }

  /** rg prints one match of `text` at `line` in `path`. */
  match(path: string, line: number, text: string, word: string): void {
    const start = text.indexOf(word);
    this.output +=
      JSON.stringify({
        type: "match",
        data: {
          path: { text: `./${path}` },
          lines: { text: `${text}\n` },
          line_number: line,
          absolute_offset: 0,
          submatches: [{ match: { text: word }, start, end: start + word.length }],
        },
      }) + "\n";
  }

  /** rg ends with a success. */
  finish(): void {
    this.ended = true;
  }
}

/** The machine: its `exec` answers the scripts of a search, and anything else with an empty success. */
export class FakeRg {
  /** `start 1`, `poll 1`, `stop 1`: what the machine was asked, in order. */
  readonly events: string[] = [];
  readonly runs: FakeRun[] = [];
  /** The commands that were not a search's: path resolution and the like. */
  readonly others: { command: string; args: readonly string[] }[] = [];
  /** Starts that fail with this error. */
  failStart: Error | undefined;
  private readonly held = new Map<number, Promise<void>>();

  /** Holds the replies of a run's polls back until the returned function is called; the reply holds what rg had printed when it was asked. */
  hold(run: FakeRun): () => void {
    let release: () => void = () => {};
    this.held.set(
      run.number,
      new Promise<void>((resolve) => {
        release = () => {
          this.held.delete(run.number);
          resolve();
        };
      }),
    );
    return release;
  }

  private runOf(dir: string): FakeRun | undefined {
    return this.runs.find((run) => run.dir === dir);
  }

  private start(script: string): Reply {
    if (this.failStart !== undefined) throw this.failStart;
    const run = new FakeRun(this.runs.length + 1, script);
    this.runs.push(run);
    this.events.push(`start ${run.number}`);
    return { code: 0, stdout: `${run.pid}\n${run.dir}\ngroup\n`, stderr: "" };
  }

  private async poll(script: string): Promise<Reply> {
    const run = this.runOf(/^d='([^']+)'/m.exec(script)?.[1] ?? "");
    if (run === undefined || run.stopped) return { code: 0, stdout: "G 0\n", stderr: "" };
    this.events.push(`poll ${run.number}`);
    const offset = Number(/tail -c \+(\d+)/.exec(script)?.[1] ?? "1") - 1;
    const state = run.ended ? "E0" : "R";
    const stdout = `${state} 0\n\n${POLL_MARK}\n${Buffer.from(run.output).subarray(offset).toString("utf8")}`;
    await this.held.get(run.number);
    return { code: 0, stdout, stderr: "" };
  }

  private stop(script: string): Reply {
    const run = this.runOf(/rm -rf '([^']+)'/.exec(script)?.[1] ?? "");
    if (run !== undefined) {
      run.stopped = true;
      this.events.push(`stop ${run.number}`);
    }
    return { code: 0, stdout: "", stderr: "" };
  }

  /** Runs a program as the machine would. */
  readonly exec: Exec = async (command, args = []) => {
    const script = command === "sh" ? (args[1] ?? "") : "";
    if (script.includes("mktemp")) return this.start(script);
    if (script.includes(POLL_MARK)) return this.poll(script);
    if (script.includes("rm -rf '")) return this.stop(script);
    this.others.push({ command, args });
    return { code: 0, stdout: "", stderr: "" };
  };
}
