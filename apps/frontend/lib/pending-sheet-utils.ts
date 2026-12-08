import ExcelJS from 'exceljs';
import { parseCSVToGrid } from './spreadsheet-parser';
import { getPaymentModeShortLabel } from './payment-mode';
import { formatLeadSourceLabel } from './lead-source';

export interface ParsedPendingSheet {
  headers: string[];
  rows: Array<{ cells: string[] }>;
  sheetName: string;
  totalRows: number;
}

function formatPendingCellValue(val: any): string {
  if (val === null || val === undefined) return '';
  if (val instanceof Date) {
    if (isNaN(val.getTime())) return '';
    const day = String(val.getDate()).padStart(2, '0');
    const month = String(val.getMonth() + 1).padStart(2, '0');
    const year = val.getFullYear();
    return `${day}-${month}-${year}`;
  }
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return '';
    // Avoid scientific notation for 10+ digit phone numbers
    return Number.isInteger(val) ? val.toLocaleString('fullwide', { useGrouping: false }) : String(val);
  }
  if (typeof val === 'object') {
    if ('result' in val && val.result !== undefined) {
      return formatPendingCellValue(val.result);
    }
    if (Array.isArray(val.richText)) {
      return val.richText.map((part: any) => part?.text || '').join('').trim();
    }
    if ('text' in val && val.text !== undefined) {
      return formatPendingCellValue(val.text);
    }
    if ('hyperlink' in val && typeof val.hyperlink === 'string') {
      return val.hyperlink.trim();
    }
    if ('error' in val) return '';
  }
  return String(val).trim();
}

/**
 * Parses any .xlsx / .csv ArrayBuffer via ExcelJS preserving exact Row-1 Excel headers
 * (including duplicate header names like repeated QUANTITY columns) and 1-to-1 cell arrays.
 */
export async function parsePendingExcelSheet(
  buffer: ArrayBuffer,
  fileName = '',
): Promise<ParsedPendingSheet> {
  let rawMatrix: string[][] = [];
  let sheetName = 'Sheet1';
  const lowerName = fileName.toLowerCase();

  if (lowerName.endsWith('.csv') || lowerName.endsWith('.tsv')) {
    const text = new TextDecoder('utf-8').decode(buffer);
    rawMatrix = parseCSVToGrid(text);
    sheetName = 'CSV';
  } else {
    if (buffer.byteLength >= 4) {
      const sig = new Uint8Array(buffer, 0, 4);
      if (sig[0] === 0xd0 && sig[1] === 0xcf && sig[2] === 0x11 && sig[3] === 0xe0) {
        throw new Error(
          'Legacy binary .xls files are not supported. Please save your sheet as .xlsx or .csv and upload again.',
        );
      }
    }
    try {
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(buffer);
      const worksheet = workbook.worksheets[0];
      if (!worksheet) {
        throw new Error('The uploaded Excel file has no worksheets.');
      }
      sheetName = worksheet.name || 'Sheet1';
      const maxCols = Math.max(worksheet.columnCount || 0, worksheet.actualColumnCount || 0);
      worksheet.eachRow({ includeEmpty: false }, (row) => {
        const width = Math.max(maxCols, row.cellCount);
        const cells: string[] = [];
        for (let c = 1; c <= width; c++) {
          cells.push(formatPendingCellValue(row.getCell(c).value));
        }
        if (cells.some((cell) => cell.length > 0)) {
          rawMatrix.push(cells);
        }
      });
    } catch (excelErr) {
      const text = new TextDecoder('utf-8').decode(buffer);
      const csvMatrix = parseCSVToGrid(text);
      if (csvMatrix.length >= 1 && csvMatrix[0].length >= 2) {
        rawMatrix = csvMatrix;
        sheetName = 'CSV';
      } else {
        throw excelErr;
      }
    }
  }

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

export interface PendingSheetRowActionState {
  canApproveOrCancel: boolean;
  category: 'PENDING_APPROVAL' | 'PREVIOUS_DATA' | 'INCOMPLETE';
  statusLabel: string;
}

export function detectPendingSheetHistoricalStatus(raw: string): {
  isHistorical: boolean;
  label: string;
} {
  const s = String(raw || '').trim().toLowerCase();
  if (
    !s ||
    s === '-' ||
    s === '—' ||
    s === 'na' ||
    s === 'n/a' ||
    s.includes('draft') ||
    s.includes('pending') ||
    s.includes('await') ||
    s.includes('not approved') ||
    s.includes('unapproved') ||
    s.includes('unconfirmed') ||
    s.includes('not confirmed') ||
    s.includes('incomplete') ||
    s.includes('not invoiced') ||
    s.includes('not billed') ||
    s.includes('not shipped') ||
    s.includes('not dispatched') ||
    s.includes('not delivered') ||
    s === 'new' ||
    s === 'open'
  ) {
    return { isHistorical: false, label: 'Pending Approval' };
  }
  if (s.includes('rto') || s.includes('return') || s.includes('undeliver')) {
    return { isHistorical: true, label: s.includes('rto') ? 'RTO' : 'Returned' };
  }
  if (s.includes('cancel') || s.includes('cancle') || s.includes('void')) {
    return { isHistorical: true, label: 'Cancelled' };
  }
  if (s.includes('disapprov') || s.includes('reject') || s.includes('declin')) {
    return { isHistorical: true, label: 'Rejected' };
  }
  if (s.includes('deliv') || s.includes('delev') || s.includes('dlvd')) {
    return { isHistorical: true, label: 'Delivered' };
  }
  if (s.includes('ofd') || s.includes('out for delivery') || s.includes('outfordelivery')) {
    return { isHistorical: true, label: 'Out for Delivery' };
  }
  if (s.includes('transit') || s.includes('intransit')) {
    return { isHistorical: true, label: 'In Transit' };
  }
  if (
    s.includes('ship') ||
    s.includes('dispatch') ||
    s.includes('manifest') ||
    s.includes('picked')
  ) {
    return { isHistorical: true, label: 'Shipped' };
  }
  if (s.includes('billed') || s.includes('invoic')) {
    return { isHistorical: true, label: 'Billed' };
  }
  if (s.includes('process') || s.includes('pack')) {
    return { isHistorical: true, label: 'Processing' };
  }
  if (s.includes('approv')) {
    return { isHistorical: true, label: 'Approved' };
  }
  if (s.includes('confirm')) {
    return { isHistorical: true, label: 'Confirmed' };
  }
  if (s.includes('complet') || s.includes('done') || s.includes('closed')) {
    return { isHistorical: true, label: 'Completed' };
  }
  return { isHistorical: false, label: 'Pending Approval' };
}

function formatEnumStatusLabel(val: string): string {
  const upper = String(val || '').toUpperCase();
  if (upper === 'APPROVE' || upper === 'APPROVED') return 'Approved';
  if (upper === 'REJECT' || upper === 'REJECTED') return 'Rejected';
  if (upper === 'CANCELLED_FOLLOWUP' || upper === 'CANCELLED') return 'Cancelled';
  if (upper === 'SEND_BACK') return 'Sent Back';
  if (upper === 'DELIVERED') return 'Delivered';
  if (upper === 'SHIPPED' || upper === 'IN_TRANSIT') return 'In Transit';
  if (upper === 'OUT_FOR_DELIVERY') return 'Out for Delivery';
  if (upper === 'DISPATCHED') return 'Dispatched';
  if (upper === 'MANIFESTED') return 'Manifested';
  if (upper === 'RTO_INITIATED' || upper === 'RTO_DELIVERED' || upper === 'RETURNED') return 'RTO';
  if (upper === 'CONFIRMED') return 'Confirmed';
  if (upper === 'PROCESSING') return 'Processing';
  if (upper === 'CONVERTED') return 'Converted';
  return String(val || '')
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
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
  const normKeys = headers.map((h) => String(h || '').toLowerCase().replace(/[^a-z0-9]/g, ''));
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

  const rawStatus = pick([
    'deliveredintransitrtoshipped',
    'deliverystatus',
    'orderstatus',
    'delivered',
    'status',
  ]);
  const parsedStatus = detectPendingSheetHistoricalStatus(rawStatus);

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
  const phoneDigits = pick([
    'mobile',
    'mobilenumber',
    'phonenumber',
    'phone',
    'contact',
    'contactnumber',
  ]).replace(/\D/g, '');
  const orderId = pick(['orderid', 'orderno', 'ordernumber', 'ordercode']);

  if (!name && phoneDigits.length < 7 && !orderId) {
    return {
      kind: 'INCOMPLETE',
      label: parsedStatus.isHistorical
        ? `Skip Incomplete (${parsedStatus.label})`
        : 'Skip (No Name/Mobile)',
      detectedStatus: parsedStatus.isHistorical ? parsedStatus.label : undefined,
    };
  }

  if (parsedStatus.isHistorical) {
    return {
      kind: 'HISTORICAL',
      label: `Archive (${parsedStatus.label})`,
      detectedStatus: parsedStatus.label,
    };
  }

  return { kind: 'PENDING', label: 'Pending Approval', detectedStatus: rawStatus || 'DRAFT' };
}

/**
 * Strictly evaluates whether a row in Pending Sheet / Verification Queue is genuinely
 * awaiting approval (Approve + Cancel Deal allowed) vs Previous/Historical or Incomplete data
 * (read-only status badge only — NEVER show Approve or Cancel Deal).
 */
export function evaluatePendingSheetRowAction(item: any): PendingSheetRowActionState {
  // 1. Respect backend classification when explicitly flagged non-pending
  if (item?.isPendingApproval === false) {
    return {
      canApproveOrCancel: false,
      category:
        item.rowCategory === 'INCOMPLETE' ? 'INCOMPLETE' : 'PREVIOUS_DATA',
      statusLabel: item.detectedStatusLabel || 'Previous Data',
    };
  }

  // 2. Already decided approval request
  if (item?.decision !== null && item?.decision !== undefined) {
    return {
      canApproveOrCancel: false,
      category: 'PREVIOUS_DATA',
      statusLabel: formatEnumStatusLabel(item.decision),
    };
  }

  // 3. Order already has shipment tracking status
  if (item?.order?.shipment?.status) {
    return {
      canApproveOrCancel: false,
      category: 'PREVIOUS_DATA',
      statusLabel: formatEnumStatusLabel(item.order.shipment.status),
    };
  }

  // 4. Linked order is already past DRAFT
  if (
    item?.order?.status &&
    String(item.order.status).toUpperCase() !== 'DRAFT'
  ) {
    return {
      canApproveOrCancel: false,
      category: 'PREVIOUS_DATA',
      statusLabel: formatEnumStatusLabel(item.order.status),
    };
  }

  // 5. Linked lead is already terminal/decided
  const leadStatus = String(item?.lead?.status || '').toUpperCase();
  if (['APPROVED', 'CONVERTED', 'REJECTED', 'DUPLICATE'].includes(leadStatus)) {
    return {
      canApproveOrCancel: false,
      category: 'PREVIOUS_DATA',
      statusLabel: formatEnumStatusLabel(leadStatus),
    };
  }

  // 6. Inspect attached Excel Pending Sheet row cells directly (defense in depth for previously uploaded rows)
  const ps = item?.pendingSheet || item?.lead?.rawPayload?.pendingSheet;
  if (ps && Array.isArray(ps.headers) && Array.isArray(ps.cells)) {
    const cls = classifyPendingSheetRow(ps.headers, ps.cells);
    if (cls.kind === 'HISTORICAL') {
      return {
        canApproveOrCancel: false,
        category: 'PREVIOUS_DATA',
        statusLabel: cls.detectedStatus || 'Previous Data',
      };
    }
    if (cls.kind === 'INCOMPLETE') {
      return {
        canApproveOrCancel: false,
        category: cls.detectedStatus ? 'PREVIOUS_DATA' : 'INCOMPLETE',
        statusLabel: cls.detectedStatus || 'Incomplete Row',
      };
    }
  }

  return {
    canApproveOrCancel: true,
    category: 'PENDING_APPROVAL',
    statusLabel: 'Pending Approval',
  };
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
    const agent = lead.assignedTo || item?.followUp?.assignedTo || order?.createdBy;
    if (agent) {
      const first = String(agent.firstName || '').trim();
      const last = String(agent.lastName || '').trim();
      const fullName =
        first && last && first.toLowerCase().endsWith(last.toLowerCase())
          ? first
          : [first, last].filter(Boolean).join(' ').trim();
      return fullName || agent.employeeCode || '—';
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
    return cust.fullName || lead.customerName || '—';
  }
  if (key.includes('source') || key === 'channel') {
    return formatLeadSourceLabel(
      lead.sourceType,
      lead.customSourceName || lead.rawPayload?.customSourceName,
      lead.source?.name,
      { fallback: 'Direct / Manual' },
    );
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
    return getPaymentModeShortLabel(order.paymentMode);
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
