/**
 * Sweden's `special:<slug>` functions.
 */
import { resolve, weekDates, type Specials } from "../calendar";

const addDays = (d: Date, n: number): Date =>
  new Date(d.getTime() + n * 86_400_000);

/**
 * Alla chefers dag: "16 oktober (infaller det på en helg är det närmsta
 * veckodagen)".
 */
export function allaChefersDag(year: number): Date {
  const d = new Date(Date.UTC(year, 9, 16));
  const day = d.getUTCDay();
  if (day === 6) return addDays(d, -1);
  if (day === 0) return addDays(d, 1);
  return d;
}

/**
 * Ostronets dag: "lördagen vecka 37" — the Saturday of ISO week 37.
 */
export function ostronetsDag(year: number): Date {
  const { start } = weekDates(year, 37);
  return addDays(new Date(start), 5);
}

/**
 * Världssnödagen: "söndag i vecka 3" — the Sunday of ISO week 3.
 */
export function varldssnodagen(year: number): Date {
  return new Date(weekDates(year, 3).end);
}

/**
 * Internationella sekreterardagen: "onsdagen i den sista fulla veckan i april".
 */
export function internationellaSekreterardagen(year: number): Date {
  const wednesday = resolve("wednesday<=04-30", year);
  const sunday = addDays(wednesday, 4);
  return sunday.getUTCMonth() === 3 ? wednesday : addDays(wednesday, -7);
}

/**
 * Programmerarens dag, "årets 256e dag".
 */
export function programmerarensDag(year: number): Date {
  return new Date(Date.UTC(year, 0, 256));
}

export const SE_SPECIALS: Specials = {
  "alla-chefers-dag": allaChefersDag,
  "internationella-sekreterardagen": internationellaSekreterardagen,
  varldssnodagen,
  "ostronets-dag": ostronetsDag,
  "programmerarens-dag": programmerarensDag,
};
