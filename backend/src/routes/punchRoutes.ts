import { Router, Request, Response } from 'express';
import { pool, getDbStatus } from '../config/db';
import { calculateDistanceMeters } from '../utils/geo';

export const punchRouter = Router();

// Office Geofence Defaults (Seasons Harmony, Kalyan West)
const OFFICE_COORDS = {
  name: 'Seasons Harmony Office',
  latitude: Number(process.env.OFFICE_LAT) || 19.25467392,
  longitude: Number(process.env.OFFICE_LNG) || 73.12683299,
  radiusMeters: Number(process.env.OFFICE_RADIUS_METERS) || 150,
};

// In-memory fallback punches when MySQL is offline
const MOCK_PUNCHES: Record<string, any[]> = {};

/**
 * Get Office Geofence Info
 * GET /api/attendance/office
 */
punchRouter.get('/office', async (_req: Request, res: Response) => {
  if (getDbStatus()) {
    try {
      const [rows]: any = await pool.query(
        'SELECT name, latitude, longitude, radius_meters FROM office_locations WHERE is_active = 1 LIMIT 1'
      );
      if (rows && rows.length > 0) {
        res.json({ success: true, office: rows[0] });
        return;
      }
    } catch (e) {
      console.warn('Failed reading office location from MySQL:', e);
    }
  }
  res.json({ success: true, office: OFFICE_COORDS });
});

/**
 * Punch In / Punch Out with Mandatory 150m GPS & 1-Device Verification
 * POST /api/attendance/punch
 */
punchRouter.post('/punch', async (req: Request, res: Response): Promise<void> => {
  try {
    const { employeeId, punchType, latitude, longitude, deviceId, deviceName } = req.body;

    if (!employeeId || !punchType) {
      res.status(400).json({ success: false, message: 'Employee ID and Punch Type are required.' });
      return;
    }

    if (latitude === undefined || longitude === undefined) {
      res.status(400).json({
        success: false,
        message: 'GPS coordinates are mandatory for employee attendance. Please allow location access.',
      });
      return;
    }

    // 1. Calculate GPS Distance to Office (150m Mandatory Geofence)
    const distanceMeters = calculateDistanceMeters(
      Number(latitude),
      Number(longitude),
      OFFICE_COORDS.latitude,
      OFFICE_COORDS.longitude
    );

    const isGeofenceValid = distanceMeters <= OFFICE_COORDS.radiusMeters;

    if (!isGeofenceValid) {
      res.status(403).json({
        success: false,
        geofenceBlocked: true,
        distanceMeters,
        allowedRadiusMeters: OFFICE_COORDS.radiusMeters,
        message: `Geofence Blocked: You are ~${Math.round(distanceMeters)}m away from office. Mobile punch requires physical presence within ${OFFICE_COORDS.radiusMeters}m of office.`,
      });
      return;
    }

    // 2. Anti-Proxy 1-Device Check
    if (getDbStatus()) {
      const [userRows]: any = await pool.query(
        'SELECT registered_device_id, registered_device_name FROM employees WHERE id = ?',
        [employeeId]
      );
      if (userRows && userRows.length > 0) {
        const user = userRows[0];
        if (user.registered_device_id && user.registered_device_id !== deviceId) {
          res.status(403).json({
            success: false,
            deviceMismatch: true,
            message: `Anti-Proxy Security: This punch was rejected because it originated from an unregistered device. Expected: "${user.registered_device_name}".`,
          });
          return;
        }
      }
    }

    // 3. Record Punch
    const punchId = `punch-${Date.now()}`;
    const now = new Date();
    const timeStr = now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });

    if (getDbStatus()) {
      await pool.query(
        `INSERT INTO attendance_punches (
          id, employee_id, punch_type, latitude, longitude, 
          distance_from_office_meters, is_geofence_verified, device_id, device_name
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          punchId,
          employeeId,
          punchType,
          latitude,
          longitude,
          distanceMeters,
          1,
          deviceId || 'unknown',
          deviceName || 'Mobile',
        ]
      );

      // Maintain daily attendance_records
      const recordId = `rec-${employeeId}-${now.toISOString().split('T')[0]}`;
      if (punchType === 'IN') {
        await pool.query(
          `INSERT INTO attendance_records (id, employee_id, work_date, status, first_check_in)
           VALUES (?, ?, CURDATE(), 'PRESENT', CURTIME())
           ON DUPLICATE KEY UPDATE first_check_in = IFNULL(first_check_in, CURTIME()), status = 'PRESENT'`,
          [recordId, employeeId]
        );
      } else if (punchType === 'OUT') {
        await pool.query(
          `UPDATE attendance_records 
           SET last_check_out = CURTIME(),
               total_work_minutes = GREATEST(0, TIMESTAMPDIFF(MINUTE, first_check_in, CURTIME()))
           WHERE employee_id = ? AND work_date = CURDATE()`,
          [employeeId]
        );
      }
    } else {
      if (!MOCK_PUNCHES[employeeId]) MOCK_PUNCHES[employeeId] = [];
      MOCK_PUNCHES[employeeId].unshift({
        id: punchId,
        type: punchType,
        time: timeStr,
        distanceMeters,
        verified: true,
        device: deviceName || 'Mobile',
      });
    }

    const message =
      punchType === 'IN'
        ? `Punch In successful at ${timeStr}! (📍 ${Math.round(distanceMeters)}m from office - Verified)`
        : punchType === 'OUT'
        ? `Punch Out successful at ${timeStr}. Have a great evening!`
        : `Break status updated at ${timeStr}.`;

    res.json({
      success: true,
      message,
      punch: {
        id: punchId,
        type: punchType,
        time: timeStr,
        distanceMeters,
        isGeofenceVerified: true,
      },
    });
  } catch (err: any) {
    console.error('Punch endpoint error:', err);
    res.status(500).json({ success: false, message: 'Server error processing attendance punch.' });
  }
});

/**
 * Today's Punches for Employee
 * GET /api/attendance/today/:employeeId
 */
punchRouter.get('/today/:employeeId', async (req: Request, res: Response) => {
  try {
    const { employeeId } = req.params;

    if (getDbStatus()) {
      const [rows]: any = await pool.query(
        `SELECT id, punch_type as type, DATE_FORMAT(punch_timestamp, '%h:%i %p') as time, 
                distance_from_office_meters as distanceMeters, is_geofence_verified as verified, device_name as device
         FROM attendance_punches 
         WHERE employee_id = ? AND DATE(punch_timestamp) = CURDATE()
         ORDER BY punch_timestamp DESC`,
        [employeeId]
      );
      res.json({ success: true, punches: rows || [] });
      return;
    }

    res.json({ success: true, punches: MOCK_PUNCHES[employeeId] || [] });
  } catch (err: any) {
    console.error('Get today punches error:', err);
    res.status(500).json({ success: false, message: 'Server error fetching punches.' });
  }
});

/**
 * Attendance History for Employee (Past 30 Days)
 * GET /api/attendance/history/:employeeId
 */
punchRouter.get('/history/:employeeId', async (req: Request, res: Response) => {
  try {
    const { employeeId } = req.params;

    if (getDbStatus()) {
      const [rows]: any = await pool.query(
        `SELECT 
           id,
           DATE_FORMAT(work_date, '%Y-%m-%d') as workDate,
           DATE_FORMAT(work_date, '%a, %b %d') as formattedDate,
           DATE_FORMAT(first_check_in, '%h:%i %p') as checkIn,
           DATE_FORMAT(last_check_out, '%h:%i %p') as checkOut,
           total_work_minutes as totalMinutes,
           status
         FROM attendance_records
         WHERE employee_id = ?
         ORDER BY work_date DESC
         LIMIT 30`,
        [employeeId]
      );
      res.json({ success: true, history: rows || [] });
      return;
    }

    res.json({ success: true, history: [] });
  } catch (err: any) {
    console.error('Get history error:', err);
    res.status(500).json({ success: false, message: 'Server error fetching attendance history.' });
  }
});

/**
 * Monthly Attendance Summary Stats for Employee
 * GET /api/attendance/summary/:employeeId
 */
punchRouter.get('/summary/:employeeId', async (req: Request, res: Response) => {
  try {
    const { employeeId } = req.params;

    if (getDbStatus()) {
      const [rows]: any = await pool.query(
        `SELECT 
           COUNT(DISTINCT work_date) as daysPresent,
           ROUND(IFNULL(SUM(total_work_minutes), 0) / 60, 1) as totalHours,
           ROUND(IFNULL(AVG(total_work_minutes), 0) / 60, 1) as avgDailyHours
         FROM attendance_records
         WHERE employee_id = ? AND MONTH(work_date) = MONTH(CURDATE()) AND YEAR(work_date) = YEAR(CURDATE())`,
        [employeeId]
      );
      const summary = rows[0] || { daysPresent: 0, totalHours: 0, avgDailyHours: 0 };
      res.json({
        success: true,
        summary: {
          daysPresent: summary.daysPresent || 0,
          totalHours: summary.totalHours || 0,
          avgDailyHours: summary.avgDailyHours || 0,
          onTimeRate: '100%',
          shift: '09:30 AM – 06:30 PM',
        },
      });
      return;
    }

    res.json({
      success: true,
      summary: {
        daysPresent: 0,
        totalHours: 0,
        avgDailyHours: 0,
        onTimeRate: '100%',
        shift: '09:30 AM – 06:30 PM',
      },
    });
  } catch (err: any) {
    console.error('Get summary error:', err);
    res.status(500).json({ success: false, message: 'Server error fetching attendance summary.' });
  }
});


