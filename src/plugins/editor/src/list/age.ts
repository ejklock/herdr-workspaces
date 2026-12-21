// What a commit row shows of its time and subject, worked out when the row is drawn so a reused log never shows a stale age: the age as the text git's relative date prints, a short age, the full date, and the subject split at its type prefix. Pure: the clock is passed in.

const unit = (count: number, name: string): string => `${count} ${name}${count === 1 ? "" : "s"}`;

/** A commit's age in the fewest characters: minutes under an hour ("56m", "0m" under a minute), hours under a day, days under a week, weeks under a year, then years; a time after now reads as "0m". */
export function shortAge(seconds: number, nowSeconds: number): string {
  const diff = Math.max(nowSeconds - seconds, 0);
  const minutes = Math.floor(diff / 60),
    hours = Math.floor(minutes / 60),
    days = Math.floor(hours / 24);
  if (hours < 1) return `${minutes}m`;
  if (days < 1) return `${hours}h`;
  if (days < 7) return `${days}d`;
  if (days < 365) return `${Math.floor(days / 7)}w`;
  return `${Math.floor(days / 365)}y`;
}

const TYPE_PREFIX = /^[a-z]+(?:\([^()\s][^()]*\))?!?:/;

/** A conventional-commit subject split into its type prefix up to the colon ("feat:", "fix(list):", "feat!:") and the rest; a subject with no such prefix has an empty prefix. */
export function subjectParts(subject: string): { prefix: string; rest: string } {
  const prefix = TYPE_PREFIX.exec(subject)?.[0] ?? "";
  return { prefix, rest: subject.slice(prefix.length) };
}

const two = (n: number): string => String(n).padStart(2, "0");

/** The date and minute a commit was made, in UTC, as "2023-11-14 22:13 UTC". */
export function commitDate(seconds: number): string {
  const d = new Date(seconds * 1000);
  return `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())} UTC`;
}

/** The tooltip of a commit row: the whole subject wrapped into lines of at most 36 characters at word boundaries, then the author and the date on their own line. */
export function commitTooltip({ subject, author, time }: { subject: string; author: string; time: number }): string {
  return [...wrapWords(subject, TOOLTIP_WIDTH), `${author} · ${commitDate(time)}`].join("\n");
}

const TOOLTIP_WIDTH = 36;

/**
 * Words joined into lines of at most `width` characters, breaking at spaces; a word longer than a line is cut at `width` and its rest starts the next line.
 * A character is a code point, so a cut never falls inside a surrogate pair (`Intl.Segmenter` is not relied on, as the Herdr host may lack it).
 */
function wrapWords(text: string, width: number): string[] {
  const lines: string[][] = [];
  let line: string[] = [];
  for (const chars of text
    .split(/\s+/)
    .filter((w) => w !== "")
    .map((w) => Array.from(w))) {
    if (line.length > 0 && line.length + 1 + chars.length <= width) {
      line.push(" ", ...chars);
      continue;
    }
    if (line.length > 0) lines.push(line);
    let rest = chars;
    while (rest.length > width) {
      lines.push(rest.slice(0, width));
      rest = rest.slice(width);
    }
    line = rest;
  }
  return (line.length === 0 ? lines : [...lines, line]).map((l) => l.join(""));
}

/** The text `git log --format=%cr` prints for a commit made at `seconds` (Unix time) when it is `nowSeconds`: seconds under 90 s, minutes under 90 min, hours under 36 h, days under 14 days, weeks under 70 days, months under a year, then years with the months left over until five years; a time after now is "in the future". */
export function relativeAge(seconds: number, nowSeconds: number): string {
  if (nowSeconds < seconds) return "in the future";
  const diff = nowSeconds - seconds;
  if (diff < 90) return `${unit(diff, "second")} ago`;
  const minutes = Math.floor((diff + 30) / 60);
  if (minutes < 90) return `${unit(minutes, "minute")} ago`;
  const hours = Math.floor((minutes + 30) / 60);
  if (hours < 36) return `${unit(hours, "hour")} ago`;
  const days = Math.floor((hours + 12) / 24);
  if (days < 14) return `${unit(days, "day")} ago`;
  if (days < 70) return `${unit(Math.floor((days + 3) / 7), "week")} ago`;
  if (days < 365) return `${unit(Math.floor((days + 15) / 30), "month")} ago`;
  if (days >= 1825) return `${unit(Math.floor((days + 183) / 365), "year")} ago`;
  const totalMonths = Math.floor((days * 24 + 365) / 730),
    years = Math.floor(totalMonths / 12),
    months = totalMonths % 12;
  return months === 0 ? `${unit(years, "year")} ago` : `${unit(years, "year")}, ${unit(months, "month")} ago`;
}
