'use client';

import React, { useState, useEffect } from 'react';
import { apiClient, getErrorMessage } from '../../../lib/api-client';
import { DataTable, Column } from '../../../components/ui/data-table';
import { Badge } from '../../../components/ui/badge';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/input';
import { Modal } from '../../../components/ui/modal';
import {
  UserPlus,
  RefreshCw,
  KeyRound,
  Shield,
  Power,
  Phone,
  Mail,
  AlertCircle,
  CheckCircle2,
  Users,
  ShieldCheck,
  Building2,
  Lock,
  Unlock,
  Trash2,
  Activity,
  MapPin,
} from 'lucide-react';
import { EmployeeActivityDrawer } from './employee-activity-drawer';
import { ExportButton } from '../../../components/ui/export-button';
import { runBulkBatch } from '../../../hooks/use-bulk-selection';
import { ExcelColumnDef } from '../../../lib/export-excel';
import {
  STAFF_PERMISSIONS,
  PERMISSION_CATEGORIES,
  ROLE_DEFAULT_PERMISSIONS,
  StaffPermissionKey,
} from '../../../lib/permissions';
import type { RoleType } from '../../../context/auth-context';

export default function EmployeesAdminPage() {
  const [employees, setEmployees] = useState<any[]>([]);
  const [selectedRoleFilter, setSelectedRoleFilter] = useState<string>('ALL');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [isBulkRunning, setIsBulkRunning] = useState(false);

  const handleBulkEmployeeStatus = async (selected: any[], isActive: boolean, clear: () => void) => {
    const eligible = selected.filter((emp) => emp.role !== 'SUPER_ADMIN');
    if (eligible.length === 0) {
      setError('Admin Control (SUPER_ADMIN) accounts cannot be bulk toggled.');
      return;
    }
    if (!window.confirm(`${isActive ? 'Activate' : 'Deactivate'} ${eligible.length} selected staff account(s)?`)) return;
    setIsBulkRunning(true);
    setError(null);
    try {
      const res = await runBulkBatch(eligible, (emp) =>
        apiClient.patch(`/employees/${emp.id}/status`, { isActive }),
      );
      if (res.succeeded === 0) {
        setSuccessMsg(null);
        setError(`Failed to ${isActive ? 'activate' : 'deactivate'} selected staff: ${res.errors[0] || 'Unknown error'}`);
      } else {
        setSuccessMsg(`${isActive ? 'Activated' : 'Deactivated'} ${res.succeeded} staff account(s)${res.failed ? ` (${res.failed} failed)` : ''}.`);
        if (res.failed > 0 && res.errors[0]) setError(`Partial failure: ${res.errors[0]}`);
      }
      clear();
      fetchEmployees();
    } finally {
      setIsBulkRunning(false);
    }
  };

  const handleBulkArchiveEmployees = async (selected: any[], clear: () => void) => {
    const eligible = selected.filter((emp) => emp.role !== 'SUPER_ADMIN');
    if (eligible.length === 0) {
      setError('Admin Control (SUPER_ADMIN) accounts are protected from bulk archive.');
      return;
    }
    if (!window.confirm(`Archive ${eligible.length} selected staff account(s) to the 30-day Recycle Bin?`)) return;
    setIsBulkRunning(true);
    setError(null);
    try {
      const res = await runBulkBatch(eligible, (emp) =>
        apiClient.delete(`/employees/${emp.id}`, { data: { reason: 'Bulk archived by Admin Control' } }),
      );
      if (res.succeeded === 0) {
        setSuccessMsg(null);
        setError(`Failed to archive selected staff: ${res.errors[0] || 'Unknown error'}`);
      } else {
        setSuccessMsg(`Archived ${res.succeeded} staff account(s) to Recycle Bin${res.failed ? ` (${res.failed} failed)` : ''}.`);
        if (res.failed > 0 && res.errors[0]) setError(`Partial failure: ${res.errors[0]}`);
      }
      clear();
      fetchEmployees();
    } finally {
      setIsBulkRunning(false);
    }
  };

  // Add Employee Modal
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formData, setFormData] = useState({
    firstName: '',
    lastName: '',
    email: '',
    phoneNumber: '',
    role: 'SALESPERSON',
    password: '',
    extraPermissions: [] as StaffPermissionKey[],
    geofenceExempt: false,
  });

  // Manage Custom Rights Modal (for existing staff)
  const [rightsEmployee, setRightsEmployee] = useState<any | null>(null);
  const [editExtraPermissions, setEditExtraPermissions] = useState<StaffPermissionKey[]>([]);
  const [isSavingRights, setIsSavingRights] = useState(false);

  // Reset Password Modal
  const [resetEmployee, setResetEmployee] = useState<any | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [isResetting, setIsResetting] = useState(false);

  // Delete Employee Modal
  const [deleteEmployee, setDeleteEmployee] = useState<any | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Employee Work Activity Dossier Drawer
  const [selectedDossierEmployee, setSelectedDossierEmployee] = useState<any | null>(null);
  const [isDossierOpen, setIsDossierOpen] = useState(false);

  const handleOpenDossier = (employee: any) => {
    setSelectedDossierEmployee(employee);
    setIsDossierOpen(true);
  };

  const fetchEmployees = async () => {
    try {
      setIsLoading(true);
      setError(null);
      const res = await apiClient.get('/employees?limit=100');
      setEmployees(res.data.data || []);
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchEmployees();
  }, []);

  const handleCreateEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setIsSubmitting(true);
      setError(null);

      // Clean and validate Indian phone number
      let cleanPhone = formData.phoneNumber.replace(/[\s\-\+]/g, '');
      if (cleanPhone.startsWith('91') && cleanPhone.length === 12) {
        cleanPhone = cleanPhone.slice(2);
      } else if (cleanPhone.startsWith('0') && cleanPhone.length === 11) {
        cleanPhone = cleanPhone.slice(1);
      }

      if (!/^[6-9]\d{9}$/.test(cleanPhone)) {
        setError('Mobile number must be a valid 10-digit Indian number starting with 6-9 (e.g. 9825123456).');
        setIsSubmitting(false);
        return;
      }

      const payload = {
        firstName: formData.firstName.trim(),
        lastName: formData.lastName.trim(),
        email: formData.email.trim().toLowerCase(),
        phoneNumber: cleanPhone,
        role: formData.role,
        extraPermissions: formData.role === 'SUPER_ADMIN' ? [] : formData.extraPermissions,
        geofenceExempt: formData.role === 'SUPER_ADMIN' ? true : formData.geofenceExempt,
        initialPassword: formData.password || undefined,
        password: formData.password || undefined,
      };

      const res = await apiClient.post('/employees', payload);
      const extraCount = payload.extraPermissions.length;
      const tempPassNotice = res.data?.generatedTemporaryPassword
        ? ` | One-time temporary password: ${res.data.generatedTemporaryPassword}`
        : '';
      setSuccessMsg(
        `Employee ${res.data.firstName} ${res.data.lastName} created with ID: ${res.data.employeeCode}${
          extraCount > 0 ? ` (+${extraCount} extra custom right${extraCount > 1 ? 's' : ''})` : ''
        }${tempPassNotice}`,
      );
      setIsAddModalOpen(false);
      setFormData({
        firstName: '',
        lastName: '',
        email: '',
        phoneNumber: '',
        role: 'SALESPERSON',
        password: '',
        extraPermissions: [],
        geofenceExempt: false,
      });
      fetchEmployees();
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleToggleGeofenceExempt = async (employee: any) => {
    const nextExempt = !Boolean(employee.geofenceExempt);
    try {
      setError(null);
      await apiClient.patch(`/employees/${employee.id}`, {
        geofenceExempt: nextExempt,
      });
      setEmployees((prev) =>
        prev.map((emp) =>
          emp.id === employee.id ? { ...emp, geofenceExempt: nextExempt } : emp,
        ),
      );
      setSuccessMsg(
        nextExempt
          ? `${employee.firstName} ${employee.lastName} (${employee.employeeCode}) is now Remote Exempt (can log in outside office geofence).`
          : `${employee.firstName} ${employee.lastName} (${employee.employeeCode}) now requires office GPS login when Location-Based Login is ON.`,
      );
    } catch (err: any) {
      setError(getErrorMessage(err));
    }
  };

  const handleOpenRightsModal = (employee: any) => {
    setRightsEmployee(employee);
    setEditExtraPermissions(
      Array.isArray(employee.extraPermissions)
        ? (employee.extraPermissions as StaffPermissionKey[])
        : [],
    );
  };

  const handleSaveRights = async () => {
    if (!rightsEmployee) return;
    try {
      setIsSavingRights(true);
      setError(null);
      await apiClient.patch(`/employees/${rightsEmployee.id}`, {
        extraPermissions: editExtraPermissions,
      });
      setEmployees((prev) =>
        prev.map((emp) =>
          emp.id === rightsEmployee.id
            ? { ...emp, extraPermissions: editExtraPermissions }
            : emp,
        ),
      );
      setSuccessMsg(
        `Updated custom rights for ${rightsEmployee.firstName} ${rightsEmployee.lastName} (${rightsEmployee.employeeCode}) — ${editExtraPermissions.length} extra right(s) active.`,
      );
      setRightsEmployee(null);
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsSavingRights(false);
    }
  };

  const togglePermissionKey = (
    current: StaffPermissionKey[],
    key: StaffPermissionKey,
  ): StaffPermissionKey[] => {
    return current.includes(key) ? current.filter((k) => k !== key) : [...current, key];
  };

  const handleToggleStatus = async (employee: any) => {
    try {
      const newStatus = !employee.isActive;
      await apiClient.patch(`/employees/${employee.id}/status`, {
        isActive: newStatus,
      });
      setEmployees((prev) =>
        prev.map((emp) =>
          emp.id === employee.id ? { ...emp, isActive: newStatus } : emp,
        ),
      );
      setSuccessMsg(
        `Staff member ${employee.employeeCode} (${employee.firstName} ${employee.lastName}) marked as ${newStatus ? 'ACTIVE' : 'DEACTIVATED'}`,
      );
    } catch (err: any) {
      setError(getErrorMessage(err));
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetEmployee) return;

    try {
      setIsResetting(true);
      setError(null);
      await apiClient.post(`/employees/${resetEmployee.id}/reset-password`, {
        newPassword,
        password: newPassword,
      });
      setSuccessMsg(`Password for ${resetEmployee.employeeCode} updated successfully.`);
      setResetEmployee(null);
      setNewPassword('');
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsResetting(false);
    }
  };

  const handleUnlockEmployee = async (employee: any) => {
    try {
      setError(null);
      const res = await apiClient.post(`/employees/${employee.id}/unlock`, {});
      setSuccessMsg(res.data?.message || `Account ${employee.employeeCode} has been unlocked successfully.`);
      fetchEmployees();
    } catch (err: any) {
      setError(getErrorMessage(err));
    }
  };

  const handleResetEmployeeMfa = async (employee: any) => {
    if (
      !window.confirm(
        `Reset Two-Factor Authentication (2FA) for ${employee.firstName} ${employee.lastName} (${employee.employeeCode})? Their active sessions will be revoked and they can log in with password to re-enroll 2FA.`,
      )
    ) {
      return;
    }
    try {
      setError(null);
      const res = await apiClient.post(`/employees/${employee.id}/reset-mfa`, {});
      setSuccessMsg(
        res.data?.message || `2FA has been reset for ${employee.employeeCode}.`,
      );
      fetchEmployees();
    } catch (err: any) {
      setError(getErrorMessage(err));
    }
  };

  const handleDeleteEmployee = async () => {
    if (!deleteEmployee) return;

    try {
      setIsDeleting(true);
      setError(null);
      await apiClient.delete(`/employees/${deleteEmployee.id}`);
      setEmployees((prev) => prev.filter((emp) => emp.id !== deleteEmployee.id));
      setSuccessMsg(
        `Staff member ${deleteEmployee.employeeCode} (${deleteEmployee.firstName} ${deleteEmployee.lastName}) has been permanently deleted.`,
      );
      setDeleteEmployee(null);
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsDeleting(false);
    }
  };

  const filteredEmployees = React.useMemo(() => {
    if (selectedRoleFilter === 'ALL') return employees;
    return employees.filter((e) => e.role === selectedRoleFilter);
  }, [employees, selectedRoleFilter]);

  const columns: Column<any>[] = [
    {
      key: 'employeeCode',
      header: 'Employee ID',
      render: (item) => (
        <button
          type="button"
          onClick={() => handleOpenDossier(item)}
          className="font-mono font-bold text-xs text-emerald-900 bg-emerald-50 hover:bg-emerald-100/80 px-2.5 py-1 rounded-md border border-emerald-200/80 transition cursor-pointer flex items-center gap-1.5 shadow-2xs group"
          title="Inspect Staff Performance Dossier"
        >
          <Activity className="h-3 w-3 text-emerald-700 group-hover:scale-110 transition-transform" />
          <span>{item.employeeCode}</span>
        </button>
      ),
    },
    {
      key: 'name',
      header: 'Full Name & Email',
      render: (item) => (
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => handleOpenDossier(item)}
            className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-100 hover:bg-emerald-200 text-emerald-800 font-bold text-xs border border-emerald-200 transition cursor-pointer"
            title="Inspect Staff Performance Dossier"
          >
            {item.firstName[0]}
            {item.lastName[0]}
          </button>
          <div>
            <button
              type="button"
              onClick={() => handleOpenDossier(item)}
              className="font-bold text-slate-900 text-xs block leading-snug hover:text-emerald-700 transition cursor-pointer text-left"
            >
              {item.firstName} {item.lastName}
            </button>
            <div className="flex items-center gap-1 text-[11px] text-slate-500 font-mono">
              <Mail className="h-3 w-3 text-slate-400" />
              <span>{item.email}</span>
            </div>
          </div>
        </div>
      ),
    },
    {
      key: 'role',
      header: 'Assigned Panel & Role',
      render: (item) => {
        const extraCount = Array.isArray(item.extraPermissions) ? item.extraPermissions.length : 0;
        return (
          <div className="space-y-1">
            <Badge variant="role">{item.role}</Badge>
            {extraCount > 0 && item.role !== 'SUPER_ADMIN' && (
              <button
                type="button"
                onClick={() => handleOpenRightsModal(item)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-bold transition cursor-pointer"
                title="View or edit additional custom rights"
              >
                <ShieldCheck className="h-3 w-3 text-amber-700" />
                +{extraCount} Extra {extraCount === 1 ? 'Right' : 'Rights'}
              </button>
            )}
          </div>
        );
      },
    },
    {
      key: 'phoneNumber',
      header: 'Direct Phone',
      render: (item) => (
        <div className="flex items-center gap-1.5 text-xs text-slate-600 font-mono">
          <Phone className="h-3 w-3 text-slate-400" />
          <span>{item.phoneNumber || 'N/A'}</span>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Session Status',
      render: (item) => {
        const isLocked = item.lockoutUntil && new Date(item.lockoutUntil) > new Date();
        const remainingMinutes = isLocked
          ? Math.max(1, Math.ceil((new Date(item.lockoutUntil).getTime() - Date.now()) / 60000))
          : 0;

        return (
          <div className="space-y-1">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                item.isActive
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  : 'bg-red-50 text-red-700 border border-red-200'
              }`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${item.isActive ? 'bg-emerald-500' : 'bg-red-500'}`} />
              {item.isActive ? 'Active' : 'Deactivated'}
            </span>

            {item.totpEnabled && (
              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md">
                <ShieldCheck className="h-3 w-3 text-emerald-600" />
                2FA Active
              </span>
            )}

            {isLocked && (
              <span className="flex items-center gap-1 text-[10px] font-bold text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-md font-mono animate-pulse">
                🔒 Locked ({remainingMinutes}m left)
              </span>
            )}
          </div>
        );
      },
    },
    {
      key: 'actions',
      header: 'Credentials & Access',
      className: 'text-right',
      render: (item) => {
        const isLocked = item.lockoutUntil && new Date(item.lockoutUntil) > new Date();

        return (
          <div className="flex items-center justify-end gap-1.5">
            {item.totpEnabled && (
              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md">
                <ShieldCheck className="h-3 w-3 text-emerald-600" />
                2FA Active
              </span>
            )}

            {isLocked && (
              <button
                onClick={() => handleUnlockEmployee(item)}
                className="flex items-center gap-1 rounded-lg border border-rose-300 bg-rose-100 px-2 py-1 text-xs font-bold text-rose-800 hover:bg-rose-200 transition shadow-2xs cursor-pointer animate-pulse"
                title="Manually Unlock Employee Account & Clear Lockout"
              >
                <Unlock className="h-3.5 w-3.5 text-rose-700" />
                <span>Unlock</span>
              </button>
            )}
            <button
              onClick={() => handleOpenDossier(item)}
              className="flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50/70 px-2 py-1 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 hover:text-emerald-900 transition shadow-2xs"
              title="Inspect Work Activity & Output Dossier"
            >
              <Activity className="h-3.5 w-3.5 text-emerald-700" />
              <span className="hidden sm:inline">Inspect</span>
            </button>
            {item.role !== 'SUPER_ADMIN' && (
              <>
                <button
                  type="button"
                  onClick={() => handleToggleGeofenceExempt(item)}
                  className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-semibold transition shadow-2xs cursor-pointer ${
                    item.geofenceExempt
                      ? 'border-indigo-300 bg-indigo-50 text-indigo-800 hover:bg-indigo-100'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                  title={
                    item.geofenceExempt
                      ? 'Remote Exempt active — Click to require office GPS login'
                      : 'Office GPS required when enabled — Click to allow Remote / WFH login'
                  }
                >
                  <MapPin className={`h-3.5 w-3.5 ${item.geofenceExempt ? 'text-indigo-700' : 'text-slate-400'}`} />
                  <span className="hidden xl:inline">{item.geofenceExempt ? 'Remote OK' : 'Office GPS'}</span>
                </button>
                <button
                  onClick={() => handleOpenRightsModal(item)}
                  className="flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50/70 px-2 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-100 transition shadow-2xs cursor-pointer"
                  title="Add or Manage Additional Custom Rights"
                >
                  <ShieldCheck className="h-3.5 w-3.5 text-amber-700" />
                  <span className="hidden sm:inline">Rights</span>
                </button>
              </>
            )}
            {item.totpEnabled && item.role !== 'SUPER_ADMIN' && (
              <button
                type="button"
                onClick={() => handleResetEmployeeMfa(item)}
                className="flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-100 transition shadow-2xs cursor-pointer"
                title="Emergency Recovery: Reset Employee 2FA (lost Authenticator device)"
              >
                <Shield className="h-3.5 w-3.5 text-amber-700" />
                <span className="hidden xl:inline">Reset 2FA</span>
              </button>
            )}
            <button
              onClick={() => setResetEmployee(item)}
              className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-600 hover:bg-slate-50 hover:text-slate-900 transition shadow-2xs"
              title="Reset Password"
            >
              <KeyRound className="h-3.5 w-3.5 text-amber-600" />
              <span className="hidden sm:inline">Reset</span>
            </button>
            <button
              onClick={() => handleToggleStatus(item)}
              className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-xs transition shadow-2xs ${
                item.isActive
                  ? 'border-red-200 bg-red-50/50 text-red-700 hover:bg-red-100/60'
                  : 'border-emerald-200 bg-emerald-50/50 text-emerald-700 hover:bg-emerald-100/60'
              }`}
              title={item.isActive ? 'Deactivate Account' : 'Activate Account'}
            >
              <Power className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{item.isActive ? 'Suspend' : 'Activate'}</span>
            </button>
            <button
              onClick={() => setDeleteEmployee(item)}
              className="flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2 py-1 text-xs text-red-600 hover:bg-red-50 hover:text-red-800 transition shadow-2xs"
              title="Delete Employee Record"
            >
              <Trash2 className="h-3.5 w-3.5 text-red-600" />
              <span className="hidden sm:inline">Delete</span>
            </button>
          </div>
        );
      },
    },
  ];

  const employeesExportColumns: ExcelColumnDef[] = [
    { header: 'Employee Code', accessor: 'employeeCode' },
    { header: 'Full Name', accessor: (it: any) => `${it.firstName || ''} ${it.lastName || ''}`.trim() },
    { header: 'Corporate Email', accessor: 'email' },
    { header: 'Phone Number', accessor: 'phoneNumber' },
    { header: 'RBAC Role', accessor: 'role' },
    { header: 'Account Status', accessor: (it: any) => (it.isActive ? 'ACTIVE' : 'SUSPENDED') },
    { header: 'Lockout State', accessor: (it: any) => (it.lockoutUntil && new Date(it.lockoutUntil) > new Date() ? 'LOCKED_OUT' : 'CLEARED') },
    { header: 'Failed Attempts', accessor: (it: any) => Number(it.failedLoginAttempts || 0) },
    { header: 'Created Date', accessor: (it: any) => it.createdAt ? new Date(it.createdAt).toLocaleDateString('en-IN') : '' },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200/90 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs font-bold text-emerald-800 bg-emerald-50 px-2.5 py-0.5 rounded-md border border-emerald-200/80 uppercase tracking-widest">
              Panel 01: Employee Administration
            </span>
          </div>
          <h2 className="mt-1.5 text-2xl font-black text-slate-900 tracking-tight">
            Employee Administration & RBAC Credentials
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Manage corporate staff, auto-sequential ID generation, role permissions, and system access.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <ExportButton
            data={filteredEmployees}
            columns={employeesExportColumns}
            fileName="Melayurveda_Employees_Directory"
            sheetName="Employees Directory"
          />
          <Button
            variant="outline"
            size="sm"
            onClick={fetchEmployees}
            isLoading={isLoading}
            icon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            Refresh
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => setIsAddModalOpen(true)}
            icon={<UserPlus className="h-3.5 w-3.5" />}
            className="bg-emerald-800 hover:bg-emerald-900 text-white font-semibold"
          >
            + Add New Employee
          </Button>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-700">
          <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
          <span>{error}</span>
        </div>
      )}

      {successMsg && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-800">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            <span className="font-medium">{successMsg}</span>
          </div>
          <button onClick={() => setSuccessMsg(null)} className="font-bold text-emerald-700 hover:text-emerald-900">
            ✕
          </button>
        </div>
      )}

      {/* Role Filter Tabs - Executive Segmented Pill Group (Zero Native Scrollbar) */}
      <div className="bg-slate-100/80 p-1.5 rounded-2xl border border-slate-200/80 flex flex-wrap items-center gap-1.5 md:gap-2 shadow-2xs">
        {[
          { key: 'ALL', label: 'All Staff Roles', panel: null, count: employees.length },
          {
            key: 'SALESPERSON',
            label: 'Sales Consultants',
            panel: 'Panel 02',
            count: employees.filter((e) => e.role === 'SALESPERSON').length,
          },
          {
            key: 'APPROVAL_OFFICER',
            label: 'Confirmation Team',
            panel: 'Panel 03',
            count: employees.filter((e) => e.role === 'APPROVAL_OFFICER').length,
          },
          {
            key: 'BILLING_EXECUTIVE',
            label: 'Billing & Stock Desk',
            panel: 'Panel 04',
            count: employees.filter((e) => e.role === 'BILLING_EXECUTIVE').length,
          },
          {
            key: 'MANAGEMENT',
            label: 'Courier Tracking',
            panel: 'Panel 05',
            count: employees.filter((e) => e.role === 'MANAGEMENT').length,
          },
          {
            key: 'FOLLOWUP_EXECUTIVE',
            label: 'Resell Team',
            panel: 'Panel 06',
            count: employees.filter((e) => e.role === 'FOLLOWUP_EXECUTIVE').length,
          },
          {
            key: 'SUPER_ADMIN',
            label: 'Admin Control',
            panel: 'Panel 01',
            count: employees.filter((e) => e.role === 'SUPER_ADMIN').length,
          },
        ].map((tab) => {
          const isActive = selectedRoleFilter === tab.key;
          return (
            <button
              key={tab.key}
              onClick={() => setSelectedRoleFilter(tab.key)}
              className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer select-none ${
                isActive
                  ? 'bg-emerald-800 text-white shadow-sm ring-1 ring-emerald-900/10'
                  : 'bg-white/80 hover:bg-white text-slate-700 hover:text-slate-900 border border-slate-200/80 shadow-2xs hover:shadow-xs'
              }`}
            >
              <span>{tab.label}</span>
              {tab.panel && (
                <span
                  className={`text-[9px] font-mono px-1.5 py-0.5 rounded ${
                    isActive
                      ? 'bg-emerald-900/80 text-emerald-300 border border-emerald-700/50'
                      : 'bg-slate-100 text-slate-500 border border-slate-200/60'
                  }`}
                >
                  {tab.panel}
                </span>
              )}
              <span
                className={`text-[10px] font-mono font-bold px-1.5 py-0.2 rounded-full ${
                  isActive
                    ? 'bg-emerald-950 text-emerald-200'
                    : 'bg-slate-100 text-slate-600'
                }`}
              >
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Employees Table */}
      <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm">
        <DataTable
          columns={columns}
          data={filteredEmployees}
          searchKeys={['firstName', 'lastName', 'email', 'employeeCode', 'phoneNumber']}
          searchPlaceholder="Search employees by email, name, phone or ID..."
          isLoading={isLoading}
          selectable
          bulkItemLabel="employee"
          isRowSelectable={(emp) => emp.role !== 'SUPER_ADMIN'}
          emptyMessage="No employees found matching filter criteria."
          exportConfig={{
            fileName: 'Melayurveda_Employees_Directory',
            sheetName: 'Employees Directory',
            columns: employeesExportColumns,
          }}
          bulkActions={(selected, clear) => (
            <>
              <button
                type="button"
                disabled={isBulkRunning}
                onClick={() => handleBulkEmployeeStatus(selected, true, clear)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition disabled:opacity-50 cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Activate</span>
              </button>
              <button
                type="button"
                disabled={isBulkRunning}
                onClick={() => handleBulkEmployeeStatus(selected, false, clear)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-emerald-950 text-xs font-bold transition disabled:opacity-50 cursor-pointer"
              >
                <Power className="w-3.5 h-3.5" />
                <span>Deactivate</span>
              </button>
              <button
                type="button"
                disabled={isBulkRunning}
                onClick={() => handleBulkArchiveEmployees(selected, clear)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600/80 hover:bg-red-600 text-white text-xs font-bold transition disabled:opacity-50 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Archive</span>
              </button>
            </>
          )}
        />
      </div>

      {/* Add Employee Modal */}
      <Modal
        isOpen={isAddModalOpen}
        onClose={() => setIsAddModalOpen(false)}
        title="Provision New Corporate Staff Member"
        description="Creates an authorized user account with primary role rights plus optional custom module rights."
        maxWidth="2xl"
      >
        <form onSubmit={handleCreateEmployee} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="First Name"
              value={formData.firstName}
              onChange={(e) => setFormData({ ...formData, firstName: e.target.value })}
              placeholder="e.g. Ramesh"
              required
            />
            <Input
              label="Last Name"
              value={formData.lastName}
              onChange={(e) => setFormData({ ...formData, lastName: e.target.value })}
              placeholder="e.g. Patel"
              required
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Corporate Email Address"
              type="email"
              value={formData.email}
              onChange={(e) => setFormData({ ...formData, email: e.target.value })}
              placeholder="name@melayurveda.com"
              leftIcon={<Mail className="h-4 w-4" />}
              required
            />
            <Input
              label="Mobile Number (10-Digit Indian Mobile)"
              value={formData.phoneNumber}
              onChange={(e) => setFormData({ ...formData, phoneNumber: e.target.value })}
              placeholder="e.g. 9825123456"
              leftIcon={<Phone className="h-4 w-4" />}
              required
            />
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700">
              Assigned Organizational Role (Primary Main Rights)
            </label>
            <select
              value={formData.role}
              onChange={(e) => {
                const nextRole = e.target.value as RoleType;
                const nextDefaults = ROLE_DEFAULT_PERMISSIONS[nextRole] || [];
                setFormData({
                  ...formData,
                  role: nextRole,
                  extraPermissions:
                    nextRole === 'MANAGEMENT'
                      ? []
                      : formData.extraPermissions.filter((k) => !nextDefaults.includes(k)),
                });
              }}
              className="block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-700"
            >
              <option value="SALESPERSON">Panel 02: Salesperson (Ayurvedic Tele-Sales • 0% Source Leak)</option>
              <option value="APPROVAL_OFFICER">Panel 03: Confirmation Team (Order Verification & Clearance)</option>
              <option value="BILLING_EXECUTIVE">Panel 04: Billing & Stock Executive (GST Tax Invoices & Stock • MEL-BIL-)</option>
              <option value="MANAGEMENT">Panel 05: Courier Tracking (Dashboard, Out for Delivery, NDR &amp; Re-attempts, RTO Orders, Remark &amp; Follow-up)</option>
              <option value="FOLLOWUP_EXECUTIVE">Panel 06: Resell Team (Patient Wellness, Care & Refills • MEL-FLW-)</option>
              <option value="SUPER_ADMIN">Panel 01: Admin Control (Executive Organization Control)</option>
            </select>
          </div>

          {/* Custom Additive Rights Picker */}
          {formData.role === 'MANAGEMENT' ? (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 space-y-2.5">
              <div className="text-xs font-black text-emerald-950 flex items-center gap-1.5">
                <ShieldCheck className="h-4 w-4 text-emerald-700" />
                Courier Tracking Panel Scope (Fixed 5 Sections Only)
              </div>
              <p className="text-[11px] text-emerald-800">
                Accounts created in Panel 05: Courier Tracking strictly see only these 5 operational sections:
              </p>
              <div className="flex flex-wrap gap-1.5">
                {[
                  'Dashboard',
                  'Out for Delivery',
                  'NDR & Re-attempts',
                  'RTO Orders',
                  'Remark & Follow-up',
                ].map((label) => (
                  <span
                    key={label}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white text-emerald-900 border border-emerald-300 text-[11px] font-bold shadow-2xs"
                  >
                    ✓ {label}
                  </span>
                ))}
              </div>
            </div>
          ) : formData.role !== 'SUPER_ADMIN' ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-black text-slate-900 flex items-center gap-1.5">
                    <ShieldCheck className="h-4 w-4 text-emerald-700" />
                    Additional Custom Rights (Optional)
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Main role rights are included automatically. Select any extra modules this staff member should access.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {formData.extraPermissions.length > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-black">
                      +{formData.extraPermissions.length} Extra Selected
                    </span>
                  )}
                  {formData.extraPermissions.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setFormData({ ...formData, extraPermissions: [] })}
                      className="text-[11px] font-bold text-slate-500 hover:text-rose-600 cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>

              {/* Included Default Rights Chips */}
              <label className="flex items-start gap-2 rounded-lg border border-indigo-200 bg-indigo-50/60 p-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={formData.geofenceExempt}
                  onChange={(e) =>
                    setFormData({ ...formData, geofenceExempt: e.target.checked })
                  }
                  className="mt-0.5 h-3.5 w-3.5 rounded border-indigo-300 text-indigo-700 focus:ring-indigo-600"
                />
                <span className="text-[11px] leading-snug text-indigo-950">
                  <strong className="block">Exempt from Office GPS Geofence (Work from Home / Field Staff)</strong>
                  Allow this employee to log in from outside the configured office radius even when Location-Based Login is ON.
                </span>
              </label>

              <div className="flex flex-wrap items-center gap-1.5 pb-2 border-b border-slate-200/80">
                <span className="text-[10px] font-bold uppercase text-slate-500 mr-1">
                  Included Main Rights:
                </span>
                {(ROLE_DEFAULT_PERMISSIONS[formData.role as RoleType] || []).map((defKey) => {
                  const meta = STAFF_PERMISSIONS.find((p) => p.key === defKey);
                  if (!meta) return null;
                  return (
                    <span
                      key={defKey}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-100/80 text-emerald-900 border border-emerald-200 text-[10px] font-bold"
                    >
                      ✓ {meta.label}
                    </span>
                  );
                })}
              </div>

              {/* Extra Rights Checkboxes by Category */}
              <div className="max-h-56 overflow-y-auto pr-1 space-y-3">
                {PERMISSION_CATEGORIES.map((category) => {
                  const defaultKeys = ROLE_DEFAULT_PERMISSIONS[formData.role as RoleType] || [];
                  const extraOptions = STAFF_PERMISSIONS.filter(
                    (p) => p.category === category && !defaultKeys.includes(p.key),
                  );
                  if (extraOptions.length === 0) return null;

                  return (
                    <div key={category} className="space-y-1.5">
                      <div className="text-[10px] font-black uppercase tracking-wider text-slate-500">
                        {category}
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {extraOptions.map((perm) => {
                          const checked = formData.extraPermissions.includes(perm.key);
                          return (
                            <label
                              key={perm.key}
                              className={`flex items-start gap-2 rounded-lg border p-2 cursor-pointer transition ${
                                checked
                                  ? 'bg-emerald-50 border-emerald-400 shadow-2xs'
                                  : 'bg-white border-slate-200 hover:border-slate-300'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setFormData({
                                    ...formData,
                                    extraPermissions: togglePermissionKey(
                                      formData.extraPermissions,
                                      perm.key,
                                    ),
                                  })
                                }
                                className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                              />
                              <div className="min-w-0">
                                <div className="text-[11px] font-bold text-slate-900 flex items-center gap-1.5 flex-wrap">
                                  <span>{perm.label}</span>
                                  {perm.sensitive && (
                                    <span className="text-[9px] font-black uppercase px-1.5 py-0.2 rounded bg-amber-100 text-amber-900 border border-amber-300">
                                      Sensitive
                                    </span>
                                  )}
                                </div>
                                <div className="text-[10px] text-slate-500 leading-tight mt-0.5">
                                  {perm.description}
                                </div>
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-emerald-900 font-medium">
              Admin Control accounts automatically receive full unrestricted access across all ERP modules.
            </div>
          )}

          <Input
            label="Initial Account Password"
            type="password"
            value={formData.password}
            onChange={(e) => setFormData({ ...formData, password: e.target.value })}
            placeholder="Minimum 10 characters with upper, lower, number, symbol"
            leftIcon={<Lock className="h-4 w-4" />}
            required
          />

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setIsAddModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              isLoading={isSubmitting}
              className="bg-emerald-800 hover:bg-emerald-900 text-white font-semibold"
            >
              Provision Account
            </Button>
          </div>
        </form>
      </Modal>

      {/* Manage Custom Staff Rights Modal */}
      <Modal
        isOpen={!!rightsEmployee}
        onClose={() => setRightsEmployee(null)}
        title={`Manage Custom Rights — ${rightsEmployee?.firstName || ''} ${rightsEmployee?.lastName || ''} (${rightsEmployee?.employeeCode || ''})`}
        description="Add or revoke additional module rights on top of this employee's primary organizational role. Changes take effect immediately."
        maxWidth="2xl"
      >
        {rightsEmployee && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-xs">
              <div className="flex items-center gap-2">
                <span className="font-semibold text-slate-500">Primary Role:</span>
                <Badge variant="role">{rightsEmployee.role}</Badge>
              </div>
              <div className="flex items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 font-black text-[11px]">
                  +{editExtraPermissions.length} Extra Rights Active
                </span>
                {editExtraPermissions.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setEditExtraPermissions([])}
                    className="text-[11px] font-bold text-slate-500 hover:text-rose-600 cursor-pointer"
                  >
                    Clear All
                  </button>
                )}
              </div>
            </div>

            {/* Included Default Rights */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] font-bold uppercase text-slate-500 mr-1">
                Default Main Rights:
              </span>
              {(ROLE_DEFAULT_PERMISSIONS[rightsEmployee.role as RoleType] || []).map((defKey) => {
                const meta = STAFF_PERMISSIONS.find((p) => p.key === defKey);
                if (!meta) return null;
                return (
                  <span
                    key={defKey}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-100/80 text-emerald-900 border border-emerald-200 text-[10px] font-bold"
                  >
                    ✓ {meta.label}
                  </span>
                );
              })}
            </div>

            {/* Extra Rights Grid */}
            {rightsEmployee.role === 'MANAGEMENT' ? (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 space-y-2 text-xs">
                <div className="font-black text-emerald-950">
                  Courier Tracking Panel is Locked to 5 Sections Only
                </div>
                <p className="text-emerald-800">
                  This panel only shows Dashboard, Out for Delivery, NDR &amp; Re-attempts, RTO Orders, and Remark &amp; Follow-up. No other ERP modules are exposed.
                </p>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {[
                    'Dashboard',
                    'Out for Delivery',
                    'NDR & Re-attempts',
                    'RTO Orders',
                    'Remark & Follow-up',
                  ].map((label) => (
                    <span
                      key={label}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white text-emerald-900 border border-emerald-300 text-[11px] font-bold"
                    >
                      ✓ {label}
                    </span>
                  ))}
                </div>
              </div>
            ) : (
            <div className="max-h-72 overflow-y-auto pr-1 space-y-3 border-t border-slate-100 pt-3">
              {PERMISSION_CATEGORIES.map((category) => {
                const defaultKeys = ROLE_DEFAULT_PERMISSIONS[rightsEmployee.role as RoleType] || [];
                const extraOptions = STAFF_PERMISSIONS.filter(
                  (p) => p.category === category && !defaultKeys.includes(p.key),
                );
                if (extraOptions.length === 0) return null;

                return (
                  <div key={category} className="space-y-1.5">
                    <div className="text-[10px] font-black uppercase tracking-wider text-slate-500">
                      {category}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {extraOptions.map((perm) => {
                        const checked = editExtraPermissions.includes(perm.key);
                        return (
                          <label
                            key={perm.key}
                            className={`flex items-start gap-2 rounded-lg border p-2.5 cursor-pointer transition ${
                              checked
                                ? 'bg-emerald-50 border-emerald-400 shadow-2xs'
                                : 'bg-white border-slate-200 hover:border-slate-300'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setEditExtraPermissions((prev) =>
                                  togglePermissionKey(prev, perm.key),
                                )
                              }
                              className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                            />
                            <div className="min-w-0">
                              <div className="text-[11px] font-bold text-slate-900 flex items-center gap-1.5 flex-wrap">
                                <span>{perm.label}</span>
                                {perm.sensitive && (
                                  <span className="text-[9px] font-black uppercase px-1.5 py-0.2 rounded bg-amber-100 text-amber-900 border border-amber-300">
                                    Sensitive
                                  </span>
                                )}
                              </div>
                              <div className="text-[10px] text-slate-500 leading-tight mt-0.5">
                                {perm.description}
                              </div>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
            )}

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setRightsEmployee(null)}
                disabled={isSavingRights}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={handleSaveRights}
                isLoading={isSavingRights}
                className="bg-emerald-800 hover:bg-emerald-900 text-white font-semibold"
              >
                Save Custom Rights
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Reset Password Modal */}
      <Modal
        isOpen={!!resetEmployee}
        onClose={() => setResetEmployee(null)}
        title={`Reset Password for ${resetEmployee?.employeeCode}`}
        description={`Set a new secure credential for ${resetEmployee?.firstName} ${resetEmployee?.lastName} (${resetEmployee?.email}).`}
      >
        <form onSubmit={handleResetPassword} className="space-y-4">
          <Input
            label="New Password"
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="Min 10 chars: uppercase, lowercase, number & symbol"
            leftIcon={<KeyRound className="h-4 w-4" />}
            required
          />

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setResetEmployee(null)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              isLoading={isResetting}
              className="bg-emerald-800 hover:bg-emerald-900 text-white font-semibold"
            >
              Update Password
            </Button>
          </div>
        </form>
      </Modal>

      {/* Delete Employee Confirmation Modal */}
      <Modal
        isOpen={!!deleteEmployee}
        onClose={() => setDeleteEmployee(null)}
        title="Delete Employee Record"
        description="Permanently remove staff credentials and access privileges from Melayurveda CRM."
      >
        <div className="space-y-4 text-xs">
          <div className="rounded-xl border border-red-200 bg-red-50/80 p-3.5 text-red-900">
            <p className="font-bold text-sm">
              Confirm deletion of {deleteEmployee?.firstName} {deleteEmployee?.lastName} ({deleteEmployee?.employeeCode})?
            </p>
            <p className="mt-1 text-xs text-red-700">
              Role: <span className="font-semibold">{deleteEmployee?.role}</span> | Email: <span className="font-semibold">{deleteEmployee?.email}</span>
            </p>
            <p className="mt-2 text-[11px] text-red-600 font-medium">
              ⚠️ Warning: This will permanently revoke all active login sessions, invalidate refresh tokens, and remove this employee from the system.
            </p>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setDeleteEmployee(null)}
              disabled={isDeleting}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="danger"
              size="sm"
              onClick={handleDeleteEmployee}
              isLoading={isDeleting}
              className="bg-red-600 hover:bg-red-700 text-white font-semibold"
            >
              Yes, Delete Permanently
            </Button>
          </div>
        </div>
      </Modal>

      {/* Staff Performance Dossier & Work Activity Drawer */}
      <EmployeeActivityDrawer
        isOpen={isDossierOpen}
        onClose={() => {
          setIsDossierOpen(false);
          setSelectedDossierEmployee(null);
        }}
        employee={selectedDossierEmployee}
        onResetPassword={(emp) => {
          setIsDossierOpen(false);
          setResetEmployee(emp);
        }}
        onToggleStatus={handleToggleStatus}
      />
    </div>
  );
}
