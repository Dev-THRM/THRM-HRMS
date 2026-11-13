import { useState } from 'react';
import { AttendanceProvider } from './context/AttendanceContext';
import { EmployeeAuthPage } from './pages/auth/EmployeeAuthPage';
import { EmployeePunchPage } from './pages/punch/EmployeePunchPage';
import { EmployeeDashboardPage } from './pages/dashboard/EmployeeDashboardPage';
import { AdminDashboardPage } from './pages/dashboard/AdminDashboardPage';
import { CompanyConfigPage } from './pages/company/CompanyConfigPage';
import { authService, type AuthenticatedEmployee } from './services/authService';

export function App() {
  const [employee, setEmployee] = useState<AuthenticatedEmployee | null>(() => {
    const stored = authService.getStoredEmployee();
    const token = authService.getToken();
    return stored && token ? stored : null;
  });

  const [currentView, setCurrentView] = useState<'punch' | 'dashboard' | 'config'>(() => {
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
