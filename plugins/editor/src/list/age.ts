// A commit's age as the text git's relative date prints, worked out from its time when a row is drawn so a reused log never shows a stale age. Pure: the clock is passed in.

const unit = (count: number, name: string): string => `${count} ${name}${count === 1 ? "" : "s"}`;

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
  const totalMonths = Math.floor((days * 24 + 365) / 730), years = Math.floor(totalMonths / 12), months = totalMonths % 12;
  return months === 0 ? `${unit(years, "year")} ago` : `${unit(years, "year")}, ${unit(months, "month")} ago`;
}
