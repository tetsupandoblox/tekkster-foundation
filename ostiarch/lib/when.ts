// Times on screen (0.8.1, pre-flight F1): in the viewer's own time zone, never as a UTC day.
// One pure formatter, used by <When> (components/When.tsx) in the browser and by tests with an explicit zone.
// Pure helpers never return finished date strings: they return Words (text and { iso, withTime } parts), and the page
// draws each part with <When>, so the browser picks the zone. No React and no server imports here.

export type WhenPart = { iso: string; withTime: boolean };
export type Words = (string | WhenPart)[];

// A fixed table: en-GB's own short month says "Sept", and these words should not move with a browser's data.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// '13 Dec 2026', or '13 Dec 2026, 14:05' with the time (24-hour), in the given IANA zone ('UTC', 'America/Los_Angeles').
// With zoneName, the zone's short name follows the time: '13 Dec 2026, 14:05 PST'. That name comes from en-US, because
// en-GB says "GMT-8" where en-US says "PST"; a zone with no common short name reads as an offset ("GMT+13").
// An instant that can't be read is given back as it came, rather than "NaN".
export function formatWhen(iso: string, timeZone: string, withTime: boolean, zoneName = false): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone, day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '';
  const day = `${Number(part('day'))} ${MONTHS[Number(part('month')) - 1]} ${part('year')}`;
  if (!withTime) return day;
  const time = `${day}, ${part('hour')}:${part('minute')}`;
  if (!zoneName) return time;
  const zone = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'short', hour: 'numeric' })
    .formatToParts(at).find((p) => p.type === 'timeZoneName')?.value;
  return zone ? `${time} ${zone}` : time;
}

// The day an instant falls on in the given zone, as 'YYYY-MM-DD' (the form a date box gives), for comparing.
// So a filter compares the day the viewer sees, never the UTC day. An instant that can't be read gives ''.
export function dayIn(iso: string, timeZone: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, day: '2-digit', month: '2-digit', year: 'numeric' }).formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

// Words joined into one plain text, each time part written in the given zone. For tests and plain-text places.
export function wordsText(words: Words, timeZone: string): string {
  return words.map((w) => (typeof w === 'string' ? w : formatWhen(w.iso, timeZone, w.withTime))).join('');
}

// What a <When> shows before the viewer's zone is known (the server's pass, and hydration): a neutral ellipsis.
// A time with no zone label must never show a UTC day first (owner's decision, Task 6): "13 Dec" in UTC may be the
// 14th where the viewer is, and an unlabelled wrong day would be a quiet lie, however brief.
export const WHEN_PENDING = '\u2026';

// The text of a <When>: zone is null until the browser's zone is known (useKnownZone).
// - Known: the time in the viewer's zone.
// - Not yet known, with the zone's name shown: UTC, labelled "UTC", which is true as it stands (the Log's column).
// - Not yet known, with no label: the placeholder.
export function whenText(iso: string, zone: string | null, withTime: boolean, zoneName: boolean): string {
  if (zone !== null) return formatWhen(iso, zone, withTime, zoneName);
  return zoneName ? formatWhen(iso, 'UTC', withTime, true) : WHEN_PENDING;
}
