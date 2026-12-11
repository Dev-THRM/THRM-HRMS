/**
 * Real-Time GPS Geofencing Service
 * Calculates distance to configured office coordinates and validates geofence boundaries.
 * Features 2-tier location resolution (High Accuracy Satellite GPS -> Standard Wi-Fi/Cell positioning)
 * to reliably work indoors on iOS Safari and Android Chrome without timing out.
 */

export interface GeofenceStatus {
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  distanceFromOfficeMeters: number;
  isInsideGeofence: boolean;
  officeName: string;
  allowedRadiusMeters: number;
}

export interface GpsPositionResult {
  latitude: number;
  longitude: number;
  accuracy: number;
  source?: 'high_accuracy' | 'standard_accuracy';
}

export const OFFICE_COORDINATES = {
  name: 'THRM Main Office',
  address: '',
  latitude: 0,
  longitude: 0,
  radiusMeters: 50,
};

/**
 * Haversine distance in meters
 */
export function calculateDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
  if (!lat1 || !lon1 || !lat2 || !lon2) return 0;
  const R = 6371e3; // Earth radius in meters
  const phi1 = (lat1 * Math.PI) / 180;
  const phi2 = (lat2 * Math.PI) / 180;
  const deltaPhi = ((lat2 - lat1) * Math.PI) / 180;
  const deltaLambda = ((lon2 - lon1) * Math.PI) / 180;

  const a =
    Math.sin(deltaPhi / 2) * Math.sin(deltaPhi / 2) +
    Math.cos(phi1) * Math.cos(phi2) * Math.sin(deltaLambda / 2) * Math.sin(deltaLambda / 2);

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 10) / 10;
}

/**
 * Helper to produce human-friendly, actionable diagnostic messages for Geolocation errors.
 */
export function formatGpsError(error: any): string {
  if (!error) return 'Unable to retrieve location. Please check device settings.';
  
  if (typeof error === 'string') return error;

  const isInIframe = typeof window !== 'undefined' && window.self !== window.top;
  if (isInIframe) {
    return 'GPS is blocked because thrmuniverse.in is embedding this app in an iframe. Tap "Open Direct Portal" or open hrms.thrmuniverse.in directly.';
  }

  if (error.code === 1 || error.name === 'NotAllowedError') {
    return 'Location permission denied by browser. Tap the lock or "aA" icon in your address bar -> Website Settings -> Allow Location.';
  }
  if (error.code === 2 || error.name === 'PositionUnavailableError') {
    return 'Location signal unavailable. Please ensure device Location / GPS is turned ON in phone settings.';
  }
  if (error.code === 3 || error.name === 'TimeoutExpiredError') {
    return 'GPS request timed out. Please turn on Wi-Fi or mobile data on your phone to assist indoor positioning.';
  }

  return error.message || 'Unable to retrieve location. Please ensure location services are enabled.';
}

/**
 * Robust device GPS location retriever with 2-tier fallback.
 * Tier 1: Attempts High Accuracy (Satellite GPS) with 6s timeout.
 * Tier 2: If indoors or timing out, falls back to Standard Accuracy (Wi-Fi/Cellular positioning with 2m cache).
 */
export function getCurrentGpsPosition(): Promise<GpsPositionResult> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !navigator.geolocation) {
      reject(new Error('Geolocation is not supported by your browser or device.'));
      return;
    }

    // Modern mobile browsers require HTTPS (or localhost) for Geolocation
    if (
      window.location.protocol === 'http:' &&
      window.location.hostname !== 'localhost' &&
      window.location.hostname !== '127.0.0.1'
    ) {
      reject(new Error('Geolocation requires a secure connection (HTTPS). Please open this site using https://'));
      return;
    }

    // Helper: standard accuracy attempt (uses Wi-Fi / Cell tower triangulation, instant indoors)
    const fallbackToStandardAccuracy = (primaryError?: any) => {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          resolve({
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
            accuracy: position.coords.accuracy || 25,
            source: 'standard_accuracy',
          });
        },
        (finalError) => {
          // If standard accuracy also fails, reject with the most relevant error
          reject(finalError || primaryError);
        },
        {
          enableHighAccuracy: false,
          timeout: 10000,
          maximumAge: 120000, // Accepts recent cached position up to 2 minutes old
        }
      );
    };

    // Tier 1: Try High Accuracy GPS first
    navigator.geolocation.getCurrentPosition(
      (position) => {
        resolve({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracy: position.coords.accuracy || 10,
          source: 'high_accuracy',
        });
      },
      (primaryError) => {
        // Fall back to Tier 2 Standard Accuracy (Wi-Fi / Cell network)
        // This handles cases where High Accuracy / Precise Location is disabled or unavailable indoors
        fallbackToStandardAccuracy(primaryError);
      },
      {
        enableHighAccuracy: true,
        timeout: 6000, // 6 seconds before falling back to Wi-Fi/network
        maximumAge: 30000, // Accept 30-second recent lock
      }
    );
  });
}
