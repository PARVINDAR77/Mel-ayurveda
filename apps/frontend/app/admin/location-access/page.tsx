'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { apiClient, getErrorMessage } from '../../../lib/api-client';
import { formatDistanceLabel, requestLiveLocation } from '../../../lib/geolocation';
import { Button } from '../../../components/ui/button';
import { Badge } from '../../../components/ui/badge';
import {
  MapPin,
  Navigation,
  ShieldCheck,
  ShieldAlert,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
  Save,
  Crosshair,
  Users,
  Clock,
  Sliders,
  XCircle,
  Wifi,
  Unlock,
  Plus,
  Trash2,
} from 'lucide-react';

interface GeofenceConfig {
  id: string;
  isEnabled: boolean;
  officeName: string;
  latitude: number | null;
  longitude: number | null;
  radiusMeters: number;
  maxAccuracyMeters: number;
  requireOfficeIp?: boolean;
  updatedAt?: string;
}

interface ExemptEmployee {
  id: string;
  employeeCode: string;
  firstName: string;
  lastName: string;
  email: string;
  role: string;
  geofenceExempt: boolean;
}

interface GeofenceAuditLog {
  id: string;
  action: 'LOGIN_GEOFENCE_ALLOWED' | 'LOGIN_GEOFENCE_BYPASSED' | 'LOGIN_GEOFENCE_BLOCKED';
  ipAddress?: string | null;
  createdAt: string;
  newState?: Record<string, any> | null;
  user?: {
    id: string;
    employeeCode: string;
    firstName: string;
    lastName: string;
    role: string;
  } | null;
}

interface WafStatusSummary {
  currentClientIp: string;
  maxFailedLoginAttempts: number;
  failedLoginWindowSeconds: number;
  banDurationMinutes: number;
  activeBannedIps: Array<{
    ip: string;
    bannedAt: string;
    expiresAt: string;
    reason: string;
    banScope?: 'AUTH_BRUTE_FORCE' | 'MANUAL_BLACKLIST';
  }>;
  whitelistedIps: string[];
  blacklistedIps: string[];
}

const LOOPBACK_IPS = new Set(['127.0.0.1', '::1', 'localhost']);
const RADIUS_PRESETS = [50, 100, 150, 250, 500];

export default function LocationAccessAdminPage() {
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isCapturingGps, setIsCapturingGps] = useState(false);
  const [isTestingLocation, setIsTestingLocation] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Editable form state
  const [isEnabled, setIsEnabled] = useState(false);
  const [officeName, setOfficeName] = useState('Melayurveda Head Office — Ahmedabad');
  const [latitudeStr, setLatitudeStr] = useState('');
  const [longitudeStr, setLongitudeStr] = useState('');
  const [radiusMeters, setRadiusMeters] = useState<number>(100);
  const [maxAccuracyMeters, setMaxAccuracyMeters] = useState<number>(0);
  const [requireOfficeIp, setRequireOfficeIp] = useState<boolean>(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);
  const [capturedAccuracy, setCapturedAccuracy] = useState<number | null>(null);

  // Live Self-Test Result
  const [testResult, setTestResult] = useState<{
    withinRadius: boolean;
    verdict: string;
    distanceMeters: number | null;
    radiusMeters: number;
    accuracyMeters: number | null;
    officeName: string;
  } | null>(null);

  // Supporting Lists
  const [exemptEmployees, setExemptEmployees] = useState<ExemptEmployee[]>([]);
  const [recentLogs, setRecentLogs] = useState<GeofenceAuditLog[]>([]);

  // WAF Office IP Whitelist & Active Bans State
  const [wafStatus, setWafStatus] = useState<WafStatusSummary | null>(null);
  const [manualWhitelistIp, setManualWhitelistIp] = useState('');
  const [isUpdatingWaf, setIsUpdatingWaf] = useState(false);

  const fetchConfig = useCallback(async () => {
    try {
      setIsLoading(true);
      setError(null);
      const [res, wafRes] = await Promise.all([
        apiClient.get('/auth/geofence-config'),
        apiClient.get('/waf/status').catch(() => ({ data: null })),
      ]);
      const cfg: GeofenceConfig | undefined = res.data?.config;
      if (cfg) {
        setIsEnabled(Boolean(cfg.isEnabled));
        setOfficeName(cfg.officeName || 'Melayurveda Head Office — Ahmedabad');
        setLatitudeStr(cfg.latitude !== null && cfg.latitude !== undefined ? String(cfg.latitude) : '');
        setLongitudeStr(cfg.longitude !== null && cfg.longitude !== undefined ? String(cfg.longitude) : '');
        setRadiusMeters(Number(cfg.radiusMeters) || 100);
        setMaxAccuracyMeters(Number(cfg.maxAccuracyMeters) || 0);
        setRequireOfficeIp(Boolean(cfg.requireOfficeIp));
        setLastUpdatedAt(cfg.updatedAt || null);
      }
      setExemptEmployees(Array.isArray(res.data?.exemptEmployees) ? res.data.exemptEmployees : []);
      setRecentLogs(Array.isArray(res.data?.recentLogs) ? res.data.recentLogs : []);
      if (wafRes?.data) {
        setWafStatus(wafRes.data);
      }
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchConfig();
  }, [fetchConfig]);

  const parsedLat = latitudeStr.trim() === '' ? null : Number(latitudeStr.trim());
  const parsedLng = longitudeStr.trim() === '' ? null : Number(longitudeStr.trim());
  const hasValidCoords =
    parsedLat !== null &&
    parsedLng !== null &&
    Number.isFinite(parsedLat) &&
    Number.isFinite(parsedLng) &&
    parsedLat >= -90 &&
    parsedLat <= 90 &&
    parsedLng >= -180 &&
    parsedLng <= 180;

  // Smart paste support: pasting "23.0468, 72.6378" from Google Maps auto-fills both inputs
  const handleLatitudeChange = (val: string) => {
    const commaMatch = val.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
    if (commaMatch) {
      setLatitudeStr(commaMatch[1]);
      setLongitudeStr(commaMatch[2]);
      return;
    }
    setLatitudeStr(val);
  };

  const handleCaptureCurrentGps = async () => {
    setError(null);
    setSuccessMsg(null);
    setIsCapturingGps(true);
    const loc = await requestLiveLocation(15000);
    setIsCapturingGps(false);

    if (!loc.ok) {
      setError(loc.message);
      return;
    }

    setLatitudeStr(String(loc.latitude));
    setLongitudeStr(String(loc.longitude));
    setCapturedAccuracy(loc.accuracyMeters);
    setSuccessMsg(
      `Captured your live GPS coordinates (${loc.latitude}, ${loc.longitude} • accuracy ±${Math.round(loc.accuracyMeters)}m). Click "Save Location Settings" to apply.`,
    );
  };

  const persistConfig = async (nextEnabled: boolean) => {
    setError(null);
    setSuccessMsg(null);

    if (nextEnabled && !hasValidCoords) {
      setError(
        'Please enter valid office Latitude and Longitude (or click "Capture My Current GPS") before turning Location-Based Login ON.',
      );
      return;
    }

    if ((latitudeStr.trim() !== '' || longitudeStr.trim() !== '') && !hasValidCoords) {
      setError('Latitude must be between -90 and 90, and Longitude must be between -180 and 180.');
      return;
    }

    try {
      setIsSaving(true);
      const res = await apiClient.put('/auth/geofence-config', {
        isEnabled: nextEnabled,
        officeName: officeName.trim() || 'Melayurveda Head Office — Ahmedabad',
        latitude: hasValidCoords ? parsedLat : null,
        longitude: hasValidCoords ? parsedLng : null,
        radiusMeters: Math.max(10, Math.min(5000, Math.round(Number(radiusMeters) || 100))),
        maxAccuracyMeters: Math.max(0, Math.min(5000, Math.round(Number(maxAccuracyMeters) || 0))),
        requireOfficeIp,
      });
      setIsEnabled(Boolean(res.data?.isEnabled));
      setLastUpdatedAt(res.data?.updatedAt || new Date().toISOString());
      setSuccessMsg(
        nextEnabled
          ? `Location-Based Login is now ACTIVE (${res.data?.radiusMeters || radiusMeters}m radius around ${res.data?.officeName || officeName}).`
          : 'Location-Based Login is now OFF. Login will not request user location permission.',
      );
      fetchConfig();
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    await persistConfig(isEnabled);
  };

  const handleToggleSwitch = async () => {
    const next = !isEnabled;
    if (next && !hasValidCoords) {
      setError(
        'Enter valid office Latitude and Longitude (or capture your current GPS) before turning Location-Based Login ON.',
      );
      return;
    }
    setIsEnabled(next);
    await persistConfig(next);
  };

  const handleTestLiveLocation = async () => {
    setError(null);
    setTestResult(null);
    setIsTestingLocation(true);
    const loc = await requestLiveLocation(15000);
    if (!loc.ok) {
      setIsTestingLocation(false);
      setError(loc.message);
      return;
    }
    try {
      const res = await apiClient.post('/auth/geofence-config/test', {
        latitude: loc.latitude,
        longitude: loc.longitude,
        accuracyMeters: loc.accuracyMeters,
      });
      setTestResult(res.data);
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsTestingLocation(false);
    }
  };

  const handleRevokeExempt = async (emp: ExemptEmployee) => {
    try {
      setRevokingId(emp.id);
      setError(null);
      await apiClient.patch(`/employees/${emp.id}`, { geofenceExempt: false });
      setSuccessMsg(
        `Removed Remote Exempt override for ${emp.firstName} ${emp.lastName} (${emp.employeeCode}). They now require office GPS login.`,
      );
      fetchConfig();
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setRevokingId(null);
    }
  };

  const handleWhitelistIp = async (ipToAdd: string) => {
    const clean = ipToAdd.trim();
    if (!clean) return;
    try {
      setIsUpdatingWaf(true);
      setError(null);
      const res = await apiClient.post('/waf/whitelist', { ip: clean });
      setSuccessMsg(res.data?.message || `Office IP [${clean}] added to trusted whitelist.`);
      setManualWhitelistIp('');
      fetchConfig();
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsUpdatingWaf(false);
    }
  };

  const handleRemoveWhitelistIp = async (ipToRemove: string) => {
    try {
      setIsUpdatingWaf(true);
      setError(null);
      const res = await apiClient.post('/waf/unwhitelist', { ip: ipToRemove });
      setSuccessMsg(res.data?.message || `IP [${ipToRemove}] removed from whitelist.`);
      fetchConfig();
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsUpdatingWaf(false);
    }
  };

  const handleUnbanIp = async (ipToUnban: string) => {
    try {
      setIsUpdatingWaf(true);
      setError(null);
      const res = await apiClient.post('/waf/unban', { ip: ipToUnban });
      setSuccessMsg(res.data?.message || `IP [${ipToUnban}] unbanned cleanly.`);
      fetchConfig();
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsUpdatingWaf(false);
    }
  };

  const formatIstTime = (iso?: string | null) => {
    if (!iso) return '—';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200/90 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs font-bold text-emerald-800 bg-emerald-50 px-2.5 py-0.5 rounded-md border border-emerald-200/80 uppercase tracking-widest">
              Panel 01: Security &amp; Access Control
            </span>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider border ${
                isEnabled
                  ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                  : 'bg-slate-100 text-slate-600 border-slate-300'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  isEnabled ? 'bg-emerald-600 animate-pulse' : 'bg-slate-400'
                }`}
              />
              {isEnabled ? `Active (${radiusMeters}m Zone)` : 'Currently OFF'}
            </span>
          </div>
          <h2 className="mt-1.5 text-2xl font-black text-slate-900 tracking-tight flex items-center gap-2">
            <MapPin className="h-6 w-6 text-emerald-700" />
            <span>Real-Time Location-Based Login (Geofence)</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Restrict staff sign-in to employees physically inside your office radius (default 100m). When OFF, login never prompts for location.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={fetchConfig}
            isLoading={isLoading}
            icon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            Refresh
          </Button>
          <Link href="/admin/employees">
            <Button variant="outline" size="sm" icon={<Users className="h-3.5 w-3.5" />}>
              Manage Staff Exemptions
            </Button>
          </Link>
        </div>
      </div>

      {/* Feedback Alerts */}
      {error && (
        <div className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs text-red-800 shadow-2xs">
          <AlertCircle className="h-4 w-4 shrink-0 text-red-600 mt-0.5" />
          <span className="font-semibold">{error}</span>
        </div>
      )}

      {successMsg && (
        <div className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-900 shadow-2xs">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 mt-0.5" />
          <span className="font-semibold">{successMsg}</span>
        </div>
      )}

      {/* MASTER ON/OFF TOGGLE CARD */}
      <div
        className={`rounded-2xl border-2 p-5 shadow-sm transition-all ${
          isEnabled
            ? 'border-emerald-400 bg-gradient-to-r from-emerald-50 via-white to-emerald-50/40'
            : 'border-slate-200 bg-white'
        }`}
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div
              className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border shadow-xs ${
                isEnabled
                  ? 'bg-emerald-800 text-amber-300 border-emerald-700'
                  : 'bg-slate-100 text-slate-500 border-slate-200'
              }`}
            >
              {isEnabled ? <ShieldCheck className="h-6 w-6" /> : <MapPin className="h-6 w-6" />}
            </div>
            <div>
              <h3 className="text-base font-black text-slate-900">
                {isEnabled
                  ? 'Office Geofence Enforcement is ON'
                  : 'Office Geofence Enforcement is OFF'}
              </h3>
              <p className="text-xs text-slate-600 mt-0.5 max-w-2xl leading-relaxed">
                {isEnabled
                  ? `Employees must share live GPS and be within ${radiusMeters} meters of ${officeName} to log in. Super Admin accounts always bypass this check so you can never be locked out.`
                  : 'Location-based login is currently disabled. The login screen will NOT ask employees for browser location permission.'}
              </p>
              {lastUpdatedAt && (
                <p className="text-[11px] font-mono text-slate-400 mt-1 flex items-center gap-1">
                  <Clock className="h-3 w-3" />
                  <span>Last updated: {formatIstTime(lastUpdatedAt)}</span>
                </p>
              )}
            </div>
          </div>

          {/* Toggle Switch Button */}
          <button
            type="button"
            disabled={isSaving || isLoading}
            onClick={handleToggleSwitch}
            className={`relative inline-flex h-10 w-24 shrink-0 items-center rounded-full p-1 transition-colors cursor-pointer disabled:opacity-50 shadow-inner ${
              isEnabled ? 'bg-emerald-700' : 'bg-slate-300'
            }`}
            aria-label="Toggle Real-Time Location-Based Login"
          >
            <span
              className={`inline-flex h-8 w-8 transform items-center justify-center rounded-full bg-white shadow-md transition-transform font-black text-[10px] ${
                isEnabled ? 'translate-x-14 text-emerald-800' : 'translate-x-0 text-slate-600'
              }`}
            >
              {isEnabled ? 'ON' : 'OFF'}
            </span>
          </button>
        </div>
      </div>

      {/* MAIN GRID: Coordinates Form + Live Distance Tester & Exempt Staff */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* LEFT (7 cols): Office Coordinates & Radius Form */}
        <form
          onSubmit={handleSaveForm}
          className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                <Sliders className="h-4 w-4 text-emerald-700" />
                <span>Office Coordinates &amp; Radius Settings</span>
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Update latitude &amp; longitude anytime, or paste directly from Google Maps (e.g. <code className="font-mono bg-slate-100 px-1 rounded">23.0468, 72.6378</code>).
              </p>
            </div>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleCaptureCurrentGps}
              isLoading={isCapturingGps}
              className="border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100 font-bold"
              icon={<Crosshair className="h-3.5 w-3.5 text-emerald-700" />}
            >
              Capture My Current GPS
            </Button>
          </div>

          <div className="space-y-4 text-xs">
            {/* Office Name */}
            <div>
              <label className="block font-bold text-slate-700 mb-1">
                Office / Branch Label *
              </label>
              <input
                type="text"
                required
                maxLength={150}
                value={officeName}
                onChange={(e) => setOfficeName(e.target.value)}
                placeholder="Melayurveda Head Office — Ahmedabad"
                className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-900 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/15"
              />
            </div>

            {/* Latitude & Longitude */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Office Latitude * <span className="text-[10px] font-normal text-slate-400">(-90 to 90)</span>
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={latitudeStr}
                  onChange={(e) => handleLatitudeChange(e.target.value)}
                  placeholder="e.g. 23.0468120"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-mono font-bold text-slate-900 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/15"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Office Longitude * <span className="text-[10px] font-normal text-slate-400">(-180 to 180)</span>
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={longitudeStr}
                  onChange={(e) => setLongitudeStr(e.target.value)}
                  placeholder="e.g. 72.6378450"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-mono font-bold text-slate-900 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/15"
                />
              </div>
            </div>

            {hasValidCoords && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2 text-[11px] text-emerald-900">
                <span className="font-mono font-bold">
                  Pin: {parsedLat!.toFixed(6)}, {parsedLng!.toFixed(6)}
                  {capturedAccuracy !== null ? ` (GPS ±${Math.round(capturedAccuracy)}m)` : ''}
                </span>
                <a
                  href={`https://www.google.com/maps?q=${parsedLat},${parsedLng}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-bold text-emerald-800 hover:text-emerald-950 hover:underline"
                >
                  <span>Verify Pin on Google Maps</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            )}

            {/* Radius & Optional Max Accuracy */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Allowed Login Radius (meters) *
                </label>
                <input
                  type="number"
                  min={10}
                  max={5000}
                  required
                  value={radiusMeters}
                  onChange={(e) => setRadiusMeters(Number(e.target.value))}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-mono font-bold text-slate-900 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/15"
                />
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {RADIUS_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setRadiusMeters(preset)}
                      className={`rounded-lg px-2 py-0.5 text-[10px] font-mono font-bold border transition cursor-pointer ${
                        radiusMeters === preset
                          ? 'bg-emerald-800 text-white border-emerald-800'
                          : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {preset}m
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Max GPS Accuracy Margin (meters){' '}
                  <span className="text-[10px] font-normal text-slate-400">(0 = Off)</span>
                </label>
                <input
                  type="number"
                  min={0}
                  max={5000}
                  value={maxAccuracyMeters}
                  onChange={(e) => setMaxAccuracyMeters(Number(e.target.value))}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-mono font-bold text-slate-900 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/15"
                />
                <p className="mt-1 text-[10px] text-slate-500 leading-snug">
                  Keep at <strong>0</strong> for office desktop PCs on Wi-Fi, or set e.g. <strong>150</strong> to require high-precision phone GPS.
                </p>
              </div>
            </div>

            {/* Optional Trusted Office IP Enforcement (Anti-GPS-Spoofing) */}
            <label className="flex items-start gap-3 rounded-xl border border-emerald-200/80 bg-emerald-50/50 p-3.5 cursor-pointer hover:bg-emerald-50 transition">
              <input
                type="checkbox"
                checked={requireOfficeIp}
                onChange={(e) => setRequireOfficeIp(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-emerald-400 text-emerald-800 focus:ring-emerald-700"
              />
              <div>
                <div className="font-bold text-slate-800 flex items-center gap-1.5">
                  <Wifi className="h-3.5 w-3.5 text-emerald-700" />
                  <span>Require Trusted Office IP (Anti-GPS-Spoofing)</span>
                </div>
                <p className="mt-0.5 text-[11px] text-slate-600 leading-snug">
                  When enabled alongside Location-Based Login, non-exempt staff must also connect from an IP listed in your{' '}
                  <strong>Office IP Whitelist</strong> (blocks spoofed browser GPS logins and token refreshes from home).
                </p>
              </div>
            </label>
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
            <Button
              type="submit"
              variant="primary"
              size="md"
              isLoading={isSaving}
              className="bg-emerald-800 hover:bg-emerald-900 text-white font-bold"
              icon={<Save className="h-4 w-4" />}
            >
              Save Location Settings
            </Button>
          </div>
        </form>

        {/* RIGHT (5 cols): Live Distance Tester + Remote-Exempt Staff */}
        <div className="lg:col-span-5 space-y-5">
          {/* Live Distance Self-Test */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3.5">
            <div>
              <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                <Navigation className="h-4 w-4 text-emerald-700" />
                <span>Live Distance Verification Test</span>
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Test your current device GPS against the saved office coordinates before turning enforcement ON.
              </p>
            </div>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleTestLiveLocation}
              isLoading={isTestingLocation}
              disabled={!hasValidCoords}
              className="w-full border-slate-300 font-bold"
              icon={<Crosshair className="h-3.5 w-3.5 text-emerald-700" />}
            >
              Test My Current Location Now
            </Button>

            {testResult && (
              <div
                className={`rounded-xl border p-3.5 text-xs space-y-1.5 ${
                  testResult.withinRadius
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
                    : 'border-rose-300 bg-rose-50 text-rose-950'
                }`}
              >
                <div className="flex items-center justify-between font-black">
                  <span className="flex items-center gap-1.5">
                    {testResult.withinRadius ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                    ) : (
                      <ShieldAlert className="h-4 w-4 text-rose-600" />
                    )}
                    <span>
                      {testResult.withinRadius
                        ? 'PASS — Within Allowed Zone'
                        : `BLOCKED — ${testResult.verdict.replace(/_/g, ' ')}`}
                    </span>
                  </span>
                  <span className="font-mono text-sm">
                    {formatDistanceLabel(testResult.distanceMeters)}
                  </span>
                </div>
                <p className="text-[11px] opacity-90">
                  Measured distance from <strong>{testResult.officeName}</strong> is{' '}
                  <strong>{formatDistanceLabel(testResult.distanceMeters)}</strong> (allowed radius:{' '}
                  <strong>{testResult.radiusMeters}m</strong>
                  {testResult.accuracyMeters !== null
                    ? ` • browser GPS accuracy ±${Math.round(testResult.accuracyMeters)}m`
                    : ''}
                  ).
                </p>
              </div>
            )}
          </div>

          {/* Remote-Exempt Employees */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                  <Users className="h-4 w-4 text-indigo-700" />
                  <span>Remote-Exempt Staff ({exemptEmployees.length})</span>
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Super Admin is always exempt. Grant or revoke per-employee Work-From-Home access below or in Employees &amp; Roles.
                </p>
              </div>
            </div>

            {exemptEmployees.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-4 text-center text-[11px] text-slate-500">
                No non-Admin staff are currently exempted. All active staff must log in inside the{' '}
                <strong>{radiusMeters}m</strong> office zone when enabled.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 max-h-56 overflow-y-auto pr-1">
                {exemptEmployees.map((emp) => (
                  <div key={emp.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 truncate">
                        {emp.firstName} {emp.lastName}{' '}
                        <span className="font-mono text-[10px] text-slate-500">({emp.employeeCode})</span>
                      </div>
                      <div className="text-[10px] text-slate-500">{emp.role}</div>
                    </div>
                    <button
                      type="button"
                      disabled={revokingId === emp.id}
                      onClick={() => handleRevokeExempt(emp)}
                      className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2 py-1 text-[10px] font-bold text-rose-700 hover:bg-rose-100 transition cursor-pointer disabled:opacity-50"
                      title="Revoke remote exemption"
                    >
                      <XCircle className="h-3 w-3" />
                      <span>Revoke</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* OFFICE IP WHITELIST & ACTIVE WAF BANS */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
          <div>
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
              <Wifi className="h-4 w-4 text-emerald-700" />
              <span>Office Wi-Fi IP Whitelist &amp; Active WAF Bans</span>
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Per-account lockout (5 wrong passwords) locks only that single user. Shared-IP brute-force protection triggers only at{' '}
              <strong>{wafStatus?.maxFailedLoginAttempts ?? 30} failed logins / 2 min</strong> (login-only, never blocking logged-in staff or Super Admin).
            </p>
          </div>

          {wafStatus?.currentClientIp && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-mono font-bold text-slate-700">
                <span>Your IP:</span>
                <span className="text-emerald-900">{wafStatus.currentClientIp}</span>
              </span>
              {wafStatus.whitelistedIps.includes(wafStatus.currentClientIp) ? (
                <Badge variant="success">Office IP Whitelisted</Badge>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  isLoading={isUpdatingWaf}
                  onClick={() => handleWhitelistIp(wafStatus.currentClientIp)}
                  className="border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100 font-bold"
                  icon={<ShieldCheck className="h-3.5 w-3.5 text-emerald-700" />}
                >
                  Whitelist This Office IP
                </Button>
              )}
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 text-xs">
          {/* Left: Trusted Office IPs */}
          <div className="space-y-3">
            <div className="font-bold text-slate-800">Trusted Office IP Whitelist (Persisted)</div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={manualWhitelistIp}
                onChange={(e) => setManualWhitelistIp(e.target.value)}
                placeholder="Enter office public IP (e.g. 150.129.206.131)"
                className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-mono text-slate-900 focus:border-emerald-700 focus:outline-none"
              />
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={!manualWhitelistIp.trim() || isUpdatingWaf}
                onClick={() => handleWhitelistIp(manualWhitelistIp)}
                className="bg-emerald-800 hover:bg-emerald-900 text-white font-bold"
                icon={<Plus className="h-3.5 w-3.5" />}
              >
                Add IP
              </Button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {(wafStatus?.whitelistedIps || [])
                .filter((ip) => !LOOPBACK_IPS.has(ip))
                .map((ip) => (
                  <span
                    key={ip}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 font-mono text-[11px] font-bold text-emerald-900"
                  >
                    <span>{ip}</span>
                    <button
                      type="button"
                      disabled={isUpdatingWaf}
                      onClick={() => handleRemoveWhitelistIp(ip)}
                      className="text-emerald-700 hover:text-rose-700 transition cursor-pointer"
                      title={`Remove ${ip} from Office Whitelist`}
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              {(wafStatus?.whitelistedIps || []).filter((ip) => !LOOPBACK_IPS.has(ip)).length === 0 && (
                <span className="text-[11px] text-slate-400">
                  No custom office public IPs added yet. Click &quot;Whitelist This Office IP&quot; while on your office Wi-Fi.
                </span>
              )}
            </div>
          </div>

          {/* Right: Active Temporarily Banned IPs */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-bold text-slate-800">
                Active Banned IPs ({wafStatus?.activeBannedIps?.length || 0})
              </span>
              {(wafStatus?.activeBannedIps?.length || 0) === 0 && (
                <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                  All Clear
                </span>
              )}
            </div>

            {!wafStatus?.activeBannedIps || wafStatus.activeBannedIps.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-3.5 text-center text-[11px] text-slate-500">
                No IP addresses are currently banned.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 rounded-xl border border-rose-200 bg-rose-50/40 max-h-44 overflow-y-auto">
                {wafStatus.activeBannedIps.map((ban) => (
                  <div key={ban.ip} className="p-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono font-black text-rose-900 text-xs">{ban.ip}</span>
                        <Badge variant="danger">
                          {ban.banScope === 'MANUAL_BLACKLIST' ? 'BLACKLISTED' : 'LOGIN BAN'}
                        </Badge>
                      </div>
                      <div className="text-[10px] text-rose-800 truncate" title={ban.reason}>
                        {ban.reason}
                      </div>
                      <div className="text-[10px] font-mono text-slate-500">
                        Expires: {formatIstTime(ban.expiresAt)}
                      </div>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isUpdatingWaf}
                      onClick={() => handleUnbanIp(ban.ip)}
                      className="shrink-0 border-rose-300 bg-white text-rose-700 hover:bg-rose-50 font-bold"
                      icon={<Unlock className="h-3 w-3" />}
                    >
                      Unban
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* RECENT GEOFENCE LOGIN AUDIT LOG */}
      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/80 px-5 py-3.5">
          <div>
            <h3 className="text-sm font-black text-slate-900">
              Recent Location-Based Login Activity (Last 30 Events)
            </h3>
            <p className="text-[11px] text-slate-500">
              Audited log of every allowed, bypassed, and blocked office geofence login verification.
            </p>
          </div>
          <Badge variant="slate">{recentLogs.length} Events</Badge>
        </div>

        {recentLogs.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-400">
            No geofence login events recorded yet. Events will appear here once Location-Based Login is turned ON and staff sign in.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-[10px] font-black uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-2.5">Timestamp (IST)</th>
                  <th className="px-4 py-2.5">Employee</th>
                  <th className="px-4 py-2.5">Verdict</th>
                  <th className="px-4 py-2.5">Distance / Allowed</th>
                  <th className="px-4 py-2.5">Coordinates &amp; GPS Accuracy</th>
                  <th className="px-4 py-2.5">IP Address</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {recentLogs.map((log) => {
                  const st = log.newState || {};
                  const isAllowed = log.action === 'LOGIN_GEOFENCE_ALLOWED';
                  const isBypassed = log.action === 'LOGIN_GEOFENCE_BYPASSED';
                  const lat = st.latitude;
                  const lng = st.longitude;
                  return (
                    <tr key={log.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                        {formatIstTime(log.createdAt)}
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="font-bold text-slate-900">
                          {log.user
                            ? `${log.user.firstName} ${log.user.lastName}`
                            : st.employeeCode || 'Staff'}
                        </div>
                        <div className="font-mono text-[10px] text-slate-500">
                          {log.user?.employeeCode || st.employeeCode || '—'} • {log.user?.role || st.role || ''}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        {isAllowed ? (
                          <Badge variant="success">ALLOWED</Badge>
                        ) : isBypassed ? (
                          <Badge variant="info">
                            {st.reason === 'SUPER_ADMIN_BYPASS' ? 'ADMIN BYPASS' : 'REMOTE EXEMPT'}
                          </Badge>
                        ) : (
                          <Badge variant="danger">
                            BLOCKED ({String(st.verdict || 'OUTSIDE').replace(/_/g, ' ')})
                          </Badge>
                        )}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px] whitespace-nowrap">
                        <span className="font-bold text-slate-900">
                          {formatDistanceLabel(st.distanceMeters)}
                        </span>
                        {st.radiusMeters ? (
                          <span className="text-slate-400"> / {st.radiusMeters}m</span>
                        ) : null}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                        {typeof lat === 'number' && typeof lng === 'number' ? (
                          <a
                            href={`https://www.google.com/maps?q=${lat},${lng}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-emerald-800 hover:underline inline-flex items-center gap-1"
                          >
                            <span>
                              {lat.toFixed(5)}, {lng.toFixed(5)}
                            </span>
                            <ExternalLink className="h-2.5 w-2.5" />
                          </a>
                        ) : (
                          <span className="text-slate-400">
                            {st.locationError || 'Not supplied'}
                          </span>
                        )}
                        {typeof st.accuracyMeters === 'number' && (
                          <span className="ml-1.5 text-[10px] text-slate-400">
                            (±{Math.round(st.accuracyMeters)}m)
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                        {log.ipAddress || '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
