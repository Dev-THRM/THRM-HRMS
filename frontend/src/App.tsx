import { useState, useEffect } from 'react';
import { AttendanceProvider } from './context/AttendanceContext';
import { EmployeeAuthPage } from './pages/auth/EmployeeAuthPage';
import { EmployeePunchPage } from './pages/punch/EmployeePunchPage';
import { EmployeeDashboardPage } from './pages/dashboard/EmployeeDashboardPage';
import { AdminDashboardPage } from './pages/dashboard/AdminDashboardPage';
import { CompanyConfigPage } from './pages/company/CompanyConfigPage';
import { ResetPasswordPage } from './pages/auth/ResetPasswordPage';
import { authService, type AuthenticatedEmployee } from './services/authService';
import { SESSION_EXPIRED_EVENT } from './services/apiClient';

/** Directors / company admins (role is computed by the server from policy tier, designation and ownership). */
function isAdminEmployee(emp: AuthenticatedEmployee | null): boolean {
  return Boolean(emp && (emp.role === 'ADMIN' || (emp as any).policyTierCode === 'DIRECTOR'));
}

// Enforce HTTPS in production so mobile browsers allow Geolocation
if (
  typeof window !== 'undefined' &&
  window.location.protocol === 'http:' &&
  window.location.hostname !== 'localhost' &&
  window.location.hostname !== '127.0.0.1'
) {
  window.location.replace(window.location.href.replace('http:', 'https:'));
}

// Auto break out of iframe if embedded via domain masking (e.g. thrmuniverse.in framing hrms.thrmuniverse.in)
// Modern browsers (Chrome, Safari, iOS, Android) strictly block Geolocation inside cross-origin frames
if (typeof window !== 'undefined' && window.self !== window.top) {
  try {
    if (window.top) {
      window.top.location.href = window.location.href;
    }
  } catch (err) {
    console.warn('Unable to auto-navigate top window from iframe:', err);
  }
}

/** Check if the URL contains a password-reset action from the email link */
function getResetToken(): string | null {
  const params = new URLSearchParams(window.location.search);
  if (params.get('action') === 'reset-password') {
    return params.get('token');
  }
  return null;
}

export function App() {
  const resetToken = getResetToken();

  const [employee, setEmployee] = useState<AuthenticatedEmployee | null>(() => {
    const stored = authService.getStoredEmployee();
    const token = authService.getToken();
    return stored && token ? stored : null;
  });

  const [currentView, setCurrentView] = useState<'punch' | 'dashboard' | 'config'>(() => {
    // On mobile devices, default to punch view for 1-tap instant punching!
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      return 'punch';
    }
    return 'dashboard';
  });

  const isDirectorAdmin = isAdminEmployee(employee);

  // When the API rejects the session (expired / revoked), drop back to the PIN screen
  useEffect(() => {
    const onExpired = () => {
      authService.logout();
      setEmployee(null);
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
  }, []);

  const handleAuthenticated = (authenticatedEmp: AuthenticatedEmployee, initialView?: 'dashboard' | 'punch' | 'config') => {
    setEmployee(authenticatedEmp);
    const isDirector = isAdminEmployee(authenticatedEmp);
    if (initialView && (initialView !== 'config' || isDirector)) {
      setCurrentView(initialView);
    } else {
      setCurrentView(isDirector ? 'dashboard' : 'punch');
    }
  };

  const handleLogout = () => {
    authService.logout();
    setEmployee(null);
  };

  // If the user landed via a password-reset email link, show the reset page immediately
  if (resetToken) {
    return (
      <ResetPasswordPage
        token={resetToken}
        onDone={() => {
          // Clear the query params and show the login screen
          window.history.replaceState({}, '', window.location.pathname);
          window.location.reload();
        }}
      />
    );
  }

  return (
    // Key on employee.id so AttendanceProvider fully remounts on every account switch,
    // guaranteeing each employee gets a fresh, independent attendance state.
    <AttendanceProvider key={employee?.id ?? 'guest'}>
      {employee ? (
        currentView === 'dashboard' ? (
          isDirectorAdmin ? (
            <AdminDashboardPage
              authenticatedEmployee={employee}
              onLogout={handleLogout}
              currentView={currentView}
              onNavigate={setCurrentView}
            />
          ) : (
            <EmployeeDashboardPage
              authenticatedEmployee={employee}
              onLogout={handleLogout}
              currentView={currentView}
              onNavigate={setCurrentView}
            />
          )
        ) : currentView === 'punch' ? (
          <EmployeePunchPage
            authenticatedEmployee={employee}
            onLogout={handleLogout}
            currentView={currentView}
            onNavigate={setCurrentView}
          />
        ) : isDirectorAdmin ? (
          <CompanyConfigPage
            authenticatedEmployee={employee}
            onLogout={handleLogout}
            currentView={currentView}
            onNavigate={setCurrentView}
          />
        ) : (
          <EmployeeDashboardPage
            authenticatedEmployee={employee}
            onLogout={handleLogout}
            currentView="dashboard"
            onNavigate={setCurrentView}
          />
        )
      ) : (
        <EmployeeAuthPage onAuthenticated={handleAuthenticated} />
      )}
    </AttendanceProvider>
  );
}

export default App;
