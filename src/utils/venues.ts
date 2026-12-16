import type { Round, SPRDutyAssignment } from '../types';

/** A round's venues are stored as one text; server/store.ts splits it the same way. */
const SEPARATOR = ' | ';

export const venuesOf = (round: Pick<Round, 'venue'>) => round.venue.split(SEPARATOR);
export const joinVenues = (venues: string[]) => venues.join(SEPARATOR);
export const showVenues = (round: Pick<Round, 'venue'>) => venuesOf(round).join('; ');

/** Drops blanks and repeats, and keeps the separator out of names. */
export const cleanVenues = (venues: string[]) => [
  ...new Set(venues.map((v) => v.replace(/\|/g, '/').trim()).filter(Boolean)),
];

/** The check only starts once every venue has a location, so nobody is turned away from one that has none. */
export const isLocationCheckOn = (round: Round) =>
  round.geoFenceEnabled && venuesOf(round).every((v) => round.venueLocations?.[v]);

/** The venue with the fewest SPRs, for the next one put on duty. */
export const emptiestVenue = (venues: string[], duties: SPRDutyAssignment[]) => {
  const count = (v: string) => duties.filter((d) => d.venue === v).length;
  return venues.reduce((best, v) => (count(v) < count(best) ? v : best));
};

/** Divides the SPRs evenly between the venues, moving as few as possible. */
export function spreadDuties(duties: SPRDutyAssignment[], venues: string[]): SPRDutyAssignment[] {
  const places = venues.map((venue, i) => ({
    venue,
    free: Math.floor(duties.length / venues.length) + (i < duties.length % venues.length ? 1 : 0),
  }));
  const staying = new Set<string>();
  for (const d of duties) {
    const place = places.find((p) => p.venue === d.venue);
    if (place && place.free > 0) {
      place.free -= 1;
      staying.add(d.id);
    }
  }
  return duties.map((d) => {
    if (staying.has(d.id)) return d;
    const place = places.find((p) => p.free > 0)!;
    place.free -= 1;
    return { ...d, venue: place.venue };
  });
}
