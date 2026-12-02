'use client';

import React, { useState, useEffect } from 'react';
import { apiClient, getErrorMessage } from '../../../lib/api-client';
import { useAuth } from '../../../context/auth-context';
import { Badge } from '../../../components/ui/badge';
import { Button } from '../../../components/ui/button';
import { Modal } from '../../../components/ui/modal';
import {
  Truck,
  ShieldCheck,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Copy,
  Check,
  Building,
  KeyRound,
  Package,
  Radio,
  Zap,
  MapPin,
  PlusCircle,
  Settings2,
} from 'lucide-react';

export default function DelhiveryControlCenterPage() {
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'SUPER_ADMIN' || user?.role === 'MANAGEMENT';

  const [config, setConfig] = useState<any | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [isPrefetching, setIsPrefetching] = useState(false);
  const [testResult, setTestResult] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Editable form state
  const [environment, setEnvironment] = useState<'staging' | 'production'>('staging');
  const [stagingApiToken, setStagingApiToken] = useState('');
  const [productionApiToken, setProductionApiToken] = useState('');
  const [clientName, setClientName] = useState('');
  const [pickupWarehouseName, setPickupWarehouseName] = useState('');
  const [originPincode, setOriginPincode] = useState('382345');
  const [sellerName, setSellerName] = useState('MELAYURVEDA (INDIA) PRIVATE LIMITED');
  const [sellerAddress, setSellerAddress] = useState('');
  const [sellerGstin, setSellerGstin] = useState('24AAUCM4880D1Z6');
  const [returnAddress, setReturnAddress] = useState('');
  const [returnCity, setReturnCity] = useState('Ahmedabad');
  const [returnState, setReturnState] = useState('Gujarat');
  const [returnPincode, setReturnPincode] = useState('382345');
  const [returnPhone, setReturnPhone] = useState('9974918282');
  const [defaultShippingMode, setDefaultShippingMode] = useState<'Surface' | 'Express'>('Surface');
  const [defaultWeightGrams, setDefaultWeightGrams] = useState(500);
  const [defaultLengthCm, setDefaultLengthCm] = useState(20);
  const [defaultWidthCm, setDefaultWidthCm] = useState(15);
  const [defaultHeightCm, setDefaultHeightCm] = useState(10);
  const [autoManifestOnInvoice, setAutoManifestOnInvoice] = useState(false);
  const [autoPickupEnabled, setAutoPickupEnabled] = useState(false);

  // Step 2 Warehouse Registration Modal
  const [isWarehouseModalOpen, setIsWarehouseModalOpen] = useState(false);
  const [whMode, setWhMode] = useState<'CREATE' | 'UPDATE'>('CREATE');
  const [whName, setWhName] = useState('');
  const [whPhone, setWhPhone] = useState('9974918282');
  const [whEmail, setWhEmail] = useState('melayurvedaofficial@gmail.com');
  const [whAddress, setWhAddress] = useState(
    'Shop 441, Maruti Plaza, Krishna Nagar, Opp. Vijay Park BRTS Stand',
  );
  const [whCity, setWhCity] = useState('Ahmedabad');
  const [whState, setWhState] = useState('Gujarat');
  const [whPin, setWhPin] = useState('382345');
  const [isSubmittingWh, setIsSubmittingWh] = useState(false);

  // Quick Serviceability Tester
  const [probePincode, setProbePincode] = useState('380015');
  const [probeResult, setProbeResult] = useState<any | null>(null);
  const [isProbing, setIsProbing] = useState(false);

  // Live Scan Push Webhook Diagnostics & Logs
  const [webhookLogs, setWebhookLogs] = useState<any[]>([]);
  const [isTestingWebhook, setIsTestingWebhook] = useState(false);
  const [webhookTestResult, setWebhookTestResult] = useState<any | null>(null);

  const fetchWebhookLogs = async () => {
    try {
      const res = await apiClient.get('/delhivery/webhooks/logs');
      setWebhookLogs(Array.isArray(res.data) ? res.data : []);
    } catch {
      // Non-blocking
    }
  };

  const handleTestWebhook = async () => {
    try {
      setIsTestingWebhook(true);
      setError(null);
      const res = await apiClient.post('/delhivery/webhooks/test');
      setWebhookTestResult(res.data);
      await fetchWebhookLogs();
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsTestingWebhook(false);
    }
  };

  const fetchConfig = async () => {
    try {
      setIsLoading(true);
      setError(null);
      const res = await apiClient.get('/delhivery/config');
      const d = res.data;
      setConfig(d);
      setEnvironment(d.environment === 'production' ? 'production' : 'staging');
      setStagingApiToken(d.stagingApiToken || '');
      setProductionApiToken(d.productionApiToken || '');
      setClientName(d.clientName || '');
      setPickupWarehouseName(d.pickupWarehouseName || '');
      setOriginPincode(d.originPincode || '382345');
      setSellerName(d.sellerName || 'MELAYURVEDA (INDIA) PRIVATE LIMITED');
      setSellerAddress(d.sellerAddress || '');
      setSellerGstin(d.sellerGstin || '24AAUCM4880D1Z6');
      setReturnAddress(d.returnAddress || d.sellerAddress || '');
      setReturnCity(d.returnCity || 'Ahmedabad');
      setReturnState(d.returnState || 'Gujarat');
      setReturnPincode(d.returnPincode || '382345');
      setReturnPhone(d.returnPhone || '9974918282');
      setDefaultShippingMode(d.defaultShippingMode === 'Express' ? 'Express' : 'Surface');
      setDefaultWeightGrams(Number(d.defaultWeightGrams || 500));
      setDefaultLengthCm(Number(d.defaultLengthCm || 20));
      setDefaultWidthCm(Number(d.defaultWidthCm || 15));
      setDefaultHeightCm(Number(d.defaultHeightCm || 10));
      setAutoManifestOnInvoice(Boolean(d.autoManifestOnInvoice));
      setAutoPickupEnabled(Boolean(d.autoPickupEnabled));
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchConfig();
    fetchWebhookLogs();
  }, []);

  const copyText = (key: string, value: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setIsSaving(true);
      setError(null);
      setSuccessMsg(null);
      const res = await apiClient.put('/delhivery/config', {
        environment,
        stagingApiToken,
        productionApiToken,
        clientName,
        pickupWarehouseName,
        originPincode,
        sellerName,
        sellerAddress,
        sellerGstin,
        returnAddress,
        returnCity,
        returnState,
        returnPincode,
        returnPhone,
        defaultShippingMode,
        defaultWeightGrams: Number(defaultWeightGrams),
        defaultLengthCm: Number(defaultLengthCm),
        defaultWidthCm: Number(defaultWidthCm),
        defaultHeightCm: Number(defaultHeightCm),
        autoManifestOnInvoice,
        autoPickupEnabled,
      });
      setConfig(res.data);
      setStagingApiToken(res.data.stagingApiToken || '');
      setProductionApiToken(res.data.productionApiToken || '');
      setSuccessMsg('Delhivery One B2C configuration saved and activated successfully.');
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsSaving(false);
    }
  };

  const handleTestConnection = async () => {
    try {
      setIsTesting(true);
      setError(null);
      setTestResult(null);
      const res = await apiClient.post('/delhivery/test-connection', {});
      setTestResult(res.data);
      setSuccessMsg(
        `Delhivery ${res.data.environment.toUpperCase()} API verified in ${res.data.latencyMs}ms!`,
      );
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsTesting(false);
    }
  };

  const handlePrefetchWaybills = async () => {
    try {
      setIsPrefetching(true);
      setError(null);
      const res = await apiClient.post('/delhivery/waybills/prefetch', { count: 25 });
      setSuccessMsg(
        `Pre-fetched ${res.data.fetchedCount} waybills into ERP pool (Available: ${res.data.availableInPool}).`,
      );
      fetchConfig();
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsPrefetching(false);
    }
  };

  const handleProbePincode = async () => {
    try {
      setIsProbing(true);
      setError(null);
      const res = await apiClient.get(`/delhivery/serviceability/${probePincode.trim()}`);
      setProbeResult(res.data);
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsProbing(false);
    }
  };

  const handleWarehouseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setIsSubmittingWh(true);
      setError(null);
      if (whMode === 'CREATE') {
        await apiClient.post('/delhivery/warehouse', {
          name: whName.trim(),
          phone: whPhone.trim(),
          email: whEmail.trim(),
          address: whAddress.trim(),
          city: whCity.trim(),
          pin: whPin.trim(),
          return_address: whAddress.trim(),
          return_city: whCity.trim(),
          return_state: whState.trim(),
          return_pin: whPin.trim(),
        });
        setSuccessMsg(
          `Warehouse "${whName.trim()}" registered on Delhivery and linked as Pickup Location!`,
        );
      } else {
        await apiClient.patch('/delhivery/warehouse', {
          name: whName.trim(),
          pin: whPin.trim(),
          phone: whPhone.trim(),
          address: whAddress.trim(),
        });
        setSuccessMsg(`Warehouse "${whName.trim()}" updated on Delhivery successfully.`);
      }
      setIsWarehouseModalOpen(false);
      fetchConfig();
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsSubmittingWh(false);
    }
  };

  const webhookUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/v1/webhooks/delhivery/scan-push`
      : 'https://melayurveda.cloud/api/v1/webhooks/delhivery/scan-push';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs font-bold text-red-800 bg-red-50 px-2.5 py-0.5 rounded border border-red-200 uppercase tracking-widest">
              Delhivery One B2C API v1
            </span>
            <Badge variant={config?.isTokenConfigured ? 'success' : 'warning'}>
              {config?.isTokenConfigured
                ? `${(config.environment || 'staging').toUpperCase()} READY`
                : 'TOKEN REQUIRED'}
            </Badge>
          </div>
          <h2 className="mt-1 text-2xl font-black text-slate-900 tracking-tight">
            Delhivery Express ERP Automation Hub
          </h2>
          <p className="text-xs text-slate-500">
            Configure API tokens, register pickup warehouses, inspect Scan Push webhooks, and control automated AWB manifestation, 4R thermal labels, PUR pickups, and NDR re-attempts.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={handleTestConnection}
            isLoading={isTesting}
            icon={<Zap className="h-3.5 w-3.5 text-amber-600" />}
          >
            Test API Connection
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setWhMode(pickupWarehouseName ? 'UPDATE' : 'CREATE');
              setWhName(pickupWarehouseName || 'Melayurveda_Ahmedabad_WH');
              setIsWarehouseModalOpen(true);
            }}
            icon={<Building className="h-3.5 w-3.5 text-emerald-700" />}
          >
            {pickupWarehouseName ? 'Sync / Edit Warehouse' : 'Register Warehouse on Delhivery'}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={fetchConfig}
            isLoading={isLoading}
            icon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            Refresh
          </Button>
        </div>
      </div>

      {error && (
        <div className="flex items-center justify-between rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs text-red-700">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
            <span>{error}</span>
          </div>
          <button onClick={() => setError(null)} className="font-bold">
            ✕
          </button>
        </div>
      )}

      {successMsg && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-800">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>{successMsg}</span>
          </div>
          <button onClick={() => setSuccessMsg(null)} className="font-bold">
            ✕
          </button>
        </div>
      )}

      {/* Telemetry Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white p-4 rounded-xl border border-slate-200/80 shadow-xs">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
            Active API Gateway
          </span>
          <span className="text-lg font-black text-slate-900 mt-1 block uppercase">
            {environment}
          </span>
          <span className="text-[11px] font-mono text-slate-500 truncate block">
            {environment === 'production'
              ? 'track.delhivery.com'
              : 'staging-express.delhivery.com'}
          </span>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200/80 shadow-xs">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
            Active Delhivery Shipments
          </span>
          <span className="text-2xl font-black text-emerald-800 mt-1 block">
            {config?.metrics?.activeShipmentsCount ?? 0}
          </span>
          <span className="text-[11px] text-slate-500">Auto-synced every 15 mins + Webhook</span>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200/80 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
              Pre-Fetched Waybill Pool
            </span>
            <span className="text-2xl font-black text-slate-900 mt-1 block">
              {config?.metrics?.waybillPoolAvailable ?? 0} AWBs
            </span>
            <span className="text-[11px] text-slate-500">Ready for MPS / instant print</span>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handlePrefetchWaybills}
            isLoading={isPrefetching}
          >
            +25 AWBs
          </Button>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200/80 shadow-xs">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
            Pickup Warehouse
          </span>
          <span className="text-sm font-mono font-bold text-slate-900 mt-1.5 block truncate">
            {pickupWarehouseName || 'Not Set Yet'}
          </span>
          <span className="text-[11px] text-slate-500">Origin Pin: {originPincode}</span>
        </div>
      </div>

      {testResult && (
        <div className="rounded-xl border border-emerald-300 bg-emerald-50/70 p-4 text-xs space-y-1">
          <div className="font-bold text-emerald-900 flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-700" />
            Live Connection Verified ({testResult.latencyMs}ms) — {testResult.baseUrl}
          </div>
          <div className="text-emerald-800 font-mono text-[11px]">
            Origin Pincode {testResult.testedPincode}:{' '}
            {testResult.pincodeResult?.serviceable ? 'SERVICEABLE' : 'NSZ'} | City:{' '}
            {testResult.pincodeResult?.city || 'N/A'} | COD:{' '}
            {testResult.pincodeResult?.codAvailable ? 'Yes' : 'No'}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Main Configuration Form (2 cols) */}
        <form
          onSubmit={handleSaveConfig}
          className="lg:col-span-2 bg-white rounded-2xl border border-slate-200/90 p-5 shadow-xs space-y-5"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-emerald-800" />
              <h3 className="text-sm font-bold text-slate-900">
                1. API Credentials & Pickup Warehouse Mapping
              </h3>
            </div>
            {!isSuperAdmin && (
              <Badge variant="warning">Super Admin Required to Edit Tokens</Badge>
            )}
          </div>

          {/* Environment Toggle */}
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              disabled={!isSuperAdmin}
              onClick={() => setEnvironment('staging')}
              className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                environment === 'staging'
                  ? 'border-amber-500 bg-amber-50/70 ring-1 ring-amber-400'
                  : 'border-slate-200 hover:bg-slate-50'
              }`}
            >
              <div className="text-xs font-black text-slate-900">Staging / Sandbox</div>
              <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                https://staging-express.delhivery.com
              </div>
            </button>

            <button
              type="button"
              disabled={!isSuperAdmin}
              onClick={() => setEnvironment('production')}
              className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                environment === 'production'
                  ? 'border-emerald-600 bg-emerald-50/70 ring-1 ring-emerald-500'
                  : 'border-slate-200 hover:bg-slate-50'
              }`}
            >
              <div className="text-xs font-black text-slate-900">Production / Live</div>
              <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                https://track.delhivery.com
              </div>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="block font-bold text-slate-700 mb-1">
                Staging API Token (from Delhivery POC)
              </label>
              <input
                type="text"
                disabled={!isSuperAdmin}
                value={stagingApiToken}
                onChange={(e) => setStagingApiToken(e.target.value)}
                placeholder="Paste Staging Token..."
                className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-xs"
              />
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">
                Production Live Token (One Panel → Settings → API Setup)
              </label>
              <input
                type="text"
                disabled={!isSuperAdmin}
                value={productionApiToken}
                onChange={(e) => setProductionApiToken(e.target.value)}
                placeholder="Paste Production Live Token..."
                className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-xs"
              />
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">
                Exact Pickup Warehouse Name (`pickup_location`) *
              </label>
              <input
                type="text"
                disabled={!isSuperAdmin}
                value={pickupWarehouseName}
                onChange={(e) => setPickupWarehouseName(e.target.value)}
                placeholder="EXACT case-sensitive warehouse name in Delhivery"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-xs"
              />
              <span className="text-[10px] text-amber-700 mt-0.5 block">
                Must match Delhivery One → Settings → Pickup Locations character-for-character.
              </span>
              {isSuperAdmin && (
                <div className="flex flex-wrap gap-1.5 mt-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setPickupWarehouseName('Mel Ayurveda ( India ) Private Limited');
                      setOriginPincode('382345');
                    }}
                    className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 cursor-pointer"
                  >
                    Use: Mel Ayurveda (382345)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPickupWarehouseName('Amrit Kalash Ayurveda , Ahmedabad');
                      setOriginPincode('380038');
                    }}
                    className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 cursor-pointer"
                  >
                    Use: Amrit Kalash (380038)
                  </button>
                </div>
              )}
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">
                Registered Account / Client Name
              </label>
              <input
                type="text"
                disabled={!isSuperAdmin}
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                placeholder="5e7e60-AMRITKALASHAYURVEDA-do"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-xs"
              />
              {isSuperAdmin && clientName !== '5e7e60-AMRITKALASHAYURVEDA-do' && (
                <button
                  type="button"
                  onClick={() => setClientName('5e7e60-AMRITKALASHAYURVEDA-do')}
                  className="mt-1.5 text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 cursor-pointer"
                >
                  Apply Official Client ID: 5e7e60-AMRITKALASHAYURVEDA-do
                </button>
              )}
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">Origin Warehouse Pincode</label>
              <input
                type="text"
                disabled={!isSuperAdmin}
                maxLength={6}
                value={originPincode}
                onChange={(e) => setOriginPincode(e.target.value.replace(/\D/g, ''))}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-xs"
              />
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">Seller GSTIN</label>
              <input
                type="text"
                disabled={!isSuperAdmin}
                value={sellerGstin}
                onChange={(e) => setSellerGstin(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-xs"
              />
            </div>
          </div>

          {/* Parcel Defaults & Automation */}
          <div className="pt-3 border-t border-slate-100 space-y-3">
            <div className="flex items-center gap-2">
              <Settings2 className="h-4 w-4 text-emerald-800" />
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                2. Default Parcel Box Profile & Zero-Touch Rules
              </h4>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Default Mode</label>
                <select
                  disabled={!isSuperAdmin}
                  value={defaultShippingMode}
                  onChange={(e) => setDefaultShippingMode(e.target.value as 'Surface' | 'Express')}
                  className="w-full px-2.5 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold"
                >
                  <option value="Surface">Surface</option>
                  <option value="Express">Express</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Weight (g)</label>
                <input
                  type="number"
                  disabled={!isSuperAdmin}
                  value={defaultWeightGrams}
                  onChange={(e) => setDefaultWeightGrams(Number(e.target.value))}
                  className="w-full px-2.5 py-2 rounded-xl border border-slate-300 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Length (cm)</label>
                <input
                  type="number"
                  disabled={!isSuperAdmin}
                  value={defaultLengthCm}
                  onChange={(e) => setDefaultLengthCm(Number(e.target.value))}
                  className="w-full px-2.5 py-2 rounded-xl border border-slate-300 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Width (cm)</label>
                <input
                  type="number"
                  disabled={!isSuperAdmin}
                  value={defaultWidthCm}
                  onChange={(e) => setDefaultWidthCm(Number(e.target.value))}
                  className="w-full px-2.5 py-2 rounded-xl border border-slate-300 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Height (cm)</label>
                <input
                  type="number"
                  disabled={!isSuperAdmin}
                  value={defaultHeightCm}
                  onChange={(e) => setDefaultHeightCm(Number(e.target.value))}
                  className="w-full px-2.5 py-2 rounded-xl border border-slate-300 font-mono text-xs"
                />
              </div>
            </div>

            <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer text-xs">
              <input
                type="checkbox"
                disabled={!isSuperAdmin}
                checked={autoManifestOnInvoice}
                onChange={(e) => setAutoManifestOnInvoice(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-emerald-700"
              />
              <div>
                <span className="font-bold text-slate-900 block">
                  Zero-Touch Auto-Manifest on GST Bill Generation
                </span>
                <span className="text-[11px] text-slate-500">
                  When enabled, generating a GST Tax Invoice automatically manifests the parcel on Delhivery and assigns an AWB immediately. (When unchecked, Operations manifests with 1-click or Bulk from Courier Dispatch.)
                </span>
              </div>
            </label>
          </div>

          {isSuperAdmin && (
            <div className="flex justify-end pt-2 border-t border-slate-100">
              <Button
                type="submit"
                variant="primary"
                size="sm"
                isLoading={isSaving}
                className="bg-emerald-800 hover:bg-emerald-900 text-white font-bold"
                icon={<ShieldCheck className="h-4 w-4" />}
              >
                Save Delhivery Configuration
              </Button>
            </div>
          )}
        </form>

        {/* Right Column: Webhook Setup & Live Pincode Probe */}
        <div className="space-y-5">
          {/* Real-Time Webhook Card */}
          <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-xs space-y-3 text-xs">
            <div className="flex items-center gap-2">
              <Radio className="h-4 w-4 text-red-600" />
              <h3 className="text-sm font-bold text-slate-900">Scan Push Webhook Setup</h3>
            </div>
            <p className="text-[11px] text-slate-500 leading-relaxed">
              Share this HTTPS Webhook URL and Secret Header with{' '}
              <span className="font-mono font-semibold text-slate-700">
                lastmile-integration@delhivery.com
              </span>{' '}
              for real-time OFD, Delivered, and RTO pushes.
            </p>

            <div>
              <span className="text-[10px] font-bold uppercase text-slate-500 block mb-1">
                Callback Endpoint URL
              </span>
              <div className="flex items-center gap-1.5">
                <input
                  readOnly
                  value={webhookUrl}
                  className="flex-1 px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 font-mono text-[11px] text-slate-800"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => copyText('url', webhookUrl)}
                  icon={
                    copiedKey === 'url' ? (
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )
                  }
                >
                  Copy
                </Button>
              </div>
            </div>

            <div>
              <span className="text-[10px] font-bold uppercase text-slate-500 block mb-1">
                Header: `X-Delhivery-Webhook-Secret`
              </span>
              <div className="flex items-center gap-1.5">
                <input
                  readOnly
                  value={config?.webhookSecret || ''}
                  className="flex-1 px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 font-mono text-[11px] text-slate-800"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => copyText('secret', config?.webhookSecret || '')}
                  icon={
                    copiedKey === 'secret' ? (
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )
                  }
                >
                  Copy
                </Button>
              </div>
            </div>

            {/* 1-Click Live Webhook Self-Test & Recent Receipts */}
            <div className="pt-3 border-t border-slate-100 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  Live for 5e7e60-AMRITKALASHAYURVEDA-do
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleTestWebhook}
                  isLoading={isTestingWebhook}
                  icon={<Zap className="h-3.5 w-3.5 text-amber-600" />}
                >
                  Send Test Scan
                </Button>
              </div>

              {webhookTestResult && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-[11px] text-emerald-900 font-medium">
                  ✅ Webhook Verified: HTTP {webhookTestResult.httpStatus || 200} OK in{' '}
                  <span className="font-mono font-bold">{webhookTestResult.latencyMs}ms</span> (AWB:{' '}
                  <span className="font-mono">{webhookTestResult.awb}</span>)
                </div>
              )}

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[10px] font-bold uppercase text-slate-500">
                    Recent Scan Push Receipts ({webhookLogs.length})
                  </span>
                  <button
                    type="button"
                    onClick={fetchWebhookLogs}
                    className="text-[10px] font-bold text-emerald-700 hover:underline cursor-pointer"
                  >
                    Refresh Logs
                  </button>
                </div>

                {webhookLogs.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-200 p-3 text-center text-[11px] text-slate-400">
                    Awaiting first live Delhivery scan push (or click &ldquo;Send Test Scan&rdquo; above).
                  </div>
                ) : (
                  <div className="max-h-44 overflow-y-auto space-y-1.5 pr-0.5">
                    {webhookLogs.slice(0, 8).map((log: any) => (
                      <div
                        key={log.id}
                        className={`rounded-lg border px-2.5 py-1.5 text-[10px] ${
                          log.error
                            ? 'bg-rose-50 border-rose-200 text-rose-800'
                            : 'bg-slate-50 border-slate-200 text-slate-700'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1 font-mono font-bold">
                          <span className="truncate text-slate-900">{log.awb}</span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {log.authMethod && !log.error && (
                              <span className="text-[9px] px-1.5 py-0.2 rounded bg-emerald-100 text-emerald-800">
                                {log.authMethod === 'DELHIVERY_IP_WHITELIST' ? 'IP OK' : 'SECRET OK'}
                              </span>
                            )}
                            <span className="text-emerald-700">
                              {log.latencyMs !== null ? `${log.latencyMs}ms` : ''}
                            </span>
                          </div>
                        </div>
                        <div className="flex items-center justify-between gap-1 mt-0.5">
                          <span className="truncate font-semibold">
                            {log.error || `${log.statusType ? `${log.statusType}: ` : ''}${log.status}`}
                          </span>
                          <span className="shrink-0 text-slate-400 font-mono">
                            {new Date(log.receivedAt).toLocaleTimeString('en-IN', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Step 1 Live Pincode Serviceability Tester */}
          <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-xs space-y-3 text-xs">
            <div className="flex items-center gap-2">
              <MapPin className="h-4 w-4 text-emerald-700" />
              <h3 className="text-sm font-bold text-slate-900">
                Live Pincode Serviceability Probe
              </h3>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                maxLength={6}
                value={probePincode}
                onChange={(e) => setProbePincode(e.target.value.replace(/\D/g, ''))}
                placeholder="Enter 6-digit Pincode"
                className="flex-1 px-3 py-2 rounded-xl border border-slate-300 font-mono text-xs"
              />
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={handleProbePincode}
                isLoading={isProbing}
                className="bg-emerald-800 text-white"
              >
                Check
              </Button>
            </div>

            {probeResult && (
              <div
                className={`p-3 rounded-xl border text-[11px] space-y-1 ${
                  probeResult.serviceable
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-rose-50 border-rose-200 text-rose-900'
                }`}
              >
                <div className="font-bold">
                  {probeResult.serviceable
                    ? `✅ Serviceable — ${probeResult.city || ''}, ${probeResult.stateName || ''}`
                    : `❌ ${probeResult.remarks || 'Not Serviceable / Token Missing'}`}
                </div>
                {probeResult.configured && (
                  <div className="font-mono text-[10px] space-x-2">
                    <span>COD: {probeResult.codAvailable ? 'YES' : 'NO'}</span>
                    <span>•</span>
                    <span>Prepaid: {probeResult.prepaidAvailable ? 'YES' : 'NO'}</span>
                    <span>•</span>
                    <span>RVP: {probeResult.reversePickupAvailable ? 'YES' : 'NO'}</span>
                    <span>•</span>
                    <span>ODA: {probeResult.isOda ? 'YES' : 'NO'}</span>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Step 2: Create / Update Warehouse Modal */}
      <Modal
        isOpen={isWarehouseModalOpen}
        onClose={() => setIsWarehouseModalOpen(false)}
        title={
          whMode === 'CREATE'
            ? 'Register Pickup Warehouse on Delhivery One'
            : 'Update Registered Delhivery Warehouse'
        }
        description="Calls Delhivery /api/backend/clientwarehouse/create/ or /edit/. Warehouse name is case-sensitive and immutable once created."
        maxWidth="md"
      >
        <form onSubmit={handleWarehouseSubmit} className="space-y-3 text-xs">
          <div className="flex gap-2 mb-2">
            <button
              type="button"
              onClick={() => setWhMode('CREATE')}
              className={`px-3 py-1.5 rounded-lg font-bold ${
                whMode === 'CREATE'
                  ? 'bg-emerald-800 text-white'
                  : 'bg-slate-100 text-slate-600'
              }`}
            >
              Create New Warehouse
            </button>
            <button
              type="button"
              onClick={() => setWhMode('UPDATE')}
              className={`px-3 py-1.5 rounded-lg font-bold ${
                whMode === 'UPDATE'
                  ? 'bg-emerald-800 text-white'
                  : 'bg-slate-100 text-slate-600'
              }`}
            >
              Update Existing Warehouse
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-bold text-slate-700 mb-1">Warehouse Name *</label>
              <input
                required
                value={whName}
                onChange={(e) => setWhName(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">6-Digit Pincode *</label>
              <input
                required
                maxLength={6}
                value={whPin}
                onChange={(e) => setWhPin(e.target.value.replace(/\D/g, ''))}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">Contact Phone *</label>
              <input
                required
                value={whPhone}
                onChange={(e) => setWhPhone(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">City *</label>
              <input
                required
                value={whCity}
                onChange={(e) => setWhCity(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300"
              />
            </div>
          </div>

          <div>
            <label className="block font-bold text-slate-700 mb-1">Full Pickup & Return Address *</label>
            <input
              required
              value={whAddress}
              onChange={(e) => setWhAddress(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-300"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setIsWarehouseModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              isLoading={isSubmittingWh}
              className="bg-emerald-800 text-white font-bold"
            >
              {whMode === 'CREATE' ? 'Register on Delhivery' : 'Update on Delhivery'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
