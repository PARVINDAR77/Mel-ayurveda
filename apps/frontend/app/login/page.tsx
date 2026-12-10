'use client';

import React, { useState, Suspense, useEffect } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { useAuth } from '../../context/auth-context';
import { apiClient } from '../../lib/api-client';
import { formatDistanceLabel, requestLiveLocation } from '../../lib/geolocation';
import { Button } from '../../components/ui/button';
import {
  Sparkles,
  ShieldCheck,
  ShieldAlert,
  Lock,
  Mail,
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Check,
  PhoneCall,
  ClipboardCheck,
  FileCheck2,
  FileText,
  Boxes,
  KeyRound,
  Clock,
  HeartHandshake,
  Eye,
  EyeOff,
  Layers,
  MapPin,
  Navigation,
} from 'lucide-react';

interface SeededPersona {
  role: string;
  name: string;
  panelLabel: string;
  roleDisplayName: string;
  code: string;
  email: string;
  pass: string;
  badgeBg: string;
  badgeText: string;
  iconBg: string;
  iconColor: string;
  iconBorder: string;
  icon: React.ReactNode;
}

const SHOW_DEMO_LOGINS = process.env.NODE_ENV !== 'production';

const SEEDED_PERSONAS: SeededPersona[] = SHOW_DEMO_LOGINS
  ? [
  {
    role: 'SUPER_ADMIN',
    panelLabel: 'Panel 01',
    roleDisplayName: 'Admin Control',
    name: 'Executive Admin',
    code: 'MEL-ADM-001',
    email: 'admin@melayurveda.com',
    pass: 'Melayurveda@Admin2026!',
    badgeBg: 'bg-emerald-100/80',
    badgeText: 'text-emerald-800',
    iconBg: 'bg-emerald-50',
    iconColor: 'text-emerald-700',
    iconBorder: 'border-emerald-200/80',
    icon: <ShieldCheck className="h-4 w-4" />,
  },
  {
    role: 'SALESPERSON',
    panelLabel: 'Panel 02',
    roleDisplayName: 'Sales Consultant',
    name: 'Ramesh Patel',
    code: 'MEL-SAL-001',
    email: 'ramesh.patel@melayurveda.com',
    pass: 'BrandNewRameshPassword2026!',
    badgeBg: 'bg-blue-100/80',
    badgeText: 'text-blue-800',
    iconBg: 'bg-blue-50',
    iconColor: 'text-blue-700',
    iconBorder: 'border-blue-200/80',
    icon: <PhoneCall className="h-4 w-4" />,
  },
  {
    role: 'APPROVAL_OFFICER',
    panelLabel: 'Panel 03',
    roleDisplayName: 'Confirmation Team',
    name: 'Amit Desai',
    code: 'MEL-APR-001',
    email: 'amit.desai@melayurveda.com',
    pass: 'ApprovalPassword2026!',
    badgeBg: 'bg-purple-100/80',
    badgeText: 'text-purple-800',
    iconBg: 'bg-purple-50',
    iconColor: 'text-purple-700',
    iconBorder: 'border-purple-200/80',
    icon: <FileCheck2 className="h-4 w-4" />,
  },
  {
    role: 'BILLING_EXECUTIVE',
    panelLabel: 'Panel 04',
    roleDisplayName: 'Billing Desk',
    name: 'Ram Patel',
    code: 'MEL-BIL-001',
    email: 'billing@melayurveda.com',
    pass: 'Melayurveda@Admin2026!',
    badgeBg: 'bg-indigo-100/80',
    badgeText: 'text-indigo-800',
    iconBg: 'bg-indigo-50',
    iconColor: 'text-indigo-700',
    iconBorder: 'border-indigo-200/80',
    icon: <FileText className="h-4 w-4" />,
  },
  {
    role: 'MANAGEMENT',
    panelLabel: 'Panel 05',
    roleDisplayName: 'Courier Tracking',
    name: 'Neha Mehta',
    code: 'MEL-MGT-001',
    email: 'neha.mehta@melayurveda.com',
    pass: 'MgmtPassword2026!',
    badgeBg: 'bg-teal-100/80',
    badgeText: 'text-teal-800',
    iconBg: 'bg-teal-50',
    iconColor: 'text-teal-700',
    iconBorder: 'border-teal-200/80',
    icon: <Boxes className="h-4 w-4" />,
  },
  {
    role: 'FOLLOWUP_EXECUTIVE',
    panelLabel: 'Panel 06',
    roleDisplayName: 'Resell Team',
    name: 'Divya Patel',
    code: 'MEL-FLW-001',
    email: 'divya.care@melayurveda.com',
    pass: 'Melayurveda@Admin2026!',
    badgeBg: 'bg-rose-100/80',
    badgeText: 'text-rose-800',
    iconBg: 'bg-rose-50',
    iconColor: 'text-rose-700',
    iconBorder: 'border-rose-200/80',
    icon: <HeartHandshake className="h-4 w-4" />,
  },
]
  : [];

function LoginContent() {
  const { login, verifyMfaLogin, user, isAuthenticated, isLoading: authLoading, getPanelRoute } = useAuth();
  const searchParams = useSearchParams();
  const router = useRouter();
  const isExpired = searchParams?.get('expired') === 'true';

  useEffect(() => {
    if (!authLoading && isAuthenticated && user && !isExpired) {
      router.replace(getPanelRoute(user.role));
    }
  }, [authLoading, isAuthenticated, user, isExpired, router, getPanelRoute]);

  const [email, setEmail] = useState(SHOW_DEMO_LOGINS ? 'admin@melayurveda.com' : '');
  const [password, setPassword] = useState(SHOW_DEMO_LOGINS ? 'Melayurveda@Admin2026!' : '');
  const [showPassword, setShowPassword] = useState(false);
  const [selectedCode, setSelectedCode] = useState<string>(SHOW_DEMO_LOGINS ? 'MEL-ADM-001' : '');
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [showExpiredNotice, setShowExpiredNotice] = useState(isExpired);

  // Two-Factor Authentication (TOTP 2FA) Step-2 Challenge State
  const [mfaChallenge, setMfaChallenge] = useState<{
    mfaToken: string;
    maskedEmail: string;
  } | null>(null);
  const [mfaCode, setMfaCode] = useState('');

  // Progressive Login Attempt & Lockout State
  const [isLocked, setIsLocked] = useState(false);
  const [lockoutSecondsRemaining, setLockoutSecondsRemaining] = useState(0);
  const [lockoutUntil, setLockoutUntil] = useState<string | null>(null);
  const [lockoutCycle, setLockoutCycle] = useState(1);
  const [remainingAttempts, setRemainingAttempts] = useState<number | null>(null);
  const [lockoutExpiredNotice, setLockoutExpiredNotice] = useState(false);

  // Real-Time Office Location-Based Login (Geofence) State
  const [geofenceStatus, setGeofenceStatus] = useState<{
    enabled: boolean;
    officeName: string;
    radiusMeters: number;
  }>({
    enabled: false,
    officeName: 'Melayurveda Head Office',
    radiusMeters: 100,
  });
  const [isAcquiringLocation, setIsAcquiringLocation] = useState(false);
  const [geofenceDenial, setGeofenceDenial] = useState<{
    code:
      | 'GeofenceLocationRequired'
      | 'GeofenceOutsideRadius'
      | 'GeofenceLowAccuracy'
      | 'GeofenceUntrustedNetwork'
      | 'GeofenceConfigurationInvalid';
    message: string;
    distanceMeters?: number | null;
    radiusMeters?: number;
    officeName?: string;
    accuracyMeters?: number | null;
  } | null>(null);

  useEffect(() => {
    let active = true;
    apiClient
      .get('/auth/geofence-status')
      .then((res) => {
        if (!active || !res?.data) return;
        setGeofenceStatus({
          enabled: Boolean(res.data.enabled),
          officeName: res.data.officeName || 'Melayurveda Head Office',
          radiusMeters: Number(res.data.radiusMeters) || 100,
        });
      })
      .catch(() => {
        // Default safely to disabled on status fetch hiccup; backend still enforces authoritatively
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (isExpired) {
      setShowExpiredNotice(true);
    }
  }, [isExpired]);

  // Real-time ticking interval for security countdown timer
  useEffect(() => {
    let interval: NodeJS.Timeout | null = null;
    if (lockoutSecondsRemaining > 0) {
      interval = setInterval(() => {
        setLockoutSecondsRemaining((prev) => {
          if (prev <= 1) {
            setIsLocked(false);
            setLockoutExpiredNotice(true);
            setError(null);
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [lockoutSecondsRemaining]);

  const formatCountdown = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLocked) return;
    setError(null);
    setGeofenceDenial(null);
    setLockoutExpiredNotice(false);
    setIsLoading(true);

    // Strictly skip browser geolocation when toggle is OFF (never prompt user!)
    let locationPayload:
      | { latitude?: number; longitude?: number; accuracyMeters?: number; locationError?: string }
      | undefined;

    if (geofenceStatus.enabled) {
      setIsAcquiringLocation(true);
      const loc = await requestLiveLocation(15000);
      setIsAcquiringLocation(false);
      if (loc.ok) {
        locationPayload = {
          latitude: loc.latitude,
          longitude: loc.longitude,
          accuracyMeters: loc.accuracyMeters,
        };
      } else {
        // Still submit credentials without coords so SUPER_ADMIN / Remote-Exempt staff are NEVER locked out by client GPS failure
        locationPayload = { locationError: loc.errorCode };
      }
    }

    const result = await login(email, password, locationPayload);
    if (!result.success) {
      if (result.mfaRequired && result.mfaToken) {
        setError(null);
        setRemainingAttempts(null);
        setMfaCode('');
        setMfaChallenge({
          mfaToken: result.mfaToken,
          maskedEmail: result.maskedEmail || email,
        });
        setIsLoading(false);
        return;
      }
      if (result.isLocked) {
        setIsLocked(true);
        const secs = result.remainingSeconds || 300;
        setLockoutSecondsRemaining(secs);
        setLockoutUntil(result.lockoutUntil || null);
        setLockoutCycle(result.lockoutCycle || 1);
        setRemainingAttempts(null);
        setError(null);
      } else if (result.geofenceError) {
        setRemainingAttempts(null);
        setError(null);
        setGeofenceDenial({
          code: result.geofenceError,
          message: result.error || 'Office location verification failed.',
          distanceMeters: result.distanceMeters,
          radiusMeters: result.radiusMeters || geofenceStatus.radiusMeters,
          officeName: result.officeName || geofenceStatus.officeName,
          accuracyMeters: result.accuracyMeters,
        });
      } else {
        if (result.remainingAttempts !== undefined) {
          setRemainingAttempts(result.remainingAttempts);
        }
        setError(result.error || 'Invalid email or password. Please verify credentials.');
      }
      setIsLoading(false);
    }
  };

  const handleVerifyMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mfaChallenge || !mfaCode.trim()) return;
    setError(null);
    setIsLoading(true);
    const result = await verifyMfaLogin(mfaChallenge.mfaToken, mfaCode.trim());
    if (!result.success) {
      setError(result.error || 'Invalid verification code. Please check your Authenticator app.');
      if (
        result.error?.toLowerCase().includes('expired') ||
        result.error?.toLowerCase().includes('sign in again')
      ) {
        setMfaChallenge(null);
        setMfaCode('');
      }
      setIsLoading(false);
    }
  };

  const handleSelectPersona = (persona: SeededPersona) => {
    setEmail(persona.email);
    setPassword(persona.pass);
    setSelectedCode(persona.code);
    setError(null);
    setRemainingAttempts(null);
    // If switching to a different persona, reset client-side lock state
    if (persona.email !== email) {
      setIsLocked(false);
      setLockoutSecondsRemaining(0);
      setLockoutExpiredNotice(false);
    }
  };

  return (
    <div className="flex min-h-screen lg:h-screen w-full flex-col lg:flex-row bg-[#06150f] overflow-x-hidden lg:overflow-hidden select-none">
      {/* Brand Hero Side (Left 50% - Rich Botanical Deep Forest Canvas) */}
      <div className="relative flex flex-col justify-between p-6 sm:p-10 lg:p-12 text-white lg:w-1/2 bg-gradient-to-br from-[#04120b] via-[#072015] to-[#030e08] border-b lg:border-b-0 lg:border-r border-emerald-900/40 overflow-hidden">
        {/* Soft Ambient Radial Glows */}
        <div className="pointer-events-none absolute -top-32 -left-32 h-[450px] w-[450px] rounded-full bg-emerald-500/15 blur-[100px]" />
        <div className="pointer-events-none absolute bottom-0 right-0 h-96 w-96 rounded-full bg-amber-500/10 blur-[100px]" />
        <div className="pointer-events-none absolute top-1/2 left-1/3 h-64 w-64 rounded-full bg-teal-500/10 blur-[80px]" />

        {/* Brand Top Header with Official Logo Card */}
        <div className="relative z-10">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            {/* Official Melayurveda Logo Card Presentation */}
            <div className="bg-white rounded-2xl px-5 py-3 shadow-xl border border-amber-400/40 inline-flex items-center justify-center overflow-hidden hover:shadow-2xl transition-all duration-300 max-w-[280px] sm:max-w-[320px] group">
              <img
                src="/images/melayurveda-logo.png"
                alt="Mel Ayurveda - Nature Se Nirog, Ayurveda Se Swasth"
                className="w-full h-auto max-h-12 object-contain group-hover:scale-[1.02] transition-transform duration-300"
              />
            </div>

            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-mono font-bold tracking-widest uppercase bg-emerald-950/80 text-amber-300 border border-amber-400/30 backdrop-blur-sm shadow-sm">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-400 animate-pulse" />
                Enterprise CRM Core
              </span>
            </div>
          </div>

          <div className="mt-7 sm:mt-9 space-y-3">
            <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-950/70 px-3.5 py-1 text-xs font-semibold text-emerald-300 backdrop-blur-md shadow-sm">
              <Sparkles className="h-3.5 w-3.5 text-amber-400 animate-pulse" />
              <span>Ayurvedic Medicine & Formulations Tele-Sales Engine</span>
            </div>

            <h1 className="text-2xl sm:text-3xl lg:text-[2rem] font-black tracking-tight text-white leading-tight">
              6-Panel Precision Ayurvedic Product & Medicine Sales Platform
            </h1>

            <p className="max-w-lg text-xs sm:text-sm leading-relaxed text-slate-300">
              Direct-to-consumer Ayurvedic medicine sales operations. Complete 6-panel pipeline:
              lead qualification, prescription safety audits, commercial clearance, Gujarat GST tax
              invoicing, real-time warehouse fulfillment, and post-purchase patient refill care.
            </p>
          </div>

          {/* Operational 6-Panel Security Architecture */}
          <div className="mt-6 space-y-2">
            <div className="flex items-center justify-between max-w-lg">
              <p className="text-[10px] font-bold uppercase tracking-wider text-amber-400/90 flex items-center gap-1.5">
                <Layers className="h-3 w-3 text-amber-400" />
                Operational 6-Panel Security Architecture
              </p>
              <span className="text-[10px] text-emerald-400/80 font-mono">100% Role-Isolated</span>
            </div>

            <div className="space-y-1.5 max-w-lg">
              <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2 text-xs backdrop-blur-xs transition hover:bg-white/[0.07] hover:border-emerald-500/30">
                <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-emerald-500/20 text-emerald-300 font-bold text-[10px] border border-emerald-500/30">
                  01
                </div>
                <div className="flex-1 flex items-center justify-between min-w-0">
                  <span className="font-semibold text-white truncate">Panel 01: Admin Control</span>
                  <span className="text-[11px] text-slate-400 truncate ml-2">Executive Control &amp; Ingestion</span>
                </div>
              </div>

              <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2 text-xs backdrop-blur-xs transition hover:bg-white/[0.07] hover:border-blue-500/30">
                <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-blue-500/20 text-blue-300 font-bold text-[10px] border border-blue-500/30">
                  02
                </div>
                <div className="flex-1 flex items-center justify-between min-w-0">
                  <span className="font-semibold text-white truncate">Panel 02: Salesperson</span>
                  <span className="text-[11px] text-slate-400 truncate ml-2">Medicine Calling (0% Source Leak)</span>
                </div>
              </div>

              <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2 text-xs backdrop-blur-xs transition hover:bg-white/[0.07] hover:border-purple-500/30">
                <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-purple-500/20 text-purple-300 font-bold text-[10px] border border-purple-500/30">
                  03
                </div>
                <div className="flex-1 flex items-center justify-between min-w-0">
                  <span className="font-semibold text-white truncate">Panel 03: Confirmation Team</span>
                  <span className="text-[11px] text-slate-400 truncate ml-2">Order Verification &amp; Clearance</span>
                </div>
              </div>

              <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2 text-xs backdrop-blur-xs transition hover:bg-white/[0.07] hover:border-indigo-500/30">
                <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-indigo-500/20 text-indigo-300 font-bold text-[10px] border border-indigo-500/30">
                  04
                </div>
                <div className="flex-1 flex items-center justify-between min-w-0">
                  <span className="font-semibold text-white truncate">Panel 04: Billing Desk</span>
                  <span className="text-[11px] text-slate-400 truncate ml-2">Gujarat GST Tax Invoicing &amp; Stock</span>
                </div>
              </div>

              <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2 text-xs backdrop-blur-xs transition hover:bg-white/[0.07] hover:border-teal-500/30">
                <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-teal-500/20 text-teal-300 font-bold text-[10px] border border-teal-500/30">
                  05
                </div>
                <div className="flex-1 flex items-center justify-between min-w-0">
                  <span className="font-semibold text-white truncate">Panel 05: Courier Tracking</span>
                  <span className="text-[11px] text-slate-400 truncate ml-2">Dispatch Logistics, OFD &amp; Returns</span>
                </div>
              </div>

              <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2 text-xs backdrop-blur-xs transition hover:bg-white/[0.07] hover:border-rose-500/30">
                <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-rose-500/20 text-rose-300 font-bold text-[10px] border border-rose-500/30">
                  06
                </div>
                <div className="flex-1 flex items-center justify-between min-w-0">
                  <span className="font-semibold text-white truncate">Panel 06: Resell Team</span>
                  <span className="text-[11px] text-rose-300 font-medium truncate ml-2">Patient Refills, Wellness &amp; Care</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Security & Regulatory Badges */}
        <div className="relative z-10 mt-6 pt-4 border-t border-white/10">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-400">
            <div className="flex items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
              <span>100% Zero Source Leak</span>
            </div>
            <div className="flex items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
              <span>Ayush Regimen Compliant</span>
            </div>
            <div className="flex items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
              <span>Gujarat GST Invoicing</span>
            </div>
            <div className="flex items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
              <span>Immutable Audit Trail</span>
            </div>
          </div>
        </div>
      </div>

      {/* Login Form Side (Right 50% - Elegant Elevated Canvas) */}
      <div className="flex flex-1 flex-col justify-center bg-gradient-to-br from-[#f8faf9] via-[#f1f6f3] to-[#eaf2ee] px-4 py-8 sm:px-8 lg:px-12 overflow-y-auto">
        <div className="mx-auto w-full max-w-[480px]">
          {/* Main Elevated Card Container */}
          <div className="rounded-3xl border border-slate-200/90 bg-white p-6 sm:p-7 shadow-xl shadow-emerald-950/5">
            {/* Header with Melayurveda Emblem & Title */}
            <div className="flex items-center justify-between pb-4 border-b border-slate-100">
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-amber-50/50 to-white p-1.5 shadow-2xs border border-amber-300/80">
                  <img
                    src="/images/melayurveda-emblem.png"
                    alt="Mel Ayurveda Emblem"
                    className="h-full w-full object-contain"
                  />
                </div>
                <div>
                  <h2 className="text-xl font-bold tracking-tight text-slate-900">
                    Sign In to Panel
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Enter your credentials or click a quick-switch test persona below.
                  </p>
                </div>
              </div>

              <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-800 text-[10px] font-bold uppercase tracking-wider border border-emerald-200/80">
                <KeyRound className="h-3 w-3 text-emerald-600" />
                <span>Secure Gate</span>
              </div>
            </div>

            {/* Session Timeout Banner */}
            {showExpiredNotice && (
              <div className="mt-3.5 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-800">
                <Clock className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
                <div className="flex-1">
                  <span className="font-semibold block">Session Timeout</span>
                  <span>Your secure session has expired. Please authenticate to continue.</span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowExpiredNotice(false)}
                  className="text-amber-600 hover:text-amber-800 font-bold ml-1"
                >
                  ✕
                </button>
              </div>
            )}

            {/* Lockout Period Expired Banner */}
            {lockoutExpiredNotice && !isLocked && (
              <div className="mt-3.5 flex items-center justify-between gap-2 rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-xs text-emerald-900 shadow-sm animate-in fade-in duration-300">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                  <span className="font-semibold">Lockout period has expired. You may now attempt to sign in.</span>
                </div>
                <button
                  type="button"
                  onClick={() => setLockoutExpiredNotice(false)}
                  className="text-emerald-700 hover:text-emerald-900 font-bold ml-1"
                >
                  ✕
                </button>
              </div>
            )}

            {/* Live Security Lockout Countdown Banner */}
            {isLocked && lockoutSecondsRemaining > 0 && (
              <div className="mt-3.5 rounded-2xl border-2 border-rose-300 bg-rose-50/95 p-4 shadow-md text-slate-800 space-y-3 animate-in fade-in duration-300">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="relative flex h-3 w-3">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75" />
                      <span className="relative inline-flex rounded-full h-3 w-3 bg-rose-600" />
                    </span>
                    <span className="font-extrabold text-xs text-rose-900 uppercase tracking-wider flex items-center gap-1.5">
                      <ShieldAlert className="h-4 w-4 text-rose-600" />
                      Security Lockout Active
                    </span>
                  </div>
                  <span className="text-[10px] font-mono font-bold text-rose-800 bg-rose-100 px-2 py-0.5 rounded-md border border-rose-200">
                    Cycle {lockoutCycle}
                  </span>
                </div>

                <div className="bg-white p-3 rounded-xl border border-rose-200 flex items-center justify-between shadow-2xs">
                  <div>
                    <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
                      Retry Allowed In
                    </span>
                    <span className="text-2xl font-black font-mono text-rose-600 tracking-wider block mt-0.5">
                      {formatCountdown(lockoutSecondsRemaining)}
                    </span>
                  </div>
                  <div className="h-11 w-11 rounded-xl bg-rose-50 flex items-center justify-center text-rose-600 border border-rose-200">
                    <Clock className="h-5 w-5 animate-pulse" />
                  </div>
                </div>

                <p className="text-[11px] text-rose-800 leading-relaxed font-medium">
                  Too many consecutive failed login attempts (5/5). To prevent brute-force intrusion, this account is temporarily restricted until the countdown completes.
                </p>

                <div className="pt-2 border-t border-rose-200 flex items-center justify-between text-[10px] text-slate-500">
                  <span>Need urgent access?</span>
                  <span className="font-bold text-rose-800">Contact Admin Control to unlock account</span>
                </div>
              </div>
            )}

            {/* Pre-Lockout Warning Notice (e.g. 1 to 4 attempts left) */}
            {!isLocked && remainingAttempts !== null && remainingAttempts < 5 && (
              <div className="mt-3.5 flex items-start gap-2.5 rounded-xl border-2 border-amber-300 bg-amber-50/90 p-3 text-xs text-amber-900 shadow-sm animate-in fade-in duration-200">
                <AlertCircle className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
                <div className="flex-1">
                  <span className="font-bold block text-amber-950 uppercase tracking-wider text-[11px]">
                    Security Warning: Invalid Credentials
                  </span>
                  <span className="mt-0.5 block leading-snug">
                    You have <strong className="text-amber-950 font-black text-sm font-mono">{remainingAttempts}</strong> attempt{remainingAttempts === 1 ? '' : 's'} remaining before a mandatory <strong>5-minute security lockout</strong> is triggered.
                  </span>
                </div>
              </div>
            )}

            {/* Office Location Geofence Denied Card */}
            {geofenceDenial && !isLocked && (
              <div className="mt-3.5 rounded-2xl border-2 border-amber-300 bg-amber-50/95 p-3.5 text-xs text-amber-950 shadow-sm space-y-2 animate-in fade-in duration-200">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 font-extrabold text-[11px] uppercase tracking-wider text-amber-900">
                    <MapPin className="h-4 w-4 shrink-0 text-amber-600" />
                    <span>
                      {geofenceDenial.code === 'GeofenceOutsideRadius'
                        ? 'Outside Office Geofence Zone'
                        : geofenceDenial.code === 'GeofenceLowAccuracy'
                        ? 'GPS Precision Too Low'
                        : 'Live Location Access Required'}
                    </span>
                  </div>
                  {geofenceDenial.distanceMeters !== null &&
                    geofenceDenial.distanceMeters !== undefined && (
                      <span className="shrink-0 font-mono text-[10px] font-black bg-rose-100 text-rose-800 border border-rose-200 px-2 py-0.5 rounded-md">
                        {formatDistanceLabel(geofenceDenial.distanceMeters)} away
                      </span>
                    )}
                </div>

                <p className="text-[11px] leading-relaxed font-medium text-amber-900">
                  {geofenceDenial.message}
                </p>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-amber-200/80 text-[10px] text-amber-800">
                  <span>
                    Zone: <strong>{geofenceDenial.officeName || geofenceStatus.officeName}</strong> (within{' '}
                    <strong>{geofenceDenial.radiusMeters || geofenceStatus.radiusMeters}m</strong>)
                  </span>
                  <span className="font-semibold text-emerald-800">Password lockout unaffected</span>
                </div>
              </div>
            )}

            {/* Error Notice (For errors other than lockout warning) */}
            {error && !isLocked && !geofenceDenial && (remainingAttempts === null || remainingAttempts >= 5) && (
              <div className="mt-3.5 flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 p-2.5 text-xs text-red-700">
                <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
                <span>{error}</span>
              </div>
            )}

            {/* Step 2: Two-Factor Authentication (TOTP / Backup Recovery Code) Challenge */}
            {mfaChallenge ? (
              <form onSubmit={handleVerifyMfa} className="mt-4 space-y-4">
                <div className="rounded-2xl border border-emerald-200 bg-emerald-50/80 p-3.5 text-xs text-emerald-950 space-y-1">
                  <div className="flex items-center gap-2 font-extrabold uppercase tracking-wider text-[11px] text-emerald-800">
                    <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0" />
                    <span>Two-Factor Verification Required</span>
                  </div>
                  <p className="text-[11px] text-emerald-900 leading-relaxed">
                    Enter the 6-digit code from your Authenticator app for{' '}
                    <strong className="font-mono">{mfaChallenge.maskedEmail}</strong> (or an 8-character one-time recovery code).
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1">
                    Authenticator Code or Backup Code
                  </label>
                  <input
                    type="text"
                    autoFocus
                    autoComplete="one-time-code"
                    maxLength={16}
                    value={mfaCode}
                    onChange={(e) => setMfaCode(e.target.value.replace(/[^a-zA-Z0-9\s-]/g, ''))}
                    placeholder="123456 or XXXX-XXXX"
                    className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-center font-mono text-lg font-bold tracking-[0.25em] text-slate-900 placeholder:text-xs placeholder:tracking-normal placeholder:font-normal placeholder:text-slate-400 focus:border-forest-700 focus:outline-none focus:ring-2 focus:ring-forest-700/20"
                    required
                  />
                </div>

                <Button
                  type="submit"
                  variant="primary"
                  size="md"
                  isLoading={isLoading}
                  className="w-full text-white font-bold py-2.5 rounded-xl shadow-md bg-gradient-to-r from-[#0d4a2d] via-[#0f5434] to-[#0a3a23] hover:from-[#0b3e26] hover:to-[#082e1c] shadow-emerald-950/15"
                  icon={<ShieldCheck className="h-4 w-4 text-amber-300" />}
                >
                  Verify &amp; Sign In
                </Button>

                <button
                  type="button"
                  onClick={() => {
                    setMfaChallenge(null);
                    setMfaCode('');
                    setError(null);
                  }}
                  className="w-full text-center text-xs font-semibold text-slate-500 hover:text-slate-800 transition py-1"
                >
                  ← Back to Email &amp; Password
                </button>
              </form>
            ) : (
            /* Credentials Inputs */
            <form onSubmit={handleSubmit} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1">
                  Corporate Email Address
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                    <Mail className="h-4 w-4" />
                  </div>
                  <input
                    type="email"
                    value={email}
                    disabled={isLocked}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      setSelectedCode('');
                    }}
                    placeholder="employee@melayurveda.com"
                    className={`w-full rounded-xl border pl-9 pr-3 py-2 text-xs text-slate-900 placeholder-slate-400 transition ${
                      isLocked
                        ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'
                        : 'bg-white border-slate-300 focus:border-forest-700 focus:outline-none focus:ring-2 focus:ring-forest-700/20'
                    }`}
                    required
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1">
                  Password
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                    <Lock className="h-4 w-4" />
                  </div>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    disabled={isLocked}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      setSelectedCode('');
                    }}
                    placeholder="••••••••••••"
                    className={`w-full rounded-xl border pl-9 pr-10 py-2 text-xs text-slate-900 placeholder-slate-400 font-mono tracking-wider transition ${
                      isLocked
                        ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'
                        : 'bg-white border-slate-300 focus:border-forest-700 focus:outline-none focus:ring-2 focus:ring-forest-700/20'
                    }`}
                    required
                  />
                  {!isLocked && (
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-600 transition"
                      tabIndex={-1}
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  )}
                </div>
              </div>

              {geofenceStatus.enabled && (
                <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/80 px-3 py-2 text-[11px] text-emerald-900">
                  <Navigation className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
                  <span className="leading-snug">
                    <strong>Office Location Verification Active:</strong> Staff must be within{' '}
                    <strong className="font-mono">{geofenceStatus.radiusMeters}m</strong> of{' '}
                    <strong>{geofenceStatus.officeName}</strong> to sign in.
                  </span>
                </div>
              )}

              <Button
                type="submit"
                variant="primary"
                size="md"
                disabled={isLocked}
                className={`w-full mt-2 text-white font-bold py-2.5 rounded-xl shadow-md flex items-center justify-center gap-2 transition active:scale-[0.99] ${
                  isLocked
                    ? 'bg-rose-800 hover:bg-rose-800 opacity-90 cursor-not-allowed'
                    : 'bg-gradient-to-r from-[#0d4a2d] via-[#0f5434] to-[#0a3a23] hover:from-[#0b3e26] hover:to-[#082e1c] shadow-emerald-950/15'
                }`}
                isLoading={isLoading}
                icon={
                  isLocked ? (
                    <Clock className="h-4 w-4 animate-spin text-amber-300" />
                  ) : isAcquiringLocation ? (
                    <MapPin className="h-4 w-4 animate-bounce text-amber-300" />
                  ) : (
                    <ArrowRight className="h-4 w-4 text-amber-300" />
                  )
                }
              >
                {isLocked
                  ? `Locked (${formatCountdown(lockoutSecondsRemaining)} Remaining)`
                  : isAcquiringLocation
                  ? 'Verifying Real-Time GPS Location...'
                  : 'Sign In to Panel'}
              </Button>
            </form>
            )}

            {/* Quick Switch Persona — strictly Development / QA only (never rendered in production) */}
            {SHOW_DEMO_LOGINS && SEEDED_PERSONAS.length > 0 && (
            <div className="mt-5 pt-4 border-t border-slate-100">
              <div className="flex items-center justify-between mb-2.5">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  Quick Switch Persona (Dev / QA Mode)
                </span>
                <span className="text-[10px] font-bold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200/80">
                  One-Click Auto Login
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {SEEDED_PERSONAS.map((p) => {
                  const isSelected = selectedCode === p.code;

                  return (
                    <button
                      key={p.code}
                      type="button"
                      onClick={() => handleSelectPersona(p)}
                      className={`relative flex items-center gap-2.5 text-left rounded-xl border p-2 transition-all cursor-pointer ${
                        isSelected
                          ? 'border-emerald-600 bg-emerald-50/90 ring-1.5 ring-emerald-500 shadow-xs'
                          : 'border-slate-200/90 bg-slate-50/70 hover:bg-slate-100 hover:border-slate-300'
                      }`}
                    >
                      {/* Left icon with custom role colors */}
                      <div
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border shadow-2xs transition-colors ${
                          isSelected
                            ? 'bg-emerald-600 text-white border-emerald-600'
                            : `${p.iconBg} ${p.iconColor} ${p.iconBorder}`
                        }`}
                      >
                        {p.icon}
                      </div>

                      {/* Content details */}
                      <div className="flex-1 min-w-0 pr-4">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`inline-block px-1.5 py-0.2 rounded text-[9px] font-bold uppercase tracking-wider shrink-0 whitespace-nowrap ${p.badgeBg} ${p.badgeText}`}
                          >
                            {p.panelLabel}
                          </span>
                          <span className="text-[10px] font-mono text-slate-400 truncate whitespace-nowrap">
                            {p.code}
                          </span>
                        </div>
                        <div className="font-semibold text-xs text-slate-900 truncate leading-snug">
                          {p.roleDisplayName}
                        </div>
                        <div className="text-[10px] text-slate-500 truncate leading-tight">
                          {p.name}
                        </div>
                      </div>

                      {/* Top-Right Absolute Check Badge - never pushes or squeezes text */}
                      {isSelected && (
                        <div className="absolute top-2 right-2 flex h-4 w-4 items-center justify-center rounded-full bg-emerald-600 text-white shadow-2xs">
                          <Check className="h-2.5 w-2.5 stroke-[3]" />
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
            )}

            {/* Security Footer */}
            <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-[10px] text-slate-400">
              <span>Melayurveda India Pvt. Ltd.</span>
              <span className="font-mono">v0.1.0 • AES-256 / Argon2id</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#06150f] text-white">
          <div className="flex items-center gap-3">
            <div className="h-5 w-5 animate-spin rounded-full border-2 border-emerald-400 border-t-transparent" />
            <span className="text-sm font-medium">Loading Melayurveda Portal...</span>
          </div>
        </div>
      }
    >
      <LoginContent />
    </Suspense>
  );
}
