export function formatDate(dateKey: string, includeYear = false): string {
  return new Intl.DateTimeFormat(undefined, {
    weekday: "long",
    year: includeYear ? "numeric" : undefined,
    month: "long",
    day: "numeric",
  }).format(new Date(`${dateKey}T12:00:00`));
}

export function formatHour(hour: number): string {
  if (hour === 0) return "12:00 a.m.";
  if (hour < 12) return `${hour}:00 a.m.`;
  if (hour === 12) return "12:00 p.m.";
  return `${hour - 12}:00 p.m.`;
}
