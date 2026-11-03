/**
 * THRM HRMS Theme & Branding Configuration
 * Aligned with the official THRM Universe ecosystem specification (https://thrmuniverse.in)
 */

export const HRMS_THEME = {
  id: 'hrms',
  name: 'THRM HRMS',
  shortName: 'HRMS',
  fullName: 'Human Resource Management System',
  category: 'People & Operations',
  tagline: 'Unified Employee Lifecycle, Attendance & Leave Management.',
  heroPitch: 'Complete Employee Lifecycle & Workforce Management.',
  heroSub: 'Smart attendance, leave management, directory, and people operations.',
  badgeText: 'Workforce & People Ops',
  
  // Official Color Palette
  colors: {
    primary: '#0D9488', // Teal 600
    primaryHover: '#0F766E', // Teal 700
    primaryDark: '#115E59', // Teal 800
    primaryDeep: '#134E4A', // Teal 900
    primaryLight: '#F0FDFA', // Teal 50
    primaryBorder: '#99F6E4', // Teal 200
    primaryMuted: '#5EEAD4', // Teal 300
    primaryGlow: '#2DD4BF', // Teal 400
    darkNavy: '#0F172A', // Slate 900
    cardBg: '#FFFFFF',
    pageBg: '#F8FAFC',
  },

  // Official Gradients
  gradients: {
    primary: 'bg-gradient-to-r from-[#0D9488] via-[#0f766e] to-[#115e59]',
    cardHero: 'bg-gradient-to-br from-[#0D9488] via-[#0f766e] to-[#115e59]',
    subtle: 'bg-gradient-to-b from-[#F0FDFA] to-white',
    accentBadge: 'bg-gradient-to-r from-teal-500/10 to-emerald-500/10 text-teal-700 border border-teal-200',
  },

  highlights: [
    'Mobile Punch-In & Punch-Out (No Machine Required)',
    'Office GPS Geofencing & WiFi Verification',
    'Unified Employee Directory & Digital Onboarding',
    'Smart Shift Attendance & Leave Request Approvals',
  ],

  navigation: [
    { name: 'Dashboard', path: '/', icon: 'LayoutDashboard' },
    { name: 'Employee Portal', path: '/portal', icon: 'Smartphone' },
    { name: 'Employees', path: '/employees', icon: 'Users' },
    { name: 'Attendance', path: '/attendance', icon: 'Clock' },
    { name: 'Leaves', path: '/leaves', icon: 'CalendarDays' },
  ],
} as const;
