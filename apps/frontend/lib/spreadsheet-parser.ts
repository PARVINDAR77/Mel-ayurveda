import ExcelJS from 'exceljs';

function unwrapExcelJsValue(val: any): any {
  if (val === null || val === undefined) return '';
  if (val instanceof Date) return val;
  if (typeof val === 'object') {
    if ('result' in val && val.result !== undefined) {
      return unwrapExcelJsValue(val.result);
    }
    if (Array.isArray(val.richText)) {
      return val.richText.map((part: any) => part?.text || '').join('');
    }
    if ('text' in val && val.text !== undefined) {
      return unwrapExcelJsValue(val.text);
    }
    if ('hyperlink' in val && typeof val.hyperlink === 'string') {
      return val.hyperlink;
    }
    if ('error' in val) {
      return '';
    }
    return String(val);
  }
  return val;
}

function isLegacyBinaryXls(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < 4) return false;
  const bytes = new Uint8Array(buffer, 0, 4);
  return bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0;
}

export interface ParsedRecord {
  sourceOfLead?: string;
  paymentMode?: string;
  status?: string;
  orderId?: string;
  leadCode?: string;
  date?: string;
  agent?: string;
  customerName?: string;
  mobile: string;
  alternateMobile?: string;
  address?: string;
  pincode?: string;
  city?: string;
  state?: string;
  disease?: string;
  productInterest?: string;
  amount: number;
  products?: Array<{ name: string; quantity: number }>;
  isValid: boolean;
  validationError?: string;
}

export interface SpreadsheetParseResult {
  records: ParsedRecord[];
  totalRows: number;
  validCount: number;
  invalidCount: number;
  headerRowIndex: number;
  mappedColumns: Record<string, string>;
  detectedHeaders: string[];
}

const FIELD_ALIASES: Record<string, string[]> = {
  customerName: [
    'customer',
    'customersname',
    'customername',
    'custname',
    'name',
    'fullname',
    'patient',
    'patientname',
    'client',
    'clientname',
    'buyer',
    'buyername',
    'partyname',
    'party',
    'contactperson',
    'beneficiary',
  ],
  mobile: [
    'mobile',
    'mobilenumber',
    'mobileno',
    'phone',
    'phonenumber',
    'phoneno',
    'contact',
    'contactno',
    'contactnumber',
    'cell',
    'cellphone',
    'callingnumber',
    'whatsapp',
    'whatsappnumber',
    'primaryphone',
    'custmobile',
    'customermobile',
  ],
  alternateMobile: [
    'almobile',
    'altmobile',
    'alternatemobile',
    'alternatephone',
    'altphone',
    'secondaryphone',
    'otherphone',
    'alternatecontact',
    'secondcontact',
    'emergencyphone',
    'altno',
  ],
  address: [
    'address',
    'deliveryaddress',
    'shippingaddress',
    'street',
    'streetaddress',
    'fulladdress',
    'location',
    'house',
    'landmark',
    'addr',
    'custaddress',
  ],
  city: [
    'city',
    'town',
    'district',
    'taluka',
    'village',
    'place',
  ],
  state: [
    'state',
    'province',
    'region',
    'pradesh',
  ],
  pincode: [
    'pincode',
    'pin',
    'pincodeno',
    'postalcode',
    'zip',
    'zipcode',
    'postal',
    'areacode',
  ],
  disease: [
    'disease',
    'ailment',
    'targetdisease',
    'indication',
    'complaint',
    'diagnosis',
    'problem',
    'symptom',
    'illness',
    'healthissue',
    'healthproblem',
    'medicalcondition',
    'concern',
  ],
  productInterest: [
    'product',
    'productinterest',
    'productname',
    'item',
    'medicine',
    'formulation',
    'treatment',
    'interestedin',
    'kit',
    'items',
    'orderitem',
  ],
  sourceOfLead: [
    'source',
    'sourceoflead',
    'leadsource',
    'channel',
    'campaign',
    'platform',
    'medium',
    'utm',
    'adname',
    'inflow',
    'traffic',
  ],
  agent: [
    'agent',
    'assigned',
    'assignedto',
    'executive',
    'caller',
    'closer',
    'salesagent',
    'salesperson',
    'creator',
    'employee',
    'consultant',
    'doctor',
    'counselor',
    'owner',
    'telecaller',
  ],
  date: [
    'date',
    'createdat',
    'createddate',
    'orderdate',
    'leaddate',
    'entrydate',
    'timestamp',
    'datetime',
    'regdate',
  ],
  amount: [
    'amount',
    'price',
    'total',
    'orderamount',
    'ordervalue',
    'mrp',
    'grandtotal',
    'totalamount',
    'netamount',
    'value',
    'estimatedvalue',
    'codamount',
    'billamount',
  ],
  paymentMode: [
    'paymentmode',
    'paymentmethod',
    'paymenttype',
    'mode',
    'paymode',
    'cod',
    'payment',
    'paytype',
  ],
  orderId: [
    'orderid',
    'orderno',
    'ordernumber',
    'ordercode',
    'invoice',
    'invoiceno',
    'billno',
  ],
  leadCode: [
    'leadcode',
    'leadno',
    'leadid',
    'leadnumber',
    'reference',
    'refno',
    'enquiryid',
    'id',
  ],
  status: [
    'status',
    'stage',
    'orderstatus',
    'leadstatus',
    'deliverystatus',
    'shipmentstatus',
    'deliveredintransitrtoshipped',
  ],
};

function normalizeStr(s: any): string {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Robust phone number extractor & cleaner
 */
export function cleanPhoneNumber(raw: any): { primary: string; alternate?: string } {
  if (raw === null || raw === undefined) return { primary: '' };
  let str = String(raw).trim();
  if (str.endsWith('.0')) str = str.slice(0, -2);
  if (str.includes('e+') || str.includes('E+')) {
    const num = Number(str);
    if (!isNaN(num)) str = num.toLocaleString('fullwide', { useGrouping: false });
  }

  const candidateNumbers: string[] = [];
  const parts = str.split(/[/,;&|]|\band\b/i);
  for (const part of parts) {
    let clean = part.replace(/[^0-9]/g, '');
    if (clean.length === 12 && clean.startsWith('91')) clean = clean.slice(2);
    else if (clean.length === 11 && clean.startsWith('0')) clean = clean.slice(1);
    else if (clean.length > 10) clean = clean.slice(-10);

    if (clean.length >= 8 && clean.length <= 10) {
      candidateNumbers.push(clean);
    }
  }

  if (candidateNumbers.length > 0) {
    return {
      primary: candidateNumbers[0],
      alternate: candidateNumbers[1] || undefined,
    };
  }

  let fallback = str.replace(/[^0-9]/g, '');
  if (fallback.length === 12 && fallback.startsWith('91')) fallback = fallback.slice(2);
  else if (fallback.length === 11 && fallback.startsWith('0')) fallback = fallback.slice(1);
  else if (fallback.length > 10) fallback = fallback.slice(-10);

  return { primary: fallback };
}

/**
 * Format Excel dates (Date object, serial number, string) to DD-MM-YYYY
 */
export function formatExcelDate(val: any): string {
  if (!val) return '';
  if (val instanceof Date) {
    if (isNaN(val.getTime())) return '';
    const day = String(val.getDate()).padStart(2, '0');
    const month = String(val.getMonth() + 1).padStart(2, '0');
    const year = val.getFullYear();
    return `${day}-${month}-${year}`;
  }
  const str = String(val).trim();
  if (/^\d{5}$/.test(str)) {
    const serial = parseInt(str, 10);
    const utcDays = Math.floor(serial - 25569);
    const date = new Date(utcDays * 86400 * 1000);
    if (!isNaN(date.getTime())) {
      const day = String(date.getDate()).padStart(2, '0');
      const month = String(date.getMonth() + 1).padStart(2, '0');
      const year = date.getFullYear();
      return `${day}-${month}-${year}`;
    }
  }
  return str;
}

/**
 * Safely parse amount into number
 */
export function parseAmount(val: any): number {
  if (val === null || val === undefined) return 0;
  if (typeof val === 'number') return isNaN(val) ? 0 : val;
  const cleaned = String(val).replace(/[^0-9.]/g, '');
  const parsed = parseFloat(cleaned);
  return isNaN(parsed) ? 0 : Math.round(parsed * 100) / 100;
}

/**
 * RFC-4180 compliant CSV line parser fallback
 */
export function parseCSVToGrid(csvText: string): string[][] {
  const lines: string[][] = [];
  let row: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const char = csvText[i];
    const nextChar = csvText[i + 1];

    if (char === '"') {
      if (inQuotes && nextChar === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === ',' && !inQuotes) {
      row.push(current.trim());
      current = '';
    } else if ((char === '\r' || char === '\n') && !inQuotes) {
      if (char === '\r' && nextChar === '\n') {
        i++;
      }
      row.push(current.trim());
      if (row.some((c) => c.length > 0)) {
        lines.push(row);
      }
      row = [];
      current = '';
    } else {
      current += char;
    }
  }

  if (current.length > 0 || row.length > 0) {
    row.push(current.trim());
    if (row.some((c) => c.length > 0)) {
      lines.push(row);
    }
  }

  return lines;
}

/**
 * Universal Spreadsheet Parser:
 * Accepts an ArrayBuffer or File from .xlsx, .xls, .csv
 * Intelligently detects headers, maps columns dynamically, and returns clean records.
 */
export async function parseSpreadsheetBuffer(
  buffer: ArrayBuffer,
  fileName: string,
  mode: 'orders' | 'leads'
): Promise<SpreadsheetParseResult> {
  let grid: any[][] = [];
  const lowerName = (fileName || '').toLowerCase();

  // 1. Parse .csv via RFC-4180 parser or .xlsx via ExcelJS (zero vulnerable SheetJS/xlsx dependency)
  if (lowerName.endsWith('.csv') || lowerName.endsWith('.tsv')) {
    const decoder = new TextDecoder('utf-8');
    const text = decoder.decode(buffer);
    grid = parseCSVToGrid(text);
  } else {
    if (isLegacyBinaryXls(buffer)) {
      throw new Error(
        'Legacy binary .xls files are not supported. Please re-save the file as .xlsx or .csv in Excel and upload again.',
      );
    }
    try {
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(buffer);
      const worksheet = workbook.worksheets[0];
      if (worksheet) {
        const colCount = Math.max(worksheet.columnCount || 0, worksheet.actualColumnCount || 0);
        worksheet.eachRow({ includeEmpty: false }, (row) => {
          const width = Math.max(colCount, row.cellCount);
          const rowArr: any[] = [];
          for (let c = 1; c <= width; c++) {
            rowArr.push(unwrapExcelJsValue(row.getCell(c).value));
          }
          grid.push(rowArr);
        });
      }
    } catch (excelErr) {
      // Fallback: some files named .xls/.xlsx are actually plain CSV text exports
      const decoder = new TextDecoder('utf-8');
      const text = decoder.decode(buffer);
      const csvGrid = parseCSVToGrid(text);
      if (csvGrid.length >= 1 && csvGrid[0].length >= 2) {
        grid = csvGrid;
      } else {
        throw excelErr;
      }
    }
  }

  // Filter out completely empty rows
  grid = grid.filter((r) => Array.isArray(r) && r.some((c) => c !== null && c !== undefined && String(c).trim() !== ''));

  if (!grid || grid.length === 0) {
    throw new Error('Spreadsheet has no data rows or is completely empty.');
  }

  // 2. Identify the Header Row
  // Scan the first 10 rows to find the row with the most keyword matches
  let headerRowIndex = 0;
  let maxKeywordMatches = 0;
  const maxScanRows = Math.min(grid.length, 10);

  for (let r = 0; r < maxScanRows; r++) {
    const row = grid[r];
    let matches = 0;
    for (const cell of row) {
      const val = normalizeStr(cell);
      if (!val) continue;
      for (const key of Object.keys(FIELD_ALIASES)) {
        if (FIELD_ALIASES[key].some((alias) => val === normalizeStr(alias) || val.includes(normalizeStr(alias)))) {
          matches++;
          break;
        }
      }
    }
    if (matches > maxKeywordMatches) {
      maxKeywordMatches = matches;
      headerRowIndex = r;
    }
  }

  const rawHeaders: string[] = grid[headerRowIndex].map((c) => String(c || '').trim());

  // 3. Map Columns to Fields
  const colMap: Record<string, number> = {};
  const mappedLabels: Record<string, string> = {};

  rawHeaders.forEach((h, colIdx) => {
    const norm = normalizeStr(h);
    if (!norm) return;

    for (const [field, aliases] of Object.entries(FIELD_ALIASES)) {
      if (colMap[field] === undefined) {
        if (aliases.some((alias) => norm === normalizeStr(alias) || norm.includes(normalizeStr(alias)))) {
          colMap[field] = colIdx;
          mappedLabels[field] = h;
          break;
        }
      }
    }
  });

  // 4. Content-Based Fallback Auto-Detection
  // If customerName or mobile wasn't detected from headers, inspect sample data rows
  const sampleDataRows = grid.slice(headerRowIndex + 1, headerRowIndex + 25);
  const totalColumns = Math.max(...grid.map((r) => r.length));

  if (colMap.mobile === undefined && sampleDataRows.length > 0) {
    let bestPhoneCol = -1;
    let maxPhoneHits = 0;

    for (let c = 0; c < totalColumns; c++) {
      let hits = 0;
      for (const row of sampleDataRows) {
        const cleaned = cleanPhoneNumber(row[c]).primary;
        if (cleaned.length >= 8 && cleaned.length <= 10) {
          hits++;
        }
      }
      if (hits > maxPhoneHits && hits >= Math.ceil(sampleDataRows.length * 0.3)) {
        maxPhoneHits = hits;
        bestPhoneCol = c;
      }
    }

    if (bestPhoneCol !== -1) {
      colMap.mobile = bestPhoneCol;
      mappedLabels.mobile = rawHeaders[bestPhoneCol] || `Column ${bestPhoneCol + 1}`;
    }
  }

  if (colMap.customerName === undefined && sampleDataRows.length > 0) {
    // Find text column that is not phone, date, number or long address
    for (let c = 0; c < totalColumns; c++) {
      if (c === colMap.mobile) continue;
      const textMatches = sampleDataRows.filter((r) => {
        const v = String(r[c] || '').trim();
        return v.length >= 3 && v.length <= 40 && !/^\d+$/.test(v) && !/@/.test(v);
      });
      if (textMatches.length >= Math.ceil(sampleDataRows.length * 0.5)) {
        colMap.customerName = c;
        mappedLabels.customerName = rawHeaders[c] || `Column ${c + 1}`;
        break;
      }
    }
  }

  // Fallback to official 27-column indices if still missing and sheet has >= 8 columns
  if (colMap.customerName === undefined && totalColumns >= 7) {
    colMap.customerName = 6; // 0-based col 6 = 7th column
  }
  if (colMap.mobile === undefined && totalColumns >= 8) {
    colMap.mobile = 7; // 0-based col 7 = 8th column
  }

  // 5. Extract multi-products for orders
  const productCols: Array<{ nameCol: number; qtyCol?: number }> = [];
  for (let i = 1; i <= 6; i++) {
    const prodIdx = rawHeaders.findIndex((h) => {
      const n = normalizeStr(h);
      return n.includes('product') && (n.includes(String(i)) || (i === 1 && !n.match(/[2-6]/) && rawHeaders.some((h2) => normalizeStr(h2).includes('product2'))));
    });
    if (prodIdx !== -1) {
      let qtyIdx: number | undefined;
      // Look for adjacent quantity col
      if (prodIdx + 1 < rawHeaders.length) {
        const nextNorm = normalizeStr(rawHeaders[prodIdx + 1]);
        if (nextNorm.includes('qty') || nextNorm.includes('quani') || nextNorm.includes('quantity')) {
          qtyIdx = prodIdx + 1;
        }
      }
      productCols.push({ nameCol: prodIdx, qtyCol: qtyIdx });
    }
  }

  // 6. Process Records
  const records: ParsedRecord[] = [];
  const dataRows = grid.slice(headerRowIndex + 1);

  for (let rowIndex = 0; rowIndex < dataRows.length; rowIndex++) {
    const row = dataRows[rowIndex];
    const getVal = (colIdx: number | undefined): string => {
      if (colIdx === undefined || colIdx < 0 || colIdx >= row.length) return '';
      const v = row[colIdx];
      if (v === null || v === undefined) return '';
      if (v instanceof Date) return formatExcelDate(v);
      return String(v).trim();
    };

    const customerName = getVal(colMap.customerName);
    const rawMobile = getVal(colMap.mobile);
    const { primary: cleanedPhone, alternate: autoAltPhone } = cleanPhoneNumber(rawMobile);
    const rawAlt = getVal(colMap.alternateMobile);
    const cleanedAlt = cleanPhoneNumber(rawAlt).primary || autoAltPhone || '';

    // Ignore completely empty rows where both customer name and mobile are missing
    if (!customerName && !cleanedPhone) {
      continue;
    }

    const sourceOfLead = getVal(colMap.sourceOfLead) || 'Spreadsheet Import';
    const paymentMode = getVal(colMap.paymentMode) || 'COD';
    const status = getVal(colMap.status) || (mode === 'orders' ? 'DELIVERED' : 'NEW');
    const orderId = getVal(colMap.orderId);
    const leadCode = getVal(colMap.leadCode) || orderId;
    const date = formatExcelDate(row[colMap.date]) || getVal(colMap.date);
    const agent = getVal(colMap.agent);
    const address = getVal(colMap.address);
    const pincode = getVal(colMap.pincode);
    const city = getVal(colMap.city);
    const state = getVal(colMap.state);
    const disease = getVal(colMap.disease);
    const amount = parseAmount(row[colMap.amount]);
    const productInterest = getVal(colMap.productInterest) || disease || 'General Wellness';

    // Extract products
    const products: Array<{ name: string; quantity: number }> = [];

    // Check multi-product columns first
    for (const pCol of productCols) {
      const pName = getVal(pCol.nameCol);
      if (pName) {
        let qty = 1;
        if (pCol.qtyCol !== undefined) {
          const qVal = parseInt(getVal(pCol.qtyCol).replace(/[^0-9]/g, ''), 10);
          if (!isNaN(qVal) && qVal > 0) qty = qVal;
        }
        products.push({ name: pName, quantity: qty });
      }
    }

    // If no multi-product columns, check single productInterest column
    if (products.length === 0 && productInterest) {
      if (productInterest.includes(',') || productInterest.includes(';') || productInterest.includes('+')) {
        const parts = productInterest.split(/[,;+]/);
        for (const part of parts) {
          const trimmed = part.trim();
          if (!trimmed) continue;
          const matchQty = trimmed.match(/(.+?)\s*\(?(?:x|\*|qty:?)?\s*(\d+)\)?$/i);
          if (matchQty) {
            products.push({ name: matchQty[1].trim(), quantity: parseInt(matchQty[2], 10) || 1 });
          } else {
            products.push({ name: trimmed, quantity: 1 });
          }
        }
      } else {
        products.push({ name: productInterest, quantity: 1 });
      }
    }

    // Validation
    const isPhoneValid = cleanedPhone.length >= 8 && cleanedPhone.length <= 12;
    let validationError: string | undefined;
    if (!isPhoneValid) {
      validationError = !cleanedPhone ? 'Missing phone number' : `Invalid phone digits (${rawMobile})`;
    }

    records.push({
      sourceOfLead,
      paymentMode,
      status,
      orderId,
      leadCode,
      date,
      agent,
      customerName: customerName || 'Valued Patient',
      mobile: cleanedPhone,
      alternateMobile: cleanedAlt,
      address,
      pincode,
      city,
      state,
      disease: disease || productInterest,
      productInterest,
      amount,
      products,
      isValid: isPhoneValid,
      validationError,
    });
  }

  if (records.length === 0) {
    throw new Error(
      `No valid records found in "${fileName}". Please ensure your spreadsheet has rows with customer names and phone numbers.`
    );
  }

  const validCount = records.filter((r) => r.isValid).length;
  const invalidCount = records.length - validCount;

  return {
    records,
    totalRows: records.length,
    validCount,
    invalidCount,
    headerRowIndex,
    mappedColumns: mappedLabels,
    detectedHeaders: rawHeaders,
  };
}
