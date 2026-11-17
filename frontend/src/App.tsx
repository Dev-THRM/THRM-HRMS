import { useState } from 'react';
import { AttendanceProvider } from './context/AttendanceContext';
import { EmployeeAuthPage } from './pages/auth/EmployeeAuthPage';
import { EmployeePunchPage } from './pages/punch/EmployeePunchPage';
import { EmployeeDashboardPage } from './pages/dashboard/EmployeeDashboardPage';
import { AdminDashboardPage } from './pages/dashboard/AdminDashboardPage';
import { CompanyConfigPage } from './pages/company/CompanyConfigPage';
import { ResetPasswordPage } from './pages/auth/ResetPasswordPage';
import { authService, type AuthenticatedEmployee } from './services/authService';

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

  const handleAuthenticated = (authenticatedEmp: AuthenticatedEmployee, initialView?: 'dashboard' | 'punch' | 'config') => {
    setEmployee(authenticatedEmp);
    if (initialView) {
      setCurrentView(initialView);
    } else {
      setCurrentView('dashboard');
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
          employee.role === 'ADMIN' ? (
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
        ) : (
          <CompanyConfigPage
            authenticatedEmployee={employee}
            onLogout={handleLogout}
            currentView={currentView}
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
