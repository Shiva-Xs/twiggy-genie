type Point = { lat: number; lng: number };

/** City riders average about 20 km/h, so 3 minutes per straight-line km. */
const MINUTES_PER_KM = 3;
const EARTH_RADIUS_KM = 6371;
const radians = (degrees: number) => (degrees * Math.PI) / 180;

/** Great-circle (haversine) distance. */
export function distanceKm(a: Point, b: Point): number {
  const dLat = radians(b.lat - a.lat);
  const dLng = radians(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h));
}

/** Prep time plus travel. For a cart, pass the slowest dish: a kitchen cooks in parallel. */
export function etaMinutes(prepMinutes: number, from: Point, to: Point): number {
  return Math.ceil(prepMinutes + distanceKm(from, to) * MINUTES_PER_KM);
}
