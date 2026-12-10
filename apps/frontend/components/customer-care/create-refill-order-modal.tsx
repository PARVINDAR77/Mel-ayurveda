'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { apiClient, getErrorMessage } from '../../lib/api-client';
import { useAuth } from '../../context/auth-context';
import { computeMultiItemGstPreview, FrontendGstMode } from '../../lib/gst-calculator';
import { Button } from '../ui/button';
import {
  X,
  Plus,
  Trash2,
  Package,
  Calendar,
  User,
  MapPin,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Phone,
  Sparkles,
  HeartPulse,
  Receipt,
  RotateCcw,
} from 'lucide-react';

interface OrderItemLine {
  productId: string;
  sku: string;
  name: string;
  disease: string;
  mrpPrice: number;
  unitPrice: number;
  quantity: number;
  gstRate?: number;
}

interface CreateRefillOrderModalProps {
  isOpen: boolean;
  onClose: () => void;
  customer: any;
  followUpId?: string;
  onOrderCreated?: (order: any) => void;
}

const INDIAN_STATES = [
  'Gujarat',
  'Maharashtra',
  'Rajasthan',
  'Madhya Pradesh',
  'Delhi',
  'Uttar Pradesh',
  'Karnataka',
  'Haryana',
  'Punjab',
  'Bihar',
  'West Bengal',
  'Tamil Nadu',
  'Telangana',
  'Andhra Pradesh',
  'Kerala',
  'Odisha',
  'Assam',
  'Jharkhand',
  'Chhattisgarh',
  'Uttarakhand',
  'Goa',
  'Himachal Pradesh',
];

interface LiveProductCategory {
  id: string;
  name: string;
  description?: string | null;
  _count?: { products: number };
}

interface CatalogCategoryOption {
  id: string;
  label: string;
  sub: string;
  icon: string;
  isLive: boolean;
  count: number;
}

const normalizeCatalogText = (value?: string | null): string =>
  String(value || '')
    .replace(/[\u2018\u2019\u2032]/g, "'")
    .trim()
    .toLowerCase();

const getDiseaseCategoryIcon = (name?: string | null): string => {
  const n = normalizeCatalogText(name);
  if (n.includes('skin') || n.includes('derma') || n.includes('eczema') || n.includes('psoriasis')) return '✨';
  if (n.includes('weight gain') || n.includes('mass') || n.includes('gain')) return '💪';
  if (n.includes('joint') || n.includes('bone') || n.includes('ortho') || n.includes('arthr')) return '🦴';
  if (n.includes('men') || n.includes('vital') || n.includes('stamina')) return '⚡';
  if (n.includes('weight loss') || n.includes('slim') || n.includes('fat') || n.includes('obes')) return '⚖️';
  if (n.includes('pile') || n.includes('gas') || n.includes('acid') || n.includes('digest') || n.includes('stomach')) return '🩹';
  if (n.includes('alcohol') || n.includes('addict') || n.includes('de-addict') || n.includes('detox')) return '🍷';
  if (n.includes('hair') || n.includes('scalp')) return '💇';
  if (n.includes('sugar') || n.includes('diab')) return '🩺';
  if (n.includes('women') || n.includes('gyne') || n.includes('pcod') || n.includes('pcos')) return '🌸';
  if (n.includes('immuni') || n.includes('respir') || n.includes('cough') || n.includes('asthma')) return '🛡️';
  return '🌿';
};

const matchesCatalogCategory = (
  prod: any,
  cat: Pick<CatalogCategoryOption, 'id' | 'label' | 'isLive'>,
): boolean => {
  if (cat.id === 'ALL') return true;
  if (cat.isLive && prod.categoryId) {
    return prod.categoryId === cat.id;
  }
  const normCat = normalizeCatalogText(cat.label);
  if (!normCat) return false;
  const prodCatName = normalizeCatalogText(prod.category?.name);
  if (prodCatName) {
    return (
      prodCatName === normCat ||
      prodCatName.includes(normCat) ||
      normCat.includes(prodCatName)
    );
  }
  const target = normalizeCatalogText(prod.targetDisease);
  const name = normalizeCatalogText(prod.name);
  return target.includes(normCat) || name.includes(normCat);
};

const CORE_DISEASE_CATEGORIES = [
  { id: 'Skin Care', label: 'Skin Care', sub: 'Netex, Sariva, Sorsiz, Darmacare, Ghee', icon: '✨' },
  { id: 'Weight Gain', label: 'Weight Gain', sub: 'Enerjeet Powder, Tablets, Cal-Vcare', icon: '💪' },
  { id: 'Joint Pain', label: 'Joint Pain', sub: 'Arthex Oil, Artho Amrit Tablets', icon: '🦴' },
  { id: "Men's Wellness", label: "Men's Wellness", sub: 'Amrit Plus, Ling Taila, Shilajit, Horse', icon: '⚡' },
  { id: 'Weight Loss', label: 'Weight Loss', sub: 'Fibrolax, Smartlook, Obenew', icon: '⚖️' },
  { id: 'Piles', label: 'Piles / Gas Acidity', sub: 'Suruchi, Arsh Amrit, Jatyadi Malam', icon: '🩹' },
  { id: 'Alcohol Addiction', label: 'Alcohol Addiction', sub: 'No More Granules, Hepcure, Red & White', icon: '🍷' },
];

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const FALLBACK_PRODUCTS = [
  {
    id: 'MEL-SKN-NETEX-01',
    sku: 'MEL-SKN-NETEX-01',
    name: 'Netex Malam',
    targetDisease: 'Skin Care',
    dosageForm: 'Ointment / Malam (50g)',
    mrpPrice: 650,
    sellingPrice: 499,
  },
  {
    id: 'MEL-SKN-SARIVA-02',
    sku: 'MEL-SKN-SARIVA-02',
    name: 'Sariva Tablet',
    targetDisease: 'Skin Care',
    dosageForm: 'Tablets (60 Tabs)',
    mrpPrice: 850,
    sellingPrice: 650,
  },
  {
    id: 'MEL-SKN-SORCR-03',
    sku: 'MEL-SKN-SORCR-03',
    name: 'Sorsiz Cream',
    targetDisease: 'Skin Care',
    dosageForm: 'Topical Cream (50g)',
    mrpPrice: 750,
    sellingPrice: 580,
  },
  {
    id: 'MEL-SKN-SORTB-04',
    sku: 'MEL-SKN-SORTB-04',
    name: 'Sorsiz Tablet',
    targetDisease: 'Skin Care',
    dosageForm: 'Tablets (60 Tabs)',
    mrpPrice: 950,
    sellingPrice: 750,
  },
  {
    id: 'MEL-SKN-DARMA-05',
    sku: 'MEL-SKN-DARMA-05',
    name: 'Darmacare Syrup',
    targetDisease: 'Skin Care',
    dosageForm: 'Herbal Syrup (200ml)',
    mrpPrice: 600,
    sellingPrice: 450,
  },
  {
    id: 'MEL-JNT-ARTHX-01',
    sku: 'MEL-JNT-ARTHX-01',
    name: 'Arthex Oil',
    targetDisease: 'Joint Pain',
    dosageForm: 'Therapeutic Oil (100ml)',
    mrpPrice: 850,
    sellingPrice: 650,
  },
  {
    id: 'MEL-JNT-AMRIT-02',
    sku: 'MEL-JNT-AMRIT-02',
    name: 'Artho Amrit Tablets',
    targetDisease: 'Joint Pain',
    dosageForm: 'Tablets (60 Tabs)',
    mrpPrice: 1100,
    sellingPrice: 850,
  },
  {
    id: 'MEL-WTG-ENERP-01',
    sku: 'MEL-WTG-ENERP-01',
    name: 'Enerjeet Powder',
    targetDisease: 'Weight Gain',
    dosageForm: 'Powder / Churna (200g)',
    mrpPrice: 1450,
    sellingPrice: 1150,
  },
  {
    id: 'MEL-MNW-AMRIT-01',
    sku: 'MEL-MNW-AMRIT-01',
    name: 'Amrit Plus Tablets',
    targetDisease: 'Men’s Wellness',
    dosageForm: 'Tablets (60 Tabs)',
    mrpPrice: 1650,
    sellingPrice: 1250,
  },
  {
    id: 'MEL-PLS-SURUC-01',
    sku: 'MEL-PLS-SURUC-01',
    name: 'Suruchi Powder',
    targetDisease: 'Piles',
    dosageForm: 'Churna / Powder (100g)',
    mrpPrice: 550,
    sellingPrice: 399,
  },
];

export function CreateRefillOrderModal({
  isOpen,
  onClose,
  customer,
  followUpId,
  onOrderCreated,
}: CreateRefillOrderModalProps) {
  const { user } = useAuth();

  // Booking Dossier State
  const [orderDate, setOrderDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [agentName, setAgentName] = useState('');

  // Customer Contact & Delivery State
  const [customerName, setCustomerName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [alternatePhone, setAlternatePhone] = useState('');
  const [shippingAddress, setShippingAddress] = useState('');
  const [pincode, setPincode] = useState('');
  const [city, setCity] = useState('');
  const [state, setState] = useState('Gujarat');
  const [paymentMode, setPaymentMode] = useState('CASH_ON_DELIVERY');
  const [advancePaymentInput, setAdvancePaymentInput] = useState('');
  const [clinicalRefillNotes, setClinicalRefillNotes] = useState('');

  // Items in the current order
  const [orderItems, setOrderItems] = useState<OrderItemLine[]>([]);

  // Disease & Formulation Picker State (Live DB synced)
  const [selectedDisease, setSelectedDisease] = useState<string>('ALL');
  const [liveCategories, setLiveCategories] = useState<LiveProductCategory[]>([]);
  const [allProducts, setAllProducts] = useState<any[]>(FALLBACK_PRODUCTS);
  const [productSearch, setProductSearch] = useState('');

  // Submission state
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdOrderNumber, setCreatedOrderNumber] = useState<string | null>(null);

  // Active GST configuration loaded from billing settings
  const [gstConfig, setGstConfig] = useState<{
    gstMode: FrontendGstMode;
    defaultGstRate: number;
    overrideProductGst: boolean;
    roundOffEnabled: boolean;
    companyState: string;
  }>({
    gstMode: 'INCLUSIVE',
    defaultGstRate: 12,
    overrideProductGst: false,
    roundOffEnabled: true,
    companyState: 'Gujarat',
  });

  // Pre-load customer details and reset stale modal state whenever opening for a customer
  useEffect(() => {
    if (!isOpen) return;

    setOrderItems([]);
    setClinicalRefillNotes('');
    setPaymentMode('CASH_ON_DELIVERY');
    setAdvancePaymentInput('');
    setSelectedDisease('ALL');
    setProductSearch('');
    setError(null);
    setCreatedOrderNumber(null);

    if (user) {
      const fullName = `${user.firstName || ''} ${user.lastName || ''}`.trim() || 'Care Executive';
      const code = user.employeeCode || 'MEL-FLW-001';
      setAgentName(`${fullName} (${code})`);
    }

    if (customer) {
      setCustomerName(customer.fullName || '');
      setPhoneNumber(customer.phoneNumber || '');
      setAlternatePhone(customer.alternatePhone || '');
      setShippingAddress(customer.address || '');
      setPincode(customer.pincode || '');
      setCity(customer.city || '');
      setState(customer.state || 'Gujarat');
    }
  }, [customer?.id, user, isOpen]);

  // Fetch live active server products, live categories, and active GST policy
  useEffect(() => {
    if (isOpen) {
      let cancelled = false;
      const fetchCatalog = async () => {
        try {
          const [productsRes, categoriesRes] = await Promise.all([
            apiClient.get('/products?isActive=true&limit=500'),
            apiClient.get('/products/categories'),
          ]);
          if (cancelled) return;
          const serverProducts = Array.isArray(productsRes.data?.data)
            ? productsRes.data.data
            : Array.isArray(productsRes.data)
            ? productsRes.data
            : [];
          const serverCategories: LiveProductCategory[] = Array.isArray(categoriesRes.data)
            ? categoriesRes.data
            : Array.isArray(categoriesRes.data?.data)
            ? categoriesRes.data.data
            : [];

          if (serverProducts.length > 0) {
            setAllProducts(serverProducts);
          }
          if (serverCategories.length > 0) {
            setLiveCategories(serverCategories);
          }
        } catch {
          // Keep fallback
        }
      };
      const fetchGstConfig = async () => {
        try {
          const res = await apiClient.get('/invoices/gst-config');
          if (!cancelled && res.data) {
            setGstConfig({
              gstMode: (res.data.gstMode as FrontendGstMode) || 'INCLUSIVE',
              defaultGstRate: Number(res.data.defaultGstRate ?? 12),
              overrideProductGst: Boolean(res.data.overrideProductGst),
              roundOffEnabled: res.data.roundOffEnabled !== false,
              companyState: res.data.companyState || 'Gujarat',
            });
          }
        } catch {
          // Keep default INCLUSIVE policy
        }
      };
      fetchCatalog();
      fetchGstConfig();
      return () => {
        cancelled = true;
      };
    }
  }, [isOpen]);

  // Previous order for 1-click repeat
  const pastOrders = customer?.orders || [];
  const latestOrder = pastOrders[0];

  const handleCopyPreviousRegimen = () => {
    if (!latestOrder?.items || latestOrder.items.length === 0) return;

    const copied: OrderItemLine[] = latestOrder.items.map((it: any) => {
      const p = it.product || {};
      return {
        productId: it.productId || p.id,
        sku: p.sku || 'MEL-PROD',
        name: p.name || 'Ayurvedic Medication',
        disease: p.targetDisease || 'General Therapy',
        mrpPrice: Number(p.mrpPrice) || Number(it.unitPrice) || 999,
        unitPrice: Number(it.unitPrice) || Number(p.sellingPrice) || 699,
        quantity: Number(it.quantity) || 1,
        gstRate: Number(it.gstRate ?? p.gstRate ?? 12),
      };
    });

    setOrderItems(copied);
    if (!clinicalRefillNotes.trim()) {
      setClinicalRefillNotes(
        `Course Refill Continuation: Re-ordering previous successful formulation regimen (Ref: ${latestOrder.orderNumber}). Patient reported positive progress.`
      );
    }
  };

  // Live synced category tabs ("All Formulations" + live DB categories)
  const diseaseCategories = useMemo<CatalogCategoryOption[]>(() => {
    const baseCategories =
      liveCategories.length > 0
        ? liveCategories.map((cat) => ({
            id: cat.id,
            label: cat.name,
            sub: cat.description || '',
            icon: getDiseaseCategoryIcon(cat.name),
            isLive: true,
          }))
        : CORE_DISEASE_CATEGORIES.map((cat) => ({
            id: cat.id,
            label: cat.label,
            sub: cat.sub,
            icon: cat.icon,
            isLive: false,
          }));

    const enriched: CatalogCategoryOption[] = baseCategories.map((cat) => ({
      ...cat,
      count: allProducts.filter((p) => matchesCatalogCategory(p, cat)).length,
    }));

    return [
      {
        id: 'ALL',
        label: 'All Formulations',
        sub: `${allProducts.length} active`,
        icon: '🌿',
        isLive: liveCategories.length > 0,
        count: allProducts.length,
      },
      ...enriched,
    ];
  }, [liveCategories, allProducts]);

  const activeCategoryOption = useMemo<CatalogCategoryOption>(() => {
    return (
      diseaseCategories.find((c) => c.id === selectedDisease) ||
      diseaseCategories[0] || {
        id: 'ALL',
        label: 'All Formulations',
        sub: '',
        icon: '🌿',
        isLive: false,
        count: allProducts.length,
      }
    );
  }, [diseaseCategories, selectedDisease, allProducts.length]);

  // Add formulation to basket
  const handleAddProduct = (prod: any) => {
    const mrp = Number(prod.mrpPrice) || 999;
    const sell = Number(prod.sellingPrice) || 699;

    const existingIndex = orderItems.findIndex((it) => it.productId === prod.id);
    if (existingIndex >= 0) {
      const updated = [...orderItems];
      updated[existingIndex].quantity += 1;
      setOrderItems(updated);
    } else {
      setOrderItems([
        ...orderItems,
        {
          productId: prod.id,
          sku: prod.sku,
          name: prod.name,
          disease:
            prod.targetDisease ||
            prod.category?.name ||
            (activeCategoryOption.id !== 'ALL' ? activeCategoryOption.label : 'Ayurvedic Formulation'),
          mrpPrice: mrp,
          unitPrice: sell,
          quantity: 1,
          gstRate: prod.gstRate !== undefined && prod.gstRate !== null ? Number(prod.gstRate) : 12,
        },
      ]);
    }
  };

  const handlePriceChange = (index: number, newPrice: number) => {
    const updated = [...orderItems];
    updated[index].unitPrice = Math.max(0, newPrice);
    setOrderItems(updated);
  };

  const handleQtyChange = (index: number, qty: number) => {
    const updated = [...orderItems];
    updated[index].quantity = Math.max(1, qty);
    setOrderItems(updated);
  };

  const handleRemoveItem = (index: number) => {
    setOrderItems(orderItems.filter((_, i) => i !== index));
  };

  // Calculations (Per-Product GST-Inclusive)
  const totalMRP = orderItems.reduce((acc, it) => acc + it.mrpPrice * it.quantity, 0);
  const totalAgreed = orderItems.reduce((acc, it) => acc + it.unitPrice * it.quantity, 0);
  const totalDiscount = Math.max(0, totalMRP - totalAgreed);
  const refillGstPreview = computeMultiItemGstPreview(orderItems as any, {
    gstMode: gstConfig.gstMode,
    overrideGstRate: gstConfig.overrideProductGst ? gstConfig.defaultGstRate : undefined,
    isIntraState:
      !state.trim() ||
      state.toLowerCase().includes((gstConfig.companyState || 'gujarat').toLowerCase()),
    roundOffEnabled: gstConfig.roundOffEnabled,
  });
  const gstAmount = refillGstPreview.totalTax;
  const finalPayableAmount = refillGstPreview.grandTotal;

  // Filter products by search across all active formulations OR by selected live category
  const filteredProducts = useMemo(() => {
    const query = normalizeCatalogText(productSearch);
    if (query) {
      return allProducts.filter((p) => {
        const haystack = [
          p.name,
          p.sku,
          p.dosageForm,
          p.targetDisease,
          p.category?.name,
          p.ingredients,
        ]
          .map((v) => normalizeCatalogText(v))
          .join(' ');
        return haystack.includes(query);
      });
    }
    return allProducts.filter((p) => matchesCatalogCategory(p, activeCategoryOption));
  }, [allProducts, activeCategoryOption, productSearch]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (orderItems.length === 0) {
      setError('Please prescribe at least one formulation for this course refill.');
      return;
    }

    const cleanPhone = phoneNumber.replace(/\D/g, '').slice(-10);
    if (cleanPhone.length !== 10) {
      setError('A valid 10-digit primary phone number is required.');
      return;
    }

    if (!shippingAddress.trim()) {
      setError('Complete delivery shipping address is required.');
      return;
    }

    if (!city.trim()) {
      setError('City / District is required.');
      return;
    }

    const parsedAdv =
      paymentMode === 'ADVANCE_PAYMENT'
        ? Math.max(0, Number(parseFloat(advancePaymentInput) || 0))
        : 0;
    if (paymentMode === 'ADVANCE_PAYMENT' && parsedAdv <= 0) {
      setError('Please enter a valid Advance Payment amount greater than ₹0.');
      return;
    }

    try {
      setIsSubmitting(true);

      const payload = {
        customerId: customer.id,
        followUpId: followUpId || undefined,
        isRefill: true,
        customerName: customerName.trim(),
        phoneNumber: cleanPhone,
        alternatePhone: alternatePhone.trim() || undefined,
        shippingAddress: shippingAddress.trim(),
        city: city.trim(),
        state: state.trim() || 'Gujarat',
        pincode: pincode.trim() || undefined,
        paymentMode,
        advancePayment: paymentMode === 'ADVANCE_PAYMENT' ? Number(parsedAdv.toFixed(2)) : 0,
        customerCareNotes: clinicalRefillNotes.trim() || 'Customer wellness check-in confirmed course continuation.',
        notes: [
          `[REFILL_ORDER]`,
          `Care Executive: ${agentName}`,
          `Booking Date: ${orderDate}`,
          clinicalRefillNotes.trim(),
        ]
          .filter(Boolean)
          .join(' | '),
        items: orderItems.map((item) => ({
          productId: UUID_REGEX.test(item.productId) ? item.productId : item.sku,
          quantity: Number(item.quantity) || 1,
          unitPrice: Number(item.unitPrice),
          dosageInstructions: `Course continuation for ${item.disease}`,
        })),
      };

      const res = await apiClient.post('/orders/draft', payload);
      const resData = res.data?.data || res.data;
      const orderToken = resData?.orderNumber || resData?.id;
      setCreatedOrderNumber(orderToken);

      if (onOrderCreated) {
        onOrderCreated(resData);
      }

      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('order-created', { detail: resData }));
      }
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  // Success Receipt State
  if (createdOrderNumber) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-sm animate-in fade-in duration-200">
        <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 max-w-md w-full p-6 text-center space-y-4">
          <div className="w-16 h-16 rounded-2xl bg-emerald-100 text-emerald-800 flex items-center justify-center mx-auto text-3xl shadow-sm border border-emerald-300">
            ✓
          </div>
          <div>
            <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
              Course Refill Order Submitted
            </span>
            <h3 className="text-xl font-black text-slate-900 mt-1">Refill Generated Successfully</h3>
            <p className="text-xs text-slate-500 mt-1">
              Order token has been minted and forwarded directly to the Confirmation Team Queue.
            </p>
          </div>

          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 font-mono">
            <span className="text-[11px] text-emerald-700 font-bold block">ORDER IDENTIFIER</span>
            <span className="text-xl font-black text-emerald-950 tracking-wider">{createdOrderNumber}</span>
          </div>

          <div className="text-left bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs space-y-1">
            <div className="flex justify-between text-slate-600">
              <span>Patient:</span>
              <strong className="text-slate-900">{customerName}</strong>
            </div>
            <div className="flex justify-between text-slate-600">
              <span>Formulations:</span>
              <strong className="text-slate-900">{orderItems.length} Product(s)</strong>
            </div>
            <div className="flex justify-between text-slate-600">
              <span>Final Amount:</span>
              <strong className="text-emerald-800">₹{finalPayableAmount.toLocaleString('en-IN')}</strong>
            </div>
            <div className="flex justify-between text-slate-600">
              <span>Next Step:</span>
              <span className="text-amber-700 font-bold">Panel 03: Confirmation Team</span>
            </div>
          </div>

          <div className="pt-2">
            <Button
              variant="primary"
              size="md"
              onClick={() => {
                setCreatedOrderNumber(null);
                setOrderItems([]);
                onClose();
              }}
              className="w-full bg-emerald-800 hover:bg-emerald-900 text-white font-extrabold cursor-pointer"
            >
              Return to Customer Care Desk
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-slate-950/70 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 max-w-4xl w-full max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 bg-gradient-to-r from-emerald-950 via-slate-900 to-emerald-950 text-white flex items-center justify-between border-b border-emerald-800/40">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center text-emerald-300">
              <RotateCcw className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-mono text-[10px] font-bold text-emerald-300 uppercase tracking-widest bg-emerald-900/60 border border-emerald-500/30 px-2 py-0.5 rounded">
                  {customer?.customerCode || 'CUSTOMER CARE'}
                </span>
                <span className="text-xs text-emerald-200 font-semibold">Course Refill Booking</span>
              </div>
              <h3 className="text-base font-black tracking-tight text-white mt-0.5">
                Generate Medication Course Refill for {customer?.fullName || 'Patient'}
              </h3>
            </div>
          </div>

          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-slate-300 hover:text-white transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-5 text-xs">
          {error && (
            <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-red-700">
              <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
              <span>{error}</span>
            </div>
          )}

          {/* 1-Click Repeat Regimen Banner */}
          {latestOrder && (
            <div className="rounded-2xl border-2 border-emerald-300 bg-emerald-50/70 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[10px] font-bold text-emerald-800 bg-emerald-100 border border-emerald-300 px-2 py-0.5 rounded">
                    PAST ORDER: {latestOrder.orderNumber}
                  </span>
                  <span className="text-[11px] text-slate-500 font-medium">
                    ({new Date(latestOrder.createdAt).toLocaleDateString('en-IN')})
                  </span>
                </div>
                <p className="text-xs font-bold text-slate-800">
                  {latestOrder.items?.map((it: any) => `${it.product?.name || 'Item'} (×${it.quantity})`).join(', ') ||
                    'Formulations on record'}
                </p>
                <span className="text-[11px] text-slate-600 block">
                  Original Total: <strong>₹{Number(latestOrder.totalAmount).toLocaleString('en-IN')}</strong> • Status:{' '}
                  <span className="text-emerald-700 font-bold">{latestOrder.status}</span>
                </span>
              </div>

              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={handleCopyPreviousRegimen}
                className="bg-emerald-800 hover:bg-emerald-900 text-white font-extrabold shadow-sm shrink-0 cursor-pointer flex items-center gap-1.5"
                icon={<RotateCcw className="w-3.5 h-3.5" />}
              >
                1-Click: Re-Order Previous Regimen
              </Button>
            </div>
          )}

          {/* Delivery & Patient Verification */}
          <div className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4 space-y-3">
            <div className="flex items-center gap-2 border-b border-slate-200 pb-2">
              <MapPin className="w-4 h-4 text-emerald-700" />
              <h4 className="font-bold text-xs uppercase tracking-wider text-slate-800">
                Delivery Verification & Shipping Destination
              </h4>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Patient Full Name *</label>
                <input
                  type="text"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  required
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Primary Mobile *</label>
                <input
                  type="tel"
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value)}
                  required
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900 font-mono"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Alternate / WhatsApp Phone</label>
                <input
                  type="tel"
                  value={alternatePhone}
                  onChange={(e) => setAlternatePhone(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900 font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
              <div className="sm:col-span-2">
                <label className="block font-bold text-slate-700 mb-1">Courier Shipping Address *</label>
                <input
                  type="text"
                  value={shippingAddress}
                  onChange={(e) => setShippingAddress(e.target.value)}
                  required
                  placeholder="House / Flat No, Street, Landmark"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Postal Pincode *</label>
                <input
                  type="text"
                  maxLength={6}
                  value={pincode}
                  onChange={(e) => {
                    const val = e.target.value.replace(/\D/g, '');
                    setPincode(val);
                    if (val.length === 6) {
                      apiClient
                        .get(`/delhivery/serviceability/${val}`)
                        .then((res) => {
                          if (res.data?.serviceable) {
                            if (res.data.city && !city.trim()) setCity(res.data.city);
                            if (res.data.stateName && INDIAN_STATES.includes(res.data.stateName)) {
                              setState(res.data.stateName);
                            }
                          }
                        })
                        .catch(() => {});
                    }
                  }}
                  placeholder="6-digit PIN"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-mono font-semibold text-slate-900"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">City / District *</label>
                <input
                  type="text"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  required
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">State *</label>
                <select
                  value={state}
                  onChange={(e) => setState(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
                >
                  {INDIAN_STATES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Selected Formulations Basket */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <div className="flex items-center gap-2">
                <Package className="w-4 h-4 text-emerald-700" />
                <h4 className="font-bold text-xs uppercase tracking-wider text-slate-800">
                  Prescribed Refill Medicines ({orderItems.length})
                </h4>
              </div>
              <span className="text-[11px] text-slate-500 font-mono">
                Subtotal: <strong className="text-emerald-800">₹{totalAgreed.toLocaleString('en-IN')}</strong>
              </span>
            </div>

            {orderItems.length === 0 ? (
              <div className="py-6 text-center text-slate-400 bg-slate-50/70 rounded-xl border border-dashed border-slate-200">
                <Package className="w-8 h-8 mx-auto text-slate-300 mb-1" />
                <p className="font-bold text-slate-600">No medicines added to this refill order yet.</p>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Click &quot;1-Click: Re-Order Previous Regimen&quot; above or pick medicines from the catalog below.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {orderItems.map((item, idx) => (
                  <div
                    key={item.productId || idx}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 bg-slate-50/60"
                  >
                    <div className="space-y-0.5 min-w-[200px]">
                      <span className="font-mono text-[9px] text-slate-500 font-bold uppercase">{item.sku}</span>
                      <h5 className="font-bold text-slate-900 text-xs">{item.name}</h5>
                      <span className="text-[10px] text-emerald-700 font-semibold">{item.disease}</span>
                    </div>

                    <div className="flex items-center gap-4">
                      {/* Price input */}
                      <div>
                        <span className="text-[10px] text-slate-400 block">Unit Price (₹)</span>
                        <input
                          type="number"
                          value={item.unitPrice}
                          onChange={(e) => handlePriceChange(idx, Number(e.target.value))}
                          className="w-20 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-bold text-slate-900 font-mono"
                        />
                      </div>

                      {/* Quantity */}
                      <div>
                        <span className="text-[10px] text-slate-400 block">Qty</span>
                        <div className="flex items-center border border-slate-300 rounded-lg bg-white overflow-hidden">
                          <button
                            type="button"
                            onClick={() => handleQtyChange(idx, item.quantity - 1)}
                            className="px-2 py-1 text-slate-600 hover:bg-slate-100 cursor-pointer font-bold"
                          >
                            -
                          </button>
                          <span className="px-2.5 py-1 text-xs font-mono font-bold text-slate-900">
                            {item.quantity}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleQtyChange(idx, item.quantity + 1)}
                            className="px-2 py-1 text-slate-600 hover:bg-slate-100 cursor-pointer font-bold"
                          >
                            +
                          </button>
                        </div>
                      </div>

                      {/* Line Total */}
                      <div className="text-right min-w-[80px]">
                        <span className="text-[10px] text-slate-400 block">Line Total</span>
                        <span className="font-mono font-black text-slate-900 text-xs">
                          ₹{(item.unitPrice * item.quantity).toLocaleString('en-IN')}
                        </span>
                      </div>

                      {/* Remove */}
                      <button
                        type="button"
                        onClick={() => handleRemoveItem(idx)}
                        className="text-red-500 hover:text-red-700 p-1 rounded-md hover:bg-red-50 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Catalog Picker */}
          <div className="rounded-2xl border border-slate-200 bg-slate-50/50 p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 pb-2">
              <span className="font-bold text-xs uppercase tracking-wider text-slate-800">
                Formulations & Products Catalog
              </span>
              <input
                type="text"
                placeholder="Search by name, SKU, or dosage form..."
                value={productSearch}
                onChange={(e) => setProductSearch(e.target.value)}
                className="w-full sm:w-64 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs"
              />
            </div>

            {/* Disease Category Filter Pills (Live DB Synced) */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-thin">
              {diseaseCategories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => {
                    setSelectedDisease(cat.id);
                    setProductSearch('');
                  }}
                  className={`px-3 py-1.5 rounded-xl text-[11px] font-bold whitespace-nowrap transition cursor-pointer flex items-center gap-1.5 ${
                    activeCategoryOption.id === cat.id && !productSearch.trim()
                      ? 'bg-emerald-800 text-white shadow-xs'
                      : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <span>{cat.icon}</span>
                  <span>{cat.label}</span>
                  <span
                    className={`text-[10px] px-1.5 py-0.2 rounded-full ${
                      activeCategoryOption.id === cat.id && !productSearch.trim()
                        ? 'bg-emerald-700 text-emerald-50'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {cat.count}
                  </span>
                </button>
              ))}
            </div>

            {/* Product Cards Grid */}
            {filteredProducts.length === 0 ? (
              <div className="bg-white border border-dashed border-slate-300 rounded-xl p-4 text-center space-y-2">
                <p className="text-xs font-bold text-slate-600">
                  No active formulations found.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setProductSearch('');
                    setSelectedDisease('ALL');
                  }}
                  className="text-xs font-bold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 px-3 py-1 rounded-lg cursor-pointer"
                >
                  Show All Active Formulations ({allProducts.length})
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5 max-h-56 overflow-y-auto pr-1">
                {filteredProducts.map((p) => {
                  const inBasket = orderItems.some((it) => it.productId === p.id);
                  return (
                    <div
                      key={p.id || p.sku}
                      className="p-3 rounded-xl border border-slate-200 bg-white hover:border-emerald-300 transition flex flex-col justify-between"
                    >
                      <div>
                        <span className="text-[9px] font-mono font-bold text-slate-400">
                          {p.sku}{p.dosageForm ? ` • ${p.dosageForm}` : ''}
                        </span>
                        <h6 className="font-bold text-slate-900 text-xs leading-tight">{p.name}</h6>
                        <span className="text-[10px] text-emerald-700 font-semibold">
                          {p.category?.name || p.targetDisease || 'Ayurvedic Formulation'}
                        </span>
                      </div>

                      <div className="flex items-center justify-between pt-2 mt-2 border-t border-slate-100">
                        <div>
                          <span className="font-mono text-xs font-extrabold text-slate-900">
                            ₹{p.sellingPrice || 499}
                          </span>
                          {p.mrpPrice && (
                            <span className="text-[10px] text-slate-400 line-through ml-1 font-mono">
                              ₹{p.mrpPrice}
                            </span>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={() => handleAddProduct(p)}
                          className={`px-2.5 py-1 rounded-lg text-xs font-extrabold transition cursor-pointer ${
                            inBasket
                              ? 'bg-emerald-100 text-emerald-900 border border-emerald-300'
                              : 'bg-emerald-700 hover:bg-emerald-800 text-white shadow-xs'
                          }`}
                        >
                          {inBasket ? '+ Add More' : '+ Add'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Payment Mode & Clinical Refill Justification */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block font-bold text-slate-700 mb-1">Payment Method *</label>
              <select
                value={paymentMode}
                onChange={(e) => {
                  const next = e.target.value;
                  setPaymentMode(next);
                  if (next !== 'ADVANCE_PAYMENT') setAdvancePaymentInput('');
                }}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
              >
                <option value="CASH_ON_DELIVERY">Cash On Delivery (COD)</option>
                <option value="PREPAID">Prepaid (Direct UPI / QR Transfer)</option>
                <option value="ADVANCE_PAYMENT">Advance Payment</option>
                <option value="UPI">UPI Instant Pay</option>
                <option value="FACE_TO_FACE">Face to Face (No Delhivery AWB)</option>
                <option value="INDIAN_POST">Indian Post (No Delhivery AWB)</option>
                <option value="NANDAN_COURIER">Nandan Courier (No Delhivery AWB)</option>
              </select>
              {paymentMode === 'ADVANCE_PAYMENT' && (
                <div className="mt-2">
                  <label className="block text-[11px] font-bold text-teal-800 mb-1">
                    Advance Payment Amount (₹ Info Only) *
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={10000000}
                    step="any"
                    required
                    value={advancePaymentInput}
                    onChange={(e) => setAdvancePaymentInput(e.target.value)}
                    placeholder="Enter advance amount (e.g. 500)"
                    className="w-full rounded-xl border border-teal-300 bg-teal-50/40 px-3 py-1.5 text-xs font-mono font-bold text-slate-900"
                  />
                </div>
              )}
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">
                Clinical Refill Rationale / Health Progress Notes *
              </label>
              <textarea
                rows={2}
                value={clinicalRefillNotes}
                onChange={(e) => setClinicalRefillNotes(e.target.value)}
                required
                placeholder="E.g., Patient reports 85% knee relief, continuing Month 2 course. No side effects noted."
                className="w-full rounded-xl border border-slate-300 p-2.5 text-xs text-slate-900"
              />
            </div>
          </div>

          {/* Financial Summary & Action */}
          <div className="pt-3 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-4 text-xs font-mono">
              <div>
                <span className="text-slate-400 block text-[10px]">TOTAL MRP</span>
                <span className="font-bold text-slate-600">₹{totalMRP.toLocaleString('en-IN')}</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[10px]">SAVINGS</span>
                <span className="font-bold text-emerald-700">₹{totalDiscount.toLocaleString('en-IN')}</span>
              </div>
              <div className="border-l border-slate-200 pl-4">
                <span className="text-emerald-700 font-bold block text-[10px]">
                  FINAL PAYABLE ({gstConfig.gstMode === 'EXEMPT' ? 'GST EXEMPT' : `GST ₹${gstAmount.toFixed(2)}`})
                </span>
                <span className="text-base font-black text-slate-900">₹{finalPayableAmount.toLocaleString('en-IN')}</span>
                {paymentMode === 'ADVANCE_PAYMENT' && Number(parseFloat(advancePaymentInput) || 0) > 0 && (
                  <span className="block text-[10px] font-bold text-teal-800">
                    Advance (Info): ₹{Number(parseFloat(advancePaymentInput) || 0).toLocaleString('en-IN')}
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <Button type="button" variant="outline" size="sm" onClick={onClose} className="cursor-pointer">
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                isLoading={isSubmitting}
                disabled={orderItems.length === 0}
                className="bg-emerald-800 hover:bg-emerald-900 text-white font-extrabold px-6 shadow-md cursor-pointer"
              >
                Forward Refill to Confirmation Team ➔
              </Button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
