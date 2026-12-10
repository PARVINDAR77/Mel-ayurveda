/**
 * Real-Time Geolocation & Haversine Geofence Utilities
 * Calculates exact great-circle surface distance in meters between two WGS84 coordinates.
 */

export const EARTH_RADIUS_METERS = 6_371_000;

export function isValidCoordinate(
  latitude: unknown,
  longitude: unknown,
): latitude is number {
  return (
    typeof latitude === 'number' &&
    typeof longitude === 'number' &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180
  );
}

/**
 * Exact Haversine great-circle distance in meters (rounded to 1 decimal place).
 */
export function calculateHaversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  const rawMeters = EARTH_RADIUS_METERS * c;
  return Math.round(rawMeters * 10) / 10;
}

export type GeofenceVerdict =
  | 'ALLOWED'
  | 'MISSING_LOCATION'
  | 'INVALID_COORDINATES'
  | 'LOW_ACCURACY'
  | 'OUTSIDE_RADIUS';

export interface GeofenceEvaluationInput {
  officeLatitude: number;
  officeLongitude: number;
  radiusMeters: number;
  maxAccuracyMeters?: number;
  userLatitude?: number | null;
  userLongitude?: number | null;
  userAccuracyMeters?: number | null;
}

export interface GeofenceEvaluationResult {
  allowed: boolean;
  verdict: GeofenceVerdict;
  distanceMeters: number | null;
  radiusMeters: number;
  accuracyMeters: number | null;
  maxAccuracyMeters: number;
}

export function evaluateGeofenceAccess(
  input: GeofenceEvaluationInput,
): GeofenceEvaluationResult {
  const safeRadius = Math.max(10, Math.round(Number(input.radiusMeters) || 100));
  const safeMaxAccuracy = Math.max(0, Math.round(Number(input.maxAccuracyMeters) || 0));
  const hasLat = input.userLatitude !== undefined && input.userLatitude !== null;
  const hasLng = input.userLongitude !== undefined && input.userLongitude !== null;
  const safeAccuracy =
    typeof input.userAccuracyMeters === 'number' &&
    Number.isFinite(input.userAccuracyMeters) &&
    input.userAccuracyMeters >= 0
      ? Math.round(input.userAccuracyMeters * 10) / 10
      : null;

  if (!hasLat || !hasLng) {
    return {
      allowed: false,
      verdict: 'MISSING_LOCATION',
      distanceMeters: null,
      radiusMeters: safeRadius,
      accuracyMeters: safeAccuracy,
      maxAccuracyMeters: safeMaxAccuracy,
    };
  }

  if (
    !isValidCoordinate(input.userLatitude, input.userLongitude) ||
    !isValidCoordinate(input.officeLatitude, input.officeLongitude)
  ) {
    return {
      allowed: false,
      verdict: 'INVALID_COORDINATES',
      distanceMeters: null,
      radiusMeters: safeRadius,
      accuracyMeters: safeAccuracy,
      maxAccuracyMeters: safeMaxAccuracy,
    };
  }

  const distanceMeters = calculateHaversineDistanceMeters(
    input.officeLatitude,
    input.officeLongitude,
    input.userLatitude as number,
    input.userLongitude as number,
  );

  if (safeMaxAccuracy > 0 && (safeAccuracy === null || safeAccuracy > safeMaxAccuracy)) {
    return {
      allowed: false,
      verdict: 'LOW_ACCURACY',
      distanceMeters,
      radiusMeters: safeRadius,
      accuracyMeters: safeAccuracy,
      maxAccuracyMeters: safeMaxAccuracy,
    };
  }

  if (distanceMeters > safeRadius) {
    return {
      allowed: false,
      verdict: 'OUTSIDE_RADIUS',
      distanceMeters,
      radiusMeters: safeRadius,
      accuracyMeters: safeAccuracy,
      maxAccuracyMeters: safeMaxAccuracy,
    };
  }

  return {
    allowed: true,
    verdict: 'ALLOWED',
    distanceMeters,
    radiusMeters: safeRadius,
    accuracyMeters: safeAccuracy,
    maxAccuracyMeters: safeMaxAccuracy,
  };
}
