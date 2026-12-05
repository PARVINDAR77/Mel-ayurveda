/**
 * Browser Real-Time Geolocation Utility
 * Only invoked when Location-Based Login is toggled ON (or when Super Admin captures/tests office GPS).
 */

export type GeolocationErrorCode =
  | 'UNSUPPORTED'
  | 'INSECURE_CONTEXT'
  | 'PERMISSION_DENIED'
  | 'POSITION_UNAVAILABLE'
  | 'TIMEOUT'
  | 'UNKNOWN';

export interface LiveLocationSuccess {
  ok: true;
  latitude: number;
  longitude: number;
  accuracyMeters: number;
}

export interface LiveLocationFailure {
  ok: false;
  errorCode: GeolocationErrorCode;
  message: string;
}

export type LiveLocationResult = LiveLocationSuccess | LiveLocationFailure;

export function requestLiveLocation(timeoutMs = 15000): Promise<LiveLocationResult> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || typeof navigator === 'undefined') {
      resolve({
        ok: false,
        errorCode: 'UNSUPPORTED',
        message: 'Location capture is only available in a web browser.',
      });
      return;
    }

    if (window.isSecureContext === false && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
      resolve({
        ok: false,
        errorCode: 'INSECURE_CONTEXT',
        message: 'Real-time GPS requires HTTPS. Please open the portal over https://.',
      });
      return;
    }

    if (!('geolocation' in navigator) || !navigator.geolocation) {
      resolve({
        ok: false,
        errorCode: 'UNSUPPORTED',
        message: 'Your browser or device does not support Geolocation.',
      });
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        resolve({
          ok: true,
          latitude: Number(position.coords.latitude.toFixed(7)),
          longitude: Number(position.coords.longitude.toFixed(7)),
          accuracyMeters: Math.round((position.coords.accuracy || 0) * 10) / 10,
        });
      },
      (err) => {
        if (err.code === 1) {
          resolve({
            ok: false,
            errorCode: 'PERMISSION_DENIED',
            message:
              'Location permission was denied. Click the lock/location icon in your browser address bar, select Allow Location, and try again.',
          });
        } else if (err.code === 2) {
          resolve({
            ok: false,
            errorCode: 'POSITION_UNAVAILABLE',
            message:
              'Device location could not be determined. Please enable GPS / Location Services on your device and retry.',
          });
        } else if (err.code === 3) {
          resolve({
            ok: false,
            errorCode: 'TIMEOUT',
            message: 'Timed out while acquiring your GPS location. Please ensure GPS is enabled and retry.',
          });
        } else {
          resolve({
            ok: false,
            errorCode: 'UNKNOWN',
            message: err.message || 'Unable to read device GPS location.',
          });
        }
      },
      {
        enableHighAccuracy: true,
        timeout: timeoutMs,
        maximumAge: 0,
      },
    );
  });
}

export function formatDistanceLabel(meters: number | null | undefined): string {
  if (meters === null || meters === undefined || !Number.isFinite(meters)) return '—';
  if (meters >= 1000) {
    return `${(meters / 1000).toFixed(2)} km (${Math.round(meters)}m)`;
  }
  return `${Math.round(meters)}m`;
}
