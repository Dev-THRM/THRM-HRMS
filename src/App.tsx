import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AttendanceProvider } from './context/AttendanceContext';
import { MainLayout } from './components/layout/MainLayout';
import { DashboardPage } from './pages/dashboard/DashboardPage';
import { EmployeesPage } from './pages/employees/EmployeesPage';
import { AttendancePage } from './pages/attendance/AttendancePage';
import { LeavesPage } from './pages/leaves/LeavesPage';
import { EmployeePortalPage } from './pages/portal/EmployeePortalPage';
import { LoginPage } from './pages/auth/LoginPage';

export function App() {
  return (
    <AttendanceProvider>
      <BrowserRouter>
        <Routes>
          {/* Auth Route */}
          <Route path="/login" element={<LoginPage />} />

          {/* Dedicated Employee Mobile Portal (Mobile View Only) */}
          <Route path="/portal" element={<EmployeePortalPage />} />

          {/* Protected App Routes */}
          <Route path="/" element={<MainLayout />}>
            <Route index element={<DashboardPage />} />
            <Route path="employees" element={<EmployeesPage />} />
            <Route path="attendance" element={<AttendancePage />} />
            <Route path="leaves" element={<LeavesPage />} />
          </Route>

          {/* Catch-all redirect */}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AttendanceProvider>
  );
}

export default App;
