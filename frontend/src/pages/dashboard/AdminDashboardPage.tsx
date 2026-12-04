import React, { useState, useEffect, useMemo } from "react";
import {
  Users,
  Clock,
  CalendarDays,
  Sliders,
  LogOut,
  RefreshCw,
  Search,
  CheckCircle2,
  AlertCircle,
  Laptop,
  Building2,
  Calendar,
  PlusCircle,
  Smartphone,
  TrendingUp,
  Trash2,
  X,
  Check,
  AlertTriangle,
  GraduationCap,
  Crown,
  Shield,
  Coffee,
  Clapperboard,
  FileBarChart,
  Wrench,
  CalendarHeart,
  Pencil,
  Utensils,
} from "lucide-react";
import {
  companyService,
  type DashboardKPI,
  type EmployeeRosterItem,
  type CompanyLeaveRecord,
  type RecordLeavePayload,
} from "../../services/companyService";
import type { AuthenticatedEmployee } from "../../services/authService";
import {
  DesktopNavTabs,
  MobileBottomNav,
} from "../../components/navigation/NavigationTabs";
import { MonthlyAttendanceCalendar } from "../../components/attendance/MonthlyAttendanceCalendar";
import { TimelineEditorModal } from "../../components/attendance/TimelineEditorModal";
import { SalaryAuditReport } from "../../components/reports/SalaryAuditReport";
import { CorrectionsPanel } from "../../components/attendance/CorrectionsPanel";
import { HolidaysPanel } from "../../components/attendance/HolidaysPanel";
import { AccountAccessCard } from "../../components/attendance/AccountAccessCard";
import { API_BASE } from "../../config/api";
import { format12Hour, getTodayISTString } from "../../utils/timeUtils";

interface AdminDashboardPageProps {
  authenticatedEmployee: AuthenticatedEmployee;
  onLogout: () => void;
  currentView: "punch" | "dashboard" | "config";
  onNavigate: (view: "punch" | "dashboard" | "config") => void;
}

export const AdminDashboardPage: React.FC<AdminDashboardPageProps> = ({
  authenticatedEmployee,
  onLogout,
  currentView,
  onNavigate,
}) => {
  // Data States
  const [kpi, setKpi] = useState<DashboardKPI>({
    totalEmployees: 0,
    presentToday: 0,
    lateToday: 0,
    halfDaysToday: 0,
    onLeaveToday: 0,
    wfhToday: 0,
    absentToday: 0,
    onTimeRate: "100%",
  });
  const [roster, setRoster] = useState<EmployeeRosterItem[]>([]);
  const [leaves, setLeaves] = useState<CompanyLeaveRecord[]>([]);
  const [pendingApprovals, setPendingApprovals] = useState<{
    attendance: any[];
    leaves: any[];
    totalPending: number;
    pendingCorrections?: number;
  }>({
    attendance: [],
    leaves: [],
    totalPending: 0,
  });
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Active Tab
  const [activeTab, setActiveTab] = useState<
    | "roster"
    | "live"
    | "leaves"
    | "corrections"
    | "reports"
    | "holidays"
    | "personal"
  >("roster");
  const [dayOff, setDayOff] = useState<{
    off: boolean;
    kind: string;
    name: string | null;
  } | null>(null);

  // Search & Filters
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedDepartment, setSelectedDepartment] = useState("ALL");
  const [selectedTier, setSelectedTier] = useState("ALL");
  const [selectedStatus, setSelectedStatus] = useState("ALL");

  // Selected Attendance Date
  const [selectedDate, setSelectedDate] = useState<string>(getTodayISTString());
  const [availableDates, setAvailableDates] = useState<string[]>([
    getTodayISTString(),
  ]);
  const isToday = selectedDate === getTodayISTString();

  // Detail Modal State
  const [selectedEmployee, setSelectedEmployee] =
    useState<EmployeeRosterItem | null>(null);
  const [modalTab, setModalTab] = useState<"snapshot" | "calendar">("snapshot");

  // Record / Edit Leave Modal State
  const [isLeaveModalOpen, setIsLeaveModalOpen] = useState(false);
  const [editingLeaveId, setEditingLeaveId] = useState<string | null>(null);
  const [leaveSubmitting, setLeaveSubmitting] = useState(false);
  const [leaveForm, setLeaveForm] = useState<{
    employeeId: string;
    leaveCategory:
      | "CASUAL"
      | "SICK"
      | "PAID"
      | "HALF_DAY_1"
      | "HALF_DAY_2"
      | "UNPAID";
    startDate: string;
    endDate: string;
    reason: string;
    status: "APPROVED" | "PENDING" | "REJECTED";
  }>({
    employeeId: "",
    leaveCategory: "CASUAL",
    startDate: getTodayISTString(),
    endDate: getTodayISTString(),
    reason: "",
    status: "APPROVED",
  });

  // Quick Punch / Half-Day Timeline Editor State
  const [editingTimeline, setEditingTimeline] = useState<{
    employeeId: string;
    employeeName: string;
    date: string;
  } | null>(null);

  // Notification Toast
  const [toast, setToast] = useState<{
    message: string;
    type: "success" | "error";
  } | null>(null);

  // Delete & Offboarding Modal State (Fired or Resigned Employees)
  const [employeeToDelete, setEmployeeToDelete] =
    useState<EmployeeRosterItem | null>(null);
  const [deleteReason, setDeleteReason] = useState<
    "RESIGNED" | "FIRED" | "ACCIDENTAL" | "OTHER"
  >("RESIGNED");
  const [deleteNotes, setDeleteNotes] = useState<string>("");
  const [isDeletingEmployee, setIsDeletingEmployee] = useState<boolean>(false);

  const showToast = (
    message: string,
    type: "success" | "error" = "success",
  ) => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3500);
  };

  const formatDateOption = (dateStr: string) => {
    if (!dateStr) return "";
    const today = getTodayISTString();
    if (dateStr === today) {
      return `Today (${new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" }).format(new Date())})`;
    }

    const yDate = new Date();
    yDate.setDate(yDate.getDate() - 1);
    const yStr = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(yDate);

    const [y, m, d] = dateStr.split("-").map(Number);
    const dateObj = new Date(Date.UTC(y, m - 1, d));
    const formatted = new Intl.DateTimeFormat("en-IN", {
      timeZone: "UTC",
      day: "numeric",
      month: "short",
      year: "numeric",
    }).format(dateObj);
    const weekday = new Intl.DateTimeFormat("en-IN", {
      timeZone: "UTC",
      weekday: "short",
    }).format(dateObj);

    if (dateStr === yStr) {
      return `Yesterday (${formatted})`;
    }

    return `${formatted} (${weekday})`;
  };

  // Load Overview Data
  const loadDashboardData = async (
    showLoadingSpinner = true,
    targetDate?: string,
  ) => {
    if (showLoadingSpinner) setIsLoading(true);
    else setIsRefreshing(true);

    const dateToQuery = targetDate !== undefined ? targetDate : selectedDate;

    try {
      const companyId = authenticatedEmployee.companyId || "default";
      const [overviewRes, leavesRes, pendingRes] = await Promise.all([
        companyService.getCompanyDashboardOverview(companyId, dateToQuery),
        companyService.getCompanyLeaves(companyId),
        fetch(`${API_BASE}/attendance/pending-approvals`)
          .then((r) => r.json())
          .catch(() => ({
            success: false,
            attendance: [],
            leaves: [],
            totalPending: 0,
          })),
      ]);

      if (overviewRes.success && overviewRes.kpi && overviewRes.roster) {
        setKpi(overviewRes.kpi);
        setRoster(overviewRes.roster);
        setDayOff((overviewRes as any).dayOff || null);
        if (overviewRes.selectedDate) {
          setSelectedDate(overviewRes.selectedDate);
        }
        if (
          overviewRes.availableDates &&
          overviewRes.availableDates.length > 0
        ) {
          setAvailableDates(overviewRes.availableDates);
        }
      }
      if (leavesRes.success && leavesRes.leaves) {
        setLeaves(leavesRes.leaves);
      }
      if (pendingRes && pendingRes.success) {
        setPendingApprovals({
          attendance: pendingRes.attendance || [],
          leaves: pendingRes.leaves || [],
          totalPending: pendingRes.totalPending || 0,
          pendingCorrections: pendingRes.pendingCorrections || 0,
        });
      }
    } catch (err) {
      console.error("Error fetching admin dashboard data:", err);
      showToast("Failed to load company metrics.", "error");
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  };

  const handleDateChange = (newDate: string) => {
    if (!newDate) return;
    setSelectedDate(newDate);
    loadDashboardData(true, newDate);
  };

  const handleApprovalAction = async (
    token: string,
    action: "approve" | "reject",
  ) => {
    try {
      const res = await fetch(`${API_BASE}/attendance/approval/${token}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data = await res.json();
      if (data.success) {
        showToast(
          `Request ${action === "approve" ? "approved" : "rejected"} successfully!`,
        );
        await loadDashboardData(false);
      } else {
        showToast(data.message || "Failed to update approval status.", "error");
      }
    } catch {
      showToast("Error communicating with approval server.", "error");
    }
  };

  useEffect(() => {
    loadDashboardData(true);
    // Real-time background refresh for in-app director notifications every 15s
    const pollInterval = setInterval(() => {
      loadDashboardData(false);
    }, 15000);
    return () => clearInterval(pollInterval);
  }, [authenticatedEmployee.companyId]);

  // Handle Reset Device Binding
  const handleResetDevice = async (
    employeeId: string,
    employeeName: string,
  ) => {
    if (
      !window.confirm(
        `Reset device authorization for ${employeeName}?\nThey will be able to register a new mobile phone or PC on their next login.`,
      )
    ) {
      return;
    }

    try {
      const res = await companyService.resetEmployeeDevice(employeeId);
      if (res.success) {
        showToast(`Device binding reset for ${employeeName}`);
        setRoster((prev) =>
          prev.map((emp) =>
            emp.id === employeeId
              ? { ...emp, registeredDeviceName: null, registeredDeviceId: null }
              : emp,
          ),
        );
        if (selectedEmployee && selectedEmployee.id === employeeId) {
          setSelectedEmployee((prev) =>
            prev
              ? {
                  ...prev,
                  registeredDeviceName: null,
                  registeredDeviceId: null,
                }
              : null,
          );
        }
      } else {
        showToast(res.message || "Failed to reset device.", "error");
      }
    } catch {
      showToast("Could not reset device binding.", "error");
    }
  };

  const handleOpenEmployeeDetails = (emp: EmployeeRosterItem) => {
    setSelectedEmployee(emp);
    setModalTab("snapshot");
  };

  // Handle Prompt Delete Employee
  const handlePromptDeleteEmployee = (emp: EmployeeRosterItem) => {
    // if (emp.email.toLowerCase().trim() === "snehadewani07@gmail.com") {
    //   showToast("Cannot delete Company Owner / Founder account.", "error");
    //   return;
    // }
    if (isProtectedEmployee(emp)) {
      showToast("Cannot delete Owner, Director, or Admin accounts.", "error");
      return;
    }
    setEmployeeToDelete(emp);
    setDeleteReason("RESIGNED");
    setDeleteNotes("");
  };

  // Handle Confirm Delete Employee
  const handleConfirmDeleteEmployee = async () => {
    if (!employeeToDelete) return;

    if (
      employeeToDelete.email.toLowerCase().trim() === "snehadewani07@gmail.com"
    )
      if (isProtectedEmployee(employeeToDelete)) {
        showToast("Cannot delete Owner, Director, or Admin accounts.", "error");
        setEmployeeToDelete(null);
        return;
      }
    // {
    //   showToast("Cannot delete Company Owner / Founder account.", "error");
    //   setEmployeeToDelete(null);
    //   return;
    // }

    setIsDeletingEmployee(true);
    try {
      const res = await companyService.deleteEmployee(
        employeeToDelete.id,
        deleteReason,
        deleteNotes,
      );
      if (res.success) {
        showToast(
          res.message || `Employee ${employeeToDelete.name} has been deleted.`,
        );
        setRoster((prev) => prev.filter((e) => e.id !== employeeToDelete.id));
        if (selectedEmployee?.id === employeeToDelete.id) {
          setSelectedEmployee(null);
        }
        setKpi((prev) =>
          prev
            ? { ...prev, totalEmployees: Math.max(0, prev.totalEmployees - 1) }
            : prev,
        );
        setEmployeeToDelete(null);
        setDeleteNotes("");
        setDeleteReason("RESIGNED");
        loadDashboardData(false);
      } else {
        showToast(res.message || "Failed to delete employee.", "error");
      }
    } catch {
      showToast("Could not delete employee. Please try again.", "error");
    } finally {
      setIsDeletingEmployee(false);
    }
  };

  const openCreateLeaveModal = (employeeId = "") => {
    setEditingLeaveId(null);
    setLeaveForm({
      employeeId,
      leaveCategory: "CASUAL",
      startDate: getTodayISTString(),
      endDate: getTodayISTString(),
      reason: "",
      status: "APPROVED",
    });
    setIsLeaveModalOpen(true);
  };

  const openEditLeaveModal = (item: CompanyLeaveRecord) => {
    let cat:
      | "CASUAL"
      | "SICK"
      | "PAID"
      | "HALF_DAY_1"
      | "HALF_DAY_2"
      | "UNPAID" = "CASUAL";
    if (item.is_half_day || item.leave_type === "HALF_DAY") {
      cat =
        item.half_day_session === "SECOND_HALF" ? "HALF_DAY_2" : "HALF_DAY_1";
    } else if (item.leave_type === "SICK") cat = "SICK";
    else if (item.leave_type === "PAID") cat = "PAID";
    else if (item.leave_type === "UNPAID") cat = "UNPAID";

    setEditingLeaveId(item.id);
    setLeaveForm({
      employeeId: item.employee_id,
      leaveCategory: cat,
      startDate: item.start_date,
      endDate: item.end_date || item.start_date,
      reason: item.reason || "",
      status:
        (item.status as "APPROVED" | "PENDING" | "REJECTED") || "APPROVED",
    });
    setIsLeaveModalOpen(true);
  };

  // Handle Record or Edit Leave / Half-Day
  const handleRecordLeaveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!leaveForm.employeeId) {
      showToast("Please select an employee.", "error");
      return;
    }

    setLeaveSubmitting(true);
    try {
      const isHalfDay =
        leaveForm.leaveCategory === "HALF_DAY_1" ||
        leaveForm.leaveCategory === "HALF_DAY_2";
      const halfDaySession =
        leaveForm.leaveCategory === "HALF_DAY_1"
          ? "FIRST_HALF"
          : leaveForm.leaveCategory === "HALF_DAY_2"
            ? "SECOND_HALF"
            : undefined;
      let actualLeaveType: "CASUAL" | "SICK" | "PAID" | "UNPAID" | "HALF_DAY" =
        "CASUAL";

      if (isHalfDay) actualLeaveType = "HALF_DAY";
      else if (leaveForm.leaveCategory === "SICK") actualLeaveType = "SICK";
      else if (leaveForm.leaveCategory === "PAID") actualLeaveType = "PAID";
      else if (leaveForm.leaveCategory === "UNPAID") actualLeaveType = "UNPAID";

      const payload: RecordLeavePayload = {
        companyId: authenticatedEmployee.companyId || "default",
        employeeId: leaveForm.employeeId,
        leaveType: actualLeaveType,
        startDate: leaveForm.startDate,
        endDate: isHalfDay ? leaveForm.startDate : leaveForm.endDate,
        daysCount: isHalfDay ? 0.5 : 1.0,
        isHalfDay,
        halfDaySession,
        reason:
          leaveForm.reason ||
          (isHalfDay
            ? `Half-Day (${halfDaySession}) recorded by Admin`
            : `${actualLeaveType} Leave logged by Admin`),
        status: editingLeaveId ? leaveForm.status : "APPROVED",
      };

      const res = editingLeaveId
        ? await companyService.updateCompanyLeave(editingLeaveId, payload)
        : await companyService.recordCompanyLeave(payload);

      if (res.success) {
        showToast(
          res.message ||
            (editingLeaveId
              ? "Leave updated successfully!"
              : "Leave / Half-Day recorded successfully!"),
        );
        setIsLeaveModalOpen(false);
        setEditingLeaveId(null);
        setLeaveForm({
          employeeId: "",
          leaveCategory: "CASUAL",
          startDate: getTodayISTString(),
          endDate: getTodayISTString(),
          reason: "",
          status: "APPROVED",
        });
        loadDashboardData(false);
      } else {
        showToast(res.message || "Failed to save leave.", "error");
      }
    } catch {
      showToast("Could not save leave.", "error");
    } finally {
      setLeaveSubmitting(false);
    }
  };

  // Handle Delete Leave
  const handleDeleteLeave = async (leaveId: string, employeeName: string) => {
    if (
      !window.confirm(
        `Revoke and delete this leave record for ${employeeName}?`,
      )
    ) {
      return;
    }

    try {
      const res = await companyService.deleteCompanyLeave(leaveId);
      if (res.success) {
        showToast("Leave record removed.");
        setLeaves((prev) => prev.filter((l) => l.id !== leaveId));
        loadDashboardData(false);
      } else {
        showToast(res.message || "Failed to remove leave.", "error");
      }
    } catch {
      showToast("Could not delete leave record.", "error");
    }
  };

  // Unique Departments for filter
  const departmentsList = useMemo(() => {
    const set = new Set<string>();
    roster.forEach((emp) => {
      if (emp.department) set.add(emp.department);
    });
    return Array.from(set);
  }, [roster]);

  // Filtered Roster
  const filteredRoster = useMemo(() => {
    return roster.filter((emp) => {
      // Search
      const matchSearch =
        searchQuery === "" ||
        emp.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        emp.employeeCode.toLowerCase().includes(searchQuery.toLowerCase()) ||
        emp.email.toLowerCase().includes(searchQuery.toLowerCase()) ||
        emp.designation.toLowerCase().includes(searchQuery.toLowerCase());

      // Department
      const matchDept =
        selectedDepartment === "ALL" || emp.department === selectedDepartment;

      // Policy Tier
      const matchTier =
        selectedTier === "ALL" || emp.policyTierCode === selectedTier;

      // Status
      const matchStatus =
        selectedStatus === "ALL" ||
        emp.todayAttendance.status === selectedStatus;

      return matchSearch && matchDept && matchTier && matchStatus;
    });
  }, [roster, searchQuery, selectedDepartment, selectedTier, selectedStatus]);

  const isDirector = (emp: any) =>
    Boolean(
      emp?.policyTierCode === "DIRECTOR" ||
      emp?.policy_tier_code === "DIRECTOR" ||
      emp?.role === "ADMIN" ||
      emp?.role === "DIRECTOR" ||
      emp?.designation?.toLowerCase().includes("director") ||
      emp?.designation?.toLowerCase().includes("founder") ||
      emp?.designation?.toLowerCase().includes("partner"),
    );
  const isProtectedEmployee = (emp: EmployeeRosterItem) =>
    emp.id === authenticatedEmployee.id ||
    isDirector(emp) ||
    emp.email?.toLowerCase().trim() === "snehadewani07@gmail.com";

  // Helper for status badge
  const renderStatusBadge = (
    status: string,
    isLate = false,
    isDirectorEmp = false,
  ) => {
    const effectiveStatus =
      isDirectorEmp && (status === "LATE" || isLate) ? "PRESENT" : status;
    switch (effectiveStatus) {
      case "PRESENT":
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
            Present
          </span>
        );
      case "ON_SHOOT":
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
            <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 animate-pulse"></span>
            🎬 On Shoot / Field
          </span>
        );
      case "ON_BREAK":
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-50 text-amber-700 border border-amber-300">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-ping"></span>
            ☕ On Break
          </span>
        );
      case "LATE":
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-50 text-amber-700 border border-amber-200">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-500"></span>
            Late Arrival
          </span>
        );
      case "HALF_DAY":
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-purple-50 text-purple-700 border border-purple-200">
            <span className="w-1.5 h-1.5 rounded-full bg-purple-500"></span>
            Half Day
          </span>
        );
      case "WFH":
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-sky-50 text-sky-700 border border-sky-200">
            <span className="w-1.5 h-1.5 rounded-full bg-sky-500"></span>
            Work From Home
          </span>
        );
      case "ON_LEAVE":
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200">
            <span className="w-1.5 h-1.5 rounded-full bg-blue-500"></span>
            On Leave
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-slate-100 text-slate-500 border border-slate-200">
            <span className="w-1.5 h-1.5 rounded-full bg-slate-300"></span>
            Not In Yet
          </span>
        );
    }
  };

  // Helper for Policy Tier Badge
  const renderTierBadge = (tierCode: string) => {
    switch (tierCode) {
      case "DIRECTOR":
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
            <Crown className="w-3 h-3 text-amber-600" />
            Director
          </span>
        );
      case "INTERN":
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200">
            <GraduationCap className="w-3 h-3 text-indigo-600" />
            Intern / Student
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-teal-50 text-teal-700 border border-teal-200">
            <Shield className="w-3 h-3 text-teal-600" />
            Full-Time
          </span>
        );
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-between font-sans text-slate-900 selection:bg-teal-500 selection:text-white pb-20 md:pb-0">
      {/* IFRAME DOMAIN MASKING DETECTED BANNER */}
      {typeof window !== "undefined" && window.self !== window.top && (
        <div className="bg-gradient-to-r from-amber-600 via-orange-600 to-amber-700 text-white text-xs px-4 py-2.5 flex items-center justify-between shadow-md z-50">
          <div className="flex items-center gap-2">
            <span className="text-base">📍</span>
            <span>
              <strong>GPS Blocked by Frame:</strong> Mobile browsers block GPS
              inside embedded domain masking frames. Open directly at{" "}
              <strong>hrms.thrmuniverse.in</strong> to acquire GPS.
            </span>
          </div>
          <a
            href={window.location.href}
            target="_top"
            className="bg-white text-amber-950 font-bold px-3 py-1.5 rounded-md text-xs hover:bg-amber-50 shrink-0 ml-3 shadow-sm transition-transform active:scale-95"
          >
            Open Direct Portal ↗
          </a>
        </div>
      )}

      {/* 1. TOP NAVIGATION HEADER */}
      <header className="bg-white border-b border-slate-200/80 sticky top-0 z-30 shadow-xs">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3 flex items-center justify-between gap-4">
          {/* Logo & Portal Identity */}
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-[#0D9488] via-teal-600 to-teal-400 flex items-center justify-center text-white font-black text-sm shadow-sm">
              TH
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-extrabold text-slate-900 text-sm tracking-tight">
                  THRM
                </span>
                <span className="hidden sm:inline-block text-[11px] font-semibold text-teal-800 bg-teal-50 px-2.5 py-0.5 rounded-md border border-teal-200">
                  Company Owner & Admin Dashboard
                </span>
              </div>
              <p className="text-[10px] text-slate-400 font-medium">
                Real-Time Attendance, Shift Timings, Half-Days & Leaves Ledger
              </p>
            </div>
          </div>

          {/* Navigation View Switcher (Consistent across Dashboard, Punch Clock & Config) */}
          <DesktopNavTabs
            currentView={currentView}
            onNavigate={onNavigate}
            showConfig={true}
            pendingApprovalsCount={pendingApprovals.totalPending}
          />

          {/* Quick Header Actions */}
          <div className="flex items-center gap-2 sm:gap-3">
            {/* Record Leave / Half-Day Trigger */}
            <button
              type="button"
              onClick={() => openCreateLeaveModal("")}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-teal-50 text-teal-700 border border-teal-200 hover:bg-teal-100 transition-colors cursor-pointer shadow-2xs"
            >
              <PlusCircle className="w-3.5 h-3.5 text-teal-600" />
              <span className="hidden sm:inline">Log Leave / Half-Day</span>
              <span className="sm:hidden">Log Leave</span>
            </button>

            {/* Refresh Data */}
            <button
              type="button"
              onClick={() => loadDashboardData(false)}
              disabled={isRefreshing}
              title="Refresh Live Data"
              className="p-1.5 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
            >
              <RefreshCw
                className={`w-4 h-4 ${isRefreshing ? "animate-spin text-teal-600" : ""}`}
              />
            </button>

            {/* Admin User Badge */}
            <div className="hidden lg:flex items-center gap-2 pl-2 border-l border-slate-200">
              <div className="w-7 h-7 rounded-lg bg-teal-100 text-teal-800 font-bold text-xs flex items-center justify-center">
                {authenticatedEmployee.avatarText || "AD"}
              </div>
              <div className="text-left">
                <p className="text-xs font-bold text-slate-800 leading-none">
                  {authenticatedEmployee.name}
                </p>
                <span className="text-[10px] font-semibold text-teal-700">
                  Company Administrator
                </span>
              </div>
            </div>

            {/* Sign Out */}
            <button
              type="button"
              onClick={onLogout}
              title="Sign Out"
              className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* TOAST ALERT */}
      {toast && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-50 animate-bounce">
          <div
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold shadow-md border ${
              toast.type === "success"
                ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                : "bg-rose-50 text-rose-800 border-rose-200"
            }`}
          >
            {toast.type === "success" ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-600" />
            )}
            <span>{toast.message}</span>
          </div>
        </div>
      )}

      {/* MAIN CONTENT AREA */}
      <main className="max-w-7xl mx-auto px-3 sm:px-6 py-4 sm:py-6 w-full space-y-4 sm:space-y-6">
        {/* PENDING DIRECTOR APPROVALS BANNER / ACTIONS */}
        {dayOff?.off && (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 flex items-center gap-3 text-sm text-rose-900">
            <CalendarHeart className="w-5 h-5 text-rose-500 shrink-0" />
            <span>
              <strong>
                {dayOff.kind === "HOLIDAY"
                  ? `Holiday — ${dayOff.name}`
                  : dayOff.name || "Week off"}
                .
              </strong>{" "}
              Nobody is marked absent or late on this day; anyone who works gets
              the hours as extra.
            </span>
          </div>
        )}

        {pendingApprovals.totalPending > 0 && (
          <div className="bg-gradient-to-r from-amber-500/10 via-amber-500/5 to-amber-500/10 border border-amber-300 rounded-2xl p-4 sm:p-5 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-amber-500 text-white flex items-center justify-center font-black shadow-xs text-base">
                  ⏳
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Director Authorizations Required (
                    {pendingApprovals.totalPending})
                  </h3>
                  <p className="text-xs text-slate-500">
                    Out-of-office punches (Shoot / WFH), leave requests and
                    attendance corrections awaiting your approval
                  </p>
                  {(pendingApprovals.pendingCorrections || 0) > 0 && (
                    <button
                      type="button"
                      onClick={() => setActiveTab("corrections")}
                      className="mt-1 text-xs font-bold text-amber-800 underline cursor-pointer"
                    >
                      {pendingApprovals.pendingCorrections} attendance
                      correction request(s) — review in the Corrections tab
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {pendingApprovals.attendance.map((att: any) => {
                const typeBadge =
                  att.approval_type === "SHOOT"
                    ? {
                        label: "🎬 SHOOT PUNCH",
                        bg: "bg-indigo-100 text-indigo-800 border-indigo-200",
                      }
                    : att.approval_type === "MEETING"
                      ? {
                          label: "💼 CLIENT MEETING",
                          bg: "bg-blue-100 text-blue-800 border-blue-200",
                        }
                      : att.approval_type === "WFH"
                        ? {
                            label: "🏠 WFH PUNCH",
                            bg: "bg-emerald-100 text-emerald-800 border-emerald-200",
                          }
                        : att.approval_type === "GPS_ISSUE" ||
                            att.approval_type === "GPS_UNAVAILABLE"
                          ? {
                              label: "📍 GPS OFFLINE",
                              bg: "bg-amber-100 text-amber-800 border-amber-200",
                            }
                          : {
                              label: "🚗 FIELD WORK",
                              bg: "bg-orange-100 text-orange-800 border-orange-200",
                            };

                return (
                  <div
                    key={att.id}
                    className="bg-white border border-amber-200/90 rounded-2xl p-4 flex flex-col justify-between gap-3 shadow-xs"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-black text-slate-900">
                            {att.employee_name}
                          </span>
                          <span className="text-[11px] text-slate-400 font-medium">
                            ({att.employee_code || att.department})
                          </span>
                        </div>
                        <span
                          className={`text-[10px] font-mono px-2 py-0.5 rounded-md border font-bold ${typeBadge.bg}`}
                        >
                          {typeBadge.label}
                        </span>
                      </div>

                      {/* Submitted Employee Reason Prompt Box */}
                      <div className="mt-2.5 p-2.5 bg-amber-50/80 border border-amber-200/80 rounded-xl text-xs text-amber-950 font-medium">
                        <span className="text-[10px] uppercase font-bold text-amber-700 block mb-0.5">
                          Submitted Reason:
                        </span>
                        <p className="italic font-bold text-slate-800 leading-snug">
                          "{att.approval_notes || "Out-of-office attendance"}"
                        </p>
                      </div>

                      <p className="text-[11px] text-slate-500 mt-2">
                        {att.designation} • Check-in:{" "}
                        <strong className="text-slate-800">
                          {att.first_check_in || "Active"}
                        </strong>{" "}
                        • {att.work_date}
                      </p>
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() =>
                          att.approval_token &&
                          handleApprovalAction(att.approval_token, "reject")
                        }
                        className="px-3 py-1.5 text-xs font-bold bg-slate-100 hover:bg-rose-50 text-rose-700 hover:text-rose-800 border border-slate-200 hover:border-rose-300 rounded-xl shadow-2xs cursor-pointer transition-all active:scale-95"
                      >
                        ✕ Reject
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          att.approval_token &&
                          handleApprovalAction(att.approval_token, "approve")
                        }
                        className="px-4 py-1.5 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl shadow-xs cursor-pointer transition-all active:scale-95 flex items-center gap-1"
                      >
                        ✓ Authorize Punch
                      </button>
                    </div>
                  </div>
                );
              })}

              {pendingApprovals.leaves.map((l: any) => (
                <div
                  key={l.id}
                  className="bg-white border border-amber-200/80 rounded-xl p-3 flex items-center justify-between gap-3 shadow-2xs"
                >
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-bold text-slate-900">
                        {l.employee_name}
                      </span>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-purple-100 text-purple-800 font-bold">
                        {l.is_half_day ? "☕ HALF DAY" : `📅 ${l.leave_type}`}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {l.days_count}d ({l.start_date}) • "
                      {l.reason || "Personal"}"
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        l.approval_token &&
                        handleApprovalAction(l.approval_token, "approve")
                      }
                      className="px-2.5 py-1.5 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg shadow-2xs cursor-pointer transition-colors"
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        l.approval_token &&
                        handleApprovalAction(l.approval_token, "reject")
                      }
                      className="px-2.5 py-1.5 text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white rounded-lg shadow-2xs cursor-pointer transition-colors"
                    >
                      Reject
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* MOBILE EXECUTIVE SUMMARY HERO (md:hidden) */}
        <div className="md:hidden bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 rounded-2xl p-4 text-white shadow-md relative overflow-hidden">
          {/* Ambient Glow */}
          <div className="absolute -top-12 -right-12 w-36 h-36 bg-teal-500/20 rounded-full blur-2xl pointer-events-none" />

          {/* Top Row: Title, Date indicator & Live indicator */}
          <div className="flex items-center justify-between relative z-10">
            <div className="flex items-center gap-2">
              {isToday ? (
                <>
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
                  <span className="text-xs font-bold text-slate-200 uppercase tracking-wider">
                    Live Attendance
                  </span>
                </>
              ) : (
                <>
                  <Calendar className="w-3.5 h-3.5 text-amber-400" />
                  <span className="text-xs font-bold text-amber-300 uppercase tracking-wider">
                    Date: {selectedDate}
                  </span>
                </>
              )}
            </div>
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
              <TrendingUp className="w-3 h-3 text-emerald-400" />
              {kpi.onTimeRate} On-Time
            </span>
          </div>

          {/* Mobile Date Dropdown Bar */}
          <div className="mt-2.5 p-1.5 rounded-xl bg-slate-800/90 border border-slate-700/80 flex items-center justify-between gap-1.5 text-xs relative z-10">
            <div className="flex items-center gap-1 flex-1 min-w-0">
              <Calendar className="w-3.5 h-3.5 text-teal-400 shrink-0 ml-1" />
              <select
                value={selectedDate}
                onChange={(e) => handleDateChange(e.target.value)}
                className="bg-slate-900 text-white text-[11px] font-bold rounded-lg px-2 py-1 border border-slate-700 focus:outline-none focus:border-teal-400 w-full truncate cursor-pointer"
              >
                {availableDates.map((d) => (
                  <option key={d} value={d} className="bg-slate-900 text-white">
                    {formatDateOption(d)}
                  </option>
                ))}
              </select>
            </div>
            <input
              type="date"
              value={selectedDate}
              max={getTodayISTString()}
              onChange={(e) =>
                e.target.value && handleDateChange(e.target.value)
              }
              className="bg-slate-900 text-white text-[11px] rounded-lg px-1.5 py-1 border border-slate-700 shrink-0 cursor-pointer"
            />
            {!isToday && (
              <button
                type="button"
                onClick={() => handleDateChange(getTodayISTString())}
                className="px-2 py-1 bg-teal-500 hover:bg-teal-400 text-slate-950 font-bold text-[11px] rounded-lg shrink-0 cursor-pointer"
              >
                Today
              </button>
            )}
          </div>

          {/* Main Hero Number & Leave Action */}
          <div className="mt-3 relative z-10 flex items-end justify-between gap-2">
            <div>
              <div className="flex items-baseline gap-1.5">
                <span className="text-3xl font-black text-white tracking-tight">
                  {kpi.presentToday}
                </span>
                <span className="text-sm font-medium text-slate-400">
                  / {kpi.totalEmployees} Present
                </span>
              </div>
              <p className="text-[11px] text-slate-400 mt-0.5 font-medium">
                {kpi.absentToday > 0
                  ? `${kpi.absentToday} staff not clocked in yet today`
                  : "All registered staff clocked in"}
              </p>
            </div>

            <button
              type="button"
              onClick={() => setIsLeaveModalOpen(true)}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold rounded-xl bg-teal-500 hover:bg-teal-400 text-slate-950 transition-colors shadow-sm shrink-0 cursor-pointer"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              <span>+ Leave</span>
            </button>
          </div>

          {/* 5 Interactive Status Pills */}
          <div className="mt-3.5 pt-3 border-t border-slate-700/60 grid grid-cols-5 gap-1.5 relative z-10 text-center">
            <button
              type="button"
              onClick={() =>
                setSelectedStatus(
                  selectedStatus === "PRESENT" ? "ALL" : "PRESENT",
                )
              }
              className={`p-1.5 rounded-xl transition-all cursor-pointer ${
                selectedStatus === "PRESENT"
                  ? "bg-emerald-500/30 border border-emerald-400/60 text-white"
                  : "bg-slate-800/80 border border-slate-700/50 hover:bg-slate-800"
              }`}
            >
              <span className="text-[9px] text-slate-400 block font-medium">
                Present
              </span>
              <span className="text-xs sm:text-sm font-black text-emerald-400">
                {kpi.presentToday}
              </span>
            </button>

            <button
              type="button"
              onClick={() =>
                setSelectedStatus(
                  selectedStatus === "ON_SHOOT" ? "ALL" : "ON_SHOOT",
                )
              }
              className={`p-1.5 rounded-xl transition-all cursor-pointer ${
                selectedStatus === "ON_SHOOT"
                  ? "bg-indigo-500/30 border border-indigo-400/60 text-white"
                  : "bg-slate-800/80 border border-slate-700/50 hover:bg-slate-800"
              }`}
            >
              <span className="text-[9px] text-indigo-300 block font-medium">
                🎬 Shoot
              </span>
              <span className="text-xs sm:text-sm font-black text-indigo-300">
                {kpi.onShootToday || 0}
              </span>
            </button>

            <button
              type="button"
              onClick={() =>
                setSelectedStatus(selectedStatus === "LATE" ? "ALL" : "LATE")
              }
              className={`p-1.5 rounded-xl transition-all cursor-pointer ${
                selectedStatus === "LATE"
                  ? "bg-amber-500/30 border border-amber-400/60 text-white"
                  : "bg-slate-800/80 border border-slate-700/50 hover:bg-slate-800"
              }`}
            >
              <span className="text-[9px] text-slate-400 block font-medium">
                Late
              </span>
              <span className="text-xs sm:text-sm font-black text-amber-400">
                {kpi.lateToday}
              </span>
            </button>

            <button
              type="button"
              onClick={() =>
                setSelectedStatus(
                  selectedStatus === "HALF_DAY" ? "ALL" : "HALF_DAY",
                )
              }
              className={`p-1.5 rounded-xl transition-all cursor-pointer ${
                selectedStatus === "HALF_DAY"
                  ? "bg-purple-500/30 border border-purple-400/60 text-white"
                  : "bg-slate-800/80 border border-slate-700/50 hover:bg-slate-800"
              }`}
            >
              <span className="text-[9px] text-slate-400 block font-medium">
                Half-Day
              </span>
              <span className="text-xs sm:text-sm font-black text-purple-300">
                {kpi.halfDaysToday}
              </span>
            </button>

            <button
              type="button"
              onClick={() =>
                setSelectedStatus(
                  selectedStatus === "ON_LEAVE" ? "ALL" : "ON_LEAVE",
                )
              }
              className={`p-1.5 rounded-xl transition-all cursor-pointer ${
                selectedStatus === "ON_LEAVE"
                  ? "bg-blue-500/30 border border-blue-400/60 text-white"
                  : "bg-slate-800/80 border border-slate-700/50 hover:bg-slate-800"
              }`}
            >
              <span className="text-[9px] text-slate-400 block font-medium">
                Leave
              </span>
              <span className="text-xs sm:text-sm font-black text-blue-300">
                {kpi.onLeaveToday}
              </span>
            </button>
          </div>

          {/* Desktop Configuration Reminder Note */}
          <div className="mt-2.5 pt-2 border-t border-slate-800/80 flex items-center justify-between text-[10px] text-slate-400 relative z-10">
            <span className="flex items-center gap-1.5 truncate">
              <Laptop className="w-3 h-3 text-slate-400 shrink-0" />
              <span className="truncate">
                Policy rules & geofencing configured on desktop view
              </span>
            </span>
            <span className="font-semibold text-teal-400 shrink-0 ml-1">
              Desktop Setup
            </span>
          </div>
        </div>

        {/* DESKTOP TOP GREETING & STATUS BANNER (hidden md:flex) */}
        <div className="hidden md:flex bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-black text-slate-900 tracking-tight">
                Company Staff & Attendance Overview
              </h1>
              {isToday ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                  Live Synced Today
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                  <Calendar className="w-3.5 h-3.5 text-amber-600" />
                  Historical Archive ({selectedDate})
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-1">
              {isToday
                ? "Complete visibility into live employee attendance, schedules, working hours, and leave balances."
                : `Viewing recorded historical attendance data for ${formatDateOption(selectedDate)}.`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 self-stretch lg:self-auto">
            {/* Prominent Date Dropdown & Calendar Picker */}
            <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl p-1.5 shadow-2xs">
              <Calendar className="w-4 h-4 text-teal-600 shrink-0 ml-1" />
              <div className="flex flex-col">
                <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider leading-none">
                  Attendance Date
                </span>
                <select
                  value={selectedDate}
                  onChange={(e) => handleDateChange(e.target.value)}
                  className="bg-transparent text-xs font-bold text-slate-800 focus:outline-none cursor-pointer pr-1"
                >
                  {availableDates.map((d) => (
                    <option key={d} value={d}>
                      {formatDateOption(d)}
                    </option>
                  ))}
                </select>
              </div>
              <input
                type="date"
                value={selectedDate}
                max={getTodayISTString()}
                onChange={(e) =>
                  e.target.value && handleDateChange(e.target.value)
                }
                title="Select any custom calendar date"
                className="bg-white border border-slate-200 rounded-lg px-2 py-1 text-xs font-semibold text-slate-700 focus:outline-none focus:border-teal-500 cursor-pointer shadow-2xs self-end"
              />
              {!isToday && (
                <button
                  type="button"
                  onClick={() => handleDateChange(getTodayISTString())}
                  className="px-2.5 py-1 text-xs font-bold rounded-lg bg-teal-600 hover:bg-teal-700 text-white transition-colors cursor-pointer shrink-0 shadow-2xs self-end"
                  title="Return to today's live attendance"
                >
                  Today
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => onNavigate("config")}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl bg-slate-100 text-slate-700 hover:bg-slate-200 transition-colors cursor-pointer"
            >
              <Sliders className="w-3.5 h-3.5 text-slate-500" />
              <span>Policies</span>
            </button>
            <button
              type="button"
              onClick={() => setIsLeaveModalOpen(true)}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-xl bg-[#0D9488] text-white hover:bg-teal-700 shadow-sm transition-all cursor-pointer"
            >
              <PlusCircle className="w-4 h-4" />
              <span>Record Leave</span>
            </button>
          </div>
        </div>

        {/* 2. DESKTOP 9-BOX KPI SUMMARY METRICS STRIP (hidden md:grid) */}
        <div className="hidden md:grid md:grid-cols-3 lg:grid-cols-9 gap-2.5">
          {/* 1. Total Employees */}
          <div className="bg-white p-3 rounded-xl border border-slate-200/80 shadow-2xs">
            <div className="flex items-center justify-between text-slate-400 mb-1">
              <span className="text-[10px] font-semibold uppercase tracking-wider">
                Total Staff
              </span>
              <Users className="w-3.5 h-3.5 text-slate-400" />
            </div>
            <div className="text-xl font-black text-slate-900">
              {kpi.totalEmployees}
            </div>
            <p className="text-[10px] text-slate-500 mt-0.5 font-medium">
              Registered Team
            </p>
          </div>

          {/* 2. Present Today */}
          <div className="bg-white p-3 rounded-xl border border-slate-200/80 shadow-2xs">
            <div className="flex items-center justify-between text-emerald-600 mb-1">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Present
              </span>
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
            </div>
            <div className="text-xl font-black text-emerald-600">
              {kpi.presentToday}
            </div>
            <p className="text-[10px] text-slate-500 mt-0.5 font-medium">
              Clocked in today
            </p>
          </div>

          {/* 3. On Shoot Today */}
          <div className="bg-white p-3 rounded-xl border border-slate-200/80 shadow-2xs">
            <div className="flex items-center justify-between text-indigo-600 mb-1">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-indigo-600">
                On Shoot
              </span>
              <Clapperboard className="w-3.5 h-3.5 text-indigo-500" />
            </div>
            <div className="text-xl font-black text-indigo-600">
              {kpi.onShootToday || 0}
            </div>
            <p className="text-[10px] text-slate-500 mt-0.5 font-medium">
              Field / On-Location
            </p>
          </div>

          {/* 4. On-Time Rate */}
          <div className="bg-white p-3 rounded-xl border border-slate-200/80 shadow-2xs">
            <div className="flex items-center justify-between text-teal-600 mb-1">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                On Time
              </span>
              <TrendingUp className="w-3.5 h-3.5 text-teal-500" />
            </div>
            <div className="text-xl font-black text-slate-900">
              {kpi.onTimeRate}
            </div>
            <p className="text-[10px] text-slate-500 mt-0.5 font-medium">
              Punctuality rate
            </p>
          </div>

          {/* 5. Late Today */}
          <div className="bg-white p-3 rounded-xl border border-slate-200/80 shadow-2xs">
            <div className="flex items-center justify-between text-amber-600 mb-1">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Late
              </span>
              <Clock className="w-3.5 h-3.5 text-amber-500" />
            </div>
            <div className="text-xl font-black text-amber-600">
              {kpi.lateToday}
            </div>
            <p className="text-[10px] text-slate-500 mt-0.5 font-medium">
              Past grace period
            </p>
          </div>

          {/* 6. Half-Days Today */}
          <div className="bg-white p-3 rounded-xl border border-slate-200/80 shadow-2xs">
            <div className="flex items-center justify-between text-purple-600 mb-1">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Half-Days
              </span>
              <Coffee className="w-3.5 h-3.5 text-purple-500" />
            </div>
            <div className="text-xl font-black text-purple-600">
              {kpi.halfDaysToday}
            </div>
            <p className="text-[10px] text-slate-500 mt-0.5 font-medium">
              Under full hours
            </p>
          </div>

          {/* 7. On Leave Today */}
          <div className="bg-white p-3 rounded-xl border border-slate-200/80 shadow-2xs">
            <div className="flex items-center justify-between text-blue-600 mb-1">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                On Leave
              </span>
              <Calendar className="w-3.5 h-3.5 text-blue-500" />
            </div>
            <div className="text-xl font-black text-blue-600">
              {kpi.onLeaveToday}
            </div>
            <p className="text-[10px] text-slate-500 mt-0.5 font-medium">
              CL / SL / PL
            </p>
          </div>

          {/* 8. WFH Today */}
          <div className="bg-white p-3 rounded-xl border border-slate-200/80 shadow-2xs">
            <div className="flex items-center justify-between text-sky-600 mb-1">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                WFH
              </span>
              <Laptop className="w-3.5 h-3.5 text-sky-500" />
            </div>
            <div className="text-xl font-black text-sky-600">
              {kpi.wfhToday}
            </div>
            <p className="text-[10px] text-slate-500 mt-0.5 font-medium">
              Remote punches
            </p>
          </div>

          {/* 9. Absent / Not In */}
          <div className="bg-white p-3 rounded-xl border border-slate-200/80 shadow-2xs">
            <div className="flex items-center justify-between text-slate-400 mb-1">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Not In
              </span>
              <AlertTriangle className="w-3.5 h-3.5 text-slate-400" />
            </div>
            <div className="text-xl font-black text-slate-600">
              {kpi.absentToday}
            </div>
            <p className="text-[10px] text-slate-500 mt-0.5 font-medium">
              Unaccounted
            </p>
          </div>
        </div>

        {/* 3. TABS SWITCHER & SEARCH CONTROLS */}
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
          {/* Sub-Tabs Bar */}
          <div className="border-b border-slate-200 px-3 sm:px-6 pt-3 flex items-center justify-between gap-2 overflow-x-auto no-scrollbar">
            <div className="flex items-center gap-1 sm:gap-2">
              <button
                type="button"
                onClick={() => setActiveTab("roster")}
                className={`flex items-center gap-1.5 sm:gap-2 px-3 sm:px-3.5 py-2.5 text-xs font-semibold border-b-2 transition-all cursor-pointer shrink-0 ${
                  activeTab === "roster"
                    ? "border-[#0D9488] text-teal-700 font-bold"
                    : "border-transparent text-slate-500 hover:text-slate-900"
                }`}
              >
                <Users className="w-4 h-4" />
                <span className="hidden sm:inline">All Employees</span>
                <span className="sm:hidden">Staff</span>
                <span className="ml-0.5 sm:ml-1 px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600">
                  {roster.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("live")}
                className={`flex items-center gap-1.5 sm:gap-2 px-3 sm:px-3.5 py-2.5 text-xs font-semibold border-b-2 transition-all cursor-pointer shrink-0 ${
                  activeTab === "live"
                    ? "border-[#0D9488] text-teal-700 font-bold"
                    : "border-transparent text-slate-500 hover:text-slate-900"
                }`}
              >
                <Clock className="w-4 h-4" />
                <span className="hidden sm:inline">Live Floor</span>
                <span className="sm:hidden">Live</span>
                <span className="ml-0.5 sm:ml-1 px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                  {kpi.presentToday}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("leaves")}
                className={`flex items-center gap-1.5 sm:gap-2 px-3 sm:px-3.5 py-2.5 text-xs font-semibold border-b-2 transition-all cursor-pointer shrink-0 ${
                  activeTab === "leaves"
                    ? "border-[#0D9488] text-teal-700 font-bold"
                    : "border-transparent text-slate-500 hover:text-slate-900"
                }`}
              >
                <CalendarDays className="w-4 h-4" />
                <span className="hidden sm:inline">Leave Records</span>
                <span className="sm:hidden">Leaves</span>
                <span className="ml-0.5 sm:ml-1 px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600">
                  {leaves.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("corrections")}
                className={`flex items-center gap-1.5 sm:gap-2 px-3 sm:px-3.5 py-2.5 text-xs font-semibold border-b-2 transition-all cursor-pointer shrink-0 ${
                  activeTab === "corrections"
                    ? "border-[#0D9488] text-teal-700 font-bold"
                    : "border-transparent text-slate-500 hover:text-slate-900"
                }`}
              >
                <Wrench className="w-4 h-4 text-amber-600" />
                <span>Corrections</span>
                {(pendingApprovals.pendingCorrections || 0) > 0 && (
                  <span className="ml-0.5 px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                    {pendingApprovals.pendingCorrections}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("reports")}
                className={`flex items-center gap-1.5 sm:gap-2 px-3 sm:px-3.5 py-2.5 text-xs font-semibold border-b-2 transition-all cursor-pointer shrink-0 ${
                  activeTab === "reports"
                    ? "border-[#0D9488] text-teal-700 font-bold"
                    : "border-transparent text-slate-500 hover:text-slate-900"
                }`}
              >
                <FileBarChart className="w-4 h-4 text-teal-600" />
                <span className="hidden sm:inline">Salary Audit</span>
                <span className="sm:hidden">Audit</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("holidays")}
                className={`flex items-center gap-1.5 sm:gap-2 px-3 sm:px-3.5 py-2.5 text-xs font-semibold border-b-2 transition-all cursor-pointer shrink-0 ${
                  activeTab === "holidays"
                    ? "border-[#0D9488] text-teal-700 font-bold"
                    : "border-transparent text-slate-500 hover:text-slate-900"
                }`}
              >
                <CalendarHeart className="w-4 h-4 text-rose-500" />
                <span>Holidays</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("personal")}
                className={`flex items-center gap-1.5 sm:gap-2 px-3 sm:px-3.5 py-2.5 text-xs font-semibold border-b-2 transition-all cursor-pointer shrink-0 ${
                  activeTab === "personal"
                    ? "border-[#0D9488] text-teal-700 font-bold"
                    : "border-transparent text-slate-500 hover:text-slate-900"
                }`}
              >
                <Calendar className="w-4 h-4 text-cyan-600" />
                <span className="hidden sm:inline">My Personal Calendar</span>
                <span className="sm:hidden">My Calendar</span>
                <span className="ml-0.5 sm:ml-1 px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-cyan-50 text-cyan-700 border border-cyan-200">
                  Personal
                </span>
              </button>
            </div>
          </div>

          {/* Search & Filter Bar (shown on roster & live tabs) */}
          {(activeTab === "roster" || activeTab === "live") && (
            <div className="p-3 sm:p-4 bg-slate-50/60 border-b border-slate-200/70 flex flex-col md:flex-row items-stretch md:items-center justify-between gap-2.5 sm:gap-3">
              {/* Search Bar */}
              <div className="relative flex-1 max-w-md">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  placeholder="Search by name, role, email..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-9 pr-8 py-2 text-xs rounded-xl bg-white border border-slate-200 focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500 text-slate-900 placeholder:text-slate-400 shadow-2xs"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* Mobile Quick Filter Chips (md:hidden) */}
              <div className="md:hidden flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-0.5">
                <button
                  type="button"
                  onClick={() => setSelectedStatus("ALL")}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold shrink-0 cursor-pointer transition-colors ${
                    selectedStatus === "ALL"
                      ? "bg-slate-900 text-white"
                      : "bg-white border border-slate-200 text-slate-600"
                  }`}
                >
                  All ({roster.length})
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedStatus(
                      selectedStatus === "PRESENT" ? "ALL" : "PRESENT",
                    )
                  }
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold shrink-0 cursor-pointer transition-colors ${
                    selectedStatus === "PRESENT"
                      ? "bg-emerald-600 text-white"
                      : "bg-white border border-slate-200 text-slate-600"
                  }`}
                >
                  Present ({kpi.presentToday})
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedStatus(
                      selectedStatus === "ON_SHOOT" ? "ALL" : "ON_SHOOT",
                    )
                  }
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold shrink-0 cursor-pointer transition-colors ${
                    selectedStatus === "ON_SHOOT"
                      ? "bg-indigo-600 text-white"
                      : "bg-white border border-slate-200 text-slate-600"
                  }`}
                >
                  🎬 Shoot (
                  {kpi.onShootToday ??
                    roster.filter(
                      (r) => r.todayAttendance.status === "ON_SHOOT",
                    ).length}
                  )
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedStatus(
                      selectedStatus === "ON_BREAK" ? "ALL" : "ON_BREAK",
                    )
                  }
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold shrink-0 cursor-pointer transition-colors ${
                    selectedStatus === "ON_BREAK"
                      ? "bg-amber-600 text-white"
                      : "bg-white border border-slate-200 text-slate-600"
                  }`}
                >
                  ☕ On Break (
                  {kpi.onBreakToday ??
                    roster.filter(
                      (r) => r.todayAttendance.status === "ON_BREAK",
                    ).length}
                  )
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedStatus(
                      selectedStatus === "LATE" ? "ALL" : "LATE",
                    )
                  }
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold shrink-0 cursor-pointer transition-colors ${
                    selectedStatus === "LATE"
                      ? "bg-amber-600 text-white"
                      : "bg-white border border-slate-200 text-slate-600"
                  }`}
                >
                  Late ({kpi.lateToday})
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedStatus(selectedStatus === "WFH" ? "ALL" : "WFH")
                  }
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold shrink-0 cursor-pointer transition-colors ${
                    selectedStatus === "WFH"
                      ? "bg-sky-600 text-white"
                      : "bg-white border border-slate-200 text-slate-600"
                  }`}
                >
                  WFH ({kpi.wfhToday})
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedStatus(
                      selectedStatus === "NOT_IN" ? "ALL" : "NOT_IN",
                    )
                  }
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold shrink-0 cursor-pointer transition-colors ${
                    selectedStatus === "NOT_IN"
                      ? "bg-slate-700 text-white"
                      : "bg-white border border-slate-200 text-slate-600"
                  }`}
                >
                  Not In ({kpi.absentToday})
                </button>
                {(searchQuery || selectedStatus !== "ALL") && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery("");
                      setSelectedStatus("ALL");
                    }}
                    className="text-[11px] font-bold text-rose-600 px-1.5 py-1 shrink-0 cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>

              {/* Desktop Filters (hidden md:flex) */}
              <div className="hidden md:flex flex-wrap items-center gap-2">
                {/* Date Dropdown Filter */}
                <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5 shadow-2xs">
                  <Calendar className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                  <select
                    value={selectedDate}
                    onChange={(e) => handleDateChange(e.target.value)}
                    className="text-xs bg-transparent font-semibold text-slate-700 focus:outline-none cursor-pointer pr-1"
                  >
                    {availableDates.map((d) => (
                      <option key={d} value={d}>
                        {formatDateOption(d)}
                      </option>
                    ))}
                  </select>
                  <input
                    type="date"
                    value={selectedDate}
                    max={getTodayISTString()}
                    onChange={(e) =>
                      e.target.value && handleDateChange(e.target.value)
                    }
                    className="text-[11px] bg-white border border-slate-200 rounded px-1.5 py-0.5 text-slate-700 font-medium focus:outline-none cursor-pointer"
                    title="Select custom attendance date"
                  />
                  {!isToday && (
                    <button
                      type="button"
                      onClick={() => handleDateChange(getTodayISTString())}
                      className="px-2 py-0.5 text-[10px] font-bold rounded bg-teal-600 text-white hover:bg-teal-700 transition-colors cursor-pointer"
                      title="Return to today's live attendance"
                    >
                      Today
                    </button>
                  )}
                </div>

                {/* Department Filter */}
                <select
                  value={selectedDepartment}
                  onChange={(e) => setSelectedDepartment(e.target.value)}
                  className="text-xs bg-white border border-slate-200 rounded-xl px-2.5 py-1.5 font-medium text-slate-700 focus:outline-none focus:border-teal-500 shadow-2xs cursor-pointer"
                >
                  <option value="ALL">All Departments</option>
                  {departmentsList.map((dept) => (
                    <option key={dept} value={dept}>
                      {dept}
                    </option>
                  ))}
                </select>

                {/* Tier Filter */}
                <select
                  value={selectedTier}
                  onChange={(e) => setSelectedTier(e.target.value)}
                  className="text-xs bg-white border border-slate-200 rounded-xl px-2.5 py-1.5 font-medium text-slate-700 focus:outline-none focus:border-teal-500 shadow-2xs cursor-pointer"
                >
                  <option value="ALL">All Policy Tiers</option>
                  <option value="FULL_TIME">Full-Time</option>
                  <option value="INTERN">Intern / Student</option>
                  <option value="DIRECTOR">Director</option>
                </select>

                {/* Attendance Status Filter */}
                <select
                  value={selectedStatus}
                  onChange={(e) => setSelectedStatus(e.target.value)}
                  className="text-xs bg-white border border-slate-200 rounded-xl px-2.5 py-1.5 font-medium text-slate-700 focus:outline-none focus:border-teal-500 shadow-2xs cursor-pointer"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="PRESENT">Present</option>
                  <option value="ON_SHOOT"> On Shoot / Field</option>
                  <option value="ON_BREAK"> On Break</option>
                  <option value="LATE">Late</option>
                  <option value="HALF_DAY">Half Day</option>
                  <option value="WFH">WFH</option>
                  <option value="ON_LEAVE">On Leave</option>
                  <option value="NOT_IN">Not In Yet</option>
                </select>

                {(searchQuery ||
                  selectedDepartment !== "ALL" ||
                  selectedTier !== "ALL" ||
                  selectedStatus !== "ALL") && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery("");
                      setSelectedDepartment("ALL");
                      setSelectedTier("ALL");
                      setSelectedStatus("ALL");
                    }}
                    className="text-xs text-rose-600 hover:text-rose-700 font-semibold px-2 py-1 cursor-pointer"
                  >
                    Reset
                  </button>
                )}
              </div>
            </div>
          )}

          {/* 4. TAB 1: ALL EMPLOYEES MASTER ROSTER */}
          {activeTab === "roster" && (
            <div>
              {isLoading ? (
                <div className="p-12 text-center text-slate-400">
                  <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-teal-600" />
                  <p className="text-xs font-medium">
                    Loading employee list...
                  </p>
                </div>
              ) : filteredRoster.length === 0 ? (
                <div className="p-12 text-center text-slate-400">
                  <Users className="w-8 h-8 mx-auto mb-2 text-slate-300" />
                  <p className="text-sm font-semibold text-slate-600">
                    No employees match this filter
                  </p>
                  <p className="text-xs text-slate-400 mt-1">
                    Try modifying your search or filters.
                  </p>
                </div>
              ) : (
                <>
                  {/* Historical Archive Banner when viewing a past date */}
                  {!isToday && (
                    <div className="m-3 sm:m-4 p-3 bg-indigo-50/90 border border-indigo-200 rounded-2xl flex flex-wrap items-center justify-between gap-2 text-xs text-indigo-900 shadow-2xs">
                      <div className="flex items-center gap-2">
                        <Calendar className="w-4 h-4 text-indigo-600 shrink-0" />
                        <span>
                          Viewing <strong>Historical Attendance Archive</strong>{" "}
                          for <strong>{formatDateOption(selectedDate)}</strong>{" "}
                          ({selectedDate}).
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDateChange(getTodayISTString())}
                        className="px-3 py-1 text-xs font-bold rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white transition-colors cursor-pointer shrink-0"
                      >
                        ← Return to Today's Live Attendance
                      </button>
                    </div>
                  )}

                  {/* DESKTOP TABLE VIEW (hidden md:block) */}
                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-50/70 border-b border-slate-200/80 text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                          <th className="py-3 px-4">Employee</th>
                          <th className="py-3 px-4">Shift Timings</th>
                          <th className="py-3 px-4">
                            {isToday
                              ? "Today"
                              : `Date (${formatDateOption(selectedDate)})`}
                          </th>
                          <th className="py-3 px-4 text-center">Half Days</th>
                          <th className="py-3 px-4">Leaves Remaining</th>
                          <th className="py-3 px-4 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredRoster.map((emp) => {
                          const today = emp.todayAttendance;
                          const metrics = emp.monthlyMetrics;

                          return (
                            <tr
                              key={emp.id}
                              className="hover:bg-slate-50/60 transition-colors cursor-pointer group"
                              onClick={() => handleOpenEmployeeDetails(emp)}
                            >
                              {/* 1. Employee Info */}
                              <td className="py-3.5 px-4">
                                <div className="flex items-center gap-3">
                                  <div className="w-8 h-8 rounded-full bg-slate-100 text-slate-700 font-bold text-xs flex items-center justify-center shrink-0 border border-slate-200">
                                    {emp.name
                                      .split(" ")
                                      .map((n) => n[0])
                                      .slice(0, 2)
                                      .join("")
                                      .toUpperCase()}
                                  </div>
                                  <div>
                                    <span className="font-semibold text-slate-900 group-hover:text-teal-700 transition-colors">
                                      {emp.name}
                                    </span>
                                    <div className="text-[11px] text-slate-400">
                                      {emp.designation} · {emp.department}
                                    </div>
                                  </div>
                                </div>
                              </td>

                              {/* 2. Shift Timings */}
                              <td className="py-3.5 px-4">
                                <div className="font-medium text-slate-800">
                                  {format12Hour(emp.shiftStart)} –{" "}
                                  {format12Hour(emp.shiftEnd)}
                                </div>
                                <div className="mt-0.5">
                                  {renderTierBadge(emp.policyTierCode)}
                                </div>
                              </td>

                              {/* 3. Today's Status */}
                              <td className="py-3.5 px-4">
                                {today.status === "NOT_IN" ? (
                                  <span className="text-xs text-slate-400 font-normal">
                                    Not In Yet
                                  </span>
                                ) : (
                                  <div className="space-y-1">
                                    <div className="flex items-center gap-2">
                                      {renderStatusBadge(
                                        today.status,
                                        today.isLate,
                                        isDirector(emp),
                                      )}
                                      {today.checkIn && (
                                        <span className="text-xs font-mono text-slate-600">
                                          {format12Hour(today.checkIn)}
                                        </span>
                                      )}
                                    </div>
                                    {today.outOfOfficeMinutes &&
                                    today.outOfOfficeMinutes > 0 ? (
                                      <div className="text-[10px] text-slate-500 font-mono flex items-center gap-1 whitespace-nowrap">
                                        <Building2 size={10} />
                                        <span>
                                          {today.inOfficeHours || "0h 00m"}
                                        </span>

                                        <span className="text-slate-300">
                                          •
                                        </span>

                                        <Clapperboard
                                          size={11}
                                          className="text-indigo-600"
                                        />
                                        <span className="text-indigo-600 font-bold">
                                          {today.outOfOfficeHours || "0h 00m"}
                                        </span>
                                      </div>
                                    ) : null}
                                  </div>
                                )}
                              </td>

                              {/* 4. Half-Days */}
                              <td className="py-3.5 px-4 text-center">
                                {metrics.halfDaysCount > 0 ? (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-purple-50 text-purple-700 border border-purple-200">
                                    {metrics.halfDaysCount} Half-Day
                                    {metrics.halfDaysCount === 1 ? "" : "s"}
                                  </span>
                                ) : (
                                  <span className="text-xs text-slate-400">
                                    0
                                  </span>
                                )}
                              </td>

                              {/* 5. Leaves Remaining */}
                              <td className="py-3.5 px-4">
                                <div className="text-xs font-bold text-slate-800">
                                  {metrics.leaveBalance.total} Days Left
                                </div>
                                <div className="text-[11px] text-slate-400">
                                  {metrics.leaveBalance.casual} CL ·{" "}
                                  {metrics.leaveBalance.sick} SL ·{" "}
                                  {metrics.leaveBalance.paid} PL
                                </div>
                              </td>

                              {/* 6. Action Buttons */}
                              <td
                                className="py-3.5 px-4 text-right"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    title="Edit Punch-In / Out / Break / Half-Day"
                                    onClick={() =>
                                      setEditingTimeline({
                                        employeeId: emp.id,
                                        employeeName: emp.name,
                                        date: selectedDate,
                                      })
                                    }
                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-lg bg-slate-100 text-slate-700 border border-slate-200 hover:bg-slate-200 transition-colors cursor-pointer"
                                  >
                                    <Pencil className="w-3 h-3" />
                                    <span>Edit</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openCreateLeaveModal(emp.id)}
                                    className="px-2.5 py-1 text-xs font-semibold rounded-lg bg-teal-50 text-teal-700 border border-teal-200/80 hover:bg-teal-100 transition-colors cursor-pointer"
                                  >
                                    + Leave
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleOpenEmployeeDetails(emp)
                                    }
                                    className="px-2.5 py-1 text-xs font-medium rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
                                  >
                                    Details
                                  </button>
                                  {/* <button
                                    type="button"
                                    title={`Delete / Offboard ${emp.name} (Fired or Resigned)`}
                                    onClick={() =>
                                      handlePromptDeleteEmployee(emp)
                                    }
                                    className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button> */}

                                  {!isProtectedEmployee(emp) && (
                                    <button
                                      type="button"
                                      title={`Delete / Offboard ${emp.name} (Fired or Resigned)`}
                                      onClick={() =>
                                        handlePromptDeleteEmployee(emp)
                                      }
                                      className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                                          // className="w-[26px] h-[26px] flex items-center justify-center shrink-0 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"

                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* MOBILE EXECUTIVE CARDS VIEW (md:hidden) */}
                  <div className="md:hidden p-3 space-y-3">
                    {filteredRoster.map((emp) => {
                      const today = emp.todayAttendance;
                      const metrics = emp.monthlyMetrics;

                      return (
                        <div
                          key={emp.id}
                          onClick={() => handleOpenEmployeeDetails(emp)}
                          className="bg-white rounded-xl border border-slate-200/90 p-3.5 shadow-2xs hover:border-teal-300 transition-all cursor-pointer active:scale-[0.99]"
                        >
                          {/* Card Top: Employee Info + Status Badge */}
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2.5">
                              <div className="w-9 h-9 rounded-full bg-slate-100 text-slate-800 font-bold text-xs flex items-center justify-center shrink-0 border border-slate-200">
                                {emp.name
                                  .split(" ")
                                  .map((n) => n[0])
                                  .slice(0, 2)
                                  .join("")
                                  .toUpperCase()}
                              </div>
                              <div>
                                <h4 className="font-bold text-slate-900 text-xs leading-tight">
                                  {emp.name}
                                </h4>
                                <p className="text-[11px] text-slate-500 mt-0.5">
                                  {emp.designation} · {emp.department}
                                </p>
                              </div>
                            </div>

                            <div className="shrink-0 text-right">
                              {renderStatusBadge(
                                today.status,
                                today.isLate,
                                isDirector(emp),
                              )}
                            </div>
                          </div>

                          {/* Card Middle: Key Timing & Work Info */}
                          <div className="mt-2.5 pt-2.5 border-t border-slate-100 grid grid-cols-2 gap-2 text-xs">
                            <div>
                              <span className="text-[10px] text-slate-400 font-medium block">
                                Check-In
                              </span>
                              <span className="font-mono font-bold text-teal-800">
                                {today.checkIn
                                  ? format12Hour(today.checkIn)
                                  : "— Not Clocked In —"}
                              </span>
                            </div>
                            <div>
                              <span className="text-[10px] text-slate-400 font-medium block">
                                Work Logged
                              </span>
                              <span className="font-semibold text-slate-800">
                                {today.hoursWorked || "0h 00m"}
                                {today.totalBreakMinutes ? (
                                  <span className="text-[10px] text-amber-600 font-normal ml-1">
                                    (☕ {today.totalBreakMinutes}m)
                                  </span>
                                ) : null}
                              </span>
                              {today.outOfOfficeMinutes &&
                              today.outOfOfficeMinutes > 0 ? (
                                <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                                  <span>
                                    🏢 {today.inOfficeHours || "0h 00m"}
                                  </span>
                                  <span className="mx-1 text-slate-300">•</span>
                                  <span className="text-indigo-600 font-semibold">
                                    🎬 {today.outOfOfficeHours || "0h 00m"}
                                  </span>
                                </div>
                              ) : null}
                            </div>
                          </div>

                          {/* Card Bottom: Shift, Quota & Action */}
                          <div className="mt-2 pt-2 border-t border-slate-100 flex items-center justify-between text-[11px]">
                            <div className="text-slate-500">
                              <span className="font-mono font-medium text-slate-700">
                                {format12Hour(emp.shiftStart)} -{" "}
                                {format12Hour(emp.shiftEnd)}
                              </span>
                              <span className="mx-1 text-slate-300">•</span>
                              <span className="font-semibold text-slate-700">
                                {metrics.leaveBalance.total}d left
                              </span>
                            </div>

                            <div
                              className="flex items-center gap-1.5"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  setEditingTimeline({
                                    employeeId: emp.id,
                                    employeeName: emp.name,
                                    date: selectedDate,
                                  })
                                }
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-bold rounded-lg bg-slate-100 text-slate-700 border border-slate-200 hover:bg-slate-200 transition-colors cursor-pointer"
                              >
                                <Pencil className="w-3 h-3" />
                                <span>Edit</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => openCreateLeaveModal(emp.id)}
                                className="px-2.5 py-1 text-[11px] font-bold rounded-lg bg-teal-50 text-teal-700 border border-teal-200 hover:bg-teal-100 transition-colors cursor-pointer"
                              >
                                + Leave
                              </button>
                              {/* <button
                                type="button"
                                title={`Delete / Offboard ${emp.name} (Fired or Resigned)`}
                                onClick={() => handlePromptDeleteEmployee(emp)}
                                className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button> */}

                              {!isProtectedEmployee(emp) && (
                                <button
                                  type="button"
                                  title={`Delete / Offboard ${emp.name} (Fired or Resigned)`}
                                  onClick={() =>
                                    handlePromptDeleteEmployee(emp)
                                  }
                                  className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          )}

          {/* 5. TAB 2: TODAY'S LIVE FLOOR & GEOFENCE MONITOR */}
          {activeTab === "live" && (
            <div className="p-3.5 sm:p-5 space-y-4 sm:space-y-5">
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 sm:p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-teal-600" />
                    <span>Office Geofence & Floor Monitor</span>
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Live tracking of on-site staff within your configured office
                    geofence vs remote workers.
                  </p>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
                    <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
                    {kpi.presentToday} Clocked In
                  </span>
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-semibold bg-sky-50 text-sky-800 border border-sky-200">
                    <span className="w-2 h-2 rounded-full bg-sky-500"></span>
                    {kpi.wfhToday} WFH
                  </span>
                </div>
              </div>

              {/* Grid of employees with their today punch */}
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {filteredRoster.map((emp) => {
                  const today = emp.todayAttendance;
                  const isPresent = today.checkIn !== null;

                  return (
                    <div
                      key={emp.id}
                      className={`p-3.5 sm:p-4 rounded-xl border transition-all ${
                        isPresent
                          ? "bg-white border-emerald-200/80 shadow-xs"
                          : "bg-white/60 border-slate-200/80 opacity-80"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <div
                            className={`w-9 h-9 rounded-xl font-bold text-xs flex items-center justify-center shrink-0 ${
                              isPresent
                                ? "bg-emerald-100 text-emerald-800"
                                : "bg-slate-100 text-slate-600"
                            }`}
                          >
                            {emp.name
                              .split(" ")
                              .map((n) => n[0])
                              .slice(0, 2)
                              .join("")
                              .toUpperCase()}
                          </div>
                          <div>
                            <h4 className="font-bold text-slate-900 text-xs">
                              {emp.name}
                            </h4>
                            <p className="text-[11px] text-slate-500">
                              {emp.designation}
                            </p>
                          </div>
                        </div>
                        <div>
                          {renderStatusBadge(
                            today.status,
                            today.isLate,
                            isDirector(emp),
                          )}
                        </div>
                      </div>

                      <div className="mt-3 pt-3 border-t border-slate-100 grid grid-cols-2 gap-2 text-xs">
                        <div>
                          <span className="text-[10px] text-slate-400 block font-medium">
                            Shift Timings
                          </span>
                          <span className="font-mono font-semibold text-slate-800">
                            {format12Hour(emp.shiftStart)} -{" "}
                            {format12Hour(emp.shiftEnd)}
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] text-slate-400 block font-medium">
                            Check-In
                          </span>
                          <span className="font-mono font-bold text-teal-700">
                            {format12Hour(today.checkIn)}
                          </span>
                        </div>
                      </div>

                      <div className="mt-2 text-[11px] text-slate-500 flex items-center justify-between">
                        <span>
                          Work logged:{" "}
                          <strong className="text-slate-800">
                            {today.hoursWorked}
                          </strong>
                        </span>
                        {today.deviceUsed && (
                          <span className="text-slate-400 truncate max-w-[120px]">
                            {today.deviceUsed}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 6. TAB 3: LEAVES & HALF-DAYS AUDIT LOG */}
          {activeTab === "leaves" && (
            <div>
              <div className="p-3.5 sm:p-4 bg-slate-50/70 border-b border-slate-200/70 flex items-center justify-between gap-3">
                <div className="text-xs font-semibold text-slate-700">
                  Total Approved Leaves & Half-Days ({leaves.length})
                </div>
                <button
                  type="button"
                  onClick={() => openCreateLeaveModal("")}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg bg-[#0D9488] text-white hover:bg-teal-700 transition-all cursor-pointer shadow-2xs"
                >
                  <PlusCircle className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">
                    Record New Leave / Half-Day
                  </span>
                  <span className="sm:hidden">+ Log Leave</span>
                </button>
              </div>

              {leaves.length === 0 ? (
                <div className="p-12 text-center text-slate-400">
                  <CalendarDays className="w-8 h-8 mx-auto mb-2 text-slate-300" />
                  <p className="text-sm font-semibold text-slate-600">
                    No leaves or half-days recorded yet
                  </p>
                  <p className="text-xs text-slate-400 mt-1">
                    Use the button above to log staff leaves.
                  </p>
                </div>
              ) : (
                <>
                  {/* DESKTOP TABLE VIEW (hidden md:block) */}
                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200/80 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                          <th className="py-3 px-4">Employee</th>
                          <th className="py-3 px-3">Leave Type</th>
                          <th className="py-3 px-3">Date(s)</th>
                          <th className="py-3 px-3 text-center">Duration</th>
                          <th className="py-3 px-3">Reason / Notes</th>
                          <th className="py-3 px-3">Status</th>
                          <th className="py-3 px-4 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {leaves.map((item) => (
                          <tr
                            key={item.id}
                            className="hover:bg-slate-50/80 transition-colors"
                          >
                            <td className="py-3 px-4">
                              <div className="font-bold text-slate-900">
                                {item.employee_name}
                              </div>
                              <div className="text-[10px] text-slate-400">
                                {item.employee_code} • {item.department}
                              </div>
                            </td>
                            <td className="py-3 px-3">
                              {item.is_half_day ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-purple-50 text-purple-700 border border-purple-200">
                                  <Coffee className="w-3 h-3 text-purple-600" />
                                  Half-Day (
                                  {item.half_day_session === "SECOND_HALF"
                                    ? "2nd Half"
                                    : "1st Half"}
                                  )
                                </span>
                              ) : item.leave_type === "CASUAL" ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                  Casual Leave (CL) - Paid
                                </span>
                              ) : item.leave_type === "SICK" ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200">
                                  Sick Leave (SL) - Paid
                                </span>
                              ) : item.leave_type === "PAID" ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                                  Paid Leave (PL) - Paid
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-200">
                                  Unpaid Leave (LOP)
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-3 font-mono text-slate-700">
                              {item.start_date === item.end_date ? (
                                <span>{item.start_date}</span>
                              ) : (
                                <span>
                                  {item.start_date} to {item.end_date}
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-3 text-center font-bold text-slate-800">
                              {item.days_count} Day
                              {item.days_count === 1 ? "" : "s"}
                            </td>
                            <td className="py-3 px-3 text-slate-600 max-w-[200px] truncate">
                              {item.reason || "—"}
                            </td>
                            <td className="py-3 px-3">
                              {item.status === "PENDING" ? (
                                <div className="flex items-center gap-1.5">
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                                    ⏳ Pending
                                  </span>
                                  {item.approval_token && (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleApprovalAction(
                                            item.approval_token!,
                                            "approve",
                                          )
                                        }
                                        className="px-2 py-0.5 text-[10px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded cursor-pointer"
                                      >
                                        Approve
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleApprovalAction(
                                            item.approval_token!,
                                            "reject",
                                          )
                                        }
                                        className="px-2 py-0.5 text-[10px] font-bold bg-rose-600 hover:bg-rose-700 text-white rounded cursor-pointer"
                                      >
                                        Reject
                                      </button>
                                    </>
                                  )}
                                </div>
                              ) : item.status === "REJECTED" ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-rose-50 text-rose-800 border border-rose-200">
                                  ❌ Rejected
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                                  <Check className="w-3 h-3 text-emerald-600" />
                                  Approved
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => openEditLeaveModal(item)}
                                  title="Edit Leave / Half-Day"
                                  className="p-1.5 text-slate-500 hover:text-teal-700 hover:bg-teal-50 rounded-lg transition-colors cursor-pointer"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleDeleteLeave(
                                      item.id,
                                      item.employee_name,
                                    )
                                  }
                                  title="Revoke / Delete Leave"
                                  className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* MOBILE LEAVES CARD VIEW (md:hidden) */}
                  <div className="md:hidden p-3 space-y-3">
                    {leaves.map((item) => (
                      <div
                        key={item.id}
                        className="bg-white rounded-xl border border-slate-200/90 p-3.5 shadow-2xs space-y-2.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <h4 className="font-bold text-slate-900 text-xs">
                              {item.employee_name}
                            </h4>
                            <p className="text-[10px] text-slate-400">
                              {item.employee_code} • {item.department}
                            </p>
                          </div>
                          <div>
                            {item.is_half_day ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-purple-50 text-purple-700 border border-purple-200">
                                Half-Day
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                {item.leave_type} Leave
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center justify-between text-xs text-slate-700 pt-1 border-t border-slate-100">
                          <span className="font-mono text-[11px]">
                            {item.start_date === item.end_date
                              ? item.start_date
                              : `${item.start_date} to ${item.end_date}`}
                          </span>
                          <span className="font-bold text-slate-900">
                            {item.days_count} Day
                            {item.days_count === 1 ? "" : "s"}
                          </span>
                        </div>

                        {item.reason && (
                          <p className="text-[11px] text-slate-600 italic bg-slate-50 p-2 rounded-lg">
                            "{item.reason}"
                          </p>
                        )}

                        <div className="flex items-center justify-between pt-1 border-t border-slate-100 text-[11px]">
                          {item.status === "PENDING" ? (
                            <div className="flex items-center gap-1.5">
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-800 bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
                                ⏳ Pending
                              </span>
                              {item.approval_token && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleApprovalAction(
                                        item.approval_token!,
                                        "approve",
                                      )
                                    }
                                    className="px-2 py-0.5 text-[10px] font-bold bg-emerald-600 text-white rounded cursor-pointer"
                                  >
                                    Approve
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleApprovalAction(
                                        item.approval_token!,
                                        "reject",
                                      )
                                    }
                                    className="px-2 py-0.5 text-[10px] font-bold bg-rose-600 text-white rounded cursor-pointer"
                                  >
                                    Reject
                                  </button>
                                </>
                              )}
                            </div>
                          ) : item.status === "REJECTED" ? (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-rose-700 bg-rose-50 px-2 py-0.5 rounded border border-rose-200">
                              ❌ Rejected
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                              <Check className="w-3 h-3 text-emerald-600" />
                              Approved
                            </span>
                          )}
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => openEditLeaveModal(item)}
                              className="inline-flex items-center gap-1 font-bold text-teal-700 hover:text-teal-800 px-2 py-1 cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" />
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                handleDeleteLeave(item.id, item.employee_name)
                              }
                              className="font-bold text-rose-600 hover:text-rose-700 px-2 py-1 cursor-pointer"
                            >
                              Revoke
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}

          {/* 6.5 TAB 4: MY PERSONAL ATTENDANCE CALENDAR (DIRECTOR PERSONAL VIEW) */}
          {activeTab === "corrections" && (
            <CorrectionsPanel onChanged={() => loadDashboardData(false)} />
          )}

          {activeTab === "reports" && <SalaryAuditReport />}

          {activeTab === "holidays" && <HolidaysPanel />}

          {activeTab === "personal" && (
            <div className="p-3 sm:p-6 bg-slate-950/5">
              <MonthlyAttendanceCalendar
                employeeId={authenticatedEmployee.id}
                employeeName={authenticatedEmployee.name}
                isDirectorView={true}
                onRefreshParent={() => loadDashboardData(false)}
              />
            </div>
          )}
        </div>
      </main>

      {/* 7. MODAL: RECORD LEAVE / HALF-DAY */}
      {isLeaveModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-xl border border-slate-200/80 animate-in fade-in zoom-in-95 duration-150">
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-teal-100 text-teal-800 flex items-center justify-center">
                  <CalendarDays className="w-4 h-4 text-teal-700" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    {editingLeaveId
                      ? "Edit Leave or Half-Day"
                      : "Record Leave or Half-Day"}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {editingLeaveId
                      ? "Update leave dates, category, status or remarks"
                      : "Grant paid leave or record half-day schedule"}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsLeaveModalOpen(false);
                  setEditingLeaveId(null);
                }}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Form */}
            <form
              onSubmit={handleRecordLeaveSubmit}
              className="mt-4 space-y-4 text-xs"
            >
              {/* Employee Selection */}
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Select Employee <span className="text-rose-500">*</span>
                </label>
                <select
                  required
                  disabled={Boolean(editingLeaveId)}
                  value={leaveForm.employeeId}
                  onChange={(e) =>
                    setLeaveForm({ ...leaveForm, employeeId: e.target.value })
                  }
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500 disabled:bg-slate-100 disabled:text-slate-500"
                >
                  <option value="">-- Choose an employee --</option>
                  {roster.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.name} ({emp.employeeCode}) - {emp.department} [
                      {emp.policyTierCode}]
                    </option>
                  ))}
                </select>
              </div>

              {/* Leave Type / Category & (when editing) Status */}
              <div
                className={
                  editingLeaveId ? "grid grid-cols-1 sm:grid-cols-2 gap-3" : ""
                }
              >
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Category / Schedule <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={leaveForm.leaveCategory}
                    onChange={(e) =>
                      setLeaveForm({
                        ...leaveForm,
                        leaveCategory: e.target.value as any,
                      })
                    }
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500"
                  >
                    <option value="CASUAL">
                      Casual Leave (CL) — 100% Paid
                    </option>
                    <option value="SICK">Sick Leave (SL) — 100% Paid</option>
                    <option value="PAID">
                      Paid Annual Leave (PL) — 100% Paid
                    </option>
                    <option value="HALF_DAY_1">
                      Half-Day (1st Half Session)
                    </option>
                    <option value="HALF_DAY_2">
                      Half-Day (2nd Half Session)
                    </option>
                    <option value="UNPAID">
                      Unpaid Leave (Loss of Pay / LOP)
                    </option>
                  </select>
                </div>

                {editingLeaveId && (
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Approval Status <span className="text-rose-500">*</span>
                    </label>
                    <select
                      value={leaveForm.status}
                      onChange={(e) =>
                        setLeaveForm({
                          ...leaveForm,
                          status: e.target.value as any,
                        })
                      }
                      className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500"
                    >
                      <option value="APPROVED">Approved</option>
                      <option value="PENDING">Pending</option>
                      <option value="REJECTED">Rejected</option>
                    </select>
                  </div>
                )}
              </div>

              {/* Dates */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Start Date <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="date"
                    required
                    value={leaveForm.startDate}
                    onChange={(e) =>
                      setLeaveForm({
                        ...leaveForm,
                        startDate: e.target.value,
                        endDate: e.target.value,
                      })
                    }
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    End Date
                  </label>
                  <input
                    type="date"
                    disabled={leaveForm.leaveCategory.startsWith("HALF_DAY")}
                    value={leaveForm.endDate}
                    onChange={(e) =>
                      setLeaveForm({ ...leaveForm, endDate: e.target.value })
                    }
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500 disabled:bg-slate-100 disabled:text-slate-400"
                  />
                </div>
              </div>

              {/* Reason / Remarks */}
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Reason or Administrative Note
                </label>
                <textarea
                  rows={2}
                  placeholder="e.g. Approved medical appointment, family emergency, or agreed half-day."
                  value={leaveForm.reason}
                  onChange={(e) =>
                    setLeaveForm({ ...leaveForm, reason: e.target.value })
                  }
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500"
                ></textarea>
              </div>

              {/* Clarification Box */}
              <div className="p-3 rounded-xl bg-teal-50 border border-teal-200/60 text-[11px] text-teal-800 flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-teal-600 shrink-0 mt-0.5" />
                <div>
                  <strong>Leave Policy Notice:</strong> Casual, Sick, and Paid
                  leaves do not deduct salary. Once approved, the employee's
                  monthly quota balance will be automatically adjusted.
                </div>
              </div>

              {/* Action Buttons */}
              <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setIsLeaveModalOpen(false);
                    setEditingLeaveId(null);
                  }}
                  className="px-4 py-2 text-xs font-semibold rounded-xl bg-slate-100 text-slate-700 hover:bg-slate-200 transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={leaveSubmitting}
                  className="px-5 py-2 text-xs font-bold rounded-xl bg-[#0D9488] text-white hover:bg-teal-700 shadow-sm transition-all cursor-pointer disabled:opacity-50"
                >
                  {leaveSubmitting
                    ? "Saving..."
                    : editingLeaveId
                      ? "Save Leave Changes"
                      : "Grant & Record Leave"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 8. MODAL: EMPLOYEE COMPLETE DETAILS DRAWER */}
      {selectedEmployee && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs">
          <div
            className={`bg-white rounded-2xl ${modalTab === "calendar" ? "max-w-4xl" : "max-w-xl"} w-full p-6 shadow-xl border border-slate-200/80 animate-in fade-in zoom-in-95 duration-150 max-h-[90vh] overflow-y-auto transition-all`}
          >
            {/* Header */}
            <div className="flex items-start justify-between pb-3 border-b border-slate-200">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-2xl bg-teal-100 text-teal-800 font-bold text-base flex items-center justify-center">
                  {selectedEmployee.name
                    .split(" ")
                    .map((n) => n[0])
                    .slice(0, 2)
                    .join("")
                    .toUpperCase()}
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-bold text-slate-900">
                      {selectedEmployee.name}
                    </h3>
                    {renderTierBadge(selectedEmployee.policyTierCode)}
                  </div>
                  <p className="text-xs text-slate-500">
                    {selectedEmployee.designation} •{" "}
                    {selectedEmployee.department} (
                    {selectedEmployee.employeeCode})
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedEmployee(null)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Subtabs */}
            <div className="flex items-center gap-2 mt-4 pb-2 border-b border-slate-200">
              <button
                type="button"
                onClick={() => setModalTab("snapshot")}
                className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-colors cursor-pointer ${
                  modalTab === "snapshot"
                    ? "bg-teal-50 text-teal-800 border border-teal-200 shadow-2xs"
                    : "text-slate-500 hover:text-slate-800 hover:bg-slate-50"
                }`}
              >
                📊 Today & Shift Snapshot
              </button>
              <button
                type="button"
                onClick={() => setModalTab("calendar")}
                className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-colors cursor-pointer ${
                  modalTab === "calendar"
                    ? "bg-teal-50 text-teal-800 border border-teal-200 shadow-2xs"
                    : "text-slate-500 hover:text-slate-800 hover:bg-slate-50"
                }`}
              >
                📅 Monthly Attendance Calendar
              </button>
            </div>

            {modalTab === "calendar" ? (
              <div className="mt-4">
                <MonthlyAttendanceCalendar
                  employeeId={selectedEmployee.id}
                  employeeName={selectedEmployee.name}
                  isDirectorView={true}
                  onRefreshParent={() => loadDashboardData(false)}
                />
              </div>
            ) : (
              /* Profile Grid */
              <div className="mt-5 space-y-4 text-xs">
                {/* Shift & Policy */}
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                  <h4 className="font-bold text-slate-800 text-xs flex items-center gap-1.5">
                    <Clock className="w-4 h-4 text-teal-600" />
                    <span>Workplace Policy & Shift Timings</span>
                  </h4>
                  <div className="grid grid-cols-2 gap-3 pt-1">
                    <div>
                      <span className="text-slate-400 text-[10px] block">
                        Configured Shift
                      </span>
                      <span className="font-mono font-bold text-slate-800">
                        {isDirector(selectedEmployee)
                          ? "Flexible Leadership Hours (No Late Policy)"
                          : `${format12Hour(selectedEmployee.shiftStart)} - ${format12Hour(selectedEmployee.shiftEnd)}`}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 text-[10px] block">
                        Assigned Tier
                      </span>
                      <span className="font-semibold text-slate-800">
                        {selectedEmployee.tierName}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 text-[10px] block">
                        Monthly WFH Allowed
                      </span>
                      <span className="font-semibold text-slate-800">
                        {selectedEmployee.monthlyMetrics.maxWfhAllowed} days /
                        month
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 text-[10px] block">
                        Contact
                      </span>
                      <span className="font-semibold text-slate-800 block truncate">
                        {selectedEmployee.email}
                      </span>
                      {selectedEmployee.phone ? (
                        <span className="font-mono text-[11px] text-teal-700 block">
                          {selectedEmployee.phone}
                        </span>
                      ) : (
                        <span className="text-[10px] text-slate-400 italic block">
                          No phone added
                        </span>
                      )}
                    </div>
                    <div className="col-span-2 pt-1.5 border-t border-slate-200/60">
                      <span className="text-slate-400 text-[10px] block mb-1">
                        Company Break Windows & Policy
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 bg-amber-50 px-2 py-0.5 rounded-md border border-amber-200">
                          <Utensils size={13} /> Lunch:{" "}
                          {format12Hour(
                            selectedEmployee.todayAttendance.breakPolicy
                              ?.lunchBreakStart || "13:30",
                          )}{" "}
                          –{" "}
                          {format12Hour(
                            selectedEmployee.todayAttendance.breakPolicy
                              ?.lunchBreakEnd || "14:15",
                          )}
                        </span>
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-orange-800 bg-orange-50 px-2 py-0.5 rounded-md border border-orange-200">
                          ☕ Tea:{" "}
                          {format12Hour(
                            selectedEmployee.todayAttendance.breakPolicy
                              ?.teaBreakStart || "16:30",
                          )}{" "}
                          –{" "}
                          {format12Hour(
                            selectedEmployee.todayAttendance.breakPolicy
                              ?.teaBreakEnd || "16:45",
                          )}
                        </span>
                        <span className="text-[10px] text-slate-500 font-medium">
                          (
                          {selectedEmployee.todayAttendance.breakPolicy
                            ?.maxBreaksPerDay ?? 2}{" "}
                          breaks /{" "}
                          {selectedEmployee.todayAttendance.breakPolicy
                            ?.maxBreakMinutesTotal ?? 60}
                          m)
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Today's Punch Information */}
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                  <div className="flex items-center justify-between">
                    <h4 className="font-bold text-slate-800 text-xs flex items-center gap-1.5">
                      <Calendar className="w-4 h-4 text-teal-600" />
                      <span>
                        Attendance Snapshot •{" "}
                        {isToday ? "Today" : formatDateOption(selectedDate)}
                      </span>
                    </h4>
                    <div className="flex items-center gap-2">
                      {renderStatusBadge(
                        selectedEmployee.todayAttendance.status,
                        selectedEmployee.todayAttendance.isLate,
                        isDirector(selectedEmployee),
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setEditingTimeline({
                            employeeId: selectedEmployee.id,
                            employeeName: selectedEmployee.name,
                            date: selectedDate,
                          })
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-[11px] font-bold text-slate-700 cursor-pointer"
                      >
                        <Pencil className="w-3 h-3 text-teal-600" />
                        <span>Edit</span>
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-4 gap-2 pt-1">
                    <div>
                      <span className="text-slate-400 text-[10px] block">
                        First Check-In
                      </span>
                      <span className="font-mono font-bold text-teal-700">
                        {format12Hour(selectedEmployee.todayAttendance.checkIn)}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 text-[10px] block">
                        Last Check-Out
                      </span>
                      <span className="font-mono font-bold text-slate-700">
                        {format12Hour(
                          selectedEmployee.todayAttendance.checkOut,
                        )}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 text-[10px] block">
                        Hours Logged
                      </span>
                      <span className="font-bold text-slate-900">
                        {selectedEmployee.todayAttendance.hoursWorked}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 text-[10px] block">
                        Break Time
                      </span>
                      <span className="font-mono font-bold text-amber-700">
                        {selectedEmployee.todayAttendance.totalBreakMinutes ||
                          0}
                        m
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200/60">
                    <div className="bg-white p-2 rounded-lg border border-slate-200/70">
                      <span className="text-slate-400 text-[10px] block font-medium">
                        🏢 In-Office Working Time
                      </span>
                      <span className="font-mono font-bold text-teal-800 text-xs">
                        {selectedEmployee.todayAttendance.inOfficeHours ||
                          "0h 00m"}
                      </span>
                    </div>
                    <div className="bg-white p-2 rounded-lg border border-slate-200/70">
                      <span className="text-indigo-600 text-[10px] block font-semibold">
                        🎬 Out-of-Office (Shoot / Field)
                      </span>
                      <span className="font-mono font-bold text-indigo-700 text-xs">
                        {selectedEmployee.todayAttendance.outOfOfficeHours ||
                          "0h 00m"}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Leave Ledger & Balances Breakdown */}
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                  <h4 className="font-bold text-slate-800 text-xs flex items-center gap-1.5">
                    <CalendarDays className="w-4 h-4 text-teal-600" />
                    <span>Leave Ledger & Quotas (100% Paid Entitlements)</span>
                  </h4>

                  <div className="grid grid-cols-3 gap-3">
                    <div className="bg-white p-3 rounded-lg border border-slate-200">
                      <span className="text-[10px] font-bold text-emerald-700 uppercase block">
                        Casual (CL)
                      </span>
                      <div className="text-lg font-black text-slate-800 mt-1">
                        {selectedEmployee.monthlyMetrics.leaveBalance.casual}{" "}
                        <span className="text-xs font-normal text-slate-400">
                          / {selectedEmployee.monthlyMetrics.leaveQuotas.casual}{" "}
                          Left
                        </span>
                      </div>
                      <span className="text-[10px] text-slate-500 block mt-0.5">
                        Used:{" "}
                        {selectedEmployee.monthlyMetrics.leavesTaken.casual}d
                      </span>
                    </div>

                    <div className="bg-white p-3 rounded-lg border border-slate-200">
                      <span className="text-[10px] font-bold text-indigo-700 uppercase block">
                        Sick (SL)
                      </span>
                      <div className="text-lg font-black text-slate-800 mt-1">
                        {selectedEmployee.monthlyMetrics.leaveBalance.sick}{" "}
                        <span className="text-xs font-normal text-slate-400">
                          / {selectedEmployee.monthlyMetrics.leaveQuotas.sick}{" "}
                          Left
                        </span>
                      </div>
                      <span className="text-[10px] text-slate-500 block mt-0.5">
                        Used: {selectedEmployee.monthlyMetrics.leavesTaken.sick}
                        d
                      </span>
                    </div>

                    <div className="bg-white p-3 rounded-lg border border-slate-200">
                      <span className="text-[10px] font-bold text-blue-700 uppercase block">
                        Paid (PL)
                      </span>
                      <div className="text-lg font-black text-slate-800 mt-1">
                        {selectedEmployee.monthlyMetrics.leaveBalance.paid}{" "}
                        <span className="text-xs font-normal text-slate-400">
                          / {selectedEmployee.monthlyMetrics.leaveQuotas.paid}{" "}
                          Left
                        </span>
                      </div>
                      <span className="text-[10px] text-slate-500 block mt-0.5">
                        Used: {selectedEmployee.monthlyMetrics.leavesTaken.paid}
                        d
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-xs pt-1">
                    <span className="text-slate-600">
                      Half-days this month:{" "}
                      <strong>
                        {selectedEmployee.monthlyMetrics.halfDaysCount}
                      </strong>
                    </span>
                    {selectedEmployee.monthlyMetrics.leavesTaken.unpaid > 0 && (
                      <span className="text-rose-600 font-bold">
                        Loss of Pay (LOP):{" "}
                        {selectedEmployee.monthlyMetrics.leavesTaken.unpaid}{" "}
                        days
                      </span>
                    )}
                  </div>
                </div>

                {/* Device Security */}
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between">
                  <div>
                    <h4 className="font-bold text-slate-800 text-xs flex items-center gap-1.5">
                      <Smartphone className="w-4 h-4 text-teal-600" />
                      <span>Registered Device</span>
                    </h4>
                    <p className="text-xs text-slate-600 mt-0.5">
                      {selectedEmployee.registeredDeviceName ||
                        "No permanent device bound yet."}
                    </p>
                  </div>
                  {selectedEmployee.registeredDeviceName && (
                    <button
                      type="button"
                      onClick={() =>
                        handleResetDevice(
                          selectedEmployee.id,
                          selectedEmployee.name,
                        )
                      }
                      className="px-3 py-1.5 text-xs font-bold rounded-lg bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 transition-colors cursor-pointer"
                    >
                      Reset Device
                    </button>
                  )}
                </div>

                {/* Account access: password-reset link + email delivery history */}
                <AccountAccessCard
                  key={selectedEmployee.id}
                  employeeId={selectedEmployee.id}
                  employeeName={selectedEmployee.name}
                  email={(selectedEmployee as any).email}
                />

                {/* Offboarding / Danger Zone (Fired or Resigned) */}
                {/* <div className="p-4 rounded-xl bg-rose-50/60 border border-rose-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h4 className="font-bold text-rose-900 text-xs flex items-center gap-1.5">
                      <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                      <span>Employee Offboarding & Removal</span>
                    </h4>
                    <p className="text-[11px] text-rose-700 mt-0.5">
                      Permanently remove this employee account if they have
                      resigned, left, or had their employment terminated.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handlePromptDeleteEmployee(selectedEmployee)}
                    className="px-3 py-1.5 text-xs font-bold rounded-lg bg-rose-600 hover:bg-rose-700 text-white shadow-xs transition-colors cursor-pointer self-start sm:self-auto shrink-0 flex items-center gap-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete / Offboard</span>
                  </button>
                </div> */}

                {!isProtectedEmployee(selectedEmployee) && (
                  <div className="p-4 rounded-xl bg-rose-50/60 border border-rose-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h4 className="font-bold text-rose-900 text-xs flex items-center gap-1.5">
                        <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                        <span>Employee Offboarding & Removal</span>
                      </h4>
                      <p className="text-[11px] text-rose-700 mt-0.5">
                        Permanently remove this employee account if they have
                        resigned, left, or had their employment terminated.
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        handlePromptDeleteEmployee(selectedEmployee)
                      }
                      className="px-3 py-1.5 text-xs font-bold rounded-lg bg-rose-600 hover:bg-rose-700 text-white shadow-xs transition-colors cursor-pointer self-start sm:self-auto shrink-0 flex items-center gap-1.5"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete / Offboard</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Modal Footer */}
            <div className="mt-6 pt-3 flex items-center justify-between border-t border-slate-200">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setLeaveForm((prev) => ({
                      ...prev,
                      employeeId: selectedEmployee.id,
                    }));
                    setSelectedEmployee(null);
                    setIsLeaveModalOpen(true);
                  }}
                  className="px-4 py-2 text-xs font-bold rounded-xl bg-[#0D9488] text-white hover:bg-teal-700 transition-colors cursor-pointer shadow-sm"
                >
                  + Record Leave / Half-Day
                </button>
                <button
                  type="button"
                  onClick={() => handlePromptDeleteEmployee(selectedEmployee)}
                  className="px-3 py-2 text-xs font-bold rounded-xl bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200 transition-colors cursor-pointer flex items-center gap-1.5"
                  title="Delete employee account (resigned or terminated)"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete</span>
                </button>
              </div>
              <button
                type="button"
                onClick={() => setSelectedEmployee(null)}
                className="px-4 py-2 text-xs font-semibold rounded-xl bg-slate-100 text-slate-700 hover:bg-slate-200 transition-colors cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 9. MODAL: DELETE & OFFBOARD EMPLOYEE (FIRED OR RESIGNED) */}
      {employeeToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 animate-in fade-in zoom-in-95 duration-150">
            {/* Modal Header */}
            <div className="flex items-start justify-between pb-4 border-b border-slate-200">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-rose-100 text-rose-600 flex items-center justify-center">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Delete & Offboard Employee
                  </h3>
                  <p className="text-xs text-slate-500">
                    Remove employee from organization roster & revoke access
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEmployeeToDelete(null)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Target Employee Info Card */}
            <div className="mt-4 p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-teal-100 text-teal-800 font-bold text-sm flex items-center justify-center shrink-0">
                {employeeToDelete.name
                  .split(" ")
                  .map((n) => n[0])
                  .slice(0, 2)
                  .join("")
                  .toUpperCase()}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-slate-900 text-sm">
                    {employeeToDelete.name}
                  </span>
                  <span className="text-[10px] font-mono text-slate-500 bg-slate-200/70 px-1.5 py-0.5 rounded">
                    {employeeToDelete.employeeCode}
                  </span>
                </div>
                <p className="text-xs text-slate-500 truncate">
                  {employeeToDelete.designation} • {employeeToDelete.department}
                </p>
                <p className="text-[11px] font-mono text-slate-400 truncate">
                  {employeeToDelete.email}
                </p>
              </div>
            </div>

            {/* Warning Callout */}
            <div className="mt-3.5 p-3 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-2.5 text-xs text-amber-900">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <span className="font-bold">Permanent Offboarding Action:</span>
                <p className="text-[11px] text-amber-800 mt-0.5">
                  This will immediately revoke login credentials, disconnect
                  registered mobile devices, and remove this employee from daily
                  rosters and reports.
                </p>
              </div>
            </div>

            {/* Offboarding Form */}
            <div className="mt-4 space-y-3.5">
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1.5">
                  Reason for Removal / Departure
                </label>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  {[
                    {
                      key: "RESIGNED",
                      label: "🚪 Resigned / Left",
                      desc: "Voluntary resignation",
                    },
                    {
                      key: "FIRED",
                      label: "⛔ Terminated / Fired",
                      desc: "Discharged by leadership",
                    },
                    {
                      key: "ACCIDENTAL",
                      label: "🗑️ Duplicate Entry",
                      desc: "Created by mistake",
                    },
                    {
                      key: "OTHER",
                      label: "📝 Other Reason",
                      desc: "Contract ended / Other",
                    },
                  ].map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => setDeleteReason(opt.key as any)}
                      className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                        deleteReason === opt.key
                          ? "bg-rose-50 border-rose-400 text-rose-900 ring-1 ring-rose-400"
                          : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      <div className="font-bold text-xs">{opt.label}</div>
                      <div className="text-[10px] text-slate-400 mt-0.5">
                        {opt.desc}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Notes / Clearance Remarks{" "}
                  <span className="font-normal text-slate-400">(Optional)</span>
                </label>
                <textarea
                  value={deleteNotes}
                  onChange={(e) => setDeleteNotes(e.target.value)}
                  placeholder="e.g. Completed notice period, assets handed over, clearance signed..."
                  rows={2}
                  className="w-full text-xs p-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-rose-500 focus:ring-1 focus:ring-rose-500 resize-none text-slate-800"
                />
              </div>
            </div>

            {/* Modal Actions */}
            <div className="mt-6 pt-4 border-t border-slate-200 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setEmployeeToDelete(null)}
                disabled={isDeletingEmployee}
                className="px-4 py-2 text-xs font-semibold rounded-xl bg-slate-100 text-slate-700 hover:bg-slate-200 transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteEmployee}
                disabled={isDeletingEmployee}
                className="px-4 py-2 text-xs font-bold rounded-xl bg-rose-600 hover:bg-rose-700 text-white shadow-sm transition-colors cursor-pointer flex items-center gap-1.5 disabled:opacity-60"
              >
                {isDeletingEmployee ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Deleting...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Confirm & Delete Employee</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {editingTimeline && (
        <TimelineEditorModal
          employeeId={editingTimeline.employeeId}
          employeeName={editingTimeline.employeeName}
          date={editingTimeline.date}
          onClose={() => setEditingTimeline(null)}
          onSaved={() => void loadDashboardData(false)}
        />
      )}

      {/* FOOTER */}
      <footer className="bg-white border-t border-slate-200 py-3 text-center text-xs text-slate-400 hidden sm:block">
        THRM Enterprise HRMS • Anti-Proxy & Policy Attendance Engine
      </footer>

      {/* MOBILE BOTTOM NAVIGATION BAR (Consistent across Dashboard, Punch Clock & Config) */}
      <MobileBottomNav
        currentView={currentView}
        onNavigate={onNavigate}
        showConfig={true}
        pendingApprovalsCount={pendingApprovals.totalPending}
      />
    </div>
  );
};
