import React, { useState, useEffect } from "react";
import {
  MapPin,
  Clock,
  Hourglass,
  Laptop,
  Save,
  AlertCircle,
  Crosshair,
  LogOut,
  ShieldCheck,
  CheckCircle2,
  GraduationCap,
  Crown,
  Users,
  Shield,
  Sparkles,
  UserPlus,
  X,
  Copy,
  RotateCcw,
  Smartphone,
  Phone,
  Mail,
  User,
  Lock,
  Coffee,
  Trash2,
  AlertTriangle,
  Utensils,
} from "lucide-react";
import {
  companyService,
  type CompanyConfig,
  type PolicyTier,
  type CompanyEmployee,
} from "../../services/companyService";
import { getCurrentGpsPosition } from "../../services/geoService";
import type { AuthenticatedEmployee } from "../../services/authService";
import { format12Hour } from "../../utils/timeUtils";
import {
  DesktopNavTabs,
  MobileBottomNav,
} from "../../components/navigation/NavigationTabs";

interface CompanyConfigPageProps {
  authenticatedEmployee: AuthenticatedEmployee;
  onLogout: () => void;
  currentView: "punch" | "dashboard" | "config";
  onNavigate: (view: "punch" | "dashboard" | "config") => void;
}

// phone number validation
const validatePhone = (phone: string): string => {
  if (!phone.trim()) return ""; // Optional field

  const cleanedPhone = phone.replace(/[\s-]/g, "");

  const phoneRegex = /^(\+91)?[6-9]\d{9}$/;

  return phoneRegex.test(cleanedPhone)
    ? ""
    : "Enter a valid 10-digit mobile number.";
};

const DEFAULT_COMPANY_CONFIG: CompanyConfig = {
  companyId: "default",
  officeName: "",
  officeAddress: "",
  latitude: 0,
  longitude: 0,
  geofenceRadiusMeters: 50,
  maxDevicesPerEmployee: 1,
  allowDeviceResetByEmployee: false,
  shiftStartTime: "09:30",
  shiftEndTime: "18:30",
  gracePeriodMinutes: 15,
  maxBreaksPerDay: 2,
  maxBreakMinutesTotal: 60,
  lunchBreakStart: "13:30",
  lunchBreakEnd: "14:15",
  teaBreakStart: "16:30",
  teaBreakEnd: "16:45",
  minHalfDayHours: 4.0,
  minFullDayHours: 8.0,
  allowWfh: true,
  maxWfhDaysMonthly: 4,
  requireWfhApproval: true,
  casualLeaveQuota: 8,
  sickLeaveQuota: 6,
  paidLeaveQuota: 12,
};

export const CompanyConfigPage: React.FC<CompanyConfigPageProps> = ({
  authenticatedEmployee,
  onLogout,
  currentView,
  onNavigate,
}) => {
  // Global Office & Geofence
  const [config, setConfig] = useState<CompanyConfig>(DEFAULT_COMPANY_CONFIG);

  // Multi-Tier Workplace Policies
  const [policyTiers, setPolicyTiers] = useState<PolicyTier[]>([]);
  const [activeTierCode, setActiveTierCode] = useState<
    "FULL_TIME" | "INTERN" | "DIRECTOR" | "EMPLOYEES"
  >("FULL_TIME");
  const [activeTierData, setActiveTierData] = useState<PolicyTier | null>(null);

  // Employee Rostering
  const [employees, setEmployees] = useState<CompanyEmployee[]>([]);
  const [editingEmployeeId, setEditingEmployeeId] = useState<string | null>(
    null,
  );
  const [empPolicyDraft, setEmpPolicyDraft] = useState<{
    policyTierCode: string;
    shiftStart: string;
    shiftEnd: string;
  }>({
    policyTierCode: "FULL_TIME",
    shiftStart: "09:30",
    shiftEnd: "18:30",
  });

  // Employee Onboarding Modal State
  const [isOnboardModalOpen, setIsOnboardModalOpen] = useState(false);
  const [isOnboarding, setIsOnboarding] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);
  const [newlyOnboarded, setNewlyOnboarded] = useState<{
    name: string;
    email: string;
    phone?: string | null;
    employeeCode: string;
    designation: string;
    policyTierCode: string;
    shiftStart?: string;
    shiftEnd?: string;
    initialPassword: string;
    emailSent?: boolean;
    changePasswordUrl?: string;
  } | null>(null);

  // Delete / Offboarding Modal State (Fired or Resigned Employees)
  const [employeeToDelete, setEmployeeToDelete] =
    useState<CompanyEmployee | null>(null);
  const [deleteReason, setDeleteReason] = useState<
    "RESIGNED" | "FIRED" | "ACCIDENTAL" | "OTHER"
  >("RESIGNED");
  const [deleteNotes, setDeleteNotes] = useState<string>("");
  const [isDeletingEmployee, setIsDeletingEmployee] = useState<boolean>(false);

  const [onboardForm, setOnboardForm] = useState({
    name: "",
    email: "",
    phone: "",
    department: "Engineering",
    designation: "Software Engineer",
    policyTierCode: "FULL_TIME",
    shiftStart: "09:30",
    shiftEnd: "18:30",
    initialPassword: "Welcome@123",
  });

  const [_isLoading, setIsLoading] = useState<boolean>(true);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [isDetectingGps, setIsDetectingGps] = useState<boolean>(false);
  const [toast, setToast] = useState<{
    message: string;
    type: "success" | "error";
  } | null>(null);

  const showToast = (
    message: string,
    type: "success" | "error" = "success",
  ) => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3000);
  };

  const companyId = authenticatedEmployee.companyId || "default";

  // Load configuration, tiers, and employees on mount
  useEffect(() => {
    const fetchData = async () => {
      setIsLoading(true);
      try {
        const [configRes, tiersRes, empRes] = await Promise.all([
          companyService.getCompanyConfig(companyId),
          companyService.getPolicyTiers(companyId),
          companyService.getCompanyEmployees(companyId),
        ]);

        if (configRes.success && configRes.config) {
          setConfig(configRes.config);
        }

        if (tiersRes.success && tiersRes.tiers && tiersRes.tiers.length > 0) {
          setPolicyTiers(tiersRes.tiers);
          const initial =
            tiersRes.tiers.find((t) => t.tierCode === "FULL_TIME") ||
            tiersRes.tiers[0];
          setActiveTierData(initial);
        }

        if (empRes.success && empRes.employees) {
          setEmployees(empRes.employees);
        }
      } catch {
        showToast("Using local workplace policy settings", "error");
      } finally {
        setIsLoading(false);
      }
    };

    fetchData();
  }, [companyId]);

  // Switch between policy tiers
  const handleSelectTier = (
    tierCode: "FULL_TIME" | "INTERN" | "DIRECTOR" | "EMPLOYEES",
  ) => {
    setActiveTierCode(tierCode);
    if (tierCode !== "EMPLOYEES") {
      const found = policyTiers.find((t) => t.tierCode === tierCode);
      if (found) {
        setActiveTierData({ ...found });
      }
    }
  };

  // Save active policy tier
  const handleSaveActiveTier = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!activeTierData || activeTierCode === "EMPLOYEES") return;

    // Normalize shift times if user typed PM in 12h format (e.g. 07:00 -> 19:00)
    const tierToSave = { ...activeTierData };
    if (tierToSave.shiftEndTime && tierToSave.shiftStartTime) {
      const startH = parseInt(tierToSave.shiftStartTime.split(":")[0], 10);
      const endH = parseInt(tierToSave.shiftEndTime.split(":")[0], 10);
      if (endH < 12 && startH >= 8) {
        tierToSave.shiftEndTime = `${String(endH + 12).padStart(2, "0")}:${tierToSave.shiftEndTime.split(":")[1]}`;
      }
    }

    setIsSaving(true);
    try {
      const res = await companyService.updatePolicyTier(
        companyId,
        activeTierCode,
        tierToSave,
      );
      if (res.success && res.tier) {
        setPolicyTiers((prev) =>
          prev.map((t) =>
            t.tierCode === activeTierCode
              ? res.tier!
              : {
                  ...t,
                  maxBreaksPerDay: tierToSave.maxBreaksPerDay,
                  maxBreakMinutesTotal: tierToSave.maxBreakMinutesTotal,
                  breakType: tierToSave.breakType,
                  lunchBreakStart: tierToSave.lunchBreakStart,
                  lunchBreakEnd: tierToSave.lunchBreakEnd,
                  teaBreakStart: tierToSave.teaBreakStart,
                  teaBreakEnd: tierToSave.teaBreakEnd,
                },
          ),
        );
        setActiveTierData(res.tier);
        companyService
          .updateCompanyConfig(companyId, {
            ...config,
            maxBreaksPerDay: tierToSave.maxBreaksPerDay,
            maxBreakMinutesTotal: tierToSave.maxBreakMinutesTotal,
            breakType: tierToSave.breakType,
            lunchBreakStart: tierToSave.lunchBreakStart,
            lunchBreakEnd: tierToSave.lunchBreakEnd,
            teaBreakStart: tierToSave.teaBreakStart,
            teaBreakEnd: tierToSave.teaBreakEnd,
          })
          .catch(() => {});
        showToast(`Policy for "${res.tier.tierName}" saved successfully!`);
      } else {
        showToast(res.message || "Failed to save policy tier.", "error");
      }
    } catch {
      showToast("Could not save policy tier to backend.", "error");
    } finally {
      setIsSaving(false);
    }
  };

  // Helper to get exact configured timings for any policy tier
  const getTierTiming = (tierCode: string) => {
    const t = policyTiers.find((p) => p.tierCode === tierCode);
    let start =
      t?.shiftStartTime || (tierCode === "INTERN" ? "11:00" : "10:30");
    let end = t?.shiftEndTime || (tierCode === "INTERN" ? "19:30" : "19:00");
    if (
      end &&
      parseInt(end.split(":")[0], 10) < 12 &&
      parseInt(start.split(":")[0], 10) >= 8
    ) {
      const h = parseInt(end.split(":")[0], 10);
      end = `${String(h + 12).padStart(2, "0")}:${end.split(":")[1]}`;
    }
    return { start, end };
  };

  // Open modal pre-populated with exact configured timings of that tier
  const handleOpenOnboardModal = (preselectedTier: string = "FULL_TIME") => {
    setNewlyOnboarded(null);
    const timing = getTierTiming(preselectedTier);

    let defDesig = "Software Engineer";
    if (preselectedTier === "INTERN") defDesig = "Engineering Intern";
    else if (preselectedTier === "DIRECTOR") defDesig = "Director";

    setOnboardForm({
      name: "",
      email: "",
      phone: "",
      department: "Engineering",
      designation: defDesig,
      policyTierCode: preselectedTier,
      shiftStart: timing.start,
      shiftEnd: timing.end,
      initialPassword: "Welcome@123",
    });
    setIsOnboardModalOpen(true);
  };

  // Save Office Location & GPS settings
  const handleSaveLocationConfig = async () => {
    setIsSaving(true);
    try {
      const res = await companyService.updateCompanyConfig(companyId, config);
      if (res.success && res.config) {
        setConfig(res.config);
        showToast("Office Location & Geofence Boundary saved!");
      } else {
        showToast(res.message || "Failed to save location.", "error");
      }
    } catch {
      showToast("Could not save office configuration.", "error");
    } finally {
      setIsSaving(false);
    }
  };

  // Assign policy or custom timings to an employee
  const handleSaveEmployeePolicy = async (empId: string) => {
    setIsSaving(true);
    try {
      const res = await companyService.updateEmployeePolicy(empId, {
        policyTierCode: empPolicyDraft.policyTierCode,
        shiftStart: empPolicyDraft.shiftStart,
        shiftEnd: empPolicyDraft.shiftEnd,
      });

      if (res.success) {
        setEmployees((prev) =>
          prev.map((emp) =>
            emp.id === empId
              ? {
                  ...emp,
                  policyTierCode: empPolicyDraft.policyTierCode,
                  shiftStart: empPolicyDraft.shiftStart,
                  shiftEnd: empPolicyDraft.shiftEnd,
                }
              : emp,
          ),
        );
        setEditingEmployeeId(null);
        showToast("Employee policy updated successfully!");
      } else {
        showToast(res.message || "Failed to update employee.", "error");
      }
    } catch {
      showToast("Could not update employee policy.", "error");
    } finally {
      setIsSaving(false);
    }
  };

  const handleTierChangeInForm = (tier: string) => {
    // 1. Immediately adopt the EXACT configured timings for this particular tier
    const timing = getTierTiming(tier);

    // 2. Adjust designation intelligently based on department and tier
    let defDesig = onboardForm.designation;
    if (tier === "INTERN") {
      if (
        !defDesig ||
        defDesig.includes("Engineer") ||
        defDesig.includes("Specialist") ||
        defDesig.includes("Creator") ||
        defDesig.includes("Director") ||
        defDesig.includes("Manager")
      ) {
        if (onboardForm.department === "Content")
          defDesig = "Content Creator / Intern";
        else if (onboardForm.department === "Social Media")
          defDesig = "Social Media Intern";
        else defDesig = "Engineering Intern";
      }
    } else if (tier === "DIRECTOR") {
      if (
        !defDesig ||
        defDesig.includes("Intern") ||
        defDesig === "Software Engineer"
      )
        defDesig = "Director";
    } else {
      if (!defDesig || defDesig.includes("Intern") || defDesig === "Director") {
        if (onboardForm.department === "Content")
          defDesig = "Content Creator / Writer";
        else if (onboardForm.department === "Social Media")
          defDesig = "Social Media Manager";
        else defDesig = "Software Engineer";
      }
    }

    setOnboardForm((prev) => ({
      ...prev,
      policyTierCode: tier,
      shiftStart: timing.start,
      shiftEnd: timing.end,
      designation: defDesig,
    }));
  };

  const handleOnboardSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onboardForm.name.trim() || !onboardForm.email.trim()) {
      showToast("Name and work email are required.", "error");
      return;
    }

    const phoneError = validatePhone(onboardForm.phone);
    if (phoneError) {
      showToast(phoneError, "error");
      return;
    }

    setIsOnboarding(true);
    try {
      const res = await companyService.createCompanyEmployee(
        companyId,
        onboardForm,
      );
      if (res.success && res.employee) {
        showToast(
          res.message ||
            `Employee "${res.employee.name}" onboarded successfully!`,
        );
        setEmployees((prev) => [...prev, res.employee!]);
        setNewlyOnboarded({
          name: res.employee.name,
          email: res.employee.email,
          phone: res.employee.phone || onboardForm.phone.trim() || null,
          employeeCode: res.employee.employeeCode,
          designation: res.employee.designation,
          policyTierCode: res.employee.policyTierCode,
          shiftStart: res.employee.shiftStart,
          shiftEnd: res.employee.shiftEnd,
          initialPassword: onboardForm.initialPassword || "Welcome@123",
          emailSent: res.emailSent,
          changePasswordUrl: res.changePasswordUrl,
        });
        // reset form for subsequent entries
        setOnboardForm({
          name: "",
          email: "",
          phone: "",
          department: "Engineering",
          designation: "Software Engineer",
          policyTierCode: "FULL_TIME",
          shiftStart: "09:30",
          shiftEnd: "18:30",
          initialPassword: "Welcome@123",
        });
      } else {
        showToast(res.message || "Failed to onboard employee.", "error");
      }
    } catch {
      showToast("Could not onboard employee.", "error");
    } finally {
      setIsOnboarding(false);
    }
  };

  const handleResetDevice = async (
    employeeId: string,
    employeeName: string,
  ) => {
    if (
      !window.confirm(
        `Reset device binding for ${employeeName}? They will be able to bind a new mobile device on their next sign-in.`,
      )
    ) {
      return;
    }
    try {
      const res = await companyService.resetEmployeeDevice(employeeId);
      if (res.success) {
        showToast(`Device binding cleared for ${employeeName}`);
        setEmployees((prev) =>
          prev.map((e) =>
            e.id === employeeId ? { ...e, registeredDeviceName: undefined } : e,
          ),
        );
      } else {
        showToast(res.message || "Failed to reset device", "error");
      }
    } catch {
      showToast("Could not reset device", "error");
    }
  };
  const isProtectedEmployee = (emp: CompanyEmployee) => {
    const email = emp.email?.toLowerCase().trim() || "";
    const designation = emp.designation?.toLowerCase() || "";
    const role = String((emp as any).role || "").toUpperCase();
    const employeeCode = emp.employeeCode?.toUpperCase() || "";

    return (
      email === "snehadewani07@gmail.com" ||
      emp.policyTierCode === "DIRECTOR" ||
      role === "ADMIN" ||
      role === "DIRECTOR" ||
      role === "OWNER" ||
      employeeCode === "ADMIN" ||
      /director|founder|owner|admin/.test(designation)
    );
  };

  const handlePromptDeleteEmployee = (emp: CompanyEmployee) => {
    if (emp.email.toLowerCase().trim() === "snehadewani07@gmail.com") {
      showToast("Cannot delete Company Owner / Founder account.", "error");
      return;
    }
    setEmployeeToDelete(emp);
    setDeleteReason("RESIGNED");
    setDeleteNotes("");
  };

  const handleConfirmDeleteEmployee = async () => {
    if (!employeeToDelete) return;
    if (
      employeeToDelete.email.toLowerCase().trim() === "snehadewani07@gmail.com"
    ) {
      showToast("Cannot delete Company Owner / Founder account.", "error");
      setEmployeeToDelete(null);
      return;
    }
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
        setEmployees((prev) =>
          prev.filter((e) => e.id !== employeeToDelete.id),
        );
        setEmployeeToDelete(null);
        setDeleteNotes("");
        setDeleteReason("RESIGNED");
      } else {
        showToast(res.message || "Failed to delete employee.", "error");
      }
    } catch {
      showToast("Could not delete employee. Please try again.", "error");
    } finally {
      setIsDeletingEmployee(false);
    }
  };

  const handleCopyCredentials = () => {
    if (!newlyOnboarded) return;
    const phoneLine = newlyOnboarded.phone
      ? `\nPhone: ${newlyOnboarded.phone}`
      : "\nPhone: Not provided";
    const credText = `THRM HRMS Login Credentials\nEmployee: ${newlyOnboarded.name} (${newlyOnboarded.designation})\nEmployee Code: ${newlyOnboarded.employeeCode}\nEmail: ${newlyOnboarded.email}${phoneLine}\nTemporary Password: ${newlyOnboarded.initialPassword}\nPolicy Tier: ${newlyOnboarded.policyTierCode}\nShift Timings: ${newlyOnboarded.shiftStart || "09:30"} - ${newlyOnboarded.shiftEnd || "18:30"}${newlyOnboarded.changePasswordUrl ? `\nChange Password Link: ${newlyOnboarded.changePasswordUrl}` : ""}\nLogin at: ${window.location.origin}`;
    navigator.clipboard.writeText(credText);
    setCopiedKey(true);
    setTimeout(() => setCopiedKey(false), 2500);
    showToast("Login credentials copied to clipboard!");
  };

  const handleDetectGps = async () => {
    setIsDetectingGps(true);
    try {
      const pos = await getCurrentGpsPosition();
      setConfig((prev) => ({
        ...prev,
        latitude: parseFloat(pos.latitude.toFixed(8)),
        longitude: parseFloat(pos.longitude.toFixed(8)),
      }));
      showToast(
        `Detected GPS: ${pos.latitude.toFixed(6)}, ${pos.longitude.toFixed(6)} (Acc: ±${Math.round(pos.accuracy)}m)`,
      );
    } catch (err: any) {
      showToast(
        err.message || "Could not fetch device GPS. Check permissions.",
        "error",
      );
    } finally {
      setIsDetectingGps(false);
    }
  };

  const getShiftDurationHours = (start?: string, end?: string) => {
    const [startH, startM] = (start || "09:30").split(":").map(Number);
    const [endH, endM] = (end || "18:30").split(":").map(Number);
    let diffMinutes = endH * 60 + endM - (startH * 60 + startM);
    if (diffMinutes < 0) diffMinutes += 24 * 60;
    const hours = Math.floor(diffMinutes / 60);
    const mins = diffMinutes % 60;
    return `${hours}h ${mins > 0 ? `${mins}m` : ""}`;
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-between selection:bg-teal-500 selection:text-white font-sans text-slate-900 pb-20 sm:pb-0">
      {/* TOP NAVIGATION BAR */}
      <header className="bg-white border-b border-slate-200/80 sticky top-0 z-30 shadow-xs">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3 flex items-center justify-between gap-4">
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
                <span className="hidden sm:inline-block text-[11px] font-semibold text-teal-700 bg-teal-50 px-2 py-0.5 rounded-md border border-teal-200/60">
                  Settings & Policy
                </span>
              </div>
              <p className="text-[10px] text-slate-400 font-medium">
                Workplace & Multi-Tier Policy
              </p>
            </div>
          </div>

          {/* Navigation Tabs */}
          <DesktopNavTabs
            currentView={currentView}
            onNavigate={onNavigate}
            showConfig={true}
          />

          {/* Header Actions */}
          <div className="flex items-center gap-2 sm:gap-3">
            {/* Admin User Badge */}
            <div className="hidden md:flex items-center gap-2 pl-2 border-l border-slate-200">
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

            {/* Logout */}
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

      {/* MAIN CONTAINER */}
      <main className="max-w-6xl mx-auto px-3 sm:px-6 py-4 sm:py-6 flex-1 w-full space-y-4 sm:space-y-6">
        {/* Mobile Desktop Recommendation Banner */}
        <div className="md:hidden bg-gradient-to-r from-amber-50 to-orange-50 border border-amber-200/80 p-3.5 rounded-2xl flex items-start gap-2.5 text-xs text-amber-900 shadow-2xs">
          <Laptop className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <div>
            <span className="font-bold">Desktop Recommended:</span>
            <p className="text-[11px] text-amber-800 mt-0.5">
              Workplace policy setup, GPS geofencing radius, and staff
              onboarding are best configured from a desktop browser.
            </p>
          </div>
        </div>

        {/* Page Title & Subhead */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold text-slate-900 tracking-tight">
                Workplace Policy & Tier Configuration
              </h1>
              <span className="text-[11px] font-semibold text-teal-700 bg-teal-50 px-2.5 py-0.5 rounded-full border border-teal-200/70">
                Multi-Policy Architecture
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              Configure office geofence coordinates and define specific policy
              rules for Full-Time staff, Interns/Students, and Directors.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleSaveLocationConfig()}
              disabled={isSaving}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50 transition-colors cursor-pointer"
            >
              <MapPin className="w-3.5 h-3.5 text-slate-500" />
              <span>Save Location</span>
            </button>
            <button
              type="button"
              onClick={() => handleSaveActiveTier()}
              disabled={isSaving || activeTierCode === "EMPLOYEES"}
              className="inline-flex items-center gap-1.5 bg-[#0D9488] hover:bg-teal-700 text-white px-4 py-1.5 rounded-xl text-xs font-medium shadow-xs transition-colors cursor-pointer disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>Save Active Policy Tier</span>
            </button>
          </div>
        </div>

        {/* SECTION 1: GLOBAL OFFICE LOCATION & GEOFENCE */}
        <section className="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-xs space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-teal-50 border border-teal-200/60 flex items-center justify-center text-teal-700">
                <MapPin className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Office Location & GPS Headquarters
                </h2>
                <p className="text-[11px] text-slate-500">
                  Corporate location used as base for geofencing validation
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleDetectGps}
                disabled={isDetectingGps}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-teal-700 bg-teal-50 hover:bg-teal-100 border border-teal-200/60 px-2.5 py-1 rounded-lg transition-colors cursor-pointer"
              >
                <Crosshair
                  className={`w-3.5 h-3.5 ${isDetectingGps ? "animate-spin" : ""}`}
                />
                <span>
                  {isDetectingGps ? "Detecting..." : "Detect Live GPS"}
                </span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Office Name
              </label>
              <input
                type="text"
                placeholder="e.g. Headquarters / Main Office"
                value={config.officeName}
                onChange={(e) =>
                  setConfig({ ...config, officeName: e.target.value })
                }
                className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-1 focus:ring-teal-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Office Address
              </label>
              <input
                type="text"
                placeholder="Floor, Building, Street, City"
                value={config.officeAddress}
                onChange={(e) =>
                  setConfig({ ...config, officeAddress: e.target.value })
                }
                className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-1 focus:ring-teal-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Latitude
              </label>
              <input
                type="number"
                step="any"
                placeholder="e.g. 19.0760"
                value={config.latitude || ""}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    latitude: parseFloat(e.target.value) || 0,
                  })
                }
                className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-mono text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-1 focus:ring-teal-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Longitude
              </label>
              <input
                type="number"
                step="any"
                placeholder="e.g. 72.8777"
                value={config.longitude || ""}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    longitude: parseFloat(e.target.value) || 0,
                  })
                }
                className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-mono text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-1 focus:ring-teal-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Geofence Radius (meters)
              </label>
              <input
                type="number"
                min="25"
                max="5000"
                step="25"
                placeholder="e.g. 50"
                value={config.geofenceRadiusMeters || 50}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    geofenceRadiusMeters: parseInt(e.target.value) || 50,
                  })
                }
                className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-mono text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-1 focus:ring-teal-500"
              />
            </div>
          </div>
        </section>

        {/* POLICY TIER SELECTOR CARDS */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {/* 1. Full Time */}
          <button
            type="button"
            onClick={() => handleSelectTier("FULL_TIME")}
            className={`p-4 rounded-2xl text-left border transition-all cursor-pointer flex flex-col justify-between gap-3 ${
              activeTierCode === "FULL_TIME"
                ? "bg-teal-50/80 border-teal-500 shadow-sm ring-1 ring-teal-500/30"
                : "bg-white border-slate-200 hover:border-slate-300"
            }`}
          >
            <div className="flex items-center justify-between">
              <div className="w-8 h-8 rounded-xl bg-teal-100/70 text-teal-800 flex items-center justify-center font-bold">
                <Shield className="w-4 h-4" />
              </div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-teal-700 bg-white px-2 py-0.5 rounded-md border border-teal-200/60">
                Tier 1
              </span>
            </div>
            <div>
              <h3 className="font-bold text-xs text-slate-900">
                Regular Full-Time
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {(() => {
                  const ft = policyTiers.find(
                    (t) => t.tierCode === "FULL_TIME",
                  );
                  if (!ft) return "Configurable GPS, Shift & Device Policy";
                  const gpsLabel = ft.geofenceEnforced
                    ? `${ft.allowedRadiusMeters}m GPS`
                    : "GPS Exempt";
                  const devLabel =
                    ft.maxDevicesPerEmployee >= 99
                      ? "Unlimited Devices"
                      : `${ft.maxDevicesPerEmployee} Device${ft.maxDevicesPerEmployee > 1 ? "s" : ""}`;
                  return `${gpsLabel}, ${ft.minFullDayHours}h Target, ${devLabel}`;
                })()}
              </p>
            </div>
          </button>

          {/* 2. Interns & College Students */}
          <button
            type="button"
            onClick={() => handleSelectTier("INTERN")}
            className={`p-4 rounded-2xl text-left border transition-all cursor-pointer flex flex-col justify-between gap-3 ${
              activeTierCode === "INTERN"
                ? "bg-indigo-50/80 border-indigo-500 shadow-sm ring-1 ring-indigo-500/30"
                : "bg-white border-slate-200 hover:border-slate-300"
            }`}
          >
            <div className="flex items-center justify-between">
              <div className="w-8 h-8 rounded-xl bg-indigo-100/70 text-indigo-800 flex items-center justify-center font-bold">
                <GraduationCap className="w-4 h-4" />
              </div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-700 bg-white px-2 py-0.5 rounded-md border border-indigo-200/60">
                Tier 2
              </span>
            </div>
            <div>
              <h3 className="font-bold text-xs text-slate-900">
                Interns & Students
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Part-Time 5h, Extended WFH, 30m Grace
              </p>
            </div>
          </button>

          {/* 3. Directors & Executives */}
          <button
            type="button"
            onClick={() => handleSelectTier("DIRECTOR")}
            className={`p-4 rounded-2xl text-left border transition-all cursor-pointer flex flex-col justify-between gap-3 ${
              activeTierCode === "DIRECTOR"
                ? "bg-amber-50/80 border-amber-500 shadow-sm ring-1 ring-amber-500/30"
                : "bg-white border-slate-200 hover:border-slate-300"
            }`}
          >
            <div className="flex items-center justify-between">
              <div className="w-8 h-8 rounded-xl bg-amber-100/70 text-amber-800 flex items-center justify-center font-bold">
                <Crown className="w-4 h-4" />
              </div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-amber-700 bg-white px-2 py-0.5 rounded-md border border-amber-200/60">
                Tier 3
              </span>
            </div>
            <div>
              <h3 className="font-bold text-xs text-slate-900">
                Directors & Leadership
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                GPS Exempt, Flexible, Unlimited WFH
              </p>
            </div>
          </button>

          {/* 4. Employee Roster & Custom Shifts */}
          <button
            type="button"
            onClick={() => handleSelectTier("EMPLOYEES")}
            className={`p-4 rounded-2xl text-left border transition-all cursor-pointer flex flex-col justify-between gap-3 ${
              activeTierCode === "EMPLOYEES"
                ? "bg-sky-50/80 border-sky-500 shadow-sm ring-1 ring-sky-500/30"
                : "bg-white border-slate-200 hover:border-slate-300"
            }`}
          >
            <div className="flex items-center justify-between">
              <div className="w-8 h-8 rounded-xl bg-sky-100/70 text-sky-800 flex items-center justify-center font-bold">
                <Users className="w-4 h-4" />
              </div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-sky-700 bg-white px-2 py-0.5 rounded-md border border-sky-200/60">
                {employees.length} Staff
              </span>
            </div>
            <div>
              <h3 className="font-bold text-xs text-slate-900">
                Assign Staff Policies
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Map individual employees to tiers/shifts
              </p>
            </div>
          </button>
        </div>

        {/* TAB CONTENT: ACTIVE POLICY TIER CONFIGURATION */}
        {activeTierCode !== "EMPLOYEES" && activeTierData && (
          <div className="space-y-6">
            {/* Tier Header & Summary Banner */}
            <div
              className={`p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                activeTierCode === "DIRECTOR"
                  ? "bg-amber-50/50 border-amber-200 text-amber-950"
                  : activeTierCode === "INTERN"
                    ? "bg-indigo-50/50 border-indigo-200 text-indigo-950"
                    : "bg-teal-50/50 border-teal-200 text-teal-950"
              }`}
            >
              <div className="flex items-center gap-3">
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center ${
                    activeTierCode === "DIRECTOR"
                      ? "bg-amber-200/70 text-amber-900"
                      : activeTierCode === "INTERN"
                        ? "bg-indigo-200/70 text-indigo-900"
                        : "bg-teal-200/70 text-teal-900"
                  }`}
                >
                  {activeTierCode === "DIRECTOR" ? (
                    <Crown className="w-5 h-5" />
                  ) : activeTierCode === "INTERN" ? (
                    <GraduationCap className="w-5 h-5" />
                  ) : (
                    <ShieldCheck className="w-5 h-5" />
                  )}
                </div>
                <div>
                  <h2 className="text-sm font-bold">
                    {activeTierData.tierName}
                  </h2>
                  <p className="text-xs text-slate-600 mt-0.5">
                    {activeTierData.description}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {activeTierData.geofenceEnforced ? (
                  <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-white border border-slate-200 text-slate-700">
                    Geofence: {activeTierData.allowedRadiusMeters}m
                  </span>
                ) : (
                  <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 border border-amber-300">
                    👑 GPS Geofence Exempt
                  </span>
                )}
                <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-white border border-slate-200 text-slate-700">
                  WFH: {activeTierData.maxWfhDaysMonthly} Days/mo
                </span>
              </div>
            </div>

            {/* Config Panels Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {/* CARD A: SHIFT TIMINGS & PUNCTUALITY */}
              <div className="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-xs space-y-4">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <div className="flex items-center gap-2">
                    <Clock className="w-4 h-4 text-teal-600" />
                    <h3 className="text-xs font-bold text-slate-900">
                      Shift Timings & Punctuality
                    </h3>
                  </div>
                  <span className="text-[11px] font-mono font-semibold text-slate-600 bg-slate-100 px-2 py-0.5 rounded-md">
                    Target:{" "}
                    {getShiftDurationHours(
                      activeTierData.shiftStartTime,
                      activeTierData.shiftEndTime,
                    )}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Shift Start
                    </label>
                    <input
                      type="time"
                      value={activeTierData.shiftStartTime}
                      onChange={(e) =>
                        setActiveTierData({
                          ...activeTierData,
                          shiftStartTime: e.target.value,
                        })
                      }
                      className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-mono text-slate-900 focus:bg-white focus:outline-none focus:ring-1 focus:ring-teal-500"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Shift End
                    </label>
                    <input
                      type="time"
                      value={activeTierData.shiftEndTime}
                      onChange={(e) =>
                        setActiveTierData({
                          ...activeTierData,
                          shiftEndTime: e.target.value,
                        })
                      }
                      className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-mono text-slate-900 focus:bg-white focus:outline-none focus:ring-1 focus:ring-teal-500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Grace Period (Minutes)
                    </label>
                    <input
                      type="number"
                      min="0"
                      max="120"
                      value={activeTierData.gracePeriodMinutes}
                      onChange={(e) =>
                        setActiveTierData({
                          ...activeTierData,
                          gracePeriodMinutes: parseInt(e.target.value) || 0,
                        })
                      }
                      className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-mono text-slate-900 focus:bg-white focus:outline-none focus:ring-1 focus:ring-teal-500"
                    />
                    <p className="text-[10px] text-slate-400 mt-1">
                      Allowed delay before marked late
                    </p>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Shift Schedule Mode
                    </label>
                    <select
                      value={activeTierData.shiftType}
                      onChange={(e) =>
                        setActiveTierData({
                          ...activeTierData,
                          shiftType: e.target.value as any,
                        })
                      }
                      className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900 focus:bg-white focus:outline-none focus:ring-1 focus:ring-teal-500 cursor-pointer"
                    >
                      <option value="FIXED">Fixed Hours (Strict)</option>
                      <option value="FLEXIBLE">
                        Flexible Hours (Self-paced)
                      </option>
                    </select>
                    <p className="text-[10px] text-slate-400 mt-1">
                      {activeTierData.shiftType === "FIXED"
                        ? "Must clock in/out within hours"
                        : "Focuses on total daily hours completed"}
                    </p>
                  </div>
                </div>
              </div>

              {/* CARD B: WORK FROM HOME (WFH) POLICY */}
              <div className="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-xs space-y-4">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <div className="flex items-center gap-2">
                    <Laptop className="w-4 h-4 text-sky-600" />
                    <h3 className="text-xs font-bold text-slate-900">
                      Work From Home (WFH) Policy
                    </h3>
                  </div>
                  <span
                    className={`text-[11px] font-semibold px-2 py-0.5 rounded-md border ${
                      activeTierData.allowWfh
                        ? "bg-sky-50 text-sky-700 border-sky-200"
                        : "bg-slate-100 text-slate-500 border-slate-200"
                    }`}
                  >
                    {activeTierData.allowWfh ? "Enabled" : "Disabled"}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="bg-slate-50 p-3 rounded-xl border border-slate-200/70 flex flex-col justify-between">
                    <div>
                      <span className="text-xs font-semibold text-slate-900">
                        Enable WFH Punch
                      </span>
                      <p className="text-[10px] text-slate-500">
                        Allow clocking in outside office
                      </p>
                    </div>
                    <div className="pt-2">
                      <button
                        type="button"
                        onClick={() =>
                          setActiveTierData({
                            ...activeTierData,
                            allowWfh: !activeTierData.allowWfh,
                          })
                        }
                        className={`relative inline-flex h-5 w-10 items-center rounded-full transition-colors cursor-pointer ${
                          activeTierData.allowWfh
                            ? "bg-sky-600"
                            : "bg-slate-300"
                        }`}
                      >
                        <span
                          className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                            activeTierData.allowWfh
                              ? "translate-x-5"
                              : "translate-x-1"
                          }`}
                        />
                      </button>
                    </div>
                  </div>

                  <div className="bg-slate-50 p-3 rounded-xl border border-slate-200/70 flex flex-col justify-between">
                    <div>
                      <span className="text-xs font-semibold text-slate-900">
                        Manager Pre-Approval
                      </span>
                      <p className="text-[10px] text-slate-500">
                        Supervisor signoff required
                      </p>
                    </div>
                    <div className="pt-2">
                      <button
                        type="button"
                        disabled={!activeTierData.allowWfh}
                        onClick={() =>
                          setActiveTierData({
                            ...activeTierData,
                            requireWfhApproval:
                              !activeTierData.requireWfhApproval,
                          })
                        }
                        className={`relative inline-flex h-5 w-10 items-center rounded-full transition-colors cursor-pointer ${
                          activeTierData.requireWfhApproval
                            ? "bg-sky-600"
                            : "bg-slate-300"
                        } disabled:opacity-40`}
                      >
                        <span
                          className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                            activeTierData.requireWfhApproval
                              ? "translate-x-5"
                              : "translate-x-1"
                          }`}
                        />
                      </button>
                    </div>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] font-semibold text-slate-700">
                      Max Monthly WFH Allowance
                    </label>
                    <span className="text-xs font-bold text-sky-700 font-mono">
                      {activeTierData.maxWfhDaysMonthly === 31
                        ? "Unlimited (31 Days)"
                        : `${activeTierData.maxWfhDaysMonthly} Days / Month`}
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max="31"
                    disabled={!activeTierData.allowWfh}
                    value={activeTierData.maxWfhDaysMonthly}
                    onChange={(e) =>
                      setActiveTierData({
                        ...activeTierData,
                        maxWfhDaysMonthly: parseInt(e.target.value) || 0,
                      })
                    }
                    className="w-full accent-sky-600 cursor-pointer h-1.5 bg-slate-200 rounded-lg disabled:opacity-40"
                  />
                  <div className="flex items-center justify-between text-[10px] text-slate-400 pt-1">
                    <span>0 (Office Only)</span>
                    <span>4 (Full-Time)</span>
                    <span>12 (Interns)</span>
                    <span>31 (Unlimited)</span>
                  </div>
                </div>
              </div>

              {/* CARD C: GEOFENCE & DEVICE POLICY */}
              <div className="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-xs space-y-4">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-600" />
                    <h3 className="text-xs font-bold text-slate-900">
                      GPS Geofence & Device Security
                    </h3>
                  </div>
                  {activeTierData.geofenceEnforced ? (
                    <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-200">
                      Enforced ({activeTierData.allowedRadiusMeters}m)
                    </span>
                  ) : (
                    <span className="text-[11px] font-bold text-amber-800 bg-amber-50 px-2 py-0.5 rounded-md border border-amber-200">
                      Exempt / Off
                    </span>
                  )}
                </div>

                <div className="bg-slate-50 p-3 rounded-xl border border-slate-200/70 space-y-2">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-xs font-semibold text-slate-900">
                        Enforce GPS Geofence
                      </span>
                      <p className="text-[10px] text-slate-500">
                        Block punches outside allowed office radius
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setActiveTierData({
                          ...activeTierData,
                          geofenceEnforced: !activeTierData.geofenceEnforced,
                        })
                      }
                      className={`relative inline-flex h-5 w-10 items-center rounded-full transition-colors cursor-pointer ${
                        activeTierData.geofenceEnforced
                          ? "bg-emerald-600"
                          : "bg-slate-300"
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                          activeTierData.geofenceEnforced
                            ? "translate-x-5"
                            : "translate-x-1"
                        }`}
                      />
                    </button>
                  </div>

                  {activeTierData.geofenceEnforced ? (
                    <div className="pt-2">
                      <div className="flex items-center justify-between text-[11px] mb-1">
                        <span className="text-slate-600">
                          Allowed Geofence Radius:
                        </span>
                        <span className="font-bold text-emerald-700 font-mono">
                          {activeTierData.allowedRadiusMeters}m
                        </span>
                      </div>
                      <input
                        type="range"
                        min="25"
                        max="1000"
                        step="25"
                        value={activeTierData.allowedRadiusMeters}
                        onChange={(e) =>
                          setActiveTierData({
                            ...activeTierData,
                            allowedRadiusMeters: parseInt(e.target.value) || 50,
                          })
                        }
                        className="w-full accent-emerald-600 cursor-pointer h-1.5 bg-slate-200 rounded-lg"
                      />
                    </div>
                  ) : (
                    <div className="p-2 bg-amber-50 border border-amber-200 rounded-lg text-[11px] text-amber-800 flex items-center gap-2">
                      <Sparkles className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      <span>
                        Directors can punch in from any location without
                        distance blocks.
                      </span>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Max Devices
                    </label>
                    <select
                      value={activeTierData.maxDevicesPerEmployee}
                      onChange={(e) =>
                        setActiveTierData({
                          ...activeTierData,
                          maxDevicesPerEmployee: parseInt(e.target.value) || 1,
                        })
                      }
                      className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900 focus:bg-white focus:outline-none focus:ring-1 focus:ring-teal-500 cursor-pointer"
                    >
                      <option value={1}>1 Device (Strict)</option>
                      <option value={2}>2 Devices (Mobile + PC)</option>
                      <option value={3}>3 Devices</option>
                      <option value={5}>5 Devices</option>
                      <option value={99}>Unlimited Devices</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Self Device Reset
                    </label>
                    <select
                      value={
                        activeTierData.allowDeviceResetByEmployee
                          ? "true"
                          : "false"
                      }
                      onChange={(e) =>
                        setActiveTierData({
                          ...activeTierData,
                          allowDeviceResetByEmployee: e.target.value === "true",
                        })
                      }
                      className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900 focus:bg-white focus:outline-none focus:ring-1 focus:ring-teal-500 cursor-pointer"
                    >
                      <option value="false">Requires Admin Reset</option>
                      <option value="true">Self-Reset Allowed</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* CARD D: WORK HOURS & LEAVE QUOTAS */}
              <div className="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-xs space-y-4">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <div className="flex items-center gap-2">
                    <Hourglass className="w-4 h-4 text-orange-600" />
                    <h3 className="text-xs font-bold text-slate-900">
                      Work Hours & Leave Entitlements
                    </h3>
                  </div>
                  <span className="text-[11px] font-semibold text-slate-600 bg-slate-100 px-2 py-0.5 rounded-md">
                    Target: {activeTierData.minFullDayHours}h Full /{" "}
                    {activeTierData.minHalfDayHours}h Half
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Min Hours for Half-Day
                    </label>
                    <input
                      type="number"
                      step="0.5"
                      min="1"
                      max="6"
                      value={activeTierData.minHalfDayHours}
                      onChange={(e) =>
                        setActiveTierData({
                          ...activeTierData,
                          minHalfDayHours: parseFloat(e.target.value) || 2.5,
                        })
                      }
                      className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-mono text-slate-900 focus:bg-white focus:outline-none focus:ring-1 focus:ring-teal-500"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Min Hours for Full-Day
                    </label>
                    <input
                      type="number"
                      step="0.5"
                      min="3"
                      max="12"
                      value={activeTierData.minFullDayHours}
                      onChange={(e) =>
                        setActiveTierData({
                          ...activeTierData,
                          minFullDayHours: parseFloat(e.target.value) || 5.0,
                        })
                      }
                      className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-mono text-slate-900 focus:bg-white focus:outline-none focus:ring-1 focus:ring-teal-500"
                    />
                  </div>
                </div>

                {/* Annual Leave Entitlements Breakdown */}
                <div className="space-y-2 pt-1 border-t border-slate-100">
                  <div>
                    <span className="text-xs font-semibold text-slate-800">
                      Paid Leave Quotas
                    </span>
                    <p className="text-[10px] text-slate-400">
                      Allotted days per year (credited annually or accrued
                      monthly)
                    </p>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <div className="bg-slate-50/80 p-2.5 rounded-xl border border-slate-200/70">
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[10px] font-bold text-slate-700">
                          Casual (CL)
                        </label>
                        <span className="text-[9px] text-slate-400 font-mono">
                          Days/Yr
                        </span>
                      </div>
                      <input
                        type="number"
                        min="0"
                        max="30"
                        value={activeTierData.casualLeaveQuota}
                        onChange={(e) =>
                          setActiveTierData({
                            ...activeTierData,
                            casualLeaveQuota: parseInt(e.target.value) || 0,
                          })
                        }
                        className="w-full text-xs bg-white border border-slate-200 rounded-lg px-2 py-1 font-mono text-slate-900 text-center font-bold focus:border-teal-500 focus:outline-none"
                      />
                      <span className="text-[9px] text-slate-400 block text-center mt-1">
                        Short personal notice
                      </span>
                    </div>

                    <div className="bg-slate-50/80 p-2.5 rounded-xl border border-slate-200/70">
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[10px] font-bold text-slate-700">
                          Sick (SL)
                        </label>
                        <span className="text-[9px] text-slate-400 font-mono">
                          Days/Yr
                        </span>
                      </div>
                      <input
                        type="number"
                        min="0"
                        max="30"
                        value={activeTierData.sickLeaveQuota}
                        onChange={(e) =>
                          setActiveTierData({
                            ...activeTierData,
                            sickLeaveQuota: parseInt(e.target.value) || 0,
                          })
                        }
                        className="w-full text-xs bg-white border border-slate-200 rounded-lg px-2 py-1 font-mono text-slate-900 text-center font-bold focus:border-teal-500 focus:outline-none"
                      />
                      <span className="text-[9px] text-slate-400 block text-center mt-1">
                        Health & medical
                      </span>
                    </div>

                    <div className="bg-slate-50/80 p-2.5 rounded-xl border border-slate-200/70">
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[10px] font-bold text-slate-700">
                          Paid (PL / EL)
                        </label>
                        <span className="text-[9px] text-slate-400 font-mono">
                          Days/Yr
                        </span>
                      </div>
                      <input
                        type="number"
                        min="0"
                        max="40"
                        value={activeTierData.paidLeaveQuota}
                        onChange={(e) =>
                          setActiveTierData({
                            ...activeTierData,
                            paidLeaveQuota: parseInt(e.target.value) || 0,
                          })
                        }
                        className="w-full text-xs bg-white border border-slate-200 rounded-lg px-2 py-1 font-mono text-slate-900 text-center font-bold focus:border-teal-500 focus:outline-none"
                      />
                      <span className="text-[9px] text-slate-400 block text-center mt-1">
                        {activeTierData.paidLeaveQuota === 12
                          ? "1 day / month"
                          : "Planned vacations"}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* CARD E: BREAK POLICY & DESIGNATED TIMINGS */}
              <div className="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-xs space-y-4 md:col-span-2">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-2">
                    <Coffee className="w-4 h-4 text-amber-600" />
                    <div>
                      <h3 className="text-xs font-bold text-slate-900">
                        Workplace Break Policy & Designated Timings
                      </h3>
                      <p className="text-[10px] text-slate-500">
                        Configure flexible break allowances or strict scheduled
                        windows
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-semibold text-amber-800 bg-amber-50 px-2.5 py-1 rounded-full border border-amber-200">
                      Allowance: {activeTierData.maxBreaksPerDay ?? 2} Breaks /{" "}
                      {activeTierData.maxBreakMinutesTotal ?? 60}m Total
                    </span>
                    <button
                      type="button"
                      onClick={() => handleSaveActiveTier()}
                      disabled={isSaving}
                      className="inline-flex items-center gap-1 bg-amber-600 hover:bg-amber-700 text-white px-3 py-1 rounded-xl text-[11px] font-semibold shadow-2xs transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <Save className="w-3 h-3" />
                      <span>{isSaving ? "Saving..." : "Save Breaks"}</span>
                    </button>
                  </div>
                </div>

                {/* Break Schedule Mode Selector (Flexible vs Fixed) */}
                <div className="bg-slate-50 p-3 rounded-xl border border-slate-200/70 space-y-2">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <span className="text-xs font-bold text-slate-900">
                        Break Schedule Mode
                      </span>
                      <p className="text-[11px] text-slate-500">
                        Choose between flexible breaks anytime vs fixed
                        designated windows
                      </p>
                    </div>
                    <div className="inline-flex p-1 bg-white border border-slate-200 rounded-xl text-xs font-semibold shadow-2xs">
                      <button
                        type="button"
                        onClick={() =>
                          setActiveTierData({
                            ...activeTierData,
                            breakType: "FLEXIBLE",
                          })
                        }
                        className={`flex items-center gap-1.5 px-3 py-1 rounded-lg transition-all cursor-pointer ${
                          activeTierData.breakType !== "FIXED"
                            ? "bg-amber-500 text-white shadow-xs"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Flexible (Anytime)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setActiveTierData({
                            ...activeTierData,
                            breakType: "FIXED",
                          })
                        }
                        className={`flex items-center gap-1.5 px-3 py-1 rounded-lg transition-all cursor-pointer ${
                          activeTierData.breakType === "FIXED"
                            ? "bg-amber-500 text-white shadow-xs"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        <Clock className="w-3.5 h-3.5" />
                        <span>Fixed Windows</span>
                      </button>
                    </div>
                  </div>

                  {activeTierData.breakType !== "FIXED" ? (
                    <div className="p-2.5 bg-amber-50/80 border border-amber-200/80 rounded-lg text-[11px] text-amber-900 flex items-start gap-2">
                      <Sparkles className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      <div>
                        <span className="font-bold">
                          Flexible Breaks Policy:
                        </span>
                        <p className="mt-0.5">
                          Employees can take breaks flexibly at any time during
                          their shift within the total daily limit (
                          {activeTierData.maxBreaksPerDay ?? 2} breaks, max{" "}
                          {activeTierData.maxBreakMinutesTotal ?? 60}m total).
                          Configured lunch and tea windows below act as flexible
                          recommended guidelines.
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="p-2.5 bg-sky-50/80 border border-sky-200/80 rounded-lg text-[11px] text-sky-900 flex items-start gap-2">
                      <Clock className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
                      <div>
                        <span className="font-bold">
                          Fixed Scheduled Windows:
                        </span>
                        <p className="mt-0.5">
                          Breaks are scheduled during the designated Lunch and
                          Tea time slots below.
                        </p>
                      </div>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Max Breaks / Day
                    </label>
                    <select
                      value={activeTierData.maxBreaksPerDay ?? 2}
                      onChange={(e) =>
                        setActiveTierData({
                          ...activeTierData,
                          maxBreaksPerDay: parseInt(e.target.value) || 2,
                        })
                      }
                      className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900 focus:bg-white focus:outline-none focus:ring-1 focus:ring-teal-500 cursor-pointer"
                    >
                      <option value={1}>1 Break / Day</option>
                      <option value={2}>2 Breaks / Day (Recommended)</option>
                      <option value={3}>3 Breaks / Day</option>
                      <option value={4}>4 Breaks / Day (Flexible)</option>
                      <option value={6}>6 Breaks / Day</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Total Break Allowance
                    </label>
                    <div className="relative">
                      <input
                        type="number"
                        min="15"
                        max="180"
                        step="5"
                        value={activeTierData.maxBreakMinutesTotal ?? 60}
                        onChange={(e) =>
                          setActiveTierData({
                            ...activeTierData,
                            maxBreakMinutesTotal:
                              parseInt(e.target.value) || 60,
                          })
                        }
                        className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-mono text-slate-900 focus:bg-white focus:outline-none focus:ring-1 focus:ring-teal-500"
                      />
                      <span className="absolute right-3 top-2 text-[10px] text-slate-400 font-medium">
                        Minutes
                      </span>
                    </div>
                  </div>

                  {/* Lunch Break Window */}
                  <div className="bg-amber-50/70 p-3 rounded-xl border border-amber-200/80">
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="text-[11px] font-bold text-amber-900 flex items-center gap-1">
                        <Utensils size={12} />
                        <span>Lunch Break</span>
                      </label>
                      <span className="text-[10px] font-mono font-bold text-amber-800">
                        {format12Hour(
                          activeTierData.lunchBreakStart || "13:30",
                        )}{" "}
                        –{" "}
                        {format12Hour(activeTierData.lunchBreakEnd || "14:15")}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <span className="text-[9px] text-amber-800/80 block">
                          Start
                        </span>
                        <input
                          type="time"
                          value={activeTierData.lunchBreakStart || "13:30"}
                          onChange={(e) =>
                            setActiveTierData({
                              ...activeTierData,
                              lunchBreakStart: e.target.value,
                            })
                          }
                          className="w-full text-xs bg-white border border-amber-200 rounded-lg px-2 py-1 font-mono text-slate-900 focus:outline-none focus:ring-1 focus:ring-amber-500"
                        />
                      </div>
                      <div>
                        <span className="text-[9px] text-amber-800/80 block">
                          End
                        </span>
                        <input
                          type="time"
                          value={activeTierData.lunchBreakEnd || "14:15"}
                          onChange={(e) =>
                            setActiveTierData({
                              ...activeTierData,
                              lunchBreakEnd: e.target.value,
                            })
                          }
                          className="w-full text-xs bg-white border border-amber-200 rounded-lg px-2 py-1 font-mono text-slate-900 focus:outline-none focus:ring-1 focus:ring-amber-500"
                        />
                      </div>
                    </div>
                    {activeTierData.breakType !== "FIXED" && (
                      <span className="text-[9px] text-amber-700/70 block mt-1">
                        Suggested ~45m guideline
                      </span>
                    )}
                  </div>

                  {/* Tea / Short Break Window */}
                  <div className="bg-orange-50/70 p-3 rounded-xl border border-orange-200/80">
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="text-[11px] font-bold text-orange-900 flex items-center gap-1">
                        <Coffee size={13} />
                        <span> Tea / Short Break</span>
                      </label>
                      <span className="text-[10px] font-mono font-bold text-orange-800">
                        {format12Hour(activeTierData.teaBreakStart || "16:30")}{" "}
                        – {format12Hour(activeTierData.teaBreakEnd || "16:45")}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <span className="text-[9px] text-orange-800/80 block">
                          Start
                        </span>
                        <input
                          type="time"
                          value={activeTierData.teaBreakStart || "16:30"}
                          onChange={(e) =>
                            setActiveTierData({
                              ...activeTierData,
                              teaBreakStart: e.target.value,
                            })
                          }
                          className="w-full text-xs bg-white border border-orange-200 rounded-lg px-2 py-1 font-mono text-slate-900 focus:outline-none focus:ring-1 focus:ring-orange-500"
                        />
                      </div>
                      <div>
                        <span className="text-[9px] text-orange-800/80 block">
                          End
                        </span>
                        <input
                          type="time"
                          value={activeTierData.teaBreakEnd || "16:45"}
                          onChange={(e) =>
                            setActiveTierData({
                              ...activeTierData,
                              teaBreakEnd: e.target.value,
                            })
                          }
                          className="w-full text-xs bg-white border border-orange-200 rounded-lg px-2 py-1 font-mono text-slate-900 focus:outline-none focus:ring-1 focus:ring-orange-500"
                        />
                      </div>
                    </div>
                    {activeTierData.breakType !== "FIXED" && (
                      <span className="text-[9px] text-orange-700/70 block mt-1">
                        Suggested ~15m guideline
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Save Tier Footer Button */}
            <div className="flex items-center justify-between bg-white border border-slate-200/80 rounded-2xl p-4 shadow-xs">
              <span className="text-xs text-slate-500">
                Updating this tier immediately affects punch rules and
                calculations for all employees assigned to this tier.
              </span>

              <button
                type="button"
                onClick={() => handleSaveActiveTier()}
                disabled={isSaving}
                className="inline-flex items-center gap-1.5 bg-[#0D9488] hover:bg-teal-700 text-white px-5 py-2 rounded-xl text-xs font-semibold shadow-xs transition-colors cursor-pointer disabled:opacity-50"
              >
                {isSaving ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    <span>Saving Policy...</span>
                  </>
                ) : (
                  <>
                    <Save className="w-4 h-4" />
                    <span>Save {activeTierData.tierName} Policy</span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        {/* TAB CONTENT: EMPLOYEE ROSTER & CUSTOM TIMINGS */}
        {activeTierCode === "EMPLOYEES" && (
          <section className="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Employee Policy & Shift Roster
                </h2>
                <p className="text-[11px] text-slate-500">
                  Company provisions staff accounts according to their tier.
                  Manage individual shift timings, WFH limits, and anti-proxy
                  device binding.
                </p>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-sky-800 bg-sky-50 border border-sky-200 px-3 py-1 rounded-full">
                  {employees.length} Team Members
                </span>
                <button
                  type="button"
                  onClick={() => handleOpenOnboardModal("FULL_TIME")}
                  className="inline-flex items-center gap-1.5 bg-[#0D9488] hover:bg-teal-700 text-white px-3.5 py-1.5 rounded-xl text-xs font-semibold shadow-xs transition-colors cursor-pointer"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>+ Onboard New Employee</span>
                </button>
              </div>
            </div>

            {employees.length === 0 ? (
              <div className="p-10 text-center space-y-3">
                <div className="w-12 h-12 bg-slate-100 text-slate-400 rounded-2xl flex items-center justify-center mx-auto">
                  <Users className="w-6 h-6" />
                </div>
                <div className="text-xs font-semibold text-slate-700">
                  No employees registered yet
                </div>
                <p className="text-[11px] text-slate-400 max-w-sm mx-auto">
                  Click the button below to onboard your first staff member or
                  intern according to their position.
                </p>
                <button
                  type="button"
                  onClick={() => handleOpenOnboardModal("FULL_TIME")}
                  className="inline-flex items-center gap-1.5 bg-[#0D9488] text-white px-4 py-2 rounded-xl text-xs font-semibold shadow-xs hover:bg-teal-700 cursor-pointer"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>Onboard First Employee</span>
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 bg-slate-50/50">
                      <th className="py-2.5 px-3 font-semibold">Employee</th>
                      <th className="py-2.5 px-3 font-semibold">
                        Position & Dept
                      </th>
                      <th className="py-2.5 px-3 font-semibold">Policy Tier</th>
                      <th className="py-2.5 px-3 font-semibold">
                        Shift Schedule
                      </th>
                      <th className="py-2.5 px-3 font-semibold">
                        Device Binding
                      </th>
                      <th className="py-2.5 px-3 font-semibold text-right">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {employees.map((emp) => {
                      const isEditing = editingEmployeeId === emp.id;
                      return (
                        <tr
                          key={emp.id}
                          className="hover:bg-slate-50/60 transition-colors"
                        >
                          <td className="py-3 px-3">
                            <div className="font-bold text-slate-900">
                              {emp.name}
                            </div>
                            <div className="text-[11px] text-slate-400 font-mono">
                              {emp.email} • {emp.employeeCode}
                            </div>
                          </td>

                          <td className="py-3 px-3">
                            <span className="font-medium text-slate-700">
                              {emp.designation || "Staff"}
                            </span>
                            <div className="text-[10px] text-slate-400">
                              {emp.department || "General"}
                            </div>
                          </td>

                          <td className="py-3 px-3">
                            {isEditing ? (
                              <select
                                value={empPolicyDraft.policyTierCode}
                                onChange={(e) =>
                                  setEmpPolicyDraft({
                                    ...empPolicyDraft,
                                    policyTierCode: e.target.value,
                                  })
                                }
                                className="text-xs bg-white border border-teal-500 rounded-lg px-2 py-1 text-slate-900 focus:outline-none cursor-pointer"
                              >
                                <option value="FULL_TIME">
                                  Regular Full-Time
                                </option>
                                <option value="INTERN">Intern / Student</option>
                                <option value="DIRECTOR">
                                  Director / Leadership
                                </option>
                              </select>
                            ) : (
                              <span
                                className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${
                                  emp.policyTierCode === "DIRECTOR"
                                    ? "bg-amber-50 text-amber-800 border-amber-200"
                                    : emp.policyTierCode === "INTERN"
                                      ? "bg-indigo-50 text-indigo-800 border-indigo-200"
                                      : "bg-teal-50 text-teal-800 border-teal-200"
                                }`}
                              >
                                {emp.policyTierCode === "DIRECTOR" ? (
                                  <Crown className="w-3 h-3 text-amber-600" />
                                ) : emp.policyTierCode === "INTERN" ? (
                                  <GraduationCap className="w-3 h-3 text-indigo-600" />
                                ) : (
                                  <Shield className="w-3 h-3 text-teal-600" />
                                )}
                                <span>
                                  {emp.policyTierCode === "DIRECTOR"
                                    ? "Director"
                                    : emp.policyTierCode === "INTERN"
                                      ? "Intern / Student"
                                      : "Full-Time"}
                                </span>
                              </span>
                            )}
                          </td>

                          <td className="py-3 px-3">
                            {isEditing ? (
                              <div className="flex items-center gap-1 font-mono">
                                <input
                                  type="time"
                                  value={empPolicyDraft.shiftStart}
                                  onChange={(e) =>
                                    setEmpPolicyDraft({
                                      ...empPolicyDraft,
                                      shiftStart: e.target.value,
                                    })
                                  }
                                  className="text-[11px] bg-white border border-slate-300 rounded px-1.5 py-0.5"
                                />
                                <span>–</span>
                                <input
                                  type="time"
                                  value={empPolicyDraft.shiftEnd}
                                  onChange={(e) =>
                                    setEmpPolicyDraft({
                                      ...empPolicyDraft,
                                      shiftEnd: e.target.value,
                                    })
                                  }
                                  className="text-[11px] bg-white border border-slate-300 rounded px-1.5 py-0.5"
                                />
                              </div>
                            ) : (
                              <span className="font-mono text-slate-600 text-[11px]">
                                {emp.shiftStart || "09:30"} –{" "}
                                {emp.shiftEnd || "18:30"} (
                                {getShiftDurationHours(
                                  emp.shiftStart,
                                  emp.shiftEnd,
                                )}
                                )
                              </span>
                            )}
                          </td>

                          <td className="py-3 px-3">
                            {emp.registeredDeviceName ? (
                              <div className="flex items-center gap-1.5">
                                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md">
                                  <Smartphone className="w-3 h-3 text-emerald-600" />
                                  <span className="truncate max-w-[110px]">
                                    {emp.registeredDeviceName}
                                  </span>
                                </span>
                                <button
                                  type="button"
                                  title="Reset device binding (allow new phone)"
                                  onClick={() =>
                                    handleResetDevice(emp.id, emp.name)
                                  }
                                  className="p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[11px] text-slate-400 bg-slate-50 border border-slate-200 px-2 py-0.5 rounded-md">
                                <Smartphone className="w-3 h-3 text-slate-400" />
                                <span>Binds on 1st login</span>
                              </span>
                            )}
                          </td>

                          <td className="py-3 px-3 text-right">
                            {isEditing ? (
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleSaveEmployeePolicy(emp.id)
                                  }
                                  disabled={isSaving}
                                  className="px-2.5 py-1 rounded-lg bg-teal-600 text-white font-medium text-[11px] hover:bg-teal-700 cursor-pointer"
                                >
                                  Save
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingEmployeeId(null)}
                                  className="px-2 py-1 rounded-lg bg-slate-100 text-slate-600 font-medium text-[11px] hover:bg-slate-200 cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingEmployeeId(emp.id);
                                    setEmpPolicyDraft({
                                      policyTierCode:
                                        emp.policyTierCode || "FULL_TIME",
                                      shiftStart: emp.shiftStart || "09:30",
                                      shiftEnd: emp.shiftEnd || "18:30",
                                    });
                                  }}
                                  className="px-2.5 py-1 rounded-lg border border-slate-200 text-slate-600 font-medium text-[11px] hover:bg-slate-50 cursor-pointer"
                                >
                                  Edit Policy
                                </button>
                                {/* <button
                                  type="button"
                                  title={`Delete / Offboard ${emp.name} (Fired or Resigned)`}
                                  onClick={() =>
                                    handlePromptDeleteEmployee(emp)
                                  }
                                  className="p-1 rounded-lg border border-slate-200 text-slate-400 hover:text-rose-600 hover:bg-rose-50 hover:border-rose-200 transition-colors cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button> */}
                                {isProtectedEmployee(emp) ? (
                                  <span className="w-[26px] h-[26px] shrink-0" />
                                ) : (
                                  <button
                                    type="button"
                                    title={`Delete / Offboard ${emp.name} (Fired or Resigned)`}
                                    onClick={() =>
                                      handlePromptDeleteEmployee(emp)
                                    }
                                    className="w-[26px] h-[26px] flex items-center justify-center shrink-0 rounded-lg border border-slate-200 text-slate-400 hover:text-rose-600 hover:bg-rose-50 hover:border-rose-200 transition-colors cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {/* ============================================================ */}
        {/* ONBOARD NEW EMPLOYEE MODAL                                  */}
        {/* ============================================================ */}
        {isOnboardModalOpen && (
          <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
            <div className="bg-white rounded-3xl max-w-lg w-full border border-slate-200/90 shadow-2xl p-6 sm:p-7 space-y-5 my-8 transition-all animate-in fade-in duration-200">
              {/* If newly onboarded -> show credentials summary card */}
              {newlyOnboarded ? (
                <div className="space-y-5">
                  <div className="text-center space-y-2">
                    <div className="w-12 h-12 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto">
                      <CheckCircle2 className="w-6 h-6" />
                    </div>
                    <h3 className="text-lg font-bold text-slate-900">
                      Employee Onboarded Successfully!
                    </h3>
                    <p className="text-xs text-slate-500">
                      The employee account has been created and mapped to their
                      workplace policy.
                    </p>
                  </div>

                  {/* Email Delivery Status Banner */}
                  {newlyOnboarded.emailSent ? (
                    <div className="bg-emerald-50 border border-emerald-200/90 rounded-2xl p-3.5 text-xs text-emerald-950 flex items-start gap-2.5">
                      <Mail className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      <div>
                        <span className="font-bold text-emerald-900">
                          Welcome Email Sent!
                        </span>
                        <p className="text-[11px] text-emerald-800 mt-0.5 leading-relaxed">
                          An automated welcome email with login credentials and
                          a direct password setup link was sent to{" "}
                          <strong>{newlyOnboarded.email}</strong>.
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 text-xs text-slate-700 flex items-start gap-2.5">
                      <Mail className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
                      <div>
                        <span className="font-bold text-slate-900">
                          Account Credentials Ready
                        </span>
                        <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                          You can copy and share the credentials and password
                          change link below with the employee.
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Credentials Box */}
                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3 font-sans">
                    <div className="flex items-center justify-between border-b border-slate-200/70 pb-2.5">
                      <div>
                        <div className="text-xs font-bold text-slate-900">
                          {newlyOnboarded.name}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {newlyOnboarded.designation}
                        </div>
                      </div>
                      <span
                        className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full border ${
                          newlyOnboarded.policyTierCode === "DIRECTOR"
                            ? "bg-amber-50 text-amber-800 border-amber-200"
                            : newlyOnboarded.policyTierCode === "INTERN"
                              ? "bg-indigo-50 text-indigo-800 border-indigo-200"
                              : "bg-teal-50 text-teal-800 border-teal-200"
                        }`}
                      >
                        {newlyOnboarded.policyTierCode === "DIRECTOR"
                          ? "Director"
                          : newlyOnboarded.policyTierCode === "INTERN"
                            ? "Intern"
                            : "Full-Time"}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div>
                        <span className="text-[10px] text-slate-400 block">
                          Employee Code
                        </span>
                        <span className="font-mono font-bold text-teal-700">
                          {newlyOnboarded.employeeCode}
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-400 block">
                          Work Email
                        </span>
                        <span className="font-mono text-slate-800 text-[11px] truncate block">
                          {newlyOnboarded.email}
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-400 block">
                          Phone Number
                        </span>
                        <span className="font-mono text-slate-800 text-[11px]">
                          {newlyOnboarded.phone || (
                            <span className="text-slate-400 italic font-sans">
                              Not set (Employee can add)
                            </span>
                          )}
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-400 block">
                          Temporary Password
                        </span>
                        <span className="font-mono font-bold text-slate-900 bg-white px-2 py-0.5 rounded border border-slate-200 inline-block">
                          {newlyOnboarded.initialPassword}
                        </span>
                      </div>
                      <div className="col-span-2">
                        <span className="text-[10px] text-slate-400 block">
                          Shift Timing
                        </span>
                        <span className="font-mono text-slate-700 text-[11px]">
                          {newlyOnboarded.shiftStart || "09:30"} –{" "}
                          {newlyOnboarded.shiftEnd || "18:30"}
                        </span>
                      </div>
                    </div>

                    {newlyOnboarded.changePasswordUrl && (
                      <div className="pt-2 border-t border-slate-200/60">
                        <span className="text-[10px] text-slate-400 block font-medium">
                          Password Setup Link (Valid 7 Days)
                        </span>
                        <input
                          type="text"
                          readOnly
                          value={newlyOnboarded.changePasswordUrl}
                          className="w-full mt-1 text-[11px] font-mono bg-white border border-slate-200 rounded-lg px-2 py-1 text-teal-800 select-all"
                        />
                      </div>
                    )}

                    <div className="pt-2 border-t border-slate-200/60 text-[11px] text-slate-500 flex items-center gap-1.5">
                      <Smartphone className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                      <span>
                        Device will be bound to their phone permanently on first
                        sign-in.
                      </span>
                    </div>
                  </div>

                  {/* Action Buttons */}
                  <div className="space-y-2">
                    <button
                      type="button"
                      onClick={handleCopyCredentials}
                      className="w-full inline-flex items-center justify-center gap-2 bg-[#0D9488] hover:bg-teal-700 text-white py-2.5 rounded-xl text-xs font-semibold shadow-xs transition-colors cursor-pointer"
                    >
                      {copiedKey ? (
                        <CheckCircle2 className="w-4 h-4" />
                      ) : (
                        <Copy className="w-4 h-4" />
                      )}
                      <span>
                        {copiedKey
                          ? "Credentials Copied to Clipboard!"
                          : "Copy Login Credentials"}
                      </span>
                    </button>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setNewlyOnboarded(null)}
                        className="w-full py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold transition-colors cursor-pointer"
                      >
                        + Onboard Another
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setNewlyOnboarded(null);
                          setIsOnboardModalOpen(false);
                        }}
                        className="w-full py-2 border border-slate-200 hover:bg-slate-50 text-slate-600 rounded-xl text-xs font-semibold transition-colors cursor-pointer"
                      >
                        Close
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                /* Form View */
                <form onSubmit={handleOnboardSubmit} className="space-y-4">
                  {/* Modal Header */}
                  <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                    <div className="flex items-center gap-2.5">
                      <div className="w-8 h-8 rounded-xl bg-teal-100/70 text-teal-800 flex items-center justify-center">
                        <UserPlus className="w-4 h-4" />
                      </div>
                      <div>
                        <h3 className="text-sm font-bold text-slate-900">
                          Onboard New Team Member
                        </h3>
                        <p className="text-[11px] text-slate-400">
                          Position determines their shift, geofence, and WFH
                          limits
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setIsOnboardModalOpen(false)}
                      className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Basic Details */}
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          Full Name <span className="text-rose-500">*</span>
                        </label>
                        <div className="relative">
                          <User className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            required
                            value={onboardForm.name}
                            onChange={(e) =>
                              setOnboardForm({
                                ...onboardForm,
                                name: e.target.value,
                              })
                            }
                            placeholder="e.g. Rahul Verma"
                            className="w-full pl-8 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 focus:bg-white focus:border-teal-500 outline-none"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          Official Work Email{" "}
                          <span className="text-rose-500">*</span>
                        </label>
                        <div className="relative">
                          <Mail className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            type="email"
                            required
                            value={onboardForm.email}
                            onChange={(e) =>
                              setOnboardForm({
                                ...onboardForm,
                                email: e.target.value,
                              })
                            }
                            placeholder="e.g. rahul@company.com"
                            className="w-full pl-8 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 focus:bg-white focus:border-teal-500 outline-none"
                          />
                        </div>
                      </div>

                      {/* <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          Phone Number{" "}
                          <span className="text-slate-400 font-normal">
                            (Optional)
                          </span>
                        </label>
                        <div className="relative">
                          <Phone className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            type="tel"
                            value={onboardForm.phone}
                            onChange={(e) =>
                              setOnboardForm({
                                ...onboardForm,
                                phone: e.target.value,
                              })
                            }
                            placeholder="e.g. +91 98765 43210"
                            className="w-full pl-8 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 focus:bg-white focus:border-teal-500 outline-none"
                          />
                        </div>
                      </div> */}


<div>
  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
    Phone Number{" "}
    <span className="text-slate-400 font-normal">(Optional)</span>
  </label>

  <div className="relative">
    <Phone className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />

    <input
      type="tel"
      value={onboardForm.phone}
      maxLength={13}
      onChange={(e) => {
        const value = e.target.value.replace(/[^\d+]/g, "");

        setOnboardForm({
          ...onboardForm,
          phone: value,
        });
      }}
      placeholder="e.g. 98765 43210"
      className={`w-full pl-8 pr-3 py-2 bg-slate-50 border rounded-xl text-xs text-slate-900 focus:bg-white outline-none ${
        onboardForm.phone && validatePhone(onboardForm.phone)
          ? "border-red-500 focus:border-red-500"
          : "border-slate-200 focus:border-teal-500"
      }`}
    />
  </div>

  {onboardForm.phone && validatePhone(onboardForm.phone) && (
    <p className="text-[10px] text-red-500 mt-1">
      {validatePhone(onboardForm.phone)}
    </p>
  )}
</div>



                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          Department
                        </label>
                        <select
                          value={onboardForm.department}
                          onChange={(e) => {
                            const newDept = e.target.value;
                            let newDesig = onboardForm.designation;
                            if (
                              !newDesig ||
                              newDesig === "Software Engineer" ||
                              newDesig === "Content Writer" ||
                              newDesig === "Content Creator / Writer" ||
                              newDesig === "Social Media Specialist" ||
                              newDesig === "Film Director" ||
                              newDesig === "Cinematographer" ||
                              newDesig === "Senior Video Editor"
                            ) {
                              if (newDept === "Direction & Filmmaking")
                                newDesig = "Film Director";
                              else if (newDept === "Cinematography & Camera")
                                newDesig = "Cinematographer";
                              else if (
                                newDept === "Video Editing & Post-Production"
                              )
                                newDesig = "Senior Video Editor";
                              else if (newDept === "Sound & Audio Engineering")
                                newDesig = "Sound Recordist";
                              else if (newDept === "Lighting & Grip")
                                newDesig = "Gaffer";
                              else if (newDept === "Creative & Art Direction")
                                newDesig = "Art Director";
                              else if (newDept === "Content")
                                newDesig = "Content Creator / Writer";
                              else if (newDept === "Social Media")
                                newDesig = "Social Media Specialist";
                              else if (newDept === "Engineering")
                                newDesig = "Software Engineer";
                              else if (newDept === "Product")
                                newDesig = "Product Associate";
                              else if (newDept === "Marketing")
                                newDesig = "Marketing Specialist";
                              else if (newDept === "Sales")
                                newDesig = "Sales Executive";
                              else if (newDept === "Design")
                                newDesig = "UI/UX Designer";
                            }
                            setOnboardForm({
                              ...onboardForm,
                              department: newDept,
                              designation: newDesig,
                            });
                          }}
                          className="w-full px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 focus:bg-white focus:border-teal-500 outline-none cursor-pointer"
                        >
                          <optgroup label="🎬 Film, Camera & Production">
                            <option value="Direction & Filmmaking">
                              Direction & Filmmaking
                            </option>
                            <option value="Cinematography & Camera">
                              Cinematography & Camera
                            </option>
                            <option value="Video Editing & Post-Production">
                              Video Editing & Post-Production
                            </option>
                            <option value="Sound & Audio Engineering">
                              Sound & Audio Engineering
                            </option>
                            <option value="Lighting & Grip">
                              Lighting & Grip
                            </option>
                            <option value="Creative & Art Direction">
                              Creative & Art Direction
                            </option>
                          </optgroup>
                          <optgroup label="🏢 Corporate & Creative">
                            <option value="Content">Content & Scripting</option>
                            <option value="Social Media">Social Media</option>
                            <option value="Design">Design</option>
                            <option value="Engineering">Engineering</option>
                            <option value="Product">Product</option>
                            <option value="Marketing">Marketing</option>
                            <option value="Sales">Sales</option>
                            <option value="Operations">Operations</option>
                            <option value="Human Resources">
                              Human Resources (HR)
                            </option>
                          </optgroup>
                        </select>
                      </div>

                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          Designation / Job Title
                        </label>
                        <input
                          type="text"
                          value={onboardForm.designation}
                          onChange={(e) =>
                            setOnboardForm({
                              ...onboardForm,
                              designation: e.target.value,
                            })
                          }
                          placeholder="e.g. Cinematographer / DoP, Film Director, Video Editor"
                          className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 focus:bg-white focus:border-teal-500 outline-none"
                        />
                        {/* Quick Role Suggestions */}
                        <div className="mt-1.5 flex flex-wrap items-center gap-1">
                          <span className="text-[10px] text-slate-400 font-medium">
                            Suggestions:
                          </span>
                          {(onboardForm.department === "Cinematography & Camera"
                            ? [
                                "Director of Photography (DoP)",
                                "Cinematographer",
                                "Camera Operator",
                                "Assistant Camera (AC)",
                              ]
                            : onboardForm.department ===
                                "Direction & Filmmaking"
                              ? [
                                  "Film Director",
                                  "Assistant Director (AD)",
                                  "Production Manager",
                                  "Creative Director",
                                ]
                              : onboardForm.department ===
                                  "Video Editing & Post-Production"
                                ? [
                                    "Senior Video Editor",
                                    "Colorist",
                                    "Motion Graphics Artist",
                                  ]
                                : onboardForm.department ===
                                    "Sound & Audio Engineering"
                                  ? [
                                      "Sound Recordist",
                                      "Audio Engineer",
                                      "Boom Operator",
                                    ]
                                  : onboardForm.department === "Lighting & Grip"
                                    ? [
                                        "Gaffer",
                                        "Best Boy Electric",
                                        "Key Grip",
                                      ]
                                    : [
                                        "Creative Specialist",
                                        "Lead Creator",
                                        "Associate",
                                      ]
                          ).map((suggestion) => (
                            <button
                              key={suggestion}
                              type="button"
                              onClick={() =>
                                setOnboardForm({
                                  ...onboardForm,
                                  designation: suggestion,
                                })
                              }
                              className="text-[10px] px-2 py-0.5 rounded-md bg-slate-100 hover:bg-teal-50 hover:text-teal-700 text-slate-600 border border-slate-200 transition-colors cursor-pointer"
                            >
                              + {suggestion}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Workplace Policy Tier Selection */}
                  <div className="space-y-1.5">
                    <label className="block text-[11px] font-semibold text-slate-700">
                      Workplace Policy Tier{" "}
                      <span className="text-rose-500">*</span>
                    </label>

                    {(() => {
                      const ftTiming = getTierTiming("FULL_TIME");
                      const internTiming = getTierTiming("INTERN");
                      const dirTiming = getTierTiming("DIRECTOR");

                      return (
                        <div className="grid grid-cols-3 gap-2">
                          {/* Tier 1: FULL_TIME */}
                          <button
                            type="button"
                            onClick={() => handleTierChangeInForm("FULL_TIME")}
                            className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between gap-1.5 ${
                              onboardForm.policyTierCode === "FULL_TIME"
                                ? "bg-teal-50/80 border-teal-500 ring-1 ring-teal-500/20 shadow-xs"
                                : "bg-white border-slate-200 hover:border-slate-300"
                            }`}
                          >
                            <div className="flex items-center justify-between">
                              <Shield className="w-3.5 h-3.5 text-teal-600" />
                              <span className="text-[9px] font-bold text-teal-800 bg-teal-100/60 px-1.5 py-0.5 rounded">
                                Tier 1
                              </span>
                            </div>
                            <div>
                              <span className="font-bold text-[11px] text-slate-900 block">
                                Full-Time
                              </span>
                              <span className="text-[10px] text-teal-700 font-mono font-medium block leading-tight">
                                {format12Hour(ftTiming.start)} –{" "}
                                {format12Hour(ftTiming.end)}
                              </span>
                            </div>
                          </button>

                          {/* Tier 2: INTERN */}
                          <button
                            type="button"
                            onClick={() => handleTierChangeInForm("INTERN")}
                            className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between gap-1.5 ${
                              onboardForm.policyTierCode === "INTERN"
                                ? "bg-indigo-50/80 border-indigo-500 ring-1 ring-indigo-500/20 shadow-xs"
                                : "bg-white border-slate-200 hover:border-slate-300"
                            }`}
                          >
                            <div className="flex items-center justify-between">
                              <GraduationCap className="w-3.5 h-3.5 text-indigo-600" />
                              <span className="text-[9px] font-bold text-indigo-800 bg-indigo-100/60 px-1.5 py-0.5 rounded">
                                Tier 2
                              </span>
                            </div>
                            <div>
                              <span className="font-bold text-[11px] text-slate-900 block">
                                Intern / Student
                              </span>
                              <span className="text-[10px] text-indigo-700 font-mono font-medium block leading-tight">
                                {format12Hour(internTiming.start)} –{" "}
                                {format12Hour(internTiming.end)}
                              </span>
                            </div>
                          </button>

                          {/* Tier 3: DIRECTOR */}
                          <button
                            type="button"
                            onClick={() => handleTierChangeInForm("DIRECTOR")}
                            className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between gap-1.5 ${
                              onboardForm.policyTierCode === "DIRECTOR"
                                ? "bg-amber-50/80 border-amber-500 ring-1 ring-amber-500/20 shadow-xs"
                                : "bg-white border-slate-200 hover:border-slate-300"
                            }`}
                          >
                            <div className="flex items-center justify-between">
                              <Crown className="w-3.5 h-3.5 text-amber-600" />
                              <span className="text-[9px] font-bold text-amber-800 bg-amber-100/60 px-1.5 py-0.5 rounded">
                                Tier 3
                              </span>
                            </div>
                            <div>
                              <span className="font-bold text-[11px] text-slate-900 block">
                                Director
                              </span>
                              <span className="text-[10px] text-amber-700 font-mono font-medium block leading-tight">
                                {format12Hour(dirTiming.start)} –{" "}
                                {format12Hour(dirTiming.end)}
                              </span>
                            </div>
                          </button>
                        </div>
                      );
                    })()}
                  </div>

                  {/* Shift Timings & Password */}
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[11px] font-semibold text-slate-700">
                          Shift Schedule
                        </label>
                        <span className="text-[10px] font-semibold text-teal-700 bg-teal-50 px-1.5 py-0.2 rounded border border-teal-200/60 font-mono">
                          {getShiftDurationHours(
                            onboardForm.shiftStart,
                            onboardForm.shiftEnd,
                          )}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs font-mono">
                        <input
                          type="time"
                          value={onboardForm.shiftStart}
                          onChange={(e) =>
                            setOnboardForm({
                              ...onboardForm,
                              shiftStart: e.target.value,
                            })
                          }
                          className="bg-transparent outline-none w-16"
                        />
                        <span className="text-slate-400">–</span>
                        <input
                          type="time"
                          value={onboardForm.shiftEnd}
                          onChange={(e) =>
                            setOnboardForm({
                              ...onboardForm,
                              shiftEnd: e.target.value,
                            })
                          }
                          className="bg-transparent outline-none w-16"
                        />
                      </div>
                      <span className="text-[10px] text-slate-500 font-mono block mt-1">
                        {format12Hour(onboardForm.shiftStart)} –{" "}
                        {format12Hour(onboardForm.shiftEnd)}
                      </span>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Initial Password
                      </label>
                      <div className="relative">
                        <Lock className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          required
                          value={onboardForm.initialPassword}
                          onChange={(e) =>
                            setOnboardForm({
                              ...onboardForm,
                              initialPassword: e.target.value,
                            })
                          }
                          placeholder="Welcome@123"
                          className="w-full pl-8 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono text-slate-900 focus:bg-white focus:border-teal-500 outline-none"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Info Notice */}
                  <div className="p-3 bg-slate-50 border border-slate-200/80 rounded-2xl flex items-start gap-2 text-[11px] text-slate-600">
                    <Smartphone className="w-3.5 h-3.5 text-teal-600 shrink-0 mt-0.5" />
                    <span>
                      <strong>Anti-Proxy Security:</strong> The employee will
                      use these credentials to log in on their personal mobile
                      phone or laptop. Their device ID will be permanently
                      registered on first login.
                    </span>
                  </div>

                  {/* Submit Actions */}
                  <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => setIsOnboardModalOpen(false)}
                      className="px-4 py-2 border border-slate-200 hover:bg-slate-50 text-slate-600 rounded-xl text-xs font-semibold cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={isOnboarding}
                      className="inline-flex items-center gap-1.5 bg-[#0D9488] hover:bg-teal-700 text-white px-5 py-2 rounded-xl text-xs font-semibold shadow-xs transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {isOnboarding ? (
                        <>
                          <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                          <span>Onboarding...</span>
                        </>
                      ) : (
                        <>
                          <UserPlus className="w-3.5 h-3.5" />
                          <span>Create & Onboard Employee</span>
                        </>
                      )}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        )}

        {/* ============================================================ */}
        {/* DELETE & OFFBOARD EMPLOYEE MODAL                             */}
        {/* ============================================================ */}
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
                    {employeeToDelete.designation} •{" "}
                    {employeeToDelete.department}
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
                  <span className="font-bold">
                    Permanent Offboarding Action:
                  </span>
                  <p className="text-[11px] text-amber-800 mt-0.5">
                    This will immediately revoke login credentials, disconnect
                    registered mobile devices, and remove this employee from
                    daily rosters and reports.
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
                    <span className="font-normal text-slate-400">
                      (Optional)
                    </span>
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
                      <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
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
      </main>

      {/* FOOTER */}
      <footer className="bg-white border-t border-slate-200/80 py-4 mt-6">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] text-slate-400">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-slate-600">THRM HRMS</span>
            <span>•</span>
            <span>Multi-Tier Workplace & Shift Administration</span>
          </div>
          <div>
            <span>Active HQ: </span>
            <span className="font-semibold text-slate-700">
              {config.officeName}
            </span>
          </div>
        </div>
      </footer>

      {/* MOBILE BOTTOM NAVIGATION BAR */}
      <MobileBottomNav
        currentView={currentView}
        onNavigate={onNavigate}
        showConfig={true}
      />
    </div>
  );
};
