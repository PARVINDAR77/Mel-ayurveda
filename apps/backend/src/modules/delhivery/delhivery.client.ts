import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { sanitizeDelhiveryText, sanitizeDelhiveryPhone } from './utils/delhivery-status-mapper.util';

export type DelhiveryEnvironment = 'staging' | 'production';

export interface DelhiveryActiveCredentials {
  environment: DelhiveryEnvironment;
  apiToken: string;
  pickupWarehouseName?: string | null;
  clientName?: string | null;
  originPincode?: string | null;
}

export interface DelhiveryShipmentItemPayload {
  name: string;
  add: string;
  pin: string;
  city?: string;
  state?: string;
  country?: string;
  phone: string;
  order: string;
  payment_mode: 'COD' | 'Prepaid' | 'Pickup' | 'REPL';
  cod_amount?: number | string;
  total_amount?: number | string;
  products_desc?: string;
  hsn_code?: string;
  seller_name?: string;
  seller_add?: string;
  seller_inv?: string;
  quantity?: string | number;
  waybill?: string;
  weight?: number | string;
  shipment_length?: number | string;
  shipment_width?: number | string;
  shipment_height?: number | string;
  shipping_mode?: 'Surface' | 'Express';
  address_type?: 'home' | 'office';
  fragile_shipment?: boolean;
  order_date?: string;
  ewbn?: string;
  return_name?: string;
  return_add?: string;
  return_city?: string;
  return_state?: string;
  return_pin?: string;
  return_country?: string;
  return_phone?: string;
}

@Injectable()
export class DelhiveryClient {
  private readonly logger = new Logger(DelhiveryClient.name);

  getBaseUrl(env: DelhiveryEnvironment): string {
    return env === 'production'
      ? 'https://track.delhivery.com'
      : 'https://staging-express.delhivery.com';
  }

  private assertToken(creds: DelhiveryActiveCredentials): void {
    if (!creds.apiToken || !creds.apiToken.trim()) {
      throw new BadRequestException(
        `Delhivery ${creds.environment.toUpperCase()} API Token is not configured yet. Please add your API token in Delhivery Logistics Settings.`,
      );
    }
  }

  private async requestJson<T = any>(
    creds: DelhiveryActiveCredentials,
    pathWithQuery: string,
    options: {
      method?: 'GET' | 'POST' | 'PUT';
      headers?: Record<string, string>;
      body?: string;
      timeoutMs?: number;
    } = {},
  ): Promise<T> {
    this.assertToken(creds);
    const baseUrl = this.getBaseUrl(creds.environment);
    const url = `${baseUrl}${pathWithQuery}`;
    const safePathForLog = pathWithQuery.replace(/([?&]token=)[^&]+/gi, '$1[REDACTED]');
    const timeoutMs = options.timeoutMs || 20000;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(url, {
        method: options.method || 'GET',
        headers: {
          Authorization: `Token ${creds.apiToken.trim()}`,
          Accept: 'application/json',
          ...(options.headers || { 'Content-Type': 'application/json' }),
        },
        body: options.body,
        signal: controller.signal,
      });

      const rawText = await response.text();
      let parsed: any = rawText;
      try {
        parsed = rawText ? JSON.parse(rawText) : {};
      } catch {
        // Keep rawText if non-JSON error page (e.g. 401/403 HTML)
      }

      if (!response.ok) {
        const snippet = typeof parsed === 'string' ? parsed.slice(0, 220) : JSON.stringify(parsed).slice(0, 220);
        this.logger.warn(
          `Delhivery API [${options.method || 'GET'} ${safePathForLog}] HTTP ${response.status}: ${snippet}`,
        );
        throw new BadRequestException(
          `Delhivery API (${creds.environment}) returned HTTP ${response.status}: ${
            parsed?.message || parsed?.rmk || parsed?.error || snippet
          }`,
        );
      }

      return parsed as T;
    } catch (err: any) {
      if (err instanceof BadRequestException) throw err;
      if (err?.name === 'AbortError') {
        throw new BadRequestException(
          `Delhivery API request timed out after ${Math.round(timeoutMs / 1000)} seconds.`,
        );
      }
      throw new BadRequestException(`Delhivery network error: ${err?.message || 'Connection failed'}`);
    } finally {
      clearTimeout(timeout);
    }
  }

  // ===========================================================================
  // STEP 1: CHECK PINCODE SERVICEABILITY & EXPECTED TAT
  // ===========================================================================
  async checkPincodeServiceability(creds: DelhiveryActiveCredentials, pincode: string) {
    const cleanPin = String(pincode).replace(/\D/g, '').slice(0, 6);
    if (cleanPin.length !== 6) {
      throw new BadRequestException('Please provide a valid 6-digit Indian pincode.');
    }

    const res = await this.requestJson<any>(
      creds,
      `/c/api/pin-codes/json/?filter_codes=${encodeURIComponent(cleanPin)}`,
    );

    const codes = Array.isArray(res?.delivery_codes) ? res.delivery_codes : [];
    if (codes.length === 0) {
      return {
        pincode: cleanPin,
        serviceable: false,
        isEmbargo: false,
        codAvailable: false,
        prepaidAvailable: false,
        reversePickupAvailable: false,
        replacementAvailable: false,
        isOda: false,
        city: null,
        district: null,
        stateCode: null,
        remarks: 'Non-Serviceable Pincode (NSZ)',
      };
    }

    const postal = codes[0]?.postal_code || {};
    const remarks = String(postal.remarks || '').trim();
    const isEmbargo = remarks.toLowerCase().includes('embargo');
    const serviceable = !isEmbargo && remarks === '';

    return {
      pincode: cleanPin,
      serviceable,
      isEmbargo,
      codAvailable: postal.cod === 'Y',
      prepaidAvailable: postal.pre_paid === 'Y',
      reversePickupAvailable: postal.pickup === 'Y',
      replacementAvailable: postal.repl === 'Y',
      isOda: postal.is_oda === 'Y',
      city: postal.city || postal.district || null,
      district: postal.district || null,
      stateCode: postal.state_code || null,
      centerName: postal.inc || null,
      maxCodAmount: Number(postal.max_amount || 0),
      maxWeightKg: Number(postal.max_weight || 0),
      remarks: remarks || 'Serviceable',
    };
  }

  async getExpectedTat(
    creds: DelhiveryActiveCredentials,
    originPin: string,
    destinationPin: string,
    mode: 'Surface' | 'Express' = 'Surface',
  ) {
    const mot = mode === 'Express' ? 'E' : 'S';
    const cleanOrigin = String(originPin).replace(/\D/g, '').slice(0, 6);
    const cleanDest = String(destinationPin).replace(/\D/g, '').slice(0, 6);

    try {
      const res = await this.requestJson<any>(
        creds,
        `/api/dc/expected_tat?origin_pin=${cleanOrigin}&destination_pin=${cleanDest}&mot=${mot}&pdt=B2C`,
      );
      return res?.data || res;
    } catch (err: any) {
      this.logger.debug(`Expected TAT lookup non-fatal fallback: ${err.message}`);
      return null;
    }
  }

  // ===========================================================================
  // STEP 2: CREATE & UPDATE PICKUP WAREHOUSE
  // ===========================================================================
  async createWarehouse(
    creds: DelhiveryActiveCredentials,
    payload: {
      name: string;
      registered_name?: string;
      phone: string;
      email?: string;
      address: string;
      city: string;
      pin: string;
      country?: string;
      return_address: string;
      return_city?: string;
      return_pin?: string;
      return_state?: string;
      return_country?: string;
    },
  ) {
    return this.requestJson(creds, '/api/backend/clientwarehouse/create/', {
      method: 'POST',
      body: JSON.stringify({
        ...payload,
        country: payload.country || 'India',
        return_country: payload.return_country || 'India',
      }),
    });
  }

  async updateWarehouse(
    creds: DelhiveryActiveCredentials,
    payload: {
      name: string;
      pin: string;
      phone?: string;
      address?: string;
    },
  ) {
    return this.requestJson(creds, '/api/backend/clientwarehouse/edit/', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  // ===========================================================================
  // STEP 3: FETCH SINGLE OR BULK WAYBILLS
  // ===========================================================================
  async fetchWaybills(creds: DelhiveryActiveCredentials, count = 1): Promise<string[]> {
    this.assertToken(creds);
    const clampedCount = Math.max(1, Math.min(count, 500));
    const tokenParam = encodeURIComponent(creds.apiToken.trim());

    const endpoint =
      clampedCount === 1
        ? `/waybill/api/fetch/json/?token=${tokenParam}`
        : `/waybill/api/bulk/json/?token=${tokenParam}&count=${clampedCount}`;

    const res = await this.requestJson<any>(creds, endpoint);
    if (typeof res === 'string') {
      return res
        .replace(/"/g, '')
        .split(',')
        .map((w) => w.trim())
        .filter(Boolean);
    }
    if (Array.isArray(res)) {
      return res.map((w) => String(w).trim()).filter(Boolean);
    }
    return [];
  }

  // ===========================================================================
  // STEP 4: CALCULATE SHIPPING COST
  // ===========================================================================
  async calculateShippingCost(
    creds: DelhiveryActiveCredentials,
    params: {
      originPin: string;
      destinationPin: string;
      weightGrams: number;
      mode: 'Surface' | 'Express';
      paymentType: 'Pre-paid' | 'COD';
      statusType?: 'Delivered' | 'RTO' | 'DTO';
    },
  ) {
    const md = params.mode === 'Express' ? 'E' : 'S';
    const cgm = Math.max(50, Math.round(params.weightGrams || 500));
    const oPin = String(params.originPin).replace(/\D/g, '').slice(0, 6);
    const dPin = String(params.destinationPin).replace(/\D/g, '').slice(0, 6);
    const ss = params.statusType || 'Delivered';
    const pt = params.paymentType;

    const query = `/api/kinko/v1/invoice/charges/.json?md=${md}&ss=${ss}&d_pin=${dPin}&o_pin=${oPin}&cgm=${cgm}&pt=${encodeURIComponent(pt)}`;
    const res = await this.requestJson<any>(creds, query);
    const item = Array.isArray(res) ? res[0] : res;
    return item || null;
  }

  // ===========================================================================
  // STEP 5: CREATE, EDIT & CANCEL SHIPMENT
  // ===========================================================================
  async manifestShipments(
    creds: DelhiveryActiveCredentials,
    shipments: DelhiveryShipmentItemPayload[],
    warehouseName: string,
  ) {
    if (!warehouseName || !warehouseName.trim()) {
      throw new BadRequestException(
        'Delhivery Registered Pickup Warehouse Name (`pickup_location`) is required. Configure it in Delhivery Logistics Settings.',
      );
    }

    const sanitizedShipments = shipments.map((s) => ({
      ...s,
      name: sanitizeDelhiveryText(s.name, 100),
      add: sanitizeDelhiveryText(s.add, 250),
      city: sanitizeDelhiveryText(s.city, 80),
      state: sanitizeDelhiveryText(s.state, 80),
      country: sanitizeDelhiveryText(s.country || 'India', 50),
      pin: String(s.pin).replace(/\D/g, '').slice(0, 6),
      phone: sanitizeDelhiveryPhone(s.phone),
      order: sanitizeDelhiveryText(s.order, 50),
      products_desc: sanitizeDelhiveryText(s.products_desc || 'Ayurvedic Formulations', 200),
      seller_name: sanitizeDelhiveryText(s.seller_name, 150),
      seller_add: sanitizeDelhiveryText(s.seller_add, 250),
      seller_inv: sanitizeDelhiveryText(s.seller_inv, 50),
      return_name: s.return_name ? sanitizeDelhiveryText(s.return_name, 100) : undefined,
      return_add: s.return_add ? sanitizeDelhiveryText(s.return_add, 250) : undefined,
      return_city: s.return_city ? sanitizeDelhiveryText(s.return_city, 80) : undefined,
      return_state: s.return_state ? sanitizeDelhiveryText(s.return_state, 80) : undefined,
      return_pin: s.return_pin ? String(s.return_pin).replace(/\D/g, '').slice(0, 6) : undefined,
      return_phone: s.return_phone ? sanitizeDelhiveryPhone(s.return_phone) : undefined,
    }));

    const dataObject = {
      shipments: sanitizedShipments,
      pickup_location: {
        name: warehouseName.trim(), // Strictly case-sensitive & space-sensitive!
      },
    };

    const formBody = `format=json&data=${encodeURIComponent(JSON.stringify(dataObject))}`;

    return this.requestJson<any>(creds, '/api/cmu/create.json', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: formBody,
    });
  }

  async editShipment(
    creds: DelhiveryActiveCredentials,
    payload: {
      waybill: string;
      name?: string;
      phone?: string;
      add?: string;
      products_desc?: string;
      pt?: 'COD' | 'Pre-paid';
      cod?: number;
      gm?: number;
      shipment_length?: number;
      shipment_width?: number;
      shipment_height?: number;
    },
  ) {
    const bodyObj: Record<string, any> = {
      waybill: payload.waybill.trim(),
    };
    if (payload.name) bodyObj.name = sanitizeDelhiveryText(payload.name, 100);
    if (payload.phone) bodyObj.phone = [sanitizeDelhiveryPhone(payload.phone)];
    if (payload.add) bodyObj.add = sanitizeDelhiveryText(payload.add, 250);
    if (payload.products_desc) bodyObj.products_desc = sanitizeDelhiveryText(payload.products_desc, 200);
    if (payload.pt) bodyObj.pt = payload.pt;
    if (payload.cod !== undefined) bodyObj.cod = Number(payload.cod);
    if (payload.gm !== undefined) bodyObj.gm = Number(payload.gm);
    if (payload.shipment_length !== undefined) bodyObj.shipment_length = Number(payload.shipment_length);
    if (payload.shipment_width !== undefined) bodyObj.shipment_width = Number(payload.shipment_width);
    if (payload.shipment_height !== undefined) bodyObj.shipment_height = Number(payload.shipment_height);

    return this.requestJson<any>(creds, '/api/p/edit', {
      method: 'POST',
      body: JSON.stringify(bodyObj),
    });
  }

  async cancelShipment(creds: DelhiveryActiveCredentials, waybill: string) {
    return this.requestJson<any>(creds, '/api/p/edit', {
      method: 'POST',
      body: JSON.stringify({
        waybill: waybill.trim(),
        cancellation: 'true',
      }),
    });
  }

  async updateEwaybill(
    creds: DelhiveryActiveCredentials,
    waybill: string,
    invoiceNumber: string,
    ewbn: string,
  ) {
    return this.requestJson<any>(creds, `/api/rest/ewaybill/${encodeURIComponent(waybill.trim())}/`, {
      method: 'PUT',
      body: JSON.stringify({
        data: [{ dcn: invoiceNumber, ewbn }],
      }),
    });
  }

  // ===========================================================================
  // STEP 6: TRACK SHIPMENTS (AUTO-CHUNKED IN BATCHES OF 50 WAYBILLS)
  // ===========================================================================
  async trackShipmentsByWaybills(creds: DelhiveryActiveCredentials, waybills: string[]) {
    const cleanList = Array.from(new Set(waybills.map((w) => w.trim()).filter(Boolean)));
    if (cleanList.length === 0) return [];

    const allShipmentData: any[] = [];
    const batchSize = 50; // Strictly respects Delhivery's 50-waybill batch limit & protects against AWS WAF 403

    for (let i = 0; i < cleanList.length; i += batchSize) {
      const chunk = cleanList.slice(i, i + batchSize);
      try {
        const res = await this.requestJson<any>(
          creds,
          `/api/v1/packages/json/?waybill=${encodeURIComponent(chunk.join(','))}`,
        );
        if (Array.isArray(res?.ShipmentData)) {
          allShipmentData.push(...res.ShipmentData);
        }
      } catch (batchErr: any) {
        this.logger.warn(
          `Delhivery tracking batch (${i + 1}-${i + chunk.length}/${cleanList.length}) failed; continuing remaining batches: ${batchErr?.message || batchErr}`,
        );
      }
    }

    return allShipmentData;
  }

  // ===========================================================================
  // STEP 7: GENERATE SHIPPING LABEL (4R THERMAL / A4 PDF) & DOWNLOAD EPOD
  // ===========================================================================
  async generateShippingLabel(
    creds: DelhiveryActiveCredentials,
    waybillOrList: string | string[],
    pdf = true,
    pdfSize: '4R' | 'A4' = '4R',
  ) {
    const joined = Array.isArray(waybillOrList)
      ? Array.from(new Set(waybillOrList.map((w) => String(w).trim()).filter(Boolean))).join(',')
      : String(waybillOrList).trim();
    const wbn = encodeURIComponent(joined);
    const query = `/api/p/packing_slip?wbns=${wbn}&pdf=${pdf ? 'true' : 'false'}&pdf_size=${pdfSize}`;
    return this.requestJson<any>(creds, query);
  }

  async fetchPackageDocument(
    creds: DelhiveryActiveCredentials,
    waybill: string,
    docType: 'SIGNATURE_URL' | 'EPOD' | 'RVP_QC_IMAGE' | 'SELLER_RETURN_IMAGE' = 'EPOD',
  ) {
    const query = `/api/rest/fetch/pkg/document/?doc_type=${docType}&waybill=${encodeURIComponent(waybill.trim())}`;
    return this.requestJson<any>(creds, query);
  }

  // ===========================================================================
  // STEP 8: RAISE WAREHOUSE PICKUP REQUEST (PUR)
  // ===========================================================================
  async raisePickupRequest(
    creds: DelhiveryActiveCredentials,
    payload: {
      pickup_date: string; // YYYY-MM-DD
      pickup_time: string; // HH:mm:ss
      pickup_location: string;
      expected_package_count: number;
    },
  ) {
    return this.requestJson<any>(creds, '/fm/request/new/', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  // ===========================================================================
  // STEP 9: TAKE NDR ACTION & POLL UPL STATUS
  // ===========================================================================
  async submitNdrActions(
    creds: DelhiveryActiveCredentials,
    actions: Array<{ waybill: string; act: 'RE-ATTEMPT' | 'PICKUP_RESCHEDULE' }>,
  ) {
    return this.requestJson<any>(creds, '/api/p/update', {
      method: 'POST',
      body: JSON.stringify({ data: actions }),
    });
  }

  async getNdrUplStatus(creds: DelhiveryActiveCredentials, uplId: string) {
    return this.requestJson<any>(
      creds,
      `/api/cmu/get_bulk_upl/${encodeURIComponent(uplId.trim())}?verbose=true`,
    );
  }
}
