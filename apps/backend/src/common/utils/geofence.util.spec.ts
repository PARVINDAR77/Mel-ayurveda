import {
  calculateHaversineDistanceMeters,
  evaluateGeofenceAccess,
  isValidCoordinate,
} from './geofence.util';

describe('Geofence Haversine Utilities', () => {
  // Ahmedabad office reference (Krishna Nagar area)
  const OFFICE_LAT = 23.0468;
  const OFFICE_LNG = 72.6378;

  describe('isValidCoordinate()', () => {
    it('accepts valid latitude and longitude bounds', () => {
      expect(isValidCoordinate(OFFICE_LAT, OFFICE_LNG)).toBe(true);
      expect(isValidCoordinate(0, 0)).toBe(true);
      expect(isValidCoordinate(-90, 180)).toBe(true);
    });

    it('rejects out-of-range, NaN, and non-numeric values', () => {
      expect(isValidCoordinate(95, 72)).toBe(false);
      expect(isValidCoordinate(23, 200)).toBe(false);
      expect(isValidCoordinate(NaN, 72)).toBe(false);
      expect(isValidCoordinate(Infinity, 72)).toBe(false);
      expect(isValidCoordinate(null, 72)).toBe(false);
      expect(isValidCoordinate('23.04', '72.63')).toBe(false);
    });
  });

  describe('calculateHaversineDistanceMeters()', () => {
    it('returns 0 for identical coordinates', () => {
      expect(calculateHaversineDistanceMeters(OFFICE_LAT, OFFICE_LNG, OFFICE_LAT, OFFICE_LNG)).toBe(0);
    });

    it('accurately computes ~55m offset (~0.0005 deg latitude)', () => {
      const dist = calculateHaversineDistanceMeters(OFFICE_LAT, OFFICE_LNG, OFFICE_LAT + 0.0005, OFFICE_LNG);
      expect(dist).toBeGreaterThan(50);
      expect(dist).toBeLessThan(60);
    });

    it('accurately computes ~222m offset (~0.002 deg latitude)', () => {
      const dist = calculateHaversineDistanceMeters(OFFICE_LAT, OFFICE_LNG, OFFICE_LAT + 0.002, OFFICE_LNG);
      expect(dist).toBeGreaterThan(215);
      expect(dist).toBeLessThan(230);
    });
  });

  describe('evaluateGeofenceAccess()', () => {
    it('ALLOWS user inside 100m radius', () => {
      const res = evaluateGeofenceAccess({
        officeLatitude: OFFICE_LAT,
        officeLongitude: OFFICE_LNG,
        radiusMeters: 100,
        userLatitude: OFFICE_LAT + 0.0004, // ~44m
        userLongitude: OFFICE_LNG,
        userAccuracyMeters: 18,
      });
      expect(res.allowed).toBe(true);
      expect(res.verdict).toBe('ALLOWED');
      expect(res.distanceMeters).toBeLessThan(100);
    });

    it('BLOCKS user outside 100m radius with exact distanceMeters', () => {
      const res = evaluateGeofenceAccess({
        officeLatitude: OFFICE_LAT,
        officeLongitude: OFFICE_LNG,
        radiusMeters: 100,
        userLatitude: OFFICE_LAT + 0.002, // ~222m
        userLongitude: OFFICE_LNG,
        userAccuracyMeters: 12,
      });
      expect(res.allowed).toBe(false);
      expect(res.verdict).toBe('OUTSIDE_RADIUS');
      expect(res.distanceMeters).toBeGreaterThan(200);
    });

    it('returns MISSING_LOCATION when user coords are omitted', () => {
      const res = evaluateGeofenceAccess({
        officeLatitude: OFFICE_LAT,
        officeLongitude: OFFICE_LNG,
        radiusMeters: 100,
      });
      expect(res.allowed).toBe(false);
      expect(res.verdict).toBe('MISSING_LOCATION');
      expect(res.distanceMeters).toBeNull();
    });

    it('enforces maxAccuracyMeters when configured > 0 and ignores it when 0', () => {
      const ignored = evaluateGeofenceAccess({
        officeLatitude: OFFICE_LAT,
        officeLongitude: OFFICE_LNG,
        radiusMeters: 100,
        maxAccuracyMeters: 0,
        userLatitude: OFFICE_LAT,
        userLongitude: OFFICE_LNG,
        userAccuracyMeters: 350,
      });
      expect(ignored.allowed).toBe(true);

      const enforced = evaluateGeofenceAccess({
        officeLatitude: OFFICE_LAT,
        officeLongitude: OFFICE_LNG,
        radiusMeters: 100,
        maxAccuracyMeters: 100,
        userLatitude: OFFICE_LAT,
        userLongitude: OFFICE_LNG,
        userAccuracyMeters: 350,
      });
      expect(enforced.allowed).toBe(false);
      expect(enforced.verdict).toBe('LOW_ACCURACY');

      // Omitting accuracyMeters MUST NOT bypass maxAccuracyMeters when configured > 0
      const omitted = evaluateGeofenceAccess({
        officeLatitude: OFFICE_LAT,
        officeLongitude: OFFICE_LNG,
        radiusMeters: 100,
        maxAccuracyMeters: 100,
        userLatitude: OFFICE_LAT,
        userLongitude: OFFICE_LNG,
        userAccuracyMeters: null,
      });
      expect(omitted.allowed).toBe(false);
      expect(omitted.verdict).toBe('LOW_ACCURACY');
    });
  });
});
