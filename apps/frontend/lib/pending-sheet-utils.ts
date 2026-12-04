import * as XLSX from 'xlsx';

export interface ParsedPendingSheet {
  headers: string[];
  rows: Array<{ cells: string[] }>;
  sheetName: string;
  totalRows: number;
}

/**
 * Parses any .xlsx / .xls / .csv ArrayBuffer preserving exact Row-1 Excel headers
 * (including duplicate header names like repeated QUANTITY columns) and 1-to-1 cell arrays.
 */
export function parsePendingExcelSheet(buffer: ArrayBuffer): ParsedPendingSheet {
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: false });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) {
    throw new Error('The uploaded Excel file has no worksheets.');
  }

  const worksheet = workbook.Sheets[sheetName];
  const rawMatrix = XLSX.utils.sheet_to_json<any[]>(worksheet, {
    header: 1,
    raw: false,
    defval: '',
    blankrows: false,
  });

  if (!rawMatrix || rawMatrix.length === 0) {
    throw new Error('The uploaded Excel sheet is empty.');
  }

  // Find the first non-empty row as the header row
  let headerRowIdx = -1;
  for (let i = 0; i < Math.min(10, rawMatrix.length); i++) {
    const row = rawMatrix[i];
    if (Array.isArray(row) && row.some((cell) => String(cell ?? '').trim().length > 0)) {
      headerRowIdx = i;
      break;
    }
  }

  if (headerRowIdx === -1) {
    throw new Error('Could not find a header row in the uploaded Excel sheet.');
  }

  const rawHeaderRow = rawMatrix[headerRowIdx] || [];
  const dataMatrix = rawMatrix.slice(headerRowIdx + 1);

  // Determine the rightmost column that actually has either a header or any cell value
  let lastUsedCol = -1;
  for (let c = 0; c < rawHeaderRow.length; c++) {
    if (String(rawHeaderRow[c] ?? '').trim().length > 0) {
      lastUsedCol = Math.max(lastUsedCol, c);
    }
  }
  for (const r of dataMatrix) {
    if (!Array.isArray(r)) continue;
    for (let c = 0; c < r.length; c++) {
      if (String(r[c] ?? '').trim().length > 0) {
        lastUsedCol = Math.max(lastUsedCol, c);
      }
    }
  }

  if (lastUsedCol < 0) {
    throw new Error('No populated columns were detected in the uploaded Excel sheet.');
  }

  const colCount = lastUsedCol + 1;
  const headers: string[] = [];
  for (let c = 0; c < colCount; c++) {
    const label = String(rawHeaderRow[c] ?? '').trim();
    headers.push(label || `Column ${c + 1}`);
  }

  const rows: Array<{ cells: string[] }> = [];
  for (const rawRow of dataMatrix) {
    if (!Array.isArray(rawRow)) continue;
    const cells: string[] = [];
    let hasValue = false;
    for (let c = 0; c < colCount; c++) {
      const val = String(rawRow[c] ?? '').trim();
      if (val.length > 0) hasValue = true;
      cells.push(val);
    }
    if (hasValue) {
      rows.push({ cells });
    }
  }

  return {
    headers,
    rows,
    sheetName,
    totalRows: rows.length,
  };
}

export interface PendingSheetRowClassification {
  kind: 'PENDING' | 'HISTORICAL' | 'INCOMPLETE';
  label: string;
  detectedStatus?: string;
}

/**
 * Classifies an Excel row before upload so users can preview which rows will enter the live
 * Pending Approval queue, which previous/historical rows (Delivered/Shipped/RTO/Cancelled)
 * will archive straight to Orders History, and which incomplete ghost rows will be skipped.
 */
export function classifyPendingSheetRow(
  headers: string[],
  cells: string[],
): PendingSheetRowClassification {
  const normKeys = headers.map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
  const pick = (aliases: string[]): string => {
    for (const alias of aliases) {
      const exactIdx = normKeys.findIndex((k) => k === alias);
      if (exactIdx >= 0 && cells[exactIdx]?.trim()) return cells[exactIdx].trim();
    }
    for (const alias of aliases) {
      const partialIdx = normKeys.findIndex((k) => k.includes(alias));
      if (partialIdx >= 0 && cells[partialIdx]?.trim()) return cells[partialIdx].trim();
    }
    return '';
  };

  const name = pick([
    'customersname',
    'customername',
    'patientname',
    'clientname',
    'fullname',
    'name',
    'customer',
    'patient',
  ]);
  const phoneDigits = pick(['mobile', 'mobilenumber', 'phonenumber', 'phone', 'contact']).replace(
    /\D/g,
    '',
  );
  const orderId = pick(['orderid', 'orderno', 'ordernumber', 'ordercode']);

  if (!name && phoneDigits.length < 7 && !orderId) {
    return { kind: 'INCOMPLETE', label: 'Skip (No Name/Mobile)' };
  }

  const rawStatus = pick([
    'deliveredintransitrtoshipped',
    'deliverystatus',
    'orderstatus',
    'delivered',
    'status',
  ]);
  const s = rawStatus.trim().toLowerCase();
  if (
    s &&
    s !== '-' &&
    s !== '—' &&
    !s.includes('draft') &&
    !s.includes('pending') &&
    s !== 'new' &&
    (s.includes('deliv') ||
      s.includes('delev') ||
      s.includes('dlvd') ||
      s.includes('rto') ||
      s.includes('return') ||
      s.includes('cancel') ||
      s.includes('reject') ||
      s.includes('ship') ||
      s.includes('transit') ||
      s.includes('dispatch') ||
      s.includes('ofd') ||
      s.includes('manifest') ||
      s.includes('confirm') ||
      s.includes('approv') ||
      s.includes('billed') ||
      s.includes('process'))
  ) {
    return {
      kind: 'HISTORICAL',
      label: `Archive (${rawStatus})`,
      detectedStatus: rawStatus,
    };
  }

  return { kind: 'PENDING', label: 'Pending Approval', detectedStatus: rawStatus || 'DRAFT' };
}

/**
 * Resolves the exact cell text for a Pending Sheet row under a given Excel header.
 * - For imported Excel rows from the same sheet schema: reads cells[colIndex] directly (handles duplicate headers 100%).
 * - For imported rows from an earlier sheet with different headers: matches by header label.
 * - For native Sales-created CRM dossiers in the same queue: smartly maps CRM fields into matching Excel columns.
 */
export function resolvePendingSheetCellValue(
  item: any,
  header: string,
  colIndex: number,
  activeHeaders: string[],
  rowIndex: number,
): string {
  const ps = item?.pendingSheet || item?.lead?.rawPayload?.pendingSheet;
  if (ps && Array.isArray(ps.headers) && Array.isArray(ps.cells)) {
    // 1. Exact schema & column-position match (preserves duplicate column names like QUANTITY #1, #2...)
    if (
      ps.headers.length === activeHeaders.length &&
      ps.headers[colIndex]?.trim().toLowerCase() === header.trim().toLowerCase()
    ) {
      return ps.cells[colIndex] || '—';
    }

    // 2. Fallback header-name match across different sheet uploads
    const normTarget = header.toLowerCase().replace(/[^a-z0-9]/g, '');
    const matchedIdx = ps.headers.findIndex(
      (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, '') === normTarget,
    );
    if (matchedIdx >= 0) {
      return ps.cells[matchedIdx] || '—';
    }
  }

  // 3. Smart fallback mapping for normal Sales-created CRM leads/orders in the same Pending Sheet
  const key = header.toLowerCase().replace(/[^a-z0-9]/g, '');
  const lead = item?.lead || {};
  const order = item?.order || null;
  const cust = order?.customer || {};

  if (key === 'srno' || key === 'sno' || key === 'slno' || key === 'sr') {
    return String(rowIndex + 1);
  }
  if (key.includes('orderid') || key.includes('orderno') || key.includes('ordercode')) {
    return order?.orderNumber || lead.leadCode || '—';
  }
  if (key.includes('leadcode') || key.includes('leadid')) {
    return lead.leadCode || '—';
  }
  if (key === 'date' || key.includes('orderdate') || key.includes('created') || key.includes('forwarded')) {
    const dt = order?.createdAt || item?.createdAt;
    return dt
      ? new Date(dt).toLocaleDateString('en-IN', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
        })
      : '—';
  }
  if (key.includes('agent') || key.includes('sales') || key.includes('consultant')) {
    if (lead.assignedTo) {
      return `${lead.assignedTo.firstName || ''} ${lead.assignedTo.lastName || ''}`.trim() || lead.assignedTo.employeeCode || '—';
    }
    return '—';
  }
  if (
    key === 'name' ||
    key.includes('customer') ||
    key.includes('patient') ||
    key.includes('client') ||
    key.includes('fullname')
  ) {
    return lead.customerName || cust.fullName || '—';
  }
  if (key.includes('source') || key === 'channel') {
    const rawSrc = lead.source?.name || lead.sourceType || '';
    if (!rawSrc) return 'Direct / Manual';
    const upper = String(rawSrc).toUpperCase();
    if (upper === 'WHATSAPP') return 'WhatsApp';
    if (upper === 'FACEBOOK_ADS') return 'Facebook Ads';
    if (upper === 'INSTAGRAM_ADS') return 'Instagram Ads';
    if (upper === 'GOOGLE_ADS') return 'Google Ads';
    if (upper === 'WEBSITE') return 'Website';
    if (upper === 'MANUAL') return 'Direct / Manual';
    return String(rawSrc).replace(/_/g, ' ');
  }
  if (key.includes('almobile') || key.includes('altmobile') || key.includes('alternate')) {
    return lead.alternatePhone || cust.alternatePhone || '—';
  }
  if (key.includes('mobile') || key.includes('phone') || key.includes('contact')) {
    return lead.phoneNumber || cust.phoneNumber || '—';
  }
  if (key.includes('address')) {
    return lead.address || cust.address || '—';
  }
  if (key.includes('pincode') || key === 'pin') {
    return cust.pincode || '—';
  }
  if (key.includes('city') || key.includes('district')) {
    return lead.city || cust.city || '—';
  }
  if (key.includes('state')) {
    return lead.state || cust.state || '—';
  }
  if (key.includes('disease') || key.includes('ailment') || key.includes('concern')) {
    return lead.productInterest || '—';
  }
  if (key.includes('payment') || key.includes('mode')) {
    if (!order?.paymentMode) return '—';
    return order.paymentMode === 'CASH_ON_DELIVERY'
      ? 'COD'
      : String(order.paymentMode).replace(/_/g, ' ');
  }
  if (key.includes('amount') || key.includes('total') || key.includes('price')) {
    return order?.totalAmount ? `₹${Number(order.totalAmount).toLocaleString('en-IN')}` : '—';
  }
  if (key.includes('priority')) {
    return lead.priority || 'NORMAL';
  }
  if (key.includes('status') || key.includes('delivered') || key.includes('intransit')) {
    if (order?.shipment?.status) {
      return String(order.shipment.status).replace(/_/g, ' ');
    }
    if (order?.status === 'DRAFT') return 'PENDING APPROVAL';
    return order?.status || lead.status || 'PENDING';
  }

  // Handle PRODUCT - 1..6 and QUANTITY columns for CRM orders
  const prodMatch = key.match(/^product(\d+)$/);
  if (prodMatch && Array.isArray(order?.items)) {
    const idx = Number(prodMatch[1]) - 1;
    return order.items[idx]?.product?.name || '—';
  }
  if (key === 'product' || key.includes('medicine') || key.includes('formulation')) {
    if (Array.isArray(order?.items) && order.items.length > 0) {
      return order.items.map((it: any) => `${it.product?.name || 'Item'} ×${it.quantity}`).join(', ');
    }
    return lead.productInterest || '—';
  }
  if (key.includes('quan') || key === 'qty') {
    // Check if the immediately preceding header was PRODUCT - N
    const prevKey = colIndex > 0 ? activeHeaders[colIndex - 1].toLowerCase().replace(/[^a-z0-9]/g, '') : '';
    const prevProdMatch = prevKey.match(/^product(\d+)$/);
    if (prevProdMatch && Array.isArray(order?.items)) {
      const idx = Number(prevProdMatch[1]) - 1;
      return order.items[idx]?.quantity ? String(order.items[idx].quantity) : '—';
    }
    if (Array.isArray(order?.items) && order.items.length > 0) {
      return String(order.items.reduce((s: number, it: any) => s + Number(it.quantity || 0), 0));
    }
    return '—';
  }

  return '—';
}
