/**
 * Real-Time GPS Geofencing Service
 * Calculates distance to office and validates mandatory 150m boundary.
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

export const OFFICE_COORDINATES = {
  name: 'Seasons Harmony Office',
  address: '1st FLR OFFICE NO-02 SEASONS HARMONY NR AYUSH NX KALYAN WEST Kalyan West, Maharashtra 421301',
  latitude: 19.25467392,
  longitude: 73.12683299,
  radiusMeters: 150, // Mandatory 150m geofence
};

/**
 * Haversine distance in meters
 */
export function calculateDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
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
 * Get device GPS location
 */
export function getCurrentGpsPosition(): Promise<{ latitude: number; longitude: number; accuracy: number }> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('Geolocation is not supported by your browser/device.'));
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        resolve({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracy: position.coords.accuracy || 10,
        });
      },
      (error) => {
        // If user denied or desktop without GPS, return error
        reject(error);
      },
      {
        enableHighAccuracy: true,
        timeout: 10000,
        maximumAge: 5000,
      }
    );
  });
}

