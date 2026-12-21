import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { FollowLine } from "@herdr-ade/agent-port";
import { parseFollowOutput } from "../../src/follow/records.ts";

const FIELD_COUNT_FOR_F = 7;
const IDENTITY = "801:1a2b3c";

/** The records one file's answer is printed as, the way the helper prints them. */
function printed(
  index: number,
  lines: FollowLine[],
  next: number,
  size: number,
  more: boolean,
  first: number | undefined,
): string {
  const delivered = lines.map((line) => `L\t${index}\t${line.start}\t${line.end}\t${line.text}\n`).join("");
  return `${delivered}F\t${index}\t${next}\t${size}\t${more ? 1 : 0}\t${first ?? ""}\t${IDENTITY}\n`;
}

function malformedReason(stdout: string, asked = 1): string {
  const parsed = parseFollowOutput(stdout, asked);
  assert.equal(parsed.kind, "malformed");
  return parsed.kind === "malformed" ? parsed.reason : "";
}

describe("the helper's follow records", () => {
  it("reads delivered lines with their byte range, and where the file continues", () => {
    const parsed = parseFollowOutput(
      'L\t0\t10\t25\t{"a":1}\nL\t0\t25\t40\t{"b":2}\nF\t0\t40\t90\t0\t10\t801:1a2b3c\n',
      1,
    );
    assert.deepEqual(parsed, {
      kind: "records",
      files: [
        {
          index: 0,
          lines: [
            { start: 10, end: 25, text: '{"a":1}' },
            { start: 25, end: 40, text: '{"b":2}' },
          ],
          next: 40,
          size: 90,
          more: false,
          first: 10,
          identity: IDENTITY,
        },
      ],
      shrunk: [],
    });
  });

  it("reads a budget stop as more, and no whole line in the window as no first", () => {
    const parsed = parseFollowOutput("F\t0\t500\t9000\t1\t\t801:1a2b3c\n", 1);
    assert.deepEqual(parsed, {
      kind: "records",
      files: [{ index: 0, lines: [], next: 500, size: 9000, more: true, first: undefined, identity: IDENTITY }],
      shrunk: [],
    });
  });

  it("keeps a text that holds tabs whole: only the first four tabs split", () => {
    const text = 'a\tb\t\tc\t{"x":"\\t"}\t';
    const parsed = parseFollowOutput(printed(0, [{ start: 0, end: 30, text }], 30, 30, false, 0), 1);
    assert.equal(parsed.kind, "records");
    assert.equal(parsed.kind === "records" ? parsed.files[0]?.lines[0]?.text : undefined, text);
  });

  it("keeps an empty text and a text that looks like a record", () => {
    const parsed = parseFollowOutput(
      "L\t0\t0\t1\t\nL\t0\t1\t20\tF\t0\t1\t1\t1\t1\nF\t0\t20\t20\t0\t0\t801:1a2b3c\n",
      1,
    );
    assert.equal(parsed.kind, "records");
    assert.deepEqual(parsed.kind === "records" ? parsed.files[0]?.lines.map((line) => line.text) : [], [
      "",
      "F\t0\t1\t1\t1\t1",
    ]);
  });

  it("reads a file shorter than the offset asked as shrunk", () => {
    assert.deepEqual(parseFollowOutput("S\t0\t12\n", 1), {
      kind: "records",
      files: [],
      shrunk: [{ index: 0, size: 12 }],
    });
  });

  it("reads several files in the order of their index, whatever the order printed", () => {
    const stdout =
      printed(1, [{ start: 0, end: 4, text: "b" }], 4, 4, false, 0) +
      printed(0, [{ start: 0, end: 4, text: "a" }], 4, 4, false, 0);
    const parsed = parseFollowOutput(stdout, 2);
    assert.equal(parsed.kind, "records");
    assert.deepEqual(parsed.kind === "records" ? parsed.files.map((file) => [file.index, file.lines[0]?.text]) : [], [
      [0, "a"],
      [1, "b"],
    ]);
  });

  it("round-trips lines of any text, with any tab count, through the printed records", () => {
    let seed = 7;
    const random = (limit: number): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % limit;
    };
    const alphabet = ["a", "\t", " ", "é", "{", "\\", "F", "L", "0"];
    for (let round = 0; round < 300; round += 1) {
      let position = random(1000);
      const lines: FollowLine[] = Array.from({ length: random(5) }, () => {
        const text = Array.from({ length: random(12) }, () => alphabet[random(alphabet.length)]).join("");
        const start = position;
        position += Buffer.byteLength(text) + 1;
        return { start, end: position, text };
      });
      const first = lines[0]?.start;
      const parsed = parseFollowOutput(printed(0, lines, position, position + random(50), random(2) === 1, first), 1);
      assert.equal(parsed.kind, "records");
      assert.deepEqual(parsed.kind === "records" ? parsed.files[0]?.lines : undefined, lines);
    }
  });

  it("reads the identity of each file, a volume and a file id in lowercase hex", () => {
    const parsed = parseFollowOutput(
      "F\t0\t1\t1\t0\t\tffffffffffffffff:ffffffffffffffffffffffffffffffff\nF\t1\t1\t1\t0\t\t0:0\n",
      2,
    );
    assert.equal(parsed.kind, "records");
    assert.deepEqual(parsed.kind === "records" ? parsed.files.map((file) => file.identity) : [], [
      "ffffffffffffffff:ffffffffffffffffffffffffffffffff",
      "0:0",
    ]);
  });

  it("refuses an identity that is not a hex volume of up to 16 digits and a hex file id of up to 32", () => {
    const bad = [
      "",
      "801",
      "801:",
      ":1a",
      "zz:1",
      "801:1a:2b",
      "801:1A",
      "+1:2",
      "-1:2",
      " 1:2",
      `${"1".repeat(17)}:2`,
      `1:${"1".repeat(33)}`,
    ];
    for (const identity of bad) {
      assert.equal(
        malformedReason(`F\t0\t1\t1\t0\t\t${identity}\n`),
        `not a file identity: ${JSON.stringify(identity)}`,
        identity,
      );
    }
  });

  it("refuses an empty output", () => {
    assert.equal(malformedReason(""), "the helper printed nothing");
  });

  it("refuses a line with too few fields", () => {
    assert.equal(
      malformedReason("L\t0\t10\t25\nF\t0\t25\t25\t0\t10\t801:1a2b3c\n"),
      "a line record has too few fields: L\t0\t10\t25",
    );
    assert.equal(
      malformedReason("F\t0\t25\t25\t0\n"),
      "a continuation record has the wrong number of fields: F\t0\t25\t25\t0",
    );
    assert.equal(malformedReason("S\t0\n"), "a shrunk record has the wrong number of fields: S\t0");
  });

  it("refuses a continuation record with more fields than it has", () => {
    const record = `F${"\t0".repeat(FIELD_COUNT_FOR_F)}`;
    assert.equal(malformedReason(`${record}\n`), `a continuation record has the wrong number of fields: ${record}`);
  });

  it("refuses a number that is not a plain whole number of at most 15 digits", () => {
    for (const bad of ["x", "-1", "1.5", "", "1e3", "+4", " 4", "1234567890123456"]) {
      assert.equal(
        malformedReason(`L\t0\t${bad}\t25\ttext\nF\t0\t25\t25\t0\t0\t801:1a2b3c\n`),
        `not a whole number: ${JSON.stringify(bad)}`,
        bad,
      );
    }
    assert.equal(malformedReason("F\t0\t1\t1\t0\tz\t801:1a2b3c\n"), 'not a whole number: "z"');
    assert.equal(malformedReason("S\t0\tq\n"), 'not a whole number: "q"');
  });

  it("refuses a more flag that is neither 0 nor 1", () => {
    assert.equal(malformedReason("F\t0\t1\t1\t2\t\t801:1a2b3c\n"), 'the more flag is neither 0 nor 1: "2"');
  });

  it("refuses an index that was not asked for", () => {
    assert.equal(
      malformedReason("F\t1\t1\t1\t0\t\t801:1a2b3c\n", 1),
      "the answer is for file 1, which was not asked (1 asked)",
    );
    assert.equal(malformedReason("S\t3\t1\n", 2), "the answer is for file 3, which was not asked (2 asked)");
    assert.equal(
      malformedReason("L\t2\t0\t4\ta\nF\t2\t4\t4\t0\t0\t801:1a2b3c\n", 2),
      "the answer is for file 2, which was not asked (2 asked)",
    );
  });

  it("refuses an end that is not above its start", () => {
    assert.equal(
      malformedReason("L\t0\t10\t10\ta\nF\t0\t10\t10\t0\t10\t801:1a2b3c\n"),
      "a line ends at 10, which is not above its start 10",
    );
    assert.equal(
      malformedReason("L\t0\t10\t9\ta\nF\t0\t10\t10\t0\t10\t801:1a2b3c\n"),
      "a line ends at 9, which is not above its start 10",
    );
  });

  it("refuses an unknown or empty record", () => {
    assert.equal(malformedReason("X\t0\n"), "an unknown record: X\t0");
    assert.equal(malformedReason("\nF\t0\t1\t1\t0\t\t801:1a2b3c\n"), "an empty record");
  });

  it("refuses an answer that stops inside a record, since the helper ends every record with a newline", () => {
    assert.equal(malformedReason("L\t0\t0\t4\tabc\nF\t0\t4\t4\t0\t0\t801:1a2b3c"), "the answer ends inside a record");
  });

  it("refuses lines of a file that has no continuation record", () => {
    assert.equal(malformedReason("L\t0\t0\t4\tabc\n"), "file 0 has lines but no continuation record");
  });

  it("refuses a file answered twice", () => {
    assert.equal(
      malformedReason("F\t0\t1\t1\t0\t\t801:1a2b3c\nF\t0\t1\t1\t0\t\t801:1a2b3c\n"),
      "file 0 is answered twice",
    );
  });
});
