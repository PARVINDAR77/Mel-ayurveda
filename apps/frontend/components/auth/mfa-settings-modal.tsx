'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Modal } from '../ui/modal';
import { Button } from '../ui/button';
import { apiClient, getErrorMessage } from '../../lib/api-client';
import { generateQrSvgData } from '../../lib/qr-svg';
import { useAuth } from '../../context/auth-context';
import {
  ShieldCheck,
  ShieldAlert,
  Copy,
  Check,
  Download,
  KeyRound,
  RefreshCw,
  AlertCircle,
  Lock,
  Smartphone,
  CheckCircle2,
  Trash2,
} from 'lucide-react';

interface MfaSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

interface MfaStatus {
  totpEnabled: boolean;
  totpEnabledAt: string | null;
  backupCodesRemaining: number;
  role: string;
  recommended: boolean;
  email: string;
  employeeCode: string;
}

interface MfaSetupPayload {
  setupToken: string;
  secret: string;
  otpauthUri: string;
  issuer: string;
  accountName: string;
  expiresInSeconds: number;
}

export function MfaSettingsModal({ isOpen, onClose }: MfaSettingsModalProps) {
  const { refreshUser } = useAuth();
  const [status, setStatus] = useState<MfaStatus | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Enrollment flow state
  const [setupData, setSetupData] = useState<MfaSetupPayload | null>(null);
  const [confirmPassword, setConfirmPassword] = useState('');
  const [confirmCode, setConfirmCode] = useState('');
  const [copiedSecret, setCopiedSecret] = useState(false);

  // One-time backup codes reveal state (shown ONCE after enable or regenerate)
  const [freshBackupCodes, setFreshBackupCodes] = useState<string[] | null>(null);
  const [copiedCodes, setCopiedCodes] = useState(false);

  // Manage mode ('none' | 'disable' | 'regenerate')
  const [manageMode, setManageMode] = useState<'none' | 'disable' | 'regenerate'>('none');
  const [managePassword, setManagePassword] = useState('');
  const [manageCode, setManageCode] = useState('');

  const loadStatus = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await apiClient.get('/auth/mfa/status');
      setStatus(res.data);
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      setSetupData(null);
      setFreshBackupCodes(null);
      setManageMode('none');
      setConfirmPassword('');
      setConfirmCode('');
      setManagePassword('');
      setManageCode('');
      setError(null);
      setSuccessMsg(null);
      loadStatus();
    }
  }, [isOpen, loadStatus]);

  const qrSvg = useMemo(() => {
    if (!setupData?.otpauthUri) return null;
    try {
      return generateQrSvgData(setupData.otpauthUri, 4);
    } catch {
      return null;
    }
  }, [setupData?.otpauthUri]);

  const handleStartSetup = async () => {
    setIsSubmitting(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await apiClient.post('/auth/mfa/setup', {});
      setSetupData(res.data);
      setConfirmPassword('');
      setConfirmCode('');
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleEnableMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!setupData) return;
    setIsSubmitting(true);
    setError(null);
    try {
      const res = await apiClient.post('/auth/mfa/enable', {
        setupToken: setupData.setupToken,
        password: confirmPassword,
        code: confirmCode.trim(),
      });
      setSetupData(null);
      setConfirmPassword('');
      setConfirmCode('');
      setFreshBackupCodes(res.data?.backupCodes || []);
      setSuccessMsg(res.data?.message || 'Two-factor authentication is now enabled!');
      await Promise.all([loadStatus(), refreshUser()]);
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDisableMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setError(null);
    try {
      const res = await apiClient.post('/auth/mfa/disable', {
        password: managePassword,
        code: manageCode.trim(),
      });
      setManageMode('none');
      setManagePassword('');
      setManageCode('');
      setFreshBackupCodes(null);
      setSuccessMsg(res.data?.message || 'Two-factor authentication has been disabled.');
      await Promise.all([loadStatus(), refreshUser()]);
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRegenerateCodes = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setError(null);
    try {
      const res = await apiClient.post('/auth/mfa/backup-codes', {
        password: managePassword,
        code: manageCode.trim(),
      });
      setManageMode('none');
      setManagePassword('');
      setManageCode('');
      setFreshBackupCodes(res.data?.backupCodes || []);
      setSuccessMsg(res.data?.message || 'Generated 8 fresh recovery codes.');
      await loadStatus();
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const copyToClipboard = async (text: string, which: 'secret' | 'codes') => {
    try {
      await navigator.clipboard.writeText(text);
      if (which === 'secret') {
        setCopiedSecret(true);
        setTimeout(() => setCopiedSecret(false), 2000);
      } else {
        setCopiedCodes(true);
        setTimeout(() => setCopiedCodes(false), 2000);
      }
    } catch {
      // Fallback ignored
    }
  };

  const downloadBackupCodes = (codes: string[]) => {
    const content = [
      'MELAYURVEDA CRM - TWO-FACTOR AUTHENTICATION RECOVERY CODES',
      `Account: ${status?.email || ''} (${status?.employeeCode || ''})`,
      `Generated: ${new Date().toISOString()}`,
      '',
      'Each recovery code can be used ONCE if you lose access to your Authenticator app.',
      'Store this file in a secure offline location and do NOT share it.',
      '',
      ...codes.map((c, idx) => `${String(idx + 1).padStart(2, '0')}. ${c}`),
      '',
    ].join('\n');

    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `melayurveda-2fa-recovery-codes-${status?.employeeCode || 'account'}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const formattedSecret = setupData?.secret
    ? setupData.secret.match(/.{1,4}/g)?.join(' ') || setupData.secret
    : '';

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="lg"
      title="Two-Factor Authentication (2FA)"
      description="Protect your Melayurveda CRM account with Google Authenticator, Microsoft Authenticator, or Authy (RFC 6238 TOTP)."
    >
      <div className="space-y-4">
        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-600 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {successMsg && (
          <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 mt-0.5" />
            <span>{successMsg}</span>
          </div>
        )}

        {isLoading ? (
          <div className="py-10 text-center text-xs text-slate-500">
            Checking your 2FA security status...
          </div>
        ) : (
          <>
            {/* Status Header Card */}
            {status && (
              <div
                className={`rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  status.totpEnabled
                    ? 'border-emerald-200 bg-emerald-50/70'
                    : 'border-amber-200 bg-amber-50/70'
                }`}
              >
                <div className="flex items-start gap-3">
                  <div
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${
                      status.totpEnabled
                        ? 'bg-emerald-600 text-white border-emerald-700'
                        : 'bg-amber-100 text-amber-800 border-amber-300'
                    }`}
                  >
                    {status.totpEnabled ? (
                      <ShieldCheck className="h-5 w-5" />
                    ) : (
                      <ShieldAlert className="h-5 w-5" />
                    )}
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-slate-900">
                        {status.totpEnabled ? 'Authenticator 2FA Active' : 'Authenticator 2FA Not Enabled'}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                          status.totpEnabled
                            ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                            : 'bg-amber-100 text-amber-800 border border-amber-300'
                        }`}
                      >
                        {status.totpEnabled ? 'Protected' : status.recommended ? 'Recommended' : 'Optional'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 mt-0.5">
                      {status.totpEnabled
                        ? `Enabled for ${status.email} • ${status.backupCodesRemaining} one-time recovery code${
                            status.backupCodesRemaining === 1 ? '' : 's'
                          } remaining.`
                        : 'Require a 6-digit time-based code from your phone after password verification.'}
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* One-Time Recovery Backup Codes Reveal */}
            {freshBackupCodes && freshBackupCodes.length > 0 && (
              <div className="rounded-2xl border-2 border-amber-300 bg-amber-50/80 p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-extrabold uppercase tracking-wider text-amber-950 flex items-center gap-1.5">
                      <KeyRound className="h-4 w-4 text-amber-700" />
                      Save Your 8 One-Time Recovery Codes Now
                    </h4>
                    <p className="text-[11px] text-amber-900 mt-0.5">
                      Shown <strong>only once</strong>. Use any code to sign in if you ever lose your phone.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {freshBackupCodes.map((code) => (
                    <div
                      key={code}
                      className="rounded-lg border border-amber-200 bg-white px-2.5 py-2 text-center font-mono text-xs font-bold text-slate-900 tracking-wider select-all"
                    >
                      {code}
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => copyToClipboard(freshBackupCodes.join('\n'), 'codes')}
                    icon={copiedCodes ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                  >
                    {copiedCodes ? 'Copied All Codes' : 'Copy All Codes'}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="primary"
                    onClick={() => downloadBackupCodes(freshBackupCodes)}
                    icon={<Download className="h-3.5 w-3.5" />}
                  >
                    Download .txt Backup
                  </Button>
                </div>
              </div>
            )}

            {/* Not Enabled -> Start Setup CTA */}
            {status && !status.totpEnabled && !setupData && (
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                <div className="flex items-start gap-3">
                  <Smartphone className="h-5 w-5 text-emerald-700 shrink-0 mt-0.5" />
                  <div className="text-xs text-slate-700 space-y-1">
                    <p className="font-semibold text-slate-900">How it works (takes 60 seconds):</p>
                    <ol className="list-decimal pl-4 space-y-0.5 text-slate-600">
                      <li>Scan the offline QR code with Google Authenticator, Microsoft Authenticator, or Authy.</li>
                      <li>Enter your current password and the 6-digit code shown on your phone.</li>
                      <li>Save your 8 one-time recovery codes so you can never be locked out.</li>
                    </ol>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="primary"
                  size="md"
                  isLoading={isSubmitting}
                  onClick={handleStartSetup}
                  className="w-full"
                  icon={<ShieldCheck className="h-4 w-4" />}
                >
                  Begin Authenticator App Setup
                </Button>
              </div>
            )}

            {/* Active Setup Wizard */}
            {setupData && (
              <form onSubmit={handleEnableMfa} className="space-y-4">
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 flex flex-col sm:flex-row items-center gap-4">
                  {/* Local Offline SVG QR Code */}
                  <div className="bg-white p-2.5 rounded-xl border border-slate-200 shadow-xs shrink-0">
                    {qrSvg ? (
                      <svg
                        viewBox={`0 0 ${qrSvg.viewBoxSize} ${qrSvg.viewBoxSize}`}
                        className="h-40 w-40"
                        shapeRendering="crispEdges"
                        role="img"
                        aria-label="Authenticator QR Code"
                      >
                        <rect width="100%" height="100%" fill="#ffffff" />
                        <path d={qrSvg.path} fill="#0f172a" />
                      </svg>
                    ) : (
                      <div className="h-40 w-40 flex items-center justify-center text-[11px] text-slate-500 text-center p-2">
                        Use the manual key on the right
                      </div>
                    )}
                  </div>

                  <div className="flex-1 min-w-0 space-y-2.5 text-xs">
                    <div>
                      <span className="font-bold text-slate-900 block">
                        1. Scan QR Code in Authenticator App
                      </span>
                      <p className="text-slate-600 mt-0.5">
                        Generated 100% locally in your browser — this secret is never sent to any external QR service.
                      </p>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-white p-2.5 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                          Or Enter Manual Setup Key
                        </span>
                        <button
                          type="button"
                          onClick={() => copyToClipboard(setupData.secret, 'secret')}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 hover:text-emerald-900"
                        >
                          {copiedSecret ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                          {copiedSecret ? 'Copied' : 'Copy Key'}
                        </button>
                      </div>
                      <code className="block font-mono text-[11px] font-bold text-slate-900 break-all select-all">
                        {formattedSecret}
                      </code>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 mb-1">
                      Current Password
                    </label>
                    <div className="relative">
                      <Lock className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="password"
                        required
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Confirm your password"
                        className="w-full rounded-xl border border-slate-300 bg-white pl-8 pr-3 py-2 text-xs text-slate-900 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/20"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 mb-1">
                      6-Digit Authenticator Code
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      required
                      maxLength={8}
                      value={confirmCode}
                      onChange={(e) => setConfirmCode(e.target.value.replace(/[^0-9\s-]/g, ''))}
                      placeholder="123456"
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-center font-mono text-sm font-bold tracking-[0.25em] text-slate-900 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/20"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setSetupData(null);
                      setError(null);
                    }}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    variant="primary"
                    size="sm"
                    isLoading={isSubmitting}
                    icon={<ShieldCheck className="h-4 w-4" />}
                  >
                    Verify &amp; Activate 2FA
                  </Button>
                </div>
              </form>
            )}

            {/* Enabled -> Management Actions */}
            {status && status.totpEnabled && manageMode === 'none' && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setManageMode('regenerate');
                    setManagePassword('');
                    setManageCode('');
                    setError(null);
                  }}
                  icon={<RefreshCw className="h-3.5 w-3.5" />}
                >
                  Regenerate Recovery Codes
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="text-rose-700 border-rose-200 hover:bg-rose-50"
                  onClick={() => {
                    setManageMode('disable');
                    setManagePassword('');
                    setManageCode('');
                    setError(null);
                  }}
                  icon={<Trash2 className="h-3.5 w-3.5" />}
                >
                  Disable 2FA
                </Button>
              </div>
            )}

            {/* Confirm Disable or Regenerate Backup Codes */}
            {status && status.totpEnabled && manageMode !== 'none' && (
              <form
                onSubmit={manageMode === 'disable' ? handleDisableMfa : handleRegenerateCodes}
                className="rounded-2xl border border-slate-200 bg-slate-50 p-4 space-y-3"
              >
                <h4 className="text-xs font-bold text-slate-900">
                  {manageMode === 'disable'
                    ? 'Confirm Password & 2FA Code to Disable Two-Factor Authentication'
                    : 'Confirm Password & Current Authenticator Code to Regenerate 8 Backup Codes'}
                </h4>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="password"
                    required
                    value={managePassword}
                    onChange={(e) => setManagePassword(e.target.value)}
                    placeholder="Current password"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-700 focus:outline-none"
                  />
                  <input
                    type="text"
                    required
                    maxLength={16}
                    value={manageCode}
                    onChange={(e) => setManageCode(e.target.value)}
                    placeholder={manageMode === 'disable' ? '6-digit or XXXX-XXXX code' : '6-digit TOTP code'}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-emerald-700 focus:outline-none"
                  />
                </div>

                <div className="flex items-center justify-end gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setManageMode('none');
                      setError(null);
                    }}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    variant="primary"
                    size="sm"
                    isLoading={isSubmitting}
                    className={manageMode === 'disable' ? 'bg-rose-700 hover:bg-rose-800' : undefined}
                  >
                    {manageMode === 'disable' ? 'Confirm Disable 2FA' : 'Generate Fresh Codes'}
                  </Button>
                </div>
              </form>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
