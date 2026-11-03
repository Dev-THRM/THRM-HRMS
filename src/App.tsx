import { AttendanceProvider } from './context/AttendanceContext';
import { EmployeePunchPage } from './pages/punch/EmployeePunchPage';

export function App() {
  return (
    <AttendanceProvider>
      <EmployeePunchPage />
    </AttendanceProvider>
  );
}

export default App;
