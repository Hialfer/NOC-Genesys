const timeShortFormatter = new Intl.DateTimeFormat("es", {
  hour: "2-digit",
  minute: "2-digit"
});

const timeSecondsFormatter = new Intl.DateTimeFormat("es", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit"
});

const dateMediumFormatter = new Intl.DateTimeFormat("es", {
  dateStyle: "medium"
});

const dateTimeMediumFormatter = new Intl.DateTimeFormat("es", {
  dateStyle: "medium",
  timeStyle: "medium"
});

export function formatWait(seconds: number): string {
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

export function formatTimeShort(value: string): string {
  return timeShortFormatter.format(new Date(value));
}

export function formatTimeSeconds(value: string): string {
  return timeSecondsFormatter.format(new Date(value));
}

export function formatDateMedium(value: string): string {
  return dateMediumFormatter.format(new Date(value));
}

export function formatDateTimeMedium(value: string): string {
  return dateTimeMediumFormatter.format(new Date(value));
}
