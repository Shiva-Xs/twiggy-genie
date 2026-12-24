// Twiggy's six cities. We have no geocoder, so a user picks an area and the
// delivery distance is measured from that point. "City centre" is the default,
// and is what eval users get because their profile carries only a city.
export const CITY_CENTRE = "City centre";

type Point = { lat: number; lng: number };

export const CITIES: Record<string, Record<string, Point>> = {
  Bengaluru: {
    [CITY_CENTRE]: { lat: 12.9716, lng: 77.5946 },
    Indiranagar: { lat: 12.9784, lng: 77.6408 },
    Koramangala: { lat: 12.9352, lng: 77.6245 },
    Malleshwaram: { lat: 13.0035, lng: 77.571 },
  },
  Mumbai: {
    [CITY_CENTRE]: { lat: 19.076, lng: 72.8777 },
    Bandra: { lat: 19.0596, lng: 72.8295 },
    Dadar: { lat: 19.0178, lng: 72.8478 },
    Powai: { lat: 19.1176, lng: 72.906 },
  },
  Delhi: {
    [CITY_CENTRE]: { lat: 28.6139, lng: 77.209 },
    "Karol Bagh": { lat: 28.6519, lng: 77.1909 },
    "Lajpat Nagar": { lat: 28.5677, lng: 77.2433 },
    "Hauz Khas": { lat: 28.5494, lng: 77.2001 },
  },
  Hyderabad: {
    [CITY_CENTRE]: { lat: 17.385, lng: 78.4867 },
    "Banjara Hills": { lat: 17.4156, lng: 78.4347 },
    Begumpet: { lat: 17.4447, lng: 78.4664 },
    Secunderabad: { lat: 17.4399, lng: 78.4983 },
  },
  Chennai: {
    [CITY_CENTRE]: { lat: 13.0827, lng: 80.2707 },
    "T Nagar": { lat: 13.0418, lng: 80.2341 },
    "Anna Nagar": { lat: 13.085, lng: 80.2101 },
    Mylapore: { lat: 13.0368, lng: 80.2676 },
  },
  Pune: {
    [CITY_CENTRE]: { lat: 18.5204, lng: 73.8567 },
    "Koregaon Park": { lat: 18.5362, lng: 73.894 },
    Kothrud: { lat: 18.5074, lng: 73.8077 },
    "Viman Nagar": { lat: 18.5679, lng: 73.9143 },
  },
};

const ALIASES: Record<string, string> = { bangalore: "Bengaluru", bombay: "Mumbai", "new delhi": "Delhi", madras: "Chennai" };

export function findCity(input: string): string | undefined {
  const key = input.trim().toLowerCase();
  return ALIASES[key] ?? Object.keys(CITIES).find((city) => city.toLowerCase() === key);
}

export function locate(city: string, area: string): Point {
  const areas = CITIES[city];
  const point = areas?.[area] ?? areas?.[CITY_CENTRE];
  if (!point) throw new Error(`Unknown city ${city}`);
  return point;
}
