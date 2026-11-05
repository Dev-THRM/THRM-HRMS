import { useState } from 'react';
import { AttendanceProvider } from './context/AttendanceContext';
import { EmployeeAuthPage } from './pages/auth/EmployeeAuthPage';
import { EmployeePunchPage } from './pages/punch/EmployeePunchPage';
import { EmployeeDashboardPage } from './pages/dashboard/EmployeeDashboardPage';
import { CompanyConfigPage } from './pages/company/CompanyConfigPage';
import { authService, type AuthenticatedEmployee } from './services/authService';

export function App() {
  const [employee, setEmployee] = useState<AuthenticatedEmployee | null>(() => {
    const stored = authService.getStoredEmployee();
    const token = authService.getToken();
    return stored && token ? stored : null;
  });

  const [currentView, setCurrentView] = useState<'punch' | 'dashboard' | 'config'>(() => {
    const stored = authService.getStoredEmployee();
    return stored?.role === 'ADMIN' ? 'config' : 'dashboard';
  });

  const handleAuthenticated = (authenticatedEmp: AuthenticatedEmployee, initialView?: 'dashboard' | 'punch' | 'config') => {
    setEmployee(authenticatedEmp);
    if (initialView) {
      setCurrentView(initialView);
    } else if (authenticatedEmp.role === 'ADMIN') {
      setCurrentView('config');
    } else {
      setCurrentView('dashboard');
    }
  };

  const handleLogout = () => {
    authService.logout();
    setEmployee(null);
  };

  return (
    <AttendanceProvider>
      {employee ? (
        currentView === 'dashboard' ? (
          <EmployeeDashboardPage
            authenticatedEmployee={employee}
            onLogout={handleLogout}
            currentView={currentView}
            onNavigate={setCurrentView}
          />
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
