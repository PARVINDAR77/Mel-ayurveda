'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { apiClient, getErrorMessage } from '../../lib/api-client';
import { useAuth } from '../../context/auth-context';
import {
  computeMultiItemGstPreview,
  FrontendGstMode,
} from '../../lib/gst-calculator';
import {
  isNonDelhiveryPaymentMode,
  getPaymentModeLabel,
  getPaymentModeShortLabel,
} from '../../lib/payment-mode';
import {
  RESUBMISSION_REASON_OPTIONS,
  cleanOrderHumanNotes,
  parseResubmissionBanner,
  getResubmissionReasonLabel,
} from '../../lib/resubmission-reasons';
import { parseApprovalPendingMeta } from '../../lib/approval-pending';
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
  Check,
  XCircle,
  RotateCcw,
  AlertTriangle,
  Clock,
  Search,
} from 'lucide-react';

interface OrderItemLine {
  productId: string;
  sku: string;
  name: string;
  disease: string;
  mrpPrice: number;
  unitPrice: number; // Negotiated selling price (Incl. GST)
  quantity: number;
  gstRate?: number;
}

export interface ResubmitFollowUpContext {
  id: string;
  cancellationReason?: string | null;
  cancellationFeedback?: string | null;
  reminderNotes?: string | null;
}

interface CreateOrderModalProps {
  isOpen: boolean;
  onClose: () => void;
  lead?: any;
  approvalRequest?: any;
  approvalMode?: 'PENDING_QUEUE' | 'CONFIRM_SHEET';
  existingOrder?: any;
  resubmitFollowUp?: ResubmitFollowUpContext | null;
  onOrderCreated?: (order: any) => void;
  onMarkPending?: (approvalRequest: any) => void;
  onCancelOrder?: (approvalRequest: any) => void;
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

const FALLBACK_PRODUCTS = [
  // -------------------------------------------------------------
  // 1. Skin Care Products
  // -------------------------------------------------------------
  {
    id: 'prod-skn-01',
    sku: 'MEL-SKN-NETEX-01',
    name: 'Netex Malam',
    targetDisease: 'Skin Care',
    dosageForm: 'Ointment / Malam (50g)',
    mrpPrice: 650,
    sellingPrice: 499,
    description: 'Classical Ayurvedic soothing malam for eczema, psoriasis patches, ringworm and itchy fungal skin lesions.',
  },
  {
    id: 'prod-skn-02',
    sku: 'MEL-SKN-SARIVA-02',
    name: 'Sariva Tablet',
    targetDisease: 'Skin Care',
    dosageForm: 'Tablets (60 Tabs)',
    mrpPrice: 850,
    sellingPrice: 650,
    description: 'Potent Ayurvedic Rakta Shodhaka (blood purifier) that pacifies Pitta dosha and clears chronic skin toxins.',
  },
  {
    id: 'prod-skn-03',
    sku: 'MEL-SKN-SORCR-03',
    name: 'Sorsiz Cream',
    targetDisease: 'Skin Care',
    dosageForm: 'Topical Cream (50g)',
    mrpPrice: 750,
    sellingPrice: 580,
    description: 'Therapeutic anti-scaling herbal cream specifically formulated for plaque psoriasis and dry cracked skin.',
  },
  {
    id: 'prod-skn-04',
    sku: 'MEL-SKN-SORTB-04',
    name: 'Sorsiz Tablet',
    targetDisease: 'Skin Care',
    dosageForm: 'Tablets (60 Tabs)',
    mrpPrice: 950,
    sellingPrice: 750,
    description: 'Internal cellular detoxifier and immune-modulator that curbs autoimmune skin flare-ups and scaling.',
  },
  {
    id: 'prod-skn-05',
    sku: 'MEL-SKN-DARMA-05',
    name: 'Darmacare Syrup',
    targetDisease: 'Skin Care',
    dosageForm: 'Herbal Syrup (200ml)',
    mrpPrice: 600,
    sellingPrice: 450,
    description: 'Synergistic herbal blood-purifying tonic that clears pimples, allergic dermatitis and imparts a natural glow.',
  },
  {
    id: 'prod-skn-06',
    sku: 'MEL-SKN-PANCH-06',
    name: 'Panchtrit Ghee',
    targetDisease: 'Skin Care',
    dosageForm: 'Medicinal Ghee / Ghrita (100g)',
    mrpPrice: 1100,
    sellingPrice: 850,
    description: 'Panchatikta Ghrita — Classical Ayurvedic medicated cow ghee prepared with five bitter roots for deep tissue detoxification.',
  },

  // -------------------------------------------------------------
  // 2. Weight Gain Product
  // -------------------------------------------------------------
  {
    id: 'prod-wtg-01',
    sku: 'MEL-WTG-ENERP-01',
    name: 'Enerjeet Powder',
    targetDisease: 'Weight Gain',
    dosageForm: 'Powder / Churna (200g)',
    mrpPrice: 1450,
    sellingPrice: 1150,
    description: 'Natural herbal weight and muscle builder rich in adaptogens to increase nutrient absorption and lean mass.',
  },
  {
    id: 'prod-wtg-02',
    sku: 'MEL-WTG-ENERT-02',
    name: 'Enerjeet Tablets',
    targetDisease: 'Weight Gain',
    dosageForm: 'Tablets (60 Tabs)',
    mrpPrice: 900,
    sellingPrice: 699,
    description: 'Dhatu-nourishing herbal tablets that stimulate Agni (digestive fire) and accelerate healthy weight gain.',
  },
  {
    id: 'prod-wtg-03',
    sku: 'MEL-WTG-CALVC-03',
    name: 'Cal-Vcare Avaleh',
    targetDisease: 'Weight Gain',
    dosageForm: 'Avaleh / Herbal Paste (250g)',
    mrpPrice: 1250,
    sellingPrice: 950,
    description: 'Nutritive rasayana avaleh enriched with natural calcium and organic minerals for bone density and muscle stamina.',
  },

  // -------------------------------------------------------------
  // 3. Joint Pain Care
  // -------------------------------------------------------------
  {
    id: 'prod-jnt-01',
    sku: 'MEL-JNT-ARTHX-01',
    name: 'Arthex Oil',
    targetDisease: 'Joint Pain',
    dosageForm: 'Therapeutic Oil (100ml)',
    mrpPrice: 850,
    sellingPrice: 650,
    description: 'Deep-penetrating pain-relieving Ayurvedic taila that alleviates joint stiffness, knee inflammation and arthritis pain.',
  },
  {
    id: 'prod-jnt-02',
    sku: 'MEL-JNT-AMRIT-02',
    name: 'Artho Amrit Tablets',
    targetDisease: 'Joint Pain',
    dosageForm: 'Tablets (60 Tabs)',
    mrpPrice: 1100,
    sellingPrice: 850,
    description: 'Restores synovial joint fluid, protects cartilage from degeneration, and reduces uric acid buildup in joints.',
  },

  // -------------------------------------------------------------
  // 4. Men’s Wellness & Vitality
  // -------------------------------------------------------------
  {
    id: 'prod-mnw-01',
    sku: 'MEL-MNW-AMRIT-01',
    name: 'Amrit Plus Tablets',
    targetDisease: 'Men’s Wellness',
    dosageForm: 'Tablets (60 Tabs)',
    mrpPrice: 1650,
    sellingPrice: 1250,
    description: 'Premium Ayurvedic vitality tonic for male energy, reproductive stamina, vigor and physical performance.',
  },
  {
    id: 'prod-mnw-02',
    sku: 'MEL-MNW-LINGT-02',
    name: 'ling Taila',
    targetDisease: 'Men’s Wellness',
    dosageForm: 'Therapeutic Taila (50ml)',
    mrpPrice: 1200,
    sellingPrice: 899,
    description: 'Traditional Ayurvedic local vitality massage oil formulated with warming herbs to enhance blood circulation.',
  },
  {
    id: 'prod-mnw-03',
    sku: 'MEL-MNW-SHILA-03',
    name: 'Shilajit',
    targetDisease: 'Men’s Wellness',
    dosageForm: 'Pure Resin / Drops (20g)',
    mrpPrice: 1800,
    sellingPrice: 1399,
    description: '100% Himalayan Shuddha Shilajit containing over 80 trace minerals and 75% Fulvic Acid for supreme cellular stamina.',
  },
  {
    id: 'prod-mnw-04',
    sku: 'MEL-MNW-INFOR-04',
    name: 'Inforsiz Tablets',
    targetDisease: 'Men’s Wellness',
    dosageForm: 'Tablets (60 Tabs)',
    mrpPrice: 1400,
    sellingPrice: 1050,
    description: 'Potent Rasayana formula that boosts free testosterone, balances endocrine health, and combats chronic lethargy.',
  },
  {
    id: 'prod-mnw-05',
    sku: 'MEL-MNW-PRASH-05',
    name: 'Amrit Prash Avaleh',
    targetDisease: 'Men’s Wellness',
    dosageForm: 'Avaleh / Paste (250g)',
    mrpPrice: 1350,
    sellingPrice: 999,
    description: 'Ojas-enhancing Ayurvedic Chyawan-style formulation tailored for male physical endurance and rejuvenation.',
  },
  {
    id: 'prod-mnw-06',
    sku: 'MEL-MNW-HORSE-06',
    name: 'H.M Horse Taila',
    targetDisease: 'Men’s Wellness',
    dosageForm: 'Therapeutic Taila (50ml)',
    mrpPrice: 1300,
    sellingPrice: 950,
    description: 'High-potency muscular toning herbal oil enriched with classical Vajikaran herbs and neuro-stimulant oils.',
  },

  // -------------------------------------------------------------
  // 5. Weight Loss Products
  // -------------------------------------------------------------
  {
    id: 'prod-wtl-01',
    sku: 'MEL-WTL-FIBRO-01',
    name: 'Fibrolax Pawder',
    targetDisease: 'Weight Loss',
    dosageForm: 'Powder / Churna (100g)',
    mrpPrice: 650,
    sellingPrice: 480,
    description: 'High-fiber digestive detoxifier that flushes visceral fat toxins and curbs midnight overeating.',
  },
  {
    id: 'prod-wtl-02',
    sku: 'MEL-WTL-SMART-02',
    name: 'Smartlook Powder',
    targetDisease: 'Weight Loss',
    dosageForm: 'Slimming Powder (200g)',
    mrpPrice: 1550,
    sellingPrice: 1199,
    description: 'Metabolic accelerator that burns stubborn abdominal adipose tissue and naturally suppresses sugar cravings.',
  },
  {
    id: 'prod-wtl-03',
    sku: 'MEL-WTL-OBENE-03',
    name: 'Obenew Tablet',
    targetDisease: 'Weight Loss',
    dosageForm: 'Tablets (60 Tabs)',
    mrpPrice: 1200,
    sellingPrice: 899,
    description: 'Medohar rasayana tablets that break down lipid accumulations, improve sluggish thyroid metabolism and tone the body.',
  },

  // -------------------------------------------------------------
  // 6. Piles / Gas & Acidity Products
  // -------------------------------------------------------------
  {
    id: 'prod-pls-01',
    sku: 'MEL-PLS-SURUC-01',
    name: 'Suruchi Powder',
    targetDisease: 'Piles',
    dosageForm: 'Churna / Powder (100g)',
    mrpPrice: 550,
    sellingPrice: 399,
    description: 'Instant digestive and antacid churna that relieves chronic hyperacidity, gas bloating, constipation and indigestion.',
  },
  {
    id: 'prod-pls-02',
    sku: 'MEL-PLS-ARSHM-02',
    name: 'Arsh Amrit tablet',
    targetDisease: 'Piles',
    dosageForm: 'Tablets (60 Tabs)',
    mrpPrice: 950,
    sellingPrice: 720,
    description: 'Potent classical anorectal healer that shrinks internal and external pile masses, stops bleeding and relieves rectal pain.',
  },
  {
    id: 'prod-pls-03',
    sku: 'MEL-PLS-JATYA-03',
    name: 'Jatyadi Malam',
    targetDisease: 'Piles',
    dosageForm: 'Healing Ointment / Malam (50g)',
    mrpPrice: 500,
    sellingPrice: 380,
    description: 'Classical Jatyadi healing ointment that provides rapid soothing relief from burning sensations, fissure tears and wounds.',
  },
  // -------------------------------------------------------------
  // 7. Alcohol Addiction Products
  // -------------------------------------------------------------
  {
    id: 'prod-alc-01',
    sku: 'MEL-ALC-NOMORE-01',
    name: 'No More Granules',
    targetDisease: 'Alcohol Addiction',
    dosageForm: 'Herbal Granules (100g)',
    mrpPrice: 1250,
    sellingPrice: 950,
    description: 'Natural Ayurvedic anti-craving herbal granules formulated to suppress alcoholic urges, detoxify brain neurotransmitters, and establish natural sobriety.',
  },
  {
    id: 'prod-alc-02',
    sku: 'MEL-ALC-HEPCUR-02',
    name: 'Hepcure Tablet',
    targetDisease: 'Alcohol Addiction',
    dosageForm: 'Tablets (60 Tabs)',
    mrpPrice: 1100,
    sellingPrice: 850,
    description: 'High-potency hepato-protective Ayurvedic formulation to repair liver damage, cleanse alcohol toxins, stimulate bile secretion, and restore healthy liver function.',
  },
  {
    id: 'prod-alc-03',
    sku: 'MEL-ALC-REDWHT-03',
    name: 'Red & White Tablet',
    targetDisease: 'Alcohol Addiction',
    dosageForm: 'Tablets (60 Tabs / Day-Night Combo)',
    mrpPrice: 1450,
    sellingPrice: 1150,
    description: 'Synergistic dual-tablet Ayurvedic regimen. Red tablet calms daytime withdrawal anxiety and cravings; White tablet soothes the nervous system, prevents nighttime restlessness, and induces restorative sleep.',
  },
];

export function CreateOrderModal({
  isOpen,
  onClose,
  lead,
  approvalRequest,
  approvalMode = 'PENDING_QUEUE',
  existingOrder,
  resubmitFollowUp,
  onOrderCreated,
  onMarkPending,
  onCancelOrder,
}: CreateOrderModalProps) {
  const { user } = useAuth();
  const isApprovalMode = Boolean(approvalRequest);
  const isConfirmSheetReapprove =
    isApprovalMode &&
    (approvalMode === 'CONFIRM_SHEET' ||
      (approvalRequest?.decision !== null && approvalRequest?.decision !== undefined));
  const isResubmitMode = Boolean(resubmitFollowUp && !isApprovalMode);
  const effectiveLead = lead || approvalRequest?.lead || null;
  const effectiveExistingOrder = existingOrder || approvalRequest?.order || null;
  const approvalResubBanner = isApprovalMode
    ? parseResubmissionBanner(
        approvalRequest?.openApprovalRequest?.officerNotes || approvalRequest?.officerNotes,
      )
    : null;
  const approvalPendingBanner = isApprovalMode
    ? parseApprovalPendingMeta(approvalRequest?.officerNotes || effectiveExistingOrder?.notes)
    : null;

  // Booking Dossier State
  const [orderDate, setOrderDate] = useState(() =>
    new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }),
  );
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
  const [notes, setNotes] = useState('');
  const [resubmissionReason, setResubmissionReason] = useState('');
  const [resubmissionNotes, setResubmissionNotes] = useState('');

  // Items in the current order
  const [orderItems, setOrderItems] = useState<OrderItemLine[]>([]);

  // Disease & Formulation Picker State (Live DB synced)
  const [selectedDisease, setSelectedDisease] = useState<string>('ALL');
  const [liveCategories, setLiveCategories] = useState<LiveProductCategory[]>([]);
  const [allProducts, setAllProducts] = useState<any[]>(FALLBACK_PRODUCTS);
  const [productSearch, setProductSearch] = useState('');
  const [isLoadingCatalog, setIsLoadingCatalog] = useState(false);
  const userSelectedCategoryRef = useRef(false);

  // Submission state
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdOrderNumber, setCreatedOrderNumber] = useState<string | null>(null);
  const submittingRef = useRef(false);
  const formScrollRef = useRef<HTMLFormElement>(null);

  const showFormError = (msg: string) => {
    setError(msg);
    if (formScrollRef.current) {
      formScrollRef.current.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  // Live Delhivery Pincode Serviceability state
  const [pincodeStatus, setPincodeStatus] = useState<any | null>(null);
  const [isCheckingPin, setIsCheckingPin] = useState(false);

  // Active Enterprise GST Policy (synced from Super Admin GST Settings)
  const [gstPolicy, setGstPolicy] = useState<{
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

  useEffect(() => {
    if (!isOpen) return;
    apiClient
      .get('/invoices/gst-config')
      .then((res) => {
        if (res.data) {
          setGstPolicy({
            gstMode: (res.data.gstMode as FrontendGstMode) || 'INCLUSIVE',
            defaultGstRate: Number(res.data.defaultGstRate ?? 12),
            overrideProductGst: Boolean(res.data.overrideProductGst),
            roundOffEnabled: res.data.roundOffEnabled !== false,
            companyState: res.data.companyState || 'Gujarat',
          });
        }
      })
      .catch(() => {});
  }, [isOpen]);

  useEffect(() => {
    const clean = pincode.replace(/\D/g, '');
    if (clean.length !== 6) {
      setPincodeStatus(null);
      return;
    }
    let cancelled = false;
    setIsCheckingPin(true);
    apiClient
      .get(`/delhivery/serviceability/${clean}`)
      .then((res) => {
        if (cancelled) return;
        const data = res.data;
        setPincodeStatus(data);
        if (data?.configured && data?.serviceable) {
          if (data.city && !city.trim()) {
            setCity(data.city);
          }
          if (data.stateName && INDIAN_STATES.includes(data.stateName)) {
            setState(data.stateName);
          }
        }
      })
      .catch(() => {
        if (!cancelled) setPincodeStatus(null);
      })
      .finally(() => {
        if (!cancelled) setIsCheckingPin(false);
      });
    return () => {
      cancelled = true;
    };
  }, [pincode]);

  // Sync lead, existing draft order, Excel pending sheet & user info when opened
  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setCreatedOrderNumber(null);
    setPincodeStatus(null);
    setOrderDate(new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }));

    if (resubmitFollowUp) {
      const upperCancel = String(resubmitFollowUp.cancellationReason || '').toUpperCase();
      if (upperCancel.includes('PRICE') || upperCancel.includes('COST') || upperCancel.includes('BUDGET')) {
        setResubmissionReason('PRICE_ADJUSTED');
      } else if (upperCancel.includes('ADDRESS') || upperCancel.includes('PIN')) {
        setResubmissionReason('ADDRESS_UPDATED');
      } else if (upperCancel.includes('PRODUCT') || upperCancel.includes('MEDICINE')) {
        setResubmissionReason('PRODUCT_CHANGED');
      } else {
        setResubmissionReason('');
      }
      setResubmissionNotes('');
    } else {
      setResubmissionReason('');
      setResubmissionNotes('');
    }

    const cust = effectiveExistingOrder?.customer || {};
    const srcLead = effectiveLead || {};

    // Helper to extract any fallback value from an imported Excel Pending Sheet row
    const ps = approvalRequest?.pendingSheet || srcLead?.rawPayload?.pendingSheet;
    const pickFromSheet = (aliases: string[]): string => {
      if (!ps || !Array.isArray(ps.headers) || !Array.isArray(ps.cells)) return '';
      const normHeaders = ps.headers.map((h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
      for (const alias of aliases) {
        const idx = normHeaders.findIndex((k: string) => k === alias || k.includes(alias));
        if (idx >= 0 && ps.cells[idx]?.trim()) return ps.cells[idx].trim();
      }
      return '';
    };

    // Resolve the actual Booking Salesperson (NEVER overwrite with the logged-in Approval Officer's name!)
    const formatConsultantLabel = (person: any): string => {
      if (!person) return '';
      const first = (person.firstName || '').trim();
      const last = (person.lastName || '').trim();
      // Prevent repeated surname like "Vaishali Parmar Parmar"
      const fullName =
        first && last && first.toLowerCase().endsWith(last.toLowerCase())
          ? first
          : [first, last].filter(Boolean).join(' ').trim();
      const code = (person.employeeCode || '').trim();
      if (fullName && code) return `${fullName} (${code})`;
      return fullName || code;
    };

    const orderCreator = effectiveExistingOrder?.createdBy;
    const isOrderCreatorApprover =
      orderCreator?.role === 'APPROVAL_OFFICER' || orderCreator?.role === 'PENDING_REVIEWER';
    const leadAssignee = srcLead?.assignedTo;
    const followUpAssignee = approvalRequest?.followUp?.assignedTo;
    const sheetAgent = pickFromSheet(['agent', 'salesagent', 'salesperson', 'consultant']);

    const resolvedAgentDisplay =
      (!isOrderCreatorApprover ? formatConsultantLabel(orderCreator) : '') ||
      formatConsultantLabel(leadAssignee) ||
      formatConsultantLabel(followUpAssignee) ||
      sheetAgent ||
      formatConsultantLabel(orderCreator) ||
      formatConsultantLabel(user) ||
      'Sales Consultant';

    setAgentName(resolvedAgentDisplay);

    if (effectiveLead || effectiveExistingOrder) {
      const rawPhone =
        cust.phoneNumber ||
        srcLead.phoneNumber ||
        pickFromSheet(['mobile', 'phone', 'contact']) ||
        '';
      const cleanPhoneDigits = String(rawPhone).replace(/\D/g, '').slice(-10);

      const rawAlt =
        cust.alternatePhone ||
        srcLead.alternatePhone ||
        pickFromSheet(['almobile', 'altmobile', 'alternate']) ||
        '';
      const cleanAltDigits = String(rawAlt).replace(/\D/g, '').slice(-10);

      setCustomerName(
        cust.fullName ||
          srcLead.customerName ||
          pickFromSheet(['customersname', 'customername', 'patientname', 'name']) ||
          '',
      );
      setPhoneNumber(cleanPhoneDigits);
      setAlternatePhone(cleanAltDigits);
      setShippingAddress(
        cust.address ||
          srcLead.address ||
          pickFromSheet(['address', 'shippingaddress']) ||
          '',
      );
      setPincode(
        String(
          cust.pincode ||
            srcLead.pincode ||
            pickFromSheet(['pincode', 'pin', 'zipcode']) ||
            '',
        )
          .replace(/\D/g, '')
          .slice(0, 6),
      );
      setCity(cust.city || srcLead.city || pickFromSheet(['city', 'district']) || '');
      const resolvedState =
        cust.state || srcLead.state || pickFromSheet(['state']) || 'Gujarat';
      setState(resolvedState);

      if (effectiveExistingOrder?.paymentMode) {
        setPaymentMode(effectiveExistingOrder.paymentMode);
      } else {
        setPaymentMode('CASH_ON_DELIVERY');
      }

      const existingAdv = Number(effectiveExistingOrder?.advancePayment || 0);
      if (effectiveExistingOrder?.paymentMode === 'ADVANCE_PAYMENT' && existingAdv > 0) {
        setAdvancePaymentInput(String(existingAdv));
      } else {
        setAdvancePaymentInput('');
      }

      // Clean human-readable notes (strip internal CRM, cancellation & resubmission tags)
      setNotes(cleanOrderHumanNotes(effectiveExistingOrder?.notes));

      // Pre-fill line items from existing DRAFT order if present
      if (Array.isArray(effectiveExistingOrder?.items) && effectiveExistingOrder.items.length > 0) {
        const mappedItems: OrderItemLine[] = effectiveExistingOrder.items.map((it: any) => ({
          productId: it.productId || it.product?.id || it.product?.sku || '',
          sku: it.product?.sku || '',
          name: it.product?.name || 'Ayurvedic Formulation',
          disease:
            it.product?.targetDisease ||
            it.product?.category?.name ||
            srcLead.productInterest ||
            'Ayurvedic Formulation',
          mrpPrice: Number(it.product?.mrpPrice || it.unitPrice || 0),
          unitPrice: Number(it.unitPrice ?? it.product?.sellingPrice ?? 0),
          quantity: Math.max(1, Number(it.quantity) || 1),
          gstRate:
            it.gstRate !== undefined && it.gstRate !== null
              ? Number(it.gstRate)
              : it.product?.gstRate !== undefined && it.product?.gstRate !== null
              ? Number(it.product.gstRate)
              : 12,
        }));
        setOrderItems(mappedItems);
      } else {
        setOrderItems([]);
      }
    } else {
      setOrderItems([]);
      setNotes('');
      setAdvancePaymentInput('');
    }
  }, [effectiveLead, effectiveExistingOrder, approvalRequest, resubmitFollowUp, user, isOpen]);

  // Fetch live active products & live disease categories from backend on every modal open
  useEffect(() => {
    if (!isOpen) return;

    let cancelled = false;
    userSelectedCategoryRef.current = false;
    setProductSearch('');
    setSelectedDisease('ALL');

    const fetchCatalog = async () => {
      setIsLoadingCatalog(true);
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

          // Auto-select matching live category when editing an existing order or lead with productInterest
          if (!userSelectedCategoryRef.current) {
            const firstOrderProd = effectiveExistingOrder?.items?.[0]?.product;
            const firstCatId = firstOrderProd?.categoryId;
            const hintText = normalizeCatalogText(
              firstOrderProd?.category?.name ||
                firstOrderProd?.targetDisease ||
                effectiveLead?.productInterest,
            );

            let matchedCat: LiveProductCategory | undefined;
            if (firstCatId) {
              matchedCat = serverCategories.find((c) => c.id === firstCatId);
            }
            if (!matchedCat && hintText) {
              matchedCat =
                serverCategories.find((c) => normalizeCatalogText(c.name) === hintText) ||
                serverCategories.find((c) => {
                  const norm = normalizeCatalogText(c.name);
                  return norm && (hintText.includes(norm) || norm.includes(hintText));
                });
            }
            if (matchedCat) {
              setSelectedDisease(matchedCat.id);
            }
          }
        }
      } catch {
        // Keep FALLBACK_PRODUCTS / CORE_DISEASE_CATEGORIES if API is unreachable
      } finally {
        if (!cancelled) setIsLoadingCatalog(false);
      }
    };

    fetchCatalog();
    return () => {
      cancelled = true;
    };
  }, [isOpen, effectiveExistingOrder?.id, effectiveLead?.id]);

  // Dynamic disease category chips: "All Formulations" + every live DB category (or static fallback offline)
  const diseaseCategories = useMemo<CatalogCategoryOption[]>(() => {
    const baseCategories: Array<{ id: string; label: string; sub: string; icon: string; isLive: boolean }> =
      liveCategories.length > 0
        ? liveCategories.map((cat) => ({
            id: cat.id,
            label: cat.name,
            sub: cat.description || 'Live catalog category',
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

    const enriched: CatalogCategoryOption[] = baseCategories.map((cat) => {
      const count = allProducts.filter((p) => matchesCatalogCategory(p, cat)).length;
      return {
        ...cat,
        count,
        sub: count === 1 ? '1 active formulation' : `${count} active formulations`,
      };
    });

    return [
      {
        id: 'ALL',
        label: 'All Formulations',
        sub: `${allProducts.length} active item${allProducts.length === 1 ? '' : 's'}`,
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
        sub: `${allProducts.length} active items`,
        icon: '🌿',
        isLive: false,
        count: allProducts.length,
      }
    );
  }, [diseaseCategories, selectedDisease, allProducts.length]);

  // Filtered products for selected category or live search across the full catalog
  const diseaseProducts = useMemo(() => {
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

  if (!isOpen) return null;

  // Add formulation to order
  const handleAddProductToOrder = (prod: any) => {
    const mrp = Number(prod.mrpPrice) || 2400;
    const standardSelling = Number(prod.sellingPrice) || 1850;

    const existingIdx = orderItems.findIndex((item) => item.productId === prod.id || item.sku === prod.sku);
    if (existingIdx >= 0) {
      const updated = [...orderItems];
      updated[existingIdx].quantity += 1;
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
          unitPrice: standardSelling,
          quantity: 1,
          gstRate: prod.gstRate !== undefined && prod.gstRate !== null ? Number(prod.gstRate) : 12,
        },
      ]);
    }
  };

  // Update Negotiated Unit Price (Agent Editable Pricing)
  const handlePriceChange = (index: number, newPrice: number) => {
    const updated = [...orderItems];
    updated[index].unitPrice = Math.max(0, newPrice);
    setOrderItems(updated);
  };

  // Update Quantity
  const handleQtyChange = (index: number, qty: number) => {
    const updated = [...orderItems];
    updated[index].quantity = Math.max(1, qty);
    setOrderItems(updated);
  };

  // Remove Item
  const handleRemoveItem = (index: number) => {
    setOrderItems(orderItems.filter((_, i) => i !== index));
  };

  // Calculations (GST-Inclusive per-product defined rates, synced with Super Admin policy)
  const totalCatalogMRP = orderItems.reduce((acc, it) => acc + it.mrpPrice * it.quantity, 0);
  const totalAgreedSelling = orderItems.reduce((acc, it) => acc + it.unitPrice * it.quantity, 0);
  const totalDealDiscount = Math.max(0, totalCatalogMRP - totalAgreedSelling);
  const orderGstPreview = computeMultiItemGstPreview(orderItems, {
    gstMode: gstPolicy.gstMode,
    overrideGstRate: gstPolicy.overrideProductGst ? gstPolicy.defaultGstRate : undefined,
    isIntraState: state.toLowerCase().includes((gstPolicy.companyState || 'Gujarat').toLowerCase()),
    roundOffEnabled: gstPolicy.roundOffEnabled,
  });
  const gstAmount = orderGstPreview.totalTax;
  const finalPayableAmount = orderGstPreview.grandTotal;
  const parsedAdvancePayment =
    paymentMode === 'ADVANCE_PAYMENT'
      ? Math.max(0, Number(parseFloat(advancePaymentInput) || 0))
      : 0;

  // Submit Order
  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current) return;
    setError(null);

    if (!isApprovalMode && user?.role === 'SALESPERSON' && (!effectiveLead?.id || typeof effectiveLead.id !== 'string' || effectiveLead.id.length <= 10)) {
      showFormError(
        'Sales orders must be submitted from an assigned Lead via the Approval button so they enter Confirmation Team review first.',
      );
      return;
    }

    if (orderItems.length === 0) {
      showFormError('Please prescribe at least one Ayurvedic formulation product before submitting.');
      return;
    }

    const cleanPhone = phoneNumber.replace(/\D/g, '').slice(-10);
    if (cleanPhone.length !== 10) {
      showFormError('A valid 10-digit customer primary mobile number is required.');
      return;
    }

    if (!shippingAddress.trim()) {
      showFormError('Complete shipping delivery address is required for courier dispatch.');
      return;
    }

    if (!city.trim()) {
      showFormError('City / District is required.');
      return;
    }

    if (paymentMode === 'ADVANCE_PAYMENT' && parsedAdvancePayment <= 0) {
      showFormError('Please enter a valid Advance Payment amount (greater than ₹0).');
      return;
    }
    if (
      paymentMode === 'ADVANCE_PAYMENT' &&
      finalPayableAmount > 0 &&
      parsedAdvancePayment > finalPayableAmount
    ) {
      showFormError(
        `Advance Payment (₹${parsedAdvancePayment.toLocaleString('en-IN')}) cannot exceed Final Agreed Payable (₹${finalPayableAmount.toLocaleString('en-IN')}).`,
      );
      return;
    }

    if (isResubmitMode) {
      if (!resubmissionReason) {
        showFormError('Please select a particular reason for re-submitting this order to Approval.');
        return;
      }
      if (!resubmissionNotes.trim()) {
        showFormError('Please enter brief details explaining what was resolved with the customer.');
        return;
      }
    }

    submittingRef.current = true;
    try {
      setIsSubmitting(true);
      const mappedItems = orderItems.map((item) => ({
        productId:
          item.productId.startsWith('prod-') && item.sku
            ? item.sku
            : item.productId,
        quantity: Number(item.quantity) || 1,
        unitPrice: Number(item.unitPrice), // Preserved agent/officer negotiated price
        dosageInstructions: `Prescribed for ${item.disease}`,
      }));

      let resData: any = null;

      if (isApprovalMode && approvalRequest?.id) {
        if (isConfirmSheetReapprove) {
          // CONFIRM SHEET RE-APPROVAL FLOW:
          // Atomically saves all edited client/address/pincode/item/price details to Customer + Lead + CONFIRMED Order,
          // preserves Booking Salesperson as createdById, closes FollowUp & any open ApprovalRequest, and sends to Billing!
          const reappRes = await apiClient.post(`/approvals/${approvalRequest.id}/reapprove-followup`, {
            customerName: customerName.trim(),
            phoneNumber: cleanPhone,
            alternatePhone: alternatePhone.trim() || undefined,
            shippingAddress: shippingAddress.trim(),
            city: city.trim(),
            state: state.trim() || 'Gujarat',
            pincode: pincode.trim() || undefined,
            paymentMode,
            advancePayment: paymentMode === 'ADVANCE_PAYMENT' ? Number(parsedAdvancePayment.toFixed(2)) : 0,
            discountAmount: 0,
            notes: notes.trim() || undefined,
            officerNotes:
              notes.trim() ||
              `Verified & approved from Confirm Sheet by ${user?.employeeCode || 'Confirmation Team'}.`,
            items: mappedItems,
          });
          resData = reappRes.data?.order || reappRes.data || effectiveExistingOrder;
        } else {
          // PENDING SHEET CONFIRMATION TEAM FLOW:
          // 1. Update existing DRAFT order (or create a fresh DRAFT order if missing / previously cancelled)
          // Always sync edited client details + reset stale header discountAmount to 0 so Bill matches exact edited prices!
          if (effectiveExistingOrder?.id && effectiveExistingOrder.status === 'DRAFT') {
            const updRes = await apiClient.patch(`/orders/${effectiveExistingOrder.id}`, {
              customerName: customerName.trim(),
              phoneNumber: cleanPhone,
              alternatePhone: alternatePhone.trim() || undefined,
              shippingAddress: shippingAddress.trim(),
              city: city.trim(),
              state: state.trim() || 'Gujarat',
              pincode: pincode.trim() || undefined,
              paymentMode,
              advancePayment: paymentMode === 'ADVANCE_PAYMENT' ? Number(parsedAdvancePayment.toFixed(2)) : 0,
              discountAmount: 0,
              notes: notes.trim() || undefined,
              approverRemarks: `Verified & approved by ${user?.employeeCode || 'Confirmation Team'}${
                notes.trim() ? ` — ${notes.trim()}` : ''
              }`,
              items: mappedItems,
            });
            resData = updRes.data?.data || updRes.data || effectiveExistingOrder;
          } else {
            const draftRes = await apiClient.post('/orders/draft', {
              leadId: effectiveLead?.id || undefined,
              customerName: customerName.trim(),
              phoneNumber: cleanPhone,
              alternatePhone: alternatePhone.trim() || undefined,
              shippingAddress: shippingAddress.trim(),
              city: city.trim(),
              state: state.trim() || 'Gujarat',
              pincode: pincode.trim() || undefined,
              paymentMode,
              advancePayment: paymentMode === 'ADVANCE_PAYMENT' ? Number(parsedAdvancePayment.toFixed(2)) : 0,
              discountAmount: 0,
              notes: [
                notes.trim(),
                `Booking Date: ${orderDate}`,
                `Booking Agent: ${agentName}`,
                `Verified By: ${user?.employeeCode || 'Confirmation Team'}`,
              ]
                .filter(Boolean)
                .join(' | '),
              items: mappedItems,
            });
            resData = draftRes.data?.data || draftRes.data;
          }

          // 2. Claim if unclaimed, then execute APPROVE decision (promotes DRAFT -> CONFIRMED in Billing Queue)
          if (!approvalRequest.officerId) {
            await apiClient.patch(`/approvals/${approvalRequest.id}/claim`, {}).catch(() => {});
          }

          await apiClient.post(`/approvals/${approvalRequest.id}/decide`, {
            decision: 'APPROVE',
            decisionReason: 'CLINICAL_VERIFIED_PRICING_CLEARED',
            officerNotes:
              notes.trim() ||
              `Order verified and commercially approved for billing by ${user?.employeeCode || 'Confirmation Team'}.`,
          });
        }
      } else {
        // SALESPERSON FLOW: Create DRAFT order & send to Panel 03 Confirmation Team FIRST
        const payload: any = {
          customerName: customerName.trim(),
          phoneNumber: cleanPhone,
          alternatePhone: alternatePhone.trim() || undefined,
          shippingAddress: shippingAddress.trim(),
          city: city.trim(),
          state: state.trim() || 'Gujarat',
          pincode: pincode.trim() || undefined,
          paymentMode,
          advancePayment: paymentMode === 'ADVANCE_PAYMENT' ? Number(parsedAdvancePayment.toFixed(2)) : 0,
          notes: [
            notes.trim(),
            `Booking Date: ${orderDate}`,
            `Booking Agent: ${agentName}`,
          ]
            .filter(Boolean)
            .join(' | '),
          items: mappedItems,
        };

        if (effectiveLead?.id && typeof effectiveLead.id === 'string' && effectiveLead.id.length > 10) {
          payload.leadId = effectiveLead.id;
        }

        if (isResubmitMode && resubmitFollowUp?.id) {
          payload.resubmitFollowUpId = resubmitFollowUp.id;
          payload.resubmissionReason = resubmissionReason;
          payload.resubmissionNotes = resubmissionNotes.trim();
        }

        const res = await apiClient.post('/orders/draft', payload);
        resData = res.data?.data || res.data;
      }

      const orderToken =
        resData?.orderNumber ||
        effectiveExistingOrder?.orderNumber ||
        resData?.orderCode ||
        effectiveLead?.leadCode ||
        resData?.id;
      setCreatedOrderNumber(orderToken);

      if (onOrderCreated) {
        onOrderCreated(resData);
      }

      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('order-created', { detail: resData }));
      }
    } catch (err: any) {
      showFormError(getErrorMessage(err));
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  // If order was just created successfully, show success receipt modal
  if (createdOrderNumber) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-sm animate-in fade-in duration-200">
        <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 max-w-md w-full p-6 text-center space-y-5">
          <div className="w-16 h-16 rounded-2xl bg-emerald-100 text-emerald-800 flex items-center justify-center mx-auto text-3xl shadow-sm border border-emerald-300">
            ✓
          </div>
          <div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block mb-1">
              Official Order Booking Token Generated
            </span>
            <div className="inline-flex items-center gap-2 px-4 py-2 rounded-2xl bg-amber-100 text-amber-950 border-2 border-amber-400 shadow-sm">
              <span className="text-base font-mono font-extrabold tracking-wider">{createdOrderNumber}</span>
            </div>
            <h3 className="text-xl font-bold text-slate-900 mt-3">
              {isApprovalMode
                ? 'Order Approved & Sent to Billing!'
                : isResubmitMode
                  ? 'Order Re-Submitted for Approval!'
                  : 'Order Submitted for Approval!'}
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              Customer: <span className="font-semibold text-slate-800">{customerName}</span> (+91 {phoneNumber})
            </p>
            <p className="text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-1.5 mt-2.5">
              {isApprovalMode
                ? 'Verified & confirmed by Confirmation Team. Order has been released directly to Panel 04 (Billing Queue) for GST billing & Delhivery label.'
                : isResubmitMode
                  ? `Re-submitted under existing Lead ${effectiveLead?.leadCode || ''} (zero duplicate lead) with reason "${getResubmissionReasonLabel(resubmissionReason)}". Verification Cancelled follow-up has been automatically completed.`
                  : 'Forwarded to Panel 03 (Confirmation Team) first. Once approved, it will move automatically to Panel 04 (Billing Queue).'}
            </p>
          </div>

          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 text-xs space-y-2 text-left">
            <div className="flex justify-between text-slate-600">
              <span>Booking Date:</span>
              <span className="font-bold text-slate-900">{orderDate}</span>
            </div>
            <div className="flex justify-between text-slate-600">
              <span>Booking Agent:</span>
              <span className="font-bold text-emerald-950">{agentName}</span>
            </div>
            <div className="flex justify-between text-slate-600">
              <span>Delivery Destination:</span>
              <span className="font-bold text-slate-800 truncate max-w-[180px]">{city}, {state}</span>
            </div>
            <div className="flex justify-between text-slate-600">
              <span>Payment Mode:</span>
              <span className="font-bold text-slate-900">
                {paymentMode === 'HOLD'
                  ? 'Order on Hold (Pending Confirmation)'
                  : getPaymentModeLabel(paymentMode)}
              </span>
            </div>
            <div className="flex justify-between text-slate-600">
              <span>Catalog MRP:</span>
              <span className="line-through font-mono">₹{totalCatalogMRP.toLocaleString('en-IN')}</span>
            </div>
            <div className="flex justify-between text-emerald-700 font-bold">
              <span>Deal Discount Offered:</span>
              <span className="font-mono">- ₹{totalDealDiscount.toLocaleString('en-IN')}</span>
            </div>
            {gstPolicy.gstMode === 'EXCLUSIVE' && gstAmount > 0 && (
              <div className="flex justify-between text-slate-600">
                <span>GST Tax Added:</span>
                <span className="font-mono">+ ₹{gstAmount.toLocaleString('en-IN')}</span>
              </div>
            )}
            <div className="border-t border-slate-200 pt-2 flex justify-between font-bold text-sm text-slate-900">
              <span>Final Payable Amount:</span>
              <span className="text-emerald-800 font-mono text-base">
                ₹{finalPayableAmount.toLocaleString('en-IN')}
              </span>
            </div>
          </div>

          <Button
            variant="primary"
            size="lg"
            onClick={() => {
              setCreatedOrderNumber(null);
              onClose();
            }}
            className="w-full bg-emerald-800 hover:bg-emerald-900 text-white font-bold py-2.5 rounded-xl shadow-md"
          >
            Done & Return to Desk
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-950/75 backdrop-blur-sm animate-in fade-in duration-200">
      
      {/* Outer Modal Frame */}
      <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 max-w-4xl w-full max-h-[94vh] flex flex-col overflow-hidden relative">
        
        {/* Header */}
        <div className="bg-gradient-to-r from-emerald-950 via-emerald-900 to-emerald-800 text-white p-4.5 sm:p-5 flex items-center justify-between border-b border-emerald-700/50 shadow-sm shrink-0">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-amber-400 text-emerald-950 font-bold flex items-center justify-center text-xl shadow-md border border-amber-300">
              📦
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-base sm:text-lg font-bold tracking-tight">
                  {isApprovalMode
                    ? 'Verify & Approve Customer Order'
                    : isResubmitMode
                      ? 'Re-Submit Order for Approval'
                      : 'Create Order for Approval'}
                </h3>
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold bg-amber-400/20 text-amber-300 border border-amber-400/30">
                  {isApprovalMode
                    ? `Panel 03 • Confirmation Approval${effectiveExistingOrder?.orderNumber ? ` (${effectiveExistingOrder.orderNumber})` : ''}`
                    : isResubmitMode
                      ? `Recovery • Existing Lead Re-Submission${effectiveExistingOrder?.orderNumber ? ` (Prev: ${effectiveExistingOrder.orderNumber})` : ''}`
                      : 'Step 1 • Confirmation Team Queue'}
                </span>
              </div>
              <p className="text-[11px] sm:text-xs text-emerald-200/80">Select disease indication, pick formulations, and adjust agreed selling price</p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {/* Agent Badge in Header (Displays the actual Booking Salesperson, NOT the logged-in Approval Officer) */}
            <div className="hidden md:flex items-center gap-2 bg-emerald-800/80 px-3 py-1.5 rounded-xl border border-emerald-700 shadow-xs">
              <div className="w-6 h-6 rounded-full bg-emerald-600 text-[10px] font-bold flex items-center justify-center text-white ring-1 ring-emerald-400">
                {(agentName?.trim()?.[0] || user?.firstName?.[0] || 'S').toUpperCase()}
              </div>
              <div className="text-right">
                <span className="text-[9px] text-emerald-300 block leading-none uppercase font-semibold">Booking Consultant</span>
                <span className="text-xs font-bold text-white leading-tight">{agentName || 'Sales Agent'}</span>
              </div>
            </div>

            <button
              onClick={onClose}
              className="w-8 h-8 rounded-full bg-emerald-800 hover:bg-emerald-700 text-emerald-200 hover:text-white flex items-center justify-center transition-colors shadow-xs"
              title="Close Modal"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Modal Body - CLEAN SCROLLBAR-FREE CONTAINER */}
        <form
          ref={formScrollRef}
          onSubmit={handleSubmitOrder}
          style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
          className="flex-1 overflow-y-auto scrollbar-none [&::-webkit-scrollbar]:hidden p-4 sm:p-6 space-y-5"
        >
          {error && (
            <div className="flex items-center gap-2.5 p-3.5 text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl shadow-xs">
              <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
              <span className="font-semibold">{error}</span>
            </div>
          )}

          {/* Previous Rejection Context Banner (Sales Re-Submission Mode) */}
          {isResubmitMode && resubmitFollowUp && (
            <div className="rounded-2xl border border-amber-300 bg-amber-50/90 p-3.5 sm:p-4 shadow-2xs space-y-1.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs font-extrabold text-amber-950 flex items-center gap-1.5 uppercase tracking-wide">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  Previous Approval Rejection:{' '}
                  <span className="text-amber-800">
                    {(resubmitFollowUp.cancellationReason || 'VERIFICATION_CANCELLED').replace(/_/g, ' ')}
                  </span>
                </span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-900 border border-emerald-300">
                  Auto-Filled • Reusing Same Lead
                </span>
              </div>
              {resubmitFollowUp.cancellationFeedback && (
                <p className="text-xs text-slate-900 font-semibold italic">
                  &quot;{resubmitFollowUp.cancellationFeedback}&quot;
                </p>
              )}
              <p className="text-[11px] text-amber-900/90">
                All previous customer, shipping address, pincode, and product details below have been pre-filled automatically. Update anything that changed and provide your particular re-submission reason to send back to Approval Queue.
              </p>
            </div>
          )}

          {/* Sales Re-Submission Context Banner (Approval Officer Verification Mode) */}
          {isApprovalMode && approvalResubBanner && (
            <div className="rounded-2xl border border-indigo-300 bg-indigo-50/90 p-3.5 sm:p-4 shadow-2xs space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-extrabold text-indigo-950 uppercase tracking-wide">
                <RotateCcw className="w-4 h-4 text-indigo-600 shrink-0" />
                <span>Re-Submitted by Sales — {approvalResubBanner.reasonLabel}</span>
              </div>
              {approvalResubBanner.remarks && (
                <p className="text-xs text-indigo-950 font-semibold italic">
                  &quot;{approvalResubBanner.remarks}&quot;
                </p>
              )}
            </div>
          )}

          {/* Active Pending Verification Callback Banner (Approval Officer Mode) */}
          {isApprovalMode && approvalPendingBanner && (
            <div className="rounded-2xl border border-amber-300 bg-amber-50/90 p-3.5 sm:p-4 shadow-2xs space-y-1">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="flex items-center gap-1.5 text-xs font-extrabold text-amber-950 uppercase tracking-wide">
                  <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>Pending Verification — {approvalPendingBanner.reasonLabel}</span>
                </span>
                {approvalPendingBanner.callbackDisplay && (
                  <span className="text-[11px] font-mono font-bold bg-white border border-amber-300 text-amber-950 px-2 py-0.5 rounded-full">
                    Callback: {approvalPendingBanner.callbackDisplay}
                  </span>
                )}
              </div>
              {approvalPendingBanner.remarks && (
                <p className="text-xs text-amber-950 font-semibold italic">
                  &quot;{approvalPendingBanner.remarks}&quot;
                </p>
              )}
            </div>
          )}

          {/* ======================================================== */}
          {/* SECTION 1: BOOKING DOSSIER & DELIVERY DESTINATION */}
          {/* ======================================================== */}
          <div className="bg-slate-50/90 border border-slate-200 rounded-2xl p-4 sm:p-4.5 space-y-3.5 shadow-xs">
            <div className="flex items-center justify-between text-xs border-b border-slate-200/80 pb-2">
              <span className="font-bold text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                <span>📋</span> Client Contact Details & Delivery Destination
              </span>
              {effectiveLead && (
                <div className="flex items-center gap-1.5">
                  <span className="text-emerald-900 bg-emerald-100 font-extrabold px-2.5 py-0.5 rounded-lg text-[11px] border border-emerald-300 shadow-2xs">
                    {isApprovalMode ? 'Verifying Dossier' : 'Linked Lead'}: {effectiveLead.customerName} ({effectiveLead.leadCode || `#LEAD-${effectiveLead.id?.slice(0, 6)}`})
                  </span>
                </div>
              )}
            </div>

            {/* Row 1: Booking Date, Agent Name, Client Name */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="text-[11px] font-bold text-slate-700 flex items-center gap-1 mb-1">
                  <Calendar className="w-3.5 h-3.5 text-emerald-800" />
                  Order Booking Date <span className="text-red-500">*</span>
                </label>
                <input
                  type="date"
                  required
                  value={orderDate}
                  onChange={(e) => setOrderDate(e.target.value)}
                  style={{ color: '#0f172a', backgroundColor: '#ffffff' }}
                  className="w-full px-3 py-1.5 text-xs font-bold bg-white text-slate-900 border border-slate-300 rounded-xl focus:ring-2 focus:ring-emerald-700 shadow-xs"
                />
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-700 flex items-center gap-1 mb-1">
                  <User className="w-3.5 h-3.5 text-emerald-800" />
                  Booking Consultant Agent
                </label>
                <input
                  type="text"
                  value={agentName}
                  onChange={(e) => setAgentName(e.target.value)}
                  placeholder="e.g. Ramesh Patel (MEL-SAL-001)"
                  style={{ color: '#0f172a', backgroundColor: '#ffffff' }}
                  className="w-full px-3 py-1.5 text-xs font-bold bg-white text-slate-900 border border-slate-300 rounded-xl focus:ring-2 focus:ring-emerald-700 shadow-xs"
                />
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-700 flex items-center justify-between mb-1">
                  <span className="flex items-center gap-1">👤 Client Full Name <span className="text-red-500">*</span></span>
                  {effectiveLead?.customerName && (
                    <span className="text-[10px] text-emerald-800 font-bold bg-emerald-50 px-1 rounded border border-emerald-200">
                      Lead: {effectiveLead.customerName}
                    </span>
                  )}
                </label>
                <input
                  type="text"
                  name="patient_full_name"
                  autoComplete="off"
                  data-lpignore="true"
                  required
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="e.g. Ramesh Patel"
                  style={{ color: '#0f172a', backgroundColor: '#ffffff' }}
                  className="w-full px-3 py-1.5 text-xs font-bold bg-white text-slate-900 border border-slate-300 rounded-xl focus:ring-2 focus:ring-emerald-700 shadow-xs"
                />
              </div>
            </div>

            {/* Row 2: Phone Numbers & Pin Code */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="text-[11px] font-bold text-slate-700 block mb-1">
                  📱 Primary Mobile Number <span className="text-red-500">*</span>
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-1.5 text-xs font-bold text-slate-600 select-none">+91</span>
                  <input
                    type="tel"
                    name="patient_primary_phone"
                    autoComplete="off"
                    data-lpignore="true"
                    required
                    maxLength={10}
                    value={phoneNumber}
                    onChange={(e) => setPhoneNumber(e.target.value.replace(/\D/g, ''))}
                    placeholder="10-digit mobile"
                    style={{ color: '#0f172a', backgroundColor: '#ffffff' }}
                    className="w-full pl-11 pr-3 py-1.5 text-xs font-bold font-mono bg-white text-slate-950 border border-slate-300 rounded-xl focus:ring-2 focus:ring-emerald-700 shadow-xs"
                  />
                </div>
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-700 block mb-1">
                  📞 Alternative Contact
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-1.5 text-xs font-bold text-slate-600 select-none">+91</span>
                  <input
                    type="tel"
                    maxLength={10}
                    value={alternatePhone}
                    onChange={(e) => setAlternatePhone(e.target.value.replace(/\D/g, ''))}
                    placeholder="Secondary contact"
                    style={{ color: '#0f172a', backgroundColor: '#ffffff' }}
                    className="w-full pl-11 pr-3 py-1.5 text-xs font-bold font-mono bg-white text-slate-950 border border-slate-300 rounded-xl focus:ring-2 focus:ring-emerald-700 shadow-xs"
                  />
                </div>
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-700 block mb-1">
                  📮 Postal Pincode <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  maxLength={6}
                  value={pincode}
                  onChange={(e) => setPincode(e.target.value.replace(/\D/g, ''))}
                  placeholder="e.g. 380015"
                  style={{ color: '#0f172a', backgroundColor: '#ffffff' }}
                  className="w-full px-3 py-1.5 text-xs font-bold font-mono bg-white text-slate-900 border border-slate-300 rounded-xl focus:ring-2 focus:ring-emerald-700 shadow-xs"
                />
                {isCheckingPin && (
                  <span className="text-[10px] text-slate-500 mt-0.5 block">
                    Checking Delhivery serviceability...
                  </span>
                )}
                {!isCheckingPin && pincodeStatus?.configured && (
                  <span
                    className={`text-[10px] font-bold mt-0.5 block ${
                      pincodeStatus.serviceable
                        ? pincodeStatus.codAvailable
                          ? 'text-emerald-700'
                          : 'text-amber-700'
                        : 'text-rose-700'
                    }`}
                  >
                    {pincodeStatus.serviceable
                      ? pincodeStatus.codAvailable
                        ? `✓ Delhivery Serviceable (${pincodeStatus.city || 'COD + Prepaid'})`
                        : `⚠ Serviceable — Prepaid Only (COD unavailable)`
                      : `✕ Delhivery Non-Serviceable (${pincodeStatus.remarks || 'NSZ'})`}
                  </span>
                )}
              </div>
            </div>

            {/* Row 3: Street Delivery Address, City, State */}
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div className="sm:col-span-2">
                <label className="text-[11px] font-bold text-slate-700 flex items-center gap-1 mb-1">
                  <MapPin className="w-3.5 h-3.5 text-emerald-800" />
                  Shipping Delivery Address (Street / House / Landmark) <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={shippingAddress}
                  onChange={(e) => setShippingAddress(e.target.value)}
                  placeholder="House/Plot no., building, street, landmark..."
                  style={{ color: '#0f172a', backgroundColor: '#ffffff' }}
                  className="w-full px-3 py-1.5 text-xs font-semibold bg-white text-slate-900 border border-slate-300 rounded-xl focus:ring-2 focus:ring-emerald-700 shadow-xs"
                />
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-700 block mb-1">
                  🏙️ City / District <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  placeholder="e.g. Ahmedabad"
                  style={{ color: '#0f172a', backgroundColor: '#ffffff' }}
                  className="w-full px-3 py-1.5 text-xs font-bold bg-white text-slate-900 border border-slate-300 rounded-xl focus:ring-2 focus:ring-emerald-700 shadow-xs"
                />
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-700 block mb-1">
                  🗺️ State <span className="text-red-500">*</span>
                </label>
                <select
                  value={state}
                  onChange={(e) => setState(e.target.value)}
                  style={{ color: '#0f172a', backgroundColor: '#ffffff' }}
                  className="w-full px-3 py-1.5 text-xs font-bold bg-white text-slate-900 border border-slate-300 rounded-xl focus:ring-2 focus:ring-emerald-700 shadow-xs"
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

          {/* ======================================================== */}
          {/* SECTION 2: DISEASE-FIRST FORMULATION SELECTOR */}
          {/* ======================================================== */}
          <div className="bg-white border-2 border-emerald-100 rounded-2xl p-4 sm:p-4.5 space-y-3.5 shadow-xs">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <div>
                <h4 className="text-xs font-bold text-emerald-950 uppercase tracking-wider flex items-center gap-1.5">
                  <span>🌿</span> Step 1: Select Disease Indication → Step 2: Add Formulations
                </h4>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Click a disease category below to reveal formulations one by one and add multiple products to the order.
                </p>
              </div>
              <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300">
                Multi-Product Selection Active
              </span>
            </div>

            {/* Disease Categories Chips (Live Synced with Admin Catalog) */}
            <div
              style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
              className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2 overflow-x-auto scrollbar-none [&::-webkit-scrollbar]:hidden"
            >
              {diseaseCategories.map((dis) => {
                const isSelected = activeCategoryOption.id === dis.id && !productSearch.trim();
                return (
                  <button
                    key={dis.id}
                    type="button"
                    onClick={() => {
                      userSelectedCategoryRef.current = true;
                      setSelectedDisease(dis.id);
                      setProductSearch('');
                    }}
                    className={`p-2.5 rounded-xl border text-left transition-all flex items-center gap-2.5 shadow-2xs cursor-pointer ${
                      isSelected
                        ? 'border-2 border-emerald-700 bg-emerald-50 text-emerald-950 font-bold ring-1 ring-emerald-600/30'
                        : 'border-slate-200 hover:border-amber-400 hover:bg-amber-50/50 text-slate-700 bg-white'
                    }`}
                  >
                    <span className="text-xl p-1 rounded-lg bg-slate-100/80 shrink-0">{dis.icon}</span>
                    <div className="overflow-hidden flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-1">
                        <h5 className="text-[11px] font-bold leading-tight truncate">{dis.label}</h5>
                        <span
                          className={`text-[10px] font-extrabold px-1.5 py-0.2 rounded-full shrink-0 ${
                            isSelected
                              ? 'bg-emerald-700 text-white'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {dis.count}
                        </span>
                      </div>
                      <span className="text-[9px] text-slate-400 block truncate">{dis.sub}</span>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Sequential Products List for Selected Disease + Instant Search */}
            <div className="bg-slate-50/70 border border-slate-200/80 rounded-xl p-3.5 space-y-2.5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs mb-1">
                <div>
                  <span className="font-bold text-slate-800">
                    {productSearch.trim() ? (
                      <>
                        Search Results across All Formulations:{' '}
                        <span className="text-emerald-800 font-extrabold">
                          &ldquo;{productSearch.trim()}&rdquo; ({diseaseProducts.length})
                        </span>
                      </>
                    ) : (
                      <>
                        Formulations for Indication:{' '}
                        <span className="text-emerald-800 font-extrabold">
                          {activeCategoryOption.label} ({diseaseProducts.length})
                        </span>
                      </>
                    )}
                  </span>
                  {isLoadingCatalog && (
                    <span className="ml-2 text-[10px] font-semibold text-emerald-700">
                      Syncing live catalog...
                    </span>
                  )}
                </div>

                {/* Live Search Bar (Name, SKU, Dosage Form, Category, Disease) */}
                <div className="relative w-full sm:w-72">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={productSearch}
                    onChange={(e) => setProductSearch(e.target.value)}
                    placeholder="Search name, SKU, or dosage (Tablets, Oil...)"
                    className="w-full pl-8 pr-7 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600"
                  />
                  {productSearch && (
                    <button
                      type="button"
                      onClick={() => setProductSearch('')}
                      aria-label="Clear search"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div className="space-y-2 max-h-72 overflow-y-auto pr-0.5">
                {diseaseProducts.length === 0 ? (
                  <div className="bg-white border border-dashed border-slate-300 rounded-xl p-5 text-center space-y-2">
                    <p className="text-xs font-bold text-slate-700">
                      {productSearch.trim()
                        ? `No active formulations matched "${productSearch.trim()}".`
                        : `No active formulations found under "${activeCategoryOption.label}".`}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setProductSearch('');
                        userSelectedCategoryRef.current = true;
                        setSelectedDisease('ALL');
                      }}
                      className="text-xs font-bold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 px-3 py-1.5 rounded-lg transition cursor-pointer"
                    >
                      Show All Active Formulations ({allProducts.length})
                    </button>
                  </div>
                ) : (
                  diseaseProducts.map((prod) => {
                    const inCartItem = orderItems.find((it) => it.productId === prod.id || it.sku === prod.sku);
                    const inCartQty = inCartItem?.quantity || 0;
                    const mrpVal = Number(prod.mrpPrice) || 0;
                    const sellVal = Number(prod.sellingPrice) || 0;
                    const savingsVal = Math.max(0, mrpVal - sellVal);
                    const availableStock = prod.inventory?.availableQuantity;

                    return (
                      <div
                        key={prod.id || prod.sku}
                        className="bg-white p-3 rounded-xl border border-slate-200 hover:border-emerald-600 transition-all flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-2xs"
                      >
                        <div className="flex items-center gap-3">
                          <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-800 flex items-center justify-center font-bold text-base shrink-0 border border-emerald-200">
                            🧪
                          </div>
                          <div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <h5 className="text-xs font-bold text-slate-900">{prod.name}</h5>
                              {prod.category?.name && (
                                <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
                                  {prod.category.name}
                                </span>
                              )}
                              {typeof availableStock === 'number' && (
                                <span
                                  className={`text-[10px] font-semibold px-1.5 py-0.2 rounded border ${
                                    availableStock > 0
                                      ? 'bg-slate-50 text-slate-600 border-slate-200'
                                      : 'bg-amber-50 text-amber-800 border-amber-200'
                                  }`}
                                >
                                  Stock: {availableStock}
                                </span>
                              )}
                            </div>
                            <p className="text-[10px] text-slate-500 font-mono">
                              SKU: {prod.sku} • {prod.dosageForm || 'Ayurvedic Regimen'}
                              {prod.targetDisease &&
                              normalizeCatalogText(prod.targetDisease) !==
                                normalizeCatalogText(prod.category?.name)
                                ? ` • ${prod.targetDisease}`
                                : ''}
                            </p>
                            <div className="flex items-center gap-2 mt-0.5 text-xs">
                              {mrpVal > 0 && (
                                <span className="line-through text-slate-400 font-mono text-[11px]">
                                  MRP: ₹{mrpVal.toLocaleString('en-IN')}
                                </span>
                              )}
                              <span className="font-bold text-emerald-800 font-mono text-xs">
                                Standard: ₹{sellVal.toLocaleString('en-IN')}
                              </span>
                              {savingsVal > 0 && (
                                <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 px-1.5 py-0.2 rounded border border-emerald-200">
                                  Save ₹{savingsVal.toLocaleString('en-IN')}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Action buttons */}
                        <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
                          {inCartQty > 0 ? (
                            <>
                              <span className="text-[11px] font-bold text-emerald-800 bg-emerald-100 px-2.5 py-1 rounded-lg border border-emerald-300 flex items-center gap-1">
                                <Check className="w-3.5 h-3.5" /> Added (Qty: {inCartQty})
                              </span>
                              <button
                                type="button"
                                onClick={() => handleAddProductToOrder(prod)}
                                className="bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs px-3 py-1.5 rounded-lg border border-slate-300 transition-colors cursor-pointer"
                              >
                                + Add More
                              </button>
                            </>
                          ) : (
                            <Button
                              type="button"
                              variant="primary"
                              size="sm"
                              onClick={() => handleAddProductToOrder(prod)}
                              className="bg-emerald-800 hover:bg-emerald-900 text-white font-bold text-xs px-3.5 py-1.5 rounded-lg shadow-xs flex items-center gap-1"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>Add to Order</span>
                            </Button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>

          {/* ======================================================== */}
          {/* SECTION 3: PRESCRIBED FORMULATIONS (EDITABLE PRICING KEPT) */}
          {/* ======================================================== */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <div>
                <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                  <span>🛒</span> Prescribed Formulations Cart (Negotiated Deal Pricing)
                </h4>
                <p className="text-[11px] text-slate-500">
                  Adjust quantities and negotiated selling prices per formulation as agreed with the client.
                </p>
              </div>

              {orderItems.length > 0 && (
                <span className="text-[11px] text-amber-900 font-bold bg-amber-100 px-2.5 py-0.5 rounded-full border border-amber-300">
                  {orderItems.length} Formulation{orderItems.length > 1 ? 's' : ''} Added
                </span>
              )}
            </div>

            {orderItems.length === 0 ? (
              <div className="border-2 border-dashed border-slate-200 rounded-2xl p-6 text-center bg-slate-50/50">
                <Package className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                <p className="text-xs font-bold text-slate-700">No Formulations Added Yet</p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Select a disease indication above and click &quot;Add to Order&quot; on matching medicines.
                </p>
              </div>
            ) : (
              <div
                style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
                className="border border-slate-200 rounded-2xl overflow-x-auto scrollbar-none [&::-webkit-scrollbar]:hidden shadow-xs"
              >
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-100 text-slate-700 font-bold uppercase text-[11px] border-b border-slate-200">
                    <tr>
                      <th className="p-3">Disease Indication</th>
                      <th className="p-3">Formulation Product</th>
                      <th className="p-3 text-center">Catalog MRP</th>
                      <th className="p-3 text-center">Qty</th>
                      <th className="p-3 text-center bg-amber-50 text-amber-950 border-x border-amber-200">
                        Selling Price (₹) <span className="text-[9px] block text-amber-800 font-semibold">Editable by Agent</span>
                      </th>
                      <th className="p-3 text-right">Line Total</th>
                      <th className="p-3 text-center"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 bg-white">
                    {orderItems.map((item, idx) => {
                      const discount = Math.max(0, item.mrpPrice - item.unitPrice);
                      const lineTotal = item.unitPrice * item.quantity;
                      return (
                        <tr key={item.productId || item.sku} className="hover:bg-slate-50/60 transition-colors">
                          <td className="p-3">
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-900 border border-emerald-300">
                              {item.disease}
                            </span>
                          </td>
                          <td className="p-3">
                            <span className="font-bold text-slate-900 text-xs block">{item.name}</span>
                            <span className="text-[10px] text-slate-400 font-mono">SKU: {item.sku}</span>
                          </td>
                          <td className="p-3 text-center font-mono text-slate-400 line-through">
                            ₹{item.mrpPrice.toLocaleString('en-IN')}
                          </td>
                          <td className="p-3 text-center">
                            <input
                              type="number"
                              min={1}
                              max={10}
                              value={item.quantity}
                              onChange={(e) => handleQtyChange(idx, parseInt(e.target.value) || 1)}
                              style={{ color: '#0f172a', backgroundColor: '#ffffff' }}
                              className="w-12 text-center border border-slate-300 rounded-lg py-1 font-bold text-xs bg-white text-slate-900 shadow-2xs"
                            />
                          </td>
                          <td className="p-3 text-center bg-amber-50/70 border-x border-amber-200">
                            <div className="inline-flex items-center gap-1 justify-center">
                              <span className="text-xs font-bold text-amber-900">₹</span>
                              <input
                                type="number"
                                min={0}
                                value={item.unitPrice}
                                onChange={(e) => handlePriceChange(idx, parseFloat(e.target.value) || 0)}
                                style={{ color: '#064e3b', backgroundColor: '#ffffff' }}
                                className="w-20 text-center border-2 border-amber-400 rounded-lg py-1 font-extrabold text-emerald-950 bg-white shadow-inner text-xs focus:ring-2 focus:ring-amber-500"
                              />
                            </div>
                            {discount > 0 && (
                              <span className="text-[10px] text-emerald-700 font-semibold block mt-0.5">
                                Deal discount: ₹{discount.toLocaleString('en-IN')} off
                              </span>
                            )}
                          </td>
                          <td className="p-3 text-right font-mono font-extrabold text-slate-900 text-xs">
                            ₹{lineTotal.toLocaleString('en-IN')}
                          </td>
                          <td className="p-3 text-center">
                            <button
                              type="button"
                              onClick={() => handleRemoveItem(idx)}
                              className="text-slate-400 hover:text-red-600 transition-colors p-1"
                              title="Remove Formulation"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* ======================================================== */}
          {/* SECTION 4: PAYMENT METHOD & FINANCIAL CLEARANCE */}
          {/* ======================================================== */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
            
            {/* Logistics & Payment Options */}
            <div className="bg-slate-50/90 rounded-2xl p-4.5 border border-slate-200 space-y-4 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <h5 className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                  <span>🚚</span> Payment Mode &amp; Dispatch
                </h5>
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${
                    paymentMode === 'HOLD'
                      ? 'bg-amber-100 text-amber-900 border-amber-300'
                      : paymentMode === 'ADVANCE_PAYMENT'
                      ? 'bg-teal-100 text-teal-900 border-teal-300'
                      : isNonDelhiveryPaymentMode(paymentMode)
                      ? 'bg-indigo-100 text-indigo-900 border-indigo-300'
                      : 'bg-emerald-100 text-emerald-900 border-emerald-300'
                  }`}
                >
                  {paymentMode === 'CASH_ON_DELIVERY'
                    ? 'COD Selected'
                    : paymentMode === 'ADVANCE_PAYMENT'
                    ? 'Advance Payment Selected'
                    : isNonDelhiveryPaymentMode(paymentMode)
                    ? `${getPaymentModeShortLabel(paymentMode)} • Label Only`
                    : paymentMode === 'HOLD'
                    ? 'Hold Order'
                    : getPaymentModeShortLabel(paymentMode)}
                </span>
              </div>

              {/* 7-Button Payment & Dispatch Method Selector */}
              <div>
                <label className="text-[11px] font-bold text-slate-700 block mb-1.5">
                  Payment &amp; Dispatch Method <span className="text-red-500">*</span>
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPaymentMode('CASH_ON_DELIVERY');
                      setAdvancePaymentInput('');
                    }}
                    className={`py-2 px-2 rounded-xl text-xs font-bold transition-all text-center border flex items-center justify-center gap-1.5 shadow-xs cursor-pointer ${
                      paymentMode === 'CASH_ON_DELIVERY'
                        ? 'bg-emerald-800 text-white border-emerald-900 ring-2 ring-emerald-600/40 shadow-emerald-900/20'
                        : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <span className="text-sm">💵</span>
                    <span className="leading-tight">COD</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setPaymentMode('PREPAID');
                      setAdvancePaymentInput('');
                    }}
                    className={`py-2 px-2 rounded-xl text-xs font-bold transition-all text-center border flex items-center justify-center gap-1.5 shadow-xs cursor-pointer ${
                      paymentMode === 'PREPAID'
                        ? 'bg-emerald-800 text-white border-emerald-900 ring-2 ring-emerald-600/40 shadow-emerald-900/20'
                        : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <span className="text-sm">💳</span>
                    <span className="leading-tight">Prepaid</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setPaymentMode('FACE_TO_FACE');
                      setAdvancePaymentInput('');
                    }}
                    className={`py-2 px-2 rounded-xl text-xs font-bold transition-all text-center border flex items-center justify-center gap-1.5 shadow-xs cursor-pointer ${
                      paymentMode === 'FACE_TO_FACE'
                        ? 'bg-indigo-800 text-white border-indigo-900 ring-2 ring-indigo-600/40 shadow-indigo-900/20'
                        : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <span className="text-sm">🤝</span>
                    <span className="leading-tight">Face to Face</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setPaymentMode('INDIAN_POST');
                      setAdvancePaymentInput('');
                    }}
                    className={`py-2 px-2 rounded-xl text-xs font-bold transition-all text-center border flex items-center justify-center gap-1.5 shadow-xs cursor-pointer ${
                      paymentMode === 'INDIAN_POST'
                        ? 'bg-indigo-800 text-white border-indigo-900 ring-2 ring-indigo-600/40 shadow-indigo-900/20'
                        : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <span className="text-sm">📮</span>
                    <span className="leading-tight">Indian Post</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setPaymentMode('NANDAN_COURIER');
                      setAdvancePaymentInput('');
                    }}
                    className={`py-2 px-2 rounded-xl text-xs font-bold transition-all text-center border flex items-center justify-center gap-1.5 shadow-xs cursor-pointer ${
                      paymentMode === 'NANDAN_COURIER'
                        ? 'bg-indigo-800 text-white border-indigo-900 ring-2 ring-indigo-600/40 shadow-indigo-900/20'
                        : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <span className="text-sm">📦</span>
                    <span className="leading-tight">Nandan Courier</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setPaymentMode('HOLD');
                      setAdvancePaymentInput('');
                    }}
                    className={`py-2 px-2 rounded-xl text-xs font-bold transition-all text-center border flex items-center justify-center gap-1.5 shadow-xs cursor-pointer ${
                      paymentMode === 'HOLD'
                        ? 'bg-amber-700 text-white border-amber-800 ring-2 ring-amber-500/40 shadow-amber-900/20'
                        : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <span className="text-sm">⏸️</span>
                    <span className="leading-tight">Hold</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setPaymentMode('ADVANCE_PAYMENT')}
                    className={`col-span-2 sm:col-span-3 py-2 px-3 rounded-xl text-xs font-bold transition-all text-center border flex items-center justify-center gap-1.5 shadow-xs cursor-pointer ${
                      paymentMode === 'ADVANCE_PAYMENT'
                        ? 'bg-teal-800 text-white border-teal-900 ring-2 ring-teal-500/40 shadow-teal-900/20'
                        : 'bg-white text-slate-800 border-slate-300 hover:bg-teal-50 hover:border-teal-400 hover:text-teal-950'
                    }`}
                  >
                    <span className="text-sm">💰</span>
                    <span className="leading-tight">Advance Payment</span>
                  </button>
                </div>

                {paymentMode === 'ADVANCE_PAYMENT' && (
                  <div className="mt-2.5 rounded-xl border border-teal-300 bg-teal-50/80 p-3 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-[11px] font-extrabold text-teal-950 uppercase tracking-wider">
                        Advance Payment Amount (₹) <span className="text-red-500">*</span>
                      </label>
                      <span className="text-[10px] font-semibold text-teal-800 bg-white px-2 py-0.5 rounded-full border border-teal-200">
                        Bill Info Only • Not Deducted
                      </span>
                    </div>
                    <div className="relative">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-black text-teal-700 font-mono">
                        ₹
                      </span>
                      <input
                        type="number"
                        min={1}
                        max={10000000}
                        step="any"
                        required
                        value={advancePaymentInput}
                        onChange={(e) => setAdvancePaymentInput(e.target.value)}
                        placeholder="Enter manual advance amount (e.g. 500)"
                        style={{ color: '#0f172a', backgroundColor: '#ffffff' }}
                        className="w-full bg-white text-slate-900 placeholder:text-slate-400 border border-teal-300 rounded-xl pl-7 pr-3 py-2 text-xs font-mono font-bold focus:outline-none focus:ring-2 focus:ring-teal-600 shadow-2xs"
                      />
                    </div>
                    <p className="text-[10px] text-teal-900 leading-snug">
                      Full price stays unchanged in this total box &amp; GST Bill (info only). Shipping Label COD automatically deducts this advance to collect{' '}
                      <strong className="font-mono">
                        ₹{Math.max(0, finalPayableAmount - parsedAdvancePayment).toLocaleString('en-IN')}
                      </strong>
                      .
                    </p>
                  </div>
                )}

                {isNonDelhiveryPaymentMode(paymentMode) && (
                  <p className="mt-2 text-[11px] font-semibold text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-lg px-2.5 py-1.5">
                    ℹ️ No Delhivery AWB will be generated for <strong>{getPaymentModeShortLabel(paymentMode)}</strong>. When billed, only the Shipping Label &amp; GST Bill will be created for printing.
                  </p>
                )}
              </div>

              {/* Particular Reason for Re-Submitting to Approval (Required in Resubmit Mode) */}
              {isResubmitMode && (
                <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-3 space-y-2.5">
                  <div>
                    <label className="text-[11px] font-extrabold text-indigo-950 uppercase tracking-wider flex items-center gap-1.5 mb-1.5">
                      <RotateCcw className="w-3.5 h-3.5 text-indigo-700" />
                      Particular Reason for Re-Submitting to Approval <span className="text-red-500">*</span>
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {RESUBMISSION_REASON_OPTIONS.map((opt) => {
                        const isSelected = resubmissionReason === opt.code;
                        return (
                          <button
                            key={opt.code}
                            type="button"
                            onClick={() => setResubmissionReason(opt.code)}
                            className={`flex items-center gap-1.5 px-2.5 py-2 rounded-lg border text-[11px] font-bold transition-all text-left cursor-pointer ${
                              isSelected
                                ? 'bg-indigo-700 text-white border-indigo-800 ring-2 ring-indigo-400/50 shadow-xs'
                                : 'bg-white text-slate-800 border-indigo-200 hover:bg-indigo-100/70'
                            }`}
                          >
                            <span>{opt.icon}</span>
                            <span className="truncate">{opt.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <label className="text-[11px] font-bold text-indigo-950 block mb-1">
                      What Was Resolved / Remarks for Approval Team <span className="text-red-500">*</span>
                    </label>
                    <textarea
                      rows={2}
                      required
                      maxLength={500}
                      value={resubmissionNotes}
                      onChange={(e) => setResubmissionNotes(e.target.value)}
                      placeholder="e.g. Spoke to customer, offered ₹200 discount and confirmed COD delivery address..."
                      style={{ color: '#0f172a', backgroundColor: '#ffffff' }}
                      className="w-full bg-white text-slate-900 placeholder:text-slate-400 border border-indigo-300 rounded-xl px-3 py-1.5 text-xs font-medium focus:ring-2 focus:ring-indigo-600 shadow-2xs"
                    />
                  </div>
                </div>
              )}

              {/* Special Notes */}
              <div>
                <label className="text-[11px] font-bold text-slate-700 block mb-1">
                  Special Dosage or Delivery Notes
                </label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="e.g. Call before delivery; take with warm milk..."
                  style={{ color: '#0f172a', backgroundColor: '#ffffff' }}
                  className="w-full bg-white text-slate-900 placeholder:text-slate-400 border border-slate-300 rounded-xl px-3 py-1.5 text-xs font-medium focus:ring-2 focus:ring-emerald-700 shadow-2xs"
                />
              </div>
            </div>

            {/* Financial Summary & Dispatch Order */}
            <div className="bg-gradient-to-br from-emerald-950 via-emerald-900 to-emerald-950 text-white rounded-2xl p-5 border border-emerald-800 flex flex-col justify-between shadow-md">
              <div className="space-y-2 text-xs">
                <div className="flex justify-between text-emerald-200">
                  <span>Standard Catalog MRP:</span>
                  <span className="line-through font-mono">₹{totalCatalogMRP.toLocaleString('en-IN')}</span>
                </div>
                <div className="flex justify-between text-amber-300 font-semibold">
                  <span>Negotiated Deal Discount:</span>
                  <span className="font-mono">- ₹{totalDealDiscount.toLocaleString('en-IN')}</span>
                </div>
                <div className="flex justify-between text-emerald-200">
                  <span>
                    {gstPolicy.gstMode === 'EXCLUSIVE'
                      ? `Ayurvedic GST (+${gstPolicy.defaultGstRate}% Extra):`
                      : gstPolicy.gstMode === 'EXEMPT'
                      ? 'Ayurvedic GST (0% Exempt):'
                      : `Ayurvedic GST (${gstPolicy.defaultGstRate}% Included):`}
                  </span>
                  <span className="font-mono">₹{gstAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                </div>
                <div className="flex justify-between text-emerald-200">
                  <span>Express Courier Shipping:</span>
                  <span className="text-emerald-400 font-bold uppercase text-[10px] bg-emerald-900/60 px-2 py-0.5 rounded border border-emerald-700">
                    FREE
                  </span>
                </div>

                {paymentMode === 'ADVANCE_PAYMENT' && (
                  <div className="rounded-xl border border-teal-400/40 bg-teal-950/70 px-3 py-2 flex items-center justify-between gap-2">
                    <div>
                      <span className="text-[11px] font-bold text-teal-200 block">
                        💰 Advance Payment Received:
                      </span>
                      <span className="text-[9.5px] text-teal-300/80 block">
                        Bill total unchanged • Label COD: ₹
                        {Math.max(0, finalPayableAmount - parsedAdvancePayment).toLocaleString('en-IN')}
                      </span>
                    </div>
                    <span className="text-sm font-black text-teal-300 font-mono">
                      ₹{parsedAdvancePayment.toLocaleString('en-IN')}
                    </span>
                  </div>
                )}

                <div className="border-t border-emerald-800/80 pt-3 flex justify-between items-center">
                  <div>
                    <span className="text-xs font-bold text-white block uppercase tracking-wider">Final Agreed Payable:</span>
                    <span className="text-[10px] text-amber-300">
                      {isApprovalMode
                        ? 'Verified & Ready to Release to Billing'
                        : 'Pending Confirmation Team Approval'}
                    </span>
                  </div>
                  <span className="text-2xl font-extrabold text-amber-400 font-mono">
                    ₹{finalPayableAmount.toLocaleString('en-IN')}
                  </span>
                </div>
              </div>

              <div className="mt-4 space-y-2">
                {error && (
                  <div className="flex items-start gap-2 rounded-xl border border-red-400/60 bg-red-950/80 px-3 py-2 text-[11px] font-semibold text-red-100">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0 text-red-300 mt-0.5" />
                    <span>{error}</span>
                  </div>
                )}
                <Button
                  type="submit"
                  variant="gold"
                  size="lg"
                  disabled={isSubmitting}
                  isLoading={isSubmitting}
                  className="w-full bg-gradient-to-r from-amber-400 via-amber-300 to-amber-500 hover:from-amber-300 hover:to-amber-400 text-emerald-950 font-extrabold text-xs py-3 rounded-xl shadow-lg transition-all flex items-center justify-center gap-2"
                >
                  <span>
                    {isApprovalMode
                      ? 'Approve & Send to Billing'
                      : isResubmitMode
                        ? 'Reschedule & Re-Submit for Approval'
                        : 'Submit Order for Approval'}
                  </span>
                  <span>→</span>
                </Button>

                {isApprovalMode && onMarkPending && (
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => {
                      onClose();
                      onMarkPending(approvalRequest);
                    }}
                    className="w-full py-2.5 px-4 rounded-xl border border-amber-300/60 bg-amber-500/20 hover:bg-amber-500/35 text-amber-100 font-bold text-xs shadow-sm transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Clock className="h-3.5 w-3.5 text-amber-300" />
                    <span>Pending (Schedule Callback)</span>
                  </button>
                )}

                {isApprovalMode && onCancelOrder && (
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => {
                      onClose();
                      onCancelOrder(approvalRequest);
                    }}
                    className="w-full py-2.5 px-4 rounded-xl border border-red-400/50 bg-red-600/90 hover:bg-red-600 text-white font-bold text-xs shadow-sm transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    <span>Cancel Order</span>
                  </button>
                )}
              </div>
            </div>

          </div>

        </form>
      </div>

    </div>
  );
}
