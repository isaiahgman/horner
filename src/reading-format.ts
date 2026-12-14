// A saved date is a calendar label. Local midnight or noon can skip a whole day.
const dates = {
  today: new Intl.DateTimeFormat(undefined, {
    timeZone: "UTC", weekday: "long", month: "long", day: "numeric",
  }),
  full: new Intl.DateTimeFormat(undefined, {
    timeZone: "UTC", weekday: "long", month: "long", day: "numeric", year: "numeric",
  }),
  compact: new Intl.DateTimeFormat(undefined, {
    timeZone: "UTC", weekday: "short", month: "short", day: "numeric", year: "numeric",
  }),
};

export function formatDate(dateKey: string, style: keyof typeof dates = "today"): string {
  return dates[style].format(new Date(`${dateKey}T00:00:00Z`));
}

export function formatHour(hour: number): string {
  if (hour === 0) return "12:00 a.m.";
  if (hour < 12) return `${hour}:00 a.m.`;
  if (hour === 12) return "12:00 p.m.";
  return `${hour - 12}:00 p.m.`;
}
