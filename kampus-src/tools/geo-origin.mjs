// Shared geographic reference for the data tools.
// Local frame: metres, +x = east, +z = south (three.js convention, -z = north).

// OSM relation "Universiti Malaya" (campus outline)
export const UM_RELATION = 4046604;

// Download window (a little larger than the campus outline)
export const BBOX = { s: 3.1095, w: 101.6355, n: 3.1390, e: 101.6650 };

// Origin roughly at the campus centre (near Tasik Varsiti / Dewan Tunku Canselor)
export const ORIGIN = { lat: 3.1235, lon: 101.6535 };

const M_PER_DEG_LAT = 110574;
const M_PER_DEG_LON = 111320 * Math.cos((ORIGIN.lat * Math.PI) / 180);

export function project(lat, lon) {
  return [(lon - ORIGIN.lon) * M_PER_DEG_LON, -(lat - ORIGIN.lat) * M_PER_DEG_LAT];
}
export function unproject(x, z) {
  return { lat: ORIGIN.lat - z / M_PER_DEG_LAT, lon: ORIGIN.lon + x / M_PER_DEG_LON };
}
