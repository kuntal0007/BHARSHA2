import ExcelJS from 'exceljs';
import { GoogleAuth } from 'google-auth-library';

export interface PublicRecord {
  id: string;
  name: string;
  serialNumber: string;
  gpWardName: string;
}

interface IndexedRecord extends PublicRecord {
  normalizedName: string;
  normalizedGpWard: string;
  normalizedMobile: string | null;
}

interface ColumnMapping {
  name: number;
  serialNumber: number;
  gpWardName: number;
  mobileNumber: number;
}

export type QueryClassification =
  | {
      valid: true;
      mode: 'name';
      normalized: string;
      tokens: string[];
    }
  | {
      valid: true;
      mode: 'mobile';
      normalized: string;
    }
  | {
      valid: false;
      code: 'EMPTY_QUERY' | 'INVALID_INPUT' | 'INVALID_MOBILE' | 'QUERY_TOO_SHORT' | 'QUERY_TOO_LONG';
      message: string;
    };

export interface SearchResponsePayload {
  results: PublicRecord[];
  totalMatches: number;
  truncated: boolean;
  queryMode: 'name' | 'mobile';
}

export class SheetIntegrationError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(code: string, message: string, statusCode = 503) {
    super(message);
    this.name = 'SheetIntegrationError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

interface CachedSheetData {
  records: IndexedRecord[];
  fetchedAt: number;
}

const MAX_RESULTS = 25;
let sheetCache: CachedSheetData | null = null;
let inflightFetch: Promise<CachedSheetData> | null = null;

function getCacheTtlMs(): number {
  const seconds = Number(process.env.SHEET_CACHE_TTL_SECONDS);
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return 300_000; // 5 minutes default
  }
  return seconds * 1000;
}

export function normalizeText(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function normalizeHeader(header: string): string {
  return header
    .trim()
    .toLowerCase()
    .replace(/[._/\-]+/g, ' ')
    .replace(/\s+/g, ' ');
}

export function normalizeIndianMobile(raw: string): string | null {
  const strippedFormatting = raw.trim().replace(/[\s\-().+]/g, '');
  if (!/^\d+$/.test(strippedFormatting)) {
    return null;
  }

  let digits = strippedFormatting;
  if (digits.length === 12 && digits.startsWith('91')) {
    digits = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith('0')) {
    digits = digits.slice(1);
  }

  if (!/^[6-9]\d{9}$/.test(digits)) {
    return null;
  }

  return digits;
}

export function validateAndClassifyQuery(rawInput: unknown): QueryClassification {
  if (typeof rawInput !== 'string') {
    return {
      valid: false,
      code: 'INVALID_INPUT',
      message: 'Search query must be a valid text string.',
    };
  }

  // Strip ASCII control characters and collapse whitespace
  const sanitized = rawInput.replace(/[\u0000-\u001F\u007F]/g, '').trim().replace(/\s+/g, ' ');

  if (!sanitized) {
    return {
      valid: false,
      code: 'EMPTY_QUERY',
      message: 'Please enter a name or mobile number to search.',
    };
  }

  if (sanitized.length > 100) {
    return {
      valid: false,
      code: 'QUERY_TOO_LONG',
      message: 'Search input is too long. Please keep it under 100 characters.',
    };
  }

  const hasLetters = /[a-zA-Z\u0900-\u0DFF]/.test(sanitized);
  const hasDigits = /\d/.test(sanitized);

  if (!hasLetters && hasDigits) {
    const mobile10 = normalizeIndianMobile(sanitized);
    if (!mobile10) {
      return {
        valid: false,
        code: 'INVALID_MOBILE',
        message: 'Please enter a valid 10-digit Indian mobile number (with or without +91).',
      };
    }
    return {
      valid: true,
      mode: 'mobile',
      normalized: mobile10,
    };
  }

  const normalized = normalizeText(sanitized);
  const nonSpaceLength = normalized.replace(/\s+/g, '').length;
  if (nonSpaceLength < 2) {
    return {
      valid: false,
      code: 'QUERY_TOO_SHORT',
      message: 'Please enter at least 2 characters of a name or a 10-digit mobile number.',
    };
  }

  return {
    valid: true,
    mode: 'name',
    normalized,
    tokens: normalized.split(' ').filter(Boolean),
  };
}

function cleanEnv(name: string): string {
  const raw = process.env[name]?.trim() ?? '';
  if (
    (raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2) ||
    (raw.startsWith("'") && raw.endsWith("'") && raw.length >= 2)
  ) {
    return raw.slice(1, -1).trim();
  }
  return raw;
}

function extractSpreadsheetInfo(rawIdOrUrl: string): { spreadsheetId: string; gid: number | null } {
  const trimmed = rawIdOrUrl.trim().replace(/^["']|["']$/g, '').trim();

  if (/\/spreadsheets\/d\/e\/2PACX-/i.test(trimmed)) {
    throw new SheetIntegrationError(
      'INVALID_SHEET_ID',
      'Published-to-web URLs (/d/e/2PACX-...) cannot be used with the Sheets API. Please paste the standard spreadsheet URL (/spreadsheets/d/<ID>/edit) or Spreadsheet ID.',
      500,
    );
  }

  const sheetUrlMatch = trimmed.match(/\/spreadsheets(?:\/u\/\d+)?\/d\/([a-zA-Z0-9-_]+)/);
  const driveFileMatch = trimmed.match(/\/file\/d\/([a-zA-Z0-9-_]+)/);
  const queryIdMatch = trimmed.match(/[?&]id=([a-zA-Z0-9-_]+)/);
  const gidMatch = trimmed.match(/[#&?]gid=(\d+)/);

  const spreadsheetId =
    sheetUrlMatch?.[1] || driveFileMatch?.[1] || queryIdMatch?.[1] || trimmed;

  if (!/^[a-zA-Z0-9-_]{10,120}$/.test(spreadsheetId)) {
    throw new SheetIntegrationError(
      'INVALID_SHEET_ID',
      'Configured GOOGLE_SHEET_ID is not a valid Google Spreadsheet ID or URL.',
      500,
    );
  }

  return {
    spreadsheetId,
    gid: gidMatch ? Number(gidMatch[1]) : null,
  };
}

function scoreHeaderForField(header: string, field: keyof ColumnMapping): number {
  const h = normalizeHeader(header);
  if (!h) return 0;

  if (field === 'name') {
    if (h === 'name' || h === 'full name' || h === 'applicant name' || h === 'beneficiary name' || h === 'citizen name') {
      return 100;
    }
    if (
      h.includes('gp') ||
      h.includes('ward') ||
      h.includes('panchayat') ||
      h.includes('village') ||
      h.includes('father') ||
      h.includes('mother') ||
      h.includes('husband') ||
      h.includes('guardian')
    ) {
      return 15;
    }
    if (h.includes('member name') || h.includes('voter name') || h.includes('person name') || h.includes('candidate name')) {
      return 92;
    }
    if (h.includes('name') || h === 'naam') {
      return 80;
    }
    return 0;
  }

  if (field === 'serialNumber') {
    if (h === 'serial number' || h === 'serial no' || h === 'sl no' || h === 's no' || h === 'sr no') {
      return 100;
    }
    if (h === 'slno' || h === 'sno' || h === 'srno' || h === 'serial' || h === 'sl') {
      return 95;
    }
    if (h.includes('serial') || h.includes('sl no') || h.includes('roll no') || h.includes('record no') || h.includes('reg no')) {
      return 85;
    }
    if (h === 'id' || h === 'no' || h === 'number') {
      return 45;
    }
    return 0;
  }

  if (field === 'gpWardName') {
    if (h === 'gp ward name' || h === 'gp ward' || h === 'gram panchayat' || h === 'gp name' || h === 'ward name') {
      return 100;
    }
    if (h.includes('gp') || h.includes('gram panchayat') || h.includes('panchayat') || h.includes('ward')) {
      return 90;
    }
    if (h.includes('municipality') || h.includes('block') || h.includes('locality') || h.includes('area') || h.includes('village')) {
      return 70;
    }
    return 0;
  }

  if (field === 'mobileNumber') {
    if (h === 'mobile number' || h === 'mobile no' || h === 'phone number' || h === 'phone no' || h === 'contact number') {
      return 100;
    }
    if (h === 'mobile' || h === 'phone' || h === 'contact' || h === 'mob' || h === 'cell' || h === 'whatsapp') {
      return 92;
    }
    if (h.includes('mobile') || h.includes('phone') || h.includes('contact') || h.includes('tel') || h.includes('whatsapp')) {
      return 80;
    }
    return 0;
  }

  return 0;
}

export function detectColumnMapping(headers: string[]): ColumnMapping {
  const fields: Array<keyof ColumnMapping> = ['name', 'serialNumber', 'gpWardName', 'mobileNumber'];
  const envOverrides: Record<keyof ColumnMapping, string> = {
    name: cleanEnv('SHEET_COLUMN_NAME'),
    serialNumber: cleanEnv('SHEET_COLUMN_SERIAL'),
    gpWardName: cleanEnv('SHEET_COLUMN_GP_WARD'),
    mobileNumber: cleanEnv('SHEET_COLUMN_MOBILE'),
  };

  const assigned: Partial<ColumnMapping> = {};
  const usedIndices = new Set<number>();

  // Apply explicit overrides first if configured
  for (const field of fields) {
    const override = envOverrides[field]?.trim();
    if (override) {
      const targetNorm = normalizeHeader(override);
      const foundIndex = headers.findIndex((h, idx) => !usedIndices.has(idx) && normalizeHeader(h) === targetNorm);
      if (foundIndex === -1) {
        throw new SheetIntegrationError(
          'MISSING_COLUMNS',
          `Configured column "${override}" for ${field} was not found in spreadsheet headers.`,
          500,
        );
      }
      assigned[field] = foundIndex;
      usedIndices.add(foundIndex);
    }
  }

  // Score remaining unassigned (field, colIndex) combinations
  const candidates: Array<{ field: keyof ColumnMapping; index: number; score: number }> = [];
  for (const field of fields) {
    if (assigned[field] !== undefined) continue;
    headers.forEach((header, index) => {
      if (usedIndices.has(index)) return;
      const score = scoreHeaderForField(header, field);
      if (score > 0) {
        candidates.push({ field, index, score });
      }
    });
  }

  candidates.sort((a, b) => b.score - a.score);

  for (const candidate of candidates) {
    if (assigned[candidate.field] !== undefined || usedIndices.has(candidate.index)) {
      continue;
    }
    assigned[candidate.field] = candidate.index;
    usedIndices.add(candidate.index);
  }

  if (
    assigned.name === undefined ||
    assigned.serialNumber === undefined ||
    assigned.gpWardName === undefined ||
    assigned.mobileNumber === undefined
  ) {
    const missing = fields.filter((f) => assigned[f] === undefined);
    console.error('[Sheets] Unable to map required columns:', { missing, headers });
    throw new SheetIntegrationError(
      'MISSING_COLUMNS',
      `Spreadsheet is missing recognizable columns for: ${missing.join(', ')}.`,
      500,
    );
  }

  return assigned as ColumnMapping;
}

function getServiceAccountCredentials(): { client_email: string; private_key: string } | null {
  const rawJson = cleanEnv('GOOGLE_SERVICE_ACCOUNT_JSON');
  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson) as { client_email?: string; private_key?: string };
      if (parsed.client_email && parsed.private_key) {
        return {
          client_email: parsed.client_email.trim(),
          private_key: parsed.private_key.replace(/\\n/g, '\n'),
        };
      }
    } catch (err) {
      console.error('[Sheets] Failed to parse GOOGLE_SERVICE_ACCOUNT_JSON:', err);
      throw new SheetIntegrationError('INVALID_CREDENTIALS', 'Server Google credentials are malformed.', 500);
    }
  }

  const email = cleanEnv('GOOGLE_SERVICE_ACCOUNT_EMAIL');
  const key = cleanEnv('GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY');
  if (email && key) {
    return {
      client_email: email,
      private_key: key.replace(/\\n/g, '\n'),
    };
  }

  return null;
}

async function parseGoogleApiError(res: Response): Promise<{ status?: string; message?: string }> {
  try {
    const body = (await res.json()) as {
      error?: { status?: string; message?: string };
    };
    return {
      status: body?.error?.status,
      message: body?.error?.message,
    };
  } catch {
    return {};
  }
}

function isOfficeDocumentError(statusCode: number, detail: { status?: string; message?: string }): boolean {
  if (statusCode !== 400) return false;
  const msg = (detail.message || '').toLowerCase();
  return (
    detail.status === 'FAILED_PRECONDITION' ||
    msg.includes('office file') ||
    msg.includes('not supported for this document') ||
    msg.includes('use the drive api')
  );
}

function extractSheetTabFromRange(explicitRange?: string): string | null {
  if (!explicitRange) return null;
  const bangIndex = explicitRange.indexOf('!');
  if (bangIndex === -1) return null;
  const rawTab = explicitRange.slice(0, bangIndex).trim();
  if (rawTab.startsWith("'") && rawTab.endsWith("'") && rawTab.length >= 2) {
    return rawTab.slice(1, -1).replace(/''/g, "'");
  }
  return rawTab || null;
}

function formatExcelCell(cell: ExcelJS.Cell): string {
  const val = cell.value;
  if (val === null || val === undefined) return '';
  if (typeof val === 'number') {
    // Preserve integer phone numbers / serial numbers without scientific notation
    return Number.isInteger(val) ? val.toFixed(0) : String(val);
  }
  if (typeof val === 'string' || typeof val === 'boolean') {
    return String(val);
  }
  return cell.text ?? '';
}

async function fetchOfficeFileViaDriveApi(
  spreadsheetId: string,
  explicitRange: string | undefined,
  headers: Record<string, string>,
  apiKey?: string,
): Promise<string[][]> {
  const baseDriveUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(spreadsheetId)}?alt=media`;
  const driveUrl = apiKey ? `${baseDriveUrl}&key=${encodeURIComponent(apiKey)}` : baseDriveUrl;

  const res = await fetch(driveUrl, {
    headers,
    signal: AbortSignal.timeout(20_000),
  });

  if (!res.ok) {
    const detail = await parseGoogleApiError(res);
    throw new SheetIntegrationError(
      'OFFICE_FILE_NOT_SUPPORTED',
      `Spreadsheet is an Excel (.xlsx) file and Drive API download failed (${res.status}${detail.status ? ` ${detail.status}` : ''}): ${detail.message || 'Save the file as a native Google Sheet (File -> Save as Google Sheets) or enable the Google Drive API.'}`,
      502,
    );
  }

  const arrayBuffer = await res.arrayBuffer();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(arrayBuffer);

  if (workbook.worksheets.length === 0) {
    throw new SheetIntegrationError('EMPTY_SHEET', 'No worksheets found in Excel workbook.', 502);
  }

  const requestedTab = extractSheetTabFromRange(explicitRange);
  const worksheet =
    (requestedTab ? workbook.getWorksheet(requestedTab) : undefined) ?? workbook.worksheets[0];

  const rows: string[][] = [];
  const colCount = Math.max(worksheet.columnCount, 1);

  worksheet.eachRow({ includeEmpty: false }, (row) => {
    const rowValues: string[] = [];
    for (let col = 1; col <= colCount; col += 1) {
      rowValues.push(formatExcelCell(row.getCell(col)));
    }
    if (rowValues.some((cell) => cell.trim().length > 0)) {
      rows.push(rowValues);
    }
  });

  return rows;
}

async function resolveSheetRange(
  spreadsheetId: string,
  gid: number | null,
  explicitRange: string | undefined,
  headers: Record<string, string>,
  apiKey?: string,
): Promise<{ range: string } | { officeFallbackRows: string[][] }> {
  const trimmedRange = explicitRange?.trim();
  if (trimmedRange) {
    return { range: trimmedRange };
  }

  if (gid === null || gid === 0) {
    return { range: 'A:ZZ' };
  }

  const baseMetaUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=sheets(properties(sheetId,title))`;
  const metaUrl = apiKey ? `${baseMetaUrl}&key=${encodeURIComponent(apiKey)}` : baseMetaUrl;
  const metaRes = await fetch(metaUrl, {
    headers,
    signal: AbortSignal.timeout(10_000),
  });

  if (metaRes.status === 403 || metaRes.status === 401) {
    throw new SheetIntegrationError('ACCESS_DENIED', 'Spreadsheet access denied.', 502);
  }
  if (metaRes.status === 404) {
    throw new SheetIntegrationError('SHEET_NOT_FOUND', 'Configured spreadsheet was not found.', 502);
  }
  if (!metaRes.ok) {
    const detail = await parseGoogleApiError(metaRes);
    if (isOfficeDocumentError(metaRes.status, detail)) {
      const officeFallbackRows = await fetchOfficeFileViaDriveApi(spreadsheetId, explicitRange, headers, apiKey);
      return { officeFallbackRows };
    }
    throw new SheetIntegrationError(
      'SHEETS_API_ERROR',
      `Google Sheets API error (${metaRes.status}${detail.status ? ` ${detail.status}` : ''}): ${detail.message || 'Metadata lookup failed'}`,
      502,
    );
  }

  const metaJson = (await metaRes.json()) as {
    sheets?: Array<{ properties?: { sheetId?: number; title?: string } }>;
  };
  const sheets = metaJson.sheets ?? [];
  if (sheets.length === 0) {
    throw new SheetIntegrationError('EMPTY_SHEET', 'No worksheets found in spreadsheet.', 502);
  }

  const matchedSheet = sheets.find((s) => s.properties?.sheetId === gid) ?? sheets[0];
  const title = matchedSheet?.properties?.title || 'Sheet1';
  const escapedTitle = `'${title.replace(/'/g, "''")}'`;
  return { range: `${escapedTitle}!A:ZZ` };
}

async function fetchValuesViaServiceAccount(
  spreadsheetId: string,
  gid: number | null,
  explicitRange: string | undefined,
  credentials: { client_email: string; private_key: string },
): Promise<string[][]> {
  const auth = new GoogleAuth({
    credentials,
    scopes: [
      'https://www.googleapis.com/auth/spreadsheets.readonly',
      'https://www.googleapis.com/auth/drive.readonly',
    ],
  });

  const client = await auth.getClient();
  const tokenResponse = await client.getAccessToken();
  const accessToken = tokenResponse.token;

  if (!accessToken) {
    throw new SheetIntegrationError('AUTH_FAILED', 'Unable to obtain Google Sheets access token.', 502);
  }

  const authHeaders = { Authorization: `Bearer ${accessToken}` };
  const resolved = await resolveSheetRange(spreadsheetId, gid, explicitRange, authHeaders);
  if ('officeFallbackRows' in resolved) {
    return resolved.officeFallbackRows;
  }

  const valuesUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(resolved.range)}?majorDimension=ROWS`;
  const valuesRes = await fetch(valuesUrl, {
    headers: authHeaders,
    signal: AbortSignal.timeout(12_000),
  });

  if (valuesRes.status === 403 || valuesRes.status === 401) {
    throw new SheetIntegrationError('ACCESS_DENIED', 'Spreadsheet access denied for service account.', 502);
  }
  if (valuesRes.status === 404) {
    throw new SheetIntegrationError('SHEET_NOT_FOUND', 'Configured spreadsheet was not found.', 502);
  }
  if (!valuesRes.ok) {
    const detail = await parseGoogleApiError(valuesRes);
    if (isOfficeDocumentError(valuesRes.status, detail)) {
      return fetchOfficeFileViaDriveApi(spreadsheetId, explicitRange, authHeaders);
    }
    throw new SheetIntegrationError(
      'SHEETS_API_ERROR',
      `Google Sheets values error (${valuesRes.status}${detail.status ? ` ${detail.status}` : ''}): ${detail.message || 'Values lookup failed'}`,
      502,
    );
  }

  const data = (await valuesRes.json()) as { values?: string[][] };
  return data.values ?? [];
}

async function fetchValuesViaApiKey(
  spreadsheetId: string,
  gid: number | null,
  explicitRange: string | undefined,
  apiKey: string,
): Promise<string[][]> {
  const resolved = await resolveSheetRange(spreadsheetId, gid, explicitRange, {}, apiKey);
  if ('officeFallbackRows' in resolved) {
    return resolved.officeFallbackRows;
  }

  const valuesUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(resolved.range)}?majorDimension=ROWS&key=${encodeURIComponent(apiKey)}`;
  const valuesRes = await fetch(valuesUrl, { signal: AbortSignal.timeout(12_000) });

  if (valuesRes.status === 403 || valuesRes.status === 401) {
    throw new SheetIntegrationError('ACCESS_DENIED', 'Spreadsheet access denied for API key.', 502);
  }
  if (valuesRes.status === 404) {
    throw new SheetIntegrationError('SHEET_NOT_FOUND', 'Configured spreadsheet was not found.', 502);
  }
  if (!valuesRes.ok) {
    const detail = await parseGoogleApiError(valuesRes);
    if (isOfficeDocumentError(valuesRes.status, detail)) {
      return fetchOfficeFileViaDriveApi(spreadsheetId, explicitRange, {}, apiKey);
    }
    throw new SheetIntegrationError(
      'SHEETS_API_ERROR',
      `Google Sheets values error (${valuesRes.status}${detail.status ? ` ${detail.status}` : ''}): ${detail.message || 'Values lookup failed'}`,
      502,
    );
  }

  const data = (await valuesRes.json()) as { values?: string[][] };
  return data.values ?? [];
}

async function fetchValuesViaAppsScript(scriptUrl: string, secret?: string): Promise<string[][]> {
  let parsed: URL;
  try {
    parsed = new URL(scriptUrl);
  } catch {
    throw new SheetIntegrationError('INVALID_CONFIG', 'Invalid Google Apps Script URL.', 500);
  }

  const allowedHosts = ['script.google.com', 'script.googleusercontent.com'];
  if (parsed.protocol !== 'https:' || !allowedHosts.includes(parsed.hostname)) {
    throw new SheetIntegrationError('INVALID_CONFIG', 'Apps Script URL must be an HTTPS script.google.com endpoint.', 500);
  }

  parsed.searchParams.set('action', 'dump');
  if (secret) {
    parsed.searchParams.set('token', secret);
  }

  const res = await fetch(parsed.toString(), {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(15_000),
  });

  if (!res.ok) {
    throw new SheetIntegrationError('APPS_SCRIPT_ERROR', `Google Apps Script returned HTTP ${res.status}.`, 502);
  }

  const payload = (await res.json()) as { ok?: boolean; values?: string[][]; error?: string };
  if (!payload.ok || !Array.isArray(payload.values)) {
    throw new SheetIntegrationError('APPS_SCRIPT_ERROR', payload.error || 'Unexpected Apps Script response.', 502);
  }

  return payload.values;
}

function buildRecordsFromRows(values: string[][]): IndexedRecord[] {
  if (values.length < 2) {
    return [];
  }

  const headers = values[0].map((cell) => String(cell ?? ''));
  const mapping = detectColumnMapping(headers);
  const records: IndexedRecord[] = [];

  for (let rowIndex = 1; rowIndex < values.length; rowIndex += 1) {
    const row = values[rowIndex];
    if (!Array.isArray(row)) continue;

    const rawName = String(row[mapping.name] ?? '').trim();
    const rawSerial = String(row[mapping.serialNumber] ?? '').trim();
    const rawGpWard = String(row[mapping.gpWardName] ?? '').trim();
    const rawMobile = String(row[mapping.mobileNumber] ?? '').trim();

    if (!rawName && !rawSerial && !rawGpWard) {
      continue;
    }

    records.push({
      id: `row-${rowIndex + 1}`,
      name: rawName,
      serialNumber: rawSerial || 'N/A',
      gpWardName: rawGpWard || 'N/A',
      normalizedName: normalizeText(rawName),
      normalizedGpWard: normalizeText(rawGpWard),
      normalizedMobile: rawMobile ? normalizeIndianMobile(rawMobile) : null,
    });
  }

  return records;
}

async function fetchAndCacheSheetData(): Promise<CachedSheetData> {
  const rawSheetId = cleanEnv('GOOGLE_SHEET_ID');
  const explicitRange = cleanEnv('GOOGLE_SHEET_RANGE');
  const appsScriptUrl = cleanEnv('GOOGLE_APPS_SCRIPT_URL');
  const appsScriptSecret = cleanEnv('APPS_SCRIPT_SECRET');
  const serviceAccount = getServiceAccountCredentials();
  const apiKey = cleanEnv('GOOGLE_SHEETS_API_KEY');

  let values: string[][];

  if (rawSheetId && serviceAccount) {
    const { spreadsheetId, gid } = extractSpreadsheetInfo(rawSheetId);
    values = await fetchValuesViaServiceAccount(spreadsheetId, gid, explicitRange, serviceAccount);
  } else if (rawSheetId && apiKey) {
    const { spreadsheetId, gid } = extractSpreadsheetInfo(rawSheetId);
    values = await fetchValuesViaApiKey(spreadsheetId, gid, explicitRange, apiKey);
  } else if (appsScriptUrl) {
    values = await fetchValuesViaAppsScript(appsScriptUrl, appsScriptSecret);
  } else {
    throw new SheetIntegrationError(
      'NOT_CONFIGURED',
      'Google Sheets connection is not configured yet on the server.',
      503,
    );
  }

  const records = buildRecordsFromRows(values);
  const freshData: CachedSheetData = {
    records,
    fetchedAt: Date.now(),
  };
  sheetCache = freshData;
  return freshData;
}

async function getSheetRecords(): Promise<IndexedRecord[]> {
  const now = Date.now();
  const ttlMs = getCacheTtlMs();

  if (sheetCache && now - sheetCache.fetchedAt < ttlMs) {
    return sheetCache.records;
  }

  if (!inflightFetch) {
    inflightFetch = fetchAndCacheSheetData().finally(() => {
      inflightFetch = null;
    });
  }

  try {
    const data = await inflightFetch;
    return data.records;
  } catch (err) {
    // Serve slightly stale cache only if live refresh temporarily fails and error isn't a config issue
    if (sheetCache && err instanceof SheetIntegrationError && err.statusCode >= 500 && err.code !== 'MISSING_COLUMNS') {
      console.warn('[Sheets] Live refresh failed, serving cached records temporarily:', err.code);
      return sheetCache.records;
    }
    throw err;
  }
}

export function isBackendConfigured(): boolean {
  const hasSheetId = Boolean(cleanEnv('GOOGLE_SHEET_ID'));
  const hasServiceAccount = Boolean(
    cleanEnv('GOOGLE_SERVICE_ACCOUNT_JSON') ||
      (cleanEnv('GOOGLE_SERVICE_ACCOUNT_EMAIL') && cleanEnv('GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY')),
  );
  const hasApiKey = Boolean(cleanEnv('GOOGLE_SHEETS_API_KEY'));
  const hasAppsScript = Boolean(cleanEnv('GOOGLE_APPS_SCRIPT_URL'));
  return (hasSheetId && (hasServiceAccount || hasApiKey)) || hasAppsScript;
}

export async function searchCitizenRecords(rawQuery: unknown): Promise<SearchResponsePayload> {
  const classification = validateAndClassifyQuery(rawQuery);
  if (!classification.valid) {
    throw new SheetIntegrationError(classification.code, classification.message, 400);
  }

  const records = await getSheetRecords();

  const rankedMatches: Array<{ score: number; record: IndexedRecord }> = [];

  if (classification.mode === 'mobile') {
    for (const record of records) {
      if (record.normalizedMobile && record.normalizedMobile === classification.normalized) {
        rankedMatches.push({ score: 10, record });
      }
    }
  } else {
    const { normalized, tokens } = classification;
    for (const record of records) {
      if (!record.normalizedName) continue;

      let matchScore = -1;
      if (record.normalizedName === normalized) {
        matchScore = 4;
      } else if (record.normalizedName.startsWith(normalized)) {
        matchScore = 3;
      } else if (record.normalizedName.includes(normalized)) {
        const wordMatch = record.normalizedName.split(' ').some((word) => word.startsWith(normalized));
        matchScore = wordMatch ? 2 : 1;
      } else if (tokens.length > 1 && tokens.every((token) => record.normalizedName.includes(token))) {
        matchScore = 0;
      }

      if (matchScore >= 0) {
        rankedMatches.push({ score: matchScore, record });
      }
    }

    rankedMatches.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.record.name.localeCompare(b.record.name);
    });
  }

  // Deduplicate matching records and strictly project only public fields (no mobile number!)
  const seenKeys = new Set<string>();
  const uniquePublicResults: PublicRecord[] = [];

  for (const { record } of rankedMatches) {
    const dedupeKey = `${record.normalizedName}|${record.serialNumber.toLowerCase()}|${record.normalizedGpWard}`;
    if (seenKeys.has(dedupeKey)) {
      continue;
    }
    seenKeys.add(dedupeKey);
    uniquePublicResults.push({
      id: record.id,
      name: record.name,
      serialNumber: record.serialNumber,
      gpWardName: record.gpWardName,
    });
  }

  const totalMatches = uniquePublicResults.length;
  const truncated = totalMatches > MAX_RESULTS;

  return {
    results: uniquePublicResults.slice(0, MAX_RESULTS),
    totalMatches,
    truncated,
    queryMode: classification.mode,
  };
}
