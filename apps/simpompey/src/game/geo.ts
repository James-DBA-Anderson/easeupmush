/** Must match tools/osm-terrain-build/bbox.ts */
export const SOUTH = 50.76;
export const WEST = -1.224;
export const NORTH = 50.862;
export const EAST = -1.02;

/** Planner window: the whole of Portsea Island, plus a thin strip of harbour. */
export const PORTSEA_SOUTH = 50.775;
export const PORTSEA_WEST = -1.114;
export const PORTSEA_NORTH = 50.843;
export const PORTSEA_EAST = -1.026;
export const PORTSEA_CENTER_LAT = (PORTSEA_SOUTH + PORTSEA_NORTH) / 2;
export const PORTSEA_CENTER_LON = (PORTSEA_WEST + PORTSEA_EAST) / 2;

export function inPortsea(lat: number, lon: number) {
  return lat >= PORTSEA_SOUTH && lat <= PORTSEA_NORTH && lon >= PORTSEA_WEST && lon <= PORTSEA_EAST;
}

const R_EARTH = 6_371_000;
const MID_LAT = (SOUTH + NORTH) / 2;
const SCALE_X = (Math.PI / 180) * R_EARTH * Math.cos((MID_LAT * Math.PI) / 180);
const SCALE_Y = (Math.PI / 180) * R_EARTH;

export function osmLocal(lat: number, lon: number) {
  return { x: (lon - WEST) * SCALE_X, y: (lat - NORTH) * SCALE_Y };
}

export function osmLatLon(x: number, z: number) {
  return { lat: z / SCALE_Y + NORTH, lon: x / SCALE_X + WEST };
}

export function inPortseaXZ(x: number, z: number) {
  const { lat, lon } = osmLatLon(x, z);
  return inPortsea(lat, lon);
}
