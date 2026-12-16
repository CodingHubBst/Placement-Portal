export interface Position {
  latitude: number;
  longitude: number;
  /** Metres. */
  accuracy: number;
}

/** Rejects with a message that can be shown as it is. */
export const currentPosition = (): Promise<Position> =>
  new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('This device cannot share its location.'));
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy }),
      (error) =>
        reject(
          new Error(
            error.code === error.PERMISSION_DENIED
              ? 'Location access is blocked. Allow it for this site in your browser settings, then try again.'
              : 'Could not find your location. Turn on GPS and try again.'
          )
        ),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 }
    );
  });

const WORST_VENUE_ACCURACY_M = 200;

/** For setting a venue's location, where a rough position would lock out people who are really there. */
export async function venuePosition(): Promise<Position> {
  const position = await currentPosition();
  if (position.accuracy > WORST_VENUE_ACCURACY_M) {
    throw new Error(`Your location is only accurate to ${Math.round(position.accuracy)} m. Use a phone with GPS on, at the venue.`);
  }
  return position;
}

/** Only some browsers (mainly Chrome on Android) say; others count as "not known to be". */
export const onMobileData = () =>
  (navigator as Navigator & { connection?: { type?: string } }).connection?.type === 'cellular';
