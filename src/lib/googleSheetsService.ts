import { SheetTabInfo, SpreadsheetFileMeta } from '../types/mpp';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const SHEETS_API_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';

export class GoogleApiError extends Error {
  status: number;
  reason?: string;
  details?: string;
  constructor(message: string, status: number, reason?: string, details?: string) {
    super(message);
    this.name = 'GoogleApiError';
    this.status = status;
    this.reason = reason;
    this.details = details;
  }
}

const MONTH_INDEX_MAP: Record<string, number> = {
  januari: 1,
  january: 1,
  jan: 1,
  februari: 2,
  february: 2,
  feb: 2,
  pebruari: 2,
  maret: 3,
  march: 3,
  mar: 3,
  april: 4,
  apr: 4,
  mei: 5,
  may: 5,
  juni: 6,
  june: 6,
  jun: 6,
  juli: 7,
  july: 7,
  jul: 7,
  agustus: 8,
  august: 8,
  agu: 8,
  ags: 8,
  aug: 8,
  september: 9,
  sep: 9,
  sept: 9,
  oktober: 10,
  october: 10,
  okt: 10,
  oct: 10,
  november: 11,
  nopember: 11,
  nov: 11,
  nop: 11,
  desember: 12,
  december: 12,
  des: 12,
  dec: 12,
};

export function classifySheetTab(title: string, index: number): SheetTabInfo['kind'] {
  const normalized = title.trim().toLowerCase();
  if (
    normalized === 'rekapitulasi' ||
    normalized === 'rekap' ||
    normalized.includes('rekapitulasi') ||
    normalized.includes('rekap') ||
    normalized === 'all' ||
    normalized === 'semua'
  ) {
    return 'rekapitulasi';
  }

  const monthOrder = extractMonthOrder(normalized);
  if (monthOrder !== undefined) {
    return 'month';
  }

  // Fallback: treat other non-config tabs carefully
  if (
    normalized.includes('master') ||
    normalized.includes('ref') ||
    normalized.includes('config') ||
    normalized.includes('petunjuk') ||
    normalized.includes('panduan')
  ) {
    return 'other';
  }

  return 'other';
}

export function extractMonthOrder(title: string): number | undefined {
  const tokens = title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  for (const token of tokens) {
    if (MONTH_INDEX_MAP[token] !== undefined) {
      const yearToken = tokens.find((t) => /^(20\d{2})$/.test(t));
      const yearOffset = yearToken ? parseInt(yearToken, 10) * 100 : 0;
      return yearOffset + MONTH_INDEX_MAP[token];
    }
  }
  return undefined;
}

export function extractSpreadsheetIdFromInput(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const urlMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (urlMatch && urlMatch[1]) {
    return urlMatch[1];
  }

  if (/^[a-zA-Z0-9-_]{20,}$/.test(trimmed)) {
    return trimmed;
  }

  return null;
}

async function fetchGoogleJson<T>(url: string, accessToken: string): Promise<T> {
  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
    cache: 'no-store',
  });

  if (!response.ok) {
    let message = `Permintaan Google API gagal (${response.status})`;
    let reason: string | undefined;
    let details: string | undefined;
    try {
      const errBody = await response.json();
      if (errBody?.error?.message) {
        message = errBody.error.message;
      }
      if (Array.isArray(errBody?.error?.errors) && errBody.error.errors[0]?.reason) {
        reason = errBody.error.errors[0].reason;
      }
      if (errBody?.error?.status) {
        details = errBody.error.status;
      }
    } catch {
      // ignore json parse error
    }
    throw new GoogleApiError(message, response.status, reason, details);
  }

  return response.json() as Promise<T>;
}

/**
 * Search Google Drive for files matching "MPP Semesta" (including Shared Drives and .xlsx files for diagnostics).
 */
export async function findMppSemestaSpreadsheets(
  accessToken: string,
  queryName = 'MPP Semesta'
): Promise<{
  googleSheets: SpreadsheetFileMeta[];
  excelFiles: SpreadsheetFileMeta[];
  recentSpreadsheets: SpreadsheetFileMeta[];
}> {
  const escaped = queryName.replace(/'/g, "\\'");
  const qMatch = `name contains '${escaped}' and trashed = false`;
  const paramsMatch = new URLSearchParams({
    q: qMatch,
    fields: 'files(id, name, mimeType, webViewLink, modifiedTime)',
    orderBy: 'modifiedTime desc',
    pageSize: '25',
    includeItemsFromAllDrives: 'true',
    supportsAllDrives: 'true',
  });

  const matchData = await fetchGoogleJson<{ files?: SpreadsheetFileMeta[] }>(
    `${DRIVE_API_BASE}/files?${paramsMatch.toString()}`,
    accessToken
  );

  const matchedFiles = matchData.files ?? [];
  const googleSheets = matchedFiles.filter(
    (f) => f.mimeType === 'application/vnd.google-apps.spreadsheet'
  );
  const excelFiles = matchedFiles.filter(
    (f) =>
      f.mimeType ===
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
      f.mimeType === 'application/vnd.ms-excel'
  );

  googleSheets.sort((a, b) => {
    const aExact = a.name.trim().toLowerCase() === queryName.toLowerCase() ? 1 : 0;
    const bExact = b.name.trim().toLowerCase() === queryName.toLowerCase() ? 1 : 0;
    if (aExact !== bExact) return bExact - aExact;
    return (b.modifiedTime ?? '').localeCompare(a.modifiedTime ?? '');
  });

  // Also fetch recent Google Spreadsheets if no exact match or to populate picker
  let recentSpreadsheets: SpreadsheetFileMeta[] = [];
  if (googleSheets.length === 0) {
    const paramsRecent = new URLSearchParams({
      q: "mimeType = 'application/vnd.google-apps.spreadsheet' and trashed = false",
      fields: 'files(id, name, mimeType, webViewLink, modifiedTime)',
      orderBy: 'modifiedTime desc',
      pageSize: '20',
      includeItemsFromAllDrives: 'true',
      supportsAllDrives: 'true',
    });
    const recentData = await fetchGoogleJson<{ files?: SpreadsheetFileMeta[] }>(
      `${DRIVE_API_BASE}/files?${paramsRecent.toString()}`,
      accessToken
    );
    recentSpreadsheets = recentData.files ?? [];
  }

  return {
    googleSheets,
    excelFiles,
    recentSpreadsheets,
  };
}

export async function getDriveFileMeta(
  accessToken: string,
  fileId: string
): Promise<SpreadsheetFileMeta | null> {
  const params = new URLSearchParams({
    fields: 'id, name, mimeType, webViewLink, modifiedTime',
    supportsAllDrives: 'true',
  });

  try {
    return await fetchGoogleJson<SpreadsheetFileMeta>(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?${params.toString()}`,
      accessToken
    );
  } catch (err) {
    // Re-throw 401 so auth refresh triggers, otherwise allow Sheets API to proceed independently
    if (err instanceof GoogleApiError && err.status === 401) {
      throw err;
    }
    return null;
  }
}

export async function getSpreadsheetStructure(
  accessToken: string,
  spreadsheetId: string
): Promise<{
  spreadsheetId: string;
  title: string;
  spreadsheetUrl: string;
  sheets: SheetTabInfo[];
}> {
  const params = new URLSearchParams({
    fields: 'spreadsheetId,properties.title,spreadsheetUrl,sheets.properties(sheetId,title,index)',
  });

  const data = await fetchGoogleJson<{
    spreadsheetId: string;
    properties?: { title?: string };
    spreadsheetUrl?: string;
    sheets?: Array<{
      properties?: { sheetId?: number; title?: string; index?: number };
    }>;
  }>(`${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}?${params.toString()}`, accessToken);

  const rawSheets = data.sheets ?? [];
  const tabs: SheetTabInfo[] = rawSheets.map((s, idx) => {
    const title = s.properties?.title ?? `Sheet ${idx + 1}`;
    const index = s.properties?.index ?? idx;
    const kind = classifySheetTab(title, index);
    const monthOrder = kind === 'month' ? extractMonthOrder(title) : undefined;
    return {
      sheetId: s.properties?.sheetId ?? idx,
      title,
      index,
      kind,
      monthOrder,
    };
  });

  return {
    spreadsheetId: data.spreadsheetId,
    title: data.properties?.title ?? 'MPP Semesta',
    spreadsheetUrl:
      data.spreadsheetUrl ?? `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
    sheets: tabs,
  };
}

export async function getSheetValues(
  accessToken: string,
  spreadsheetId: string,
  sheetTitle: string
): Promise<string[][]> {
  // Quote sheet title safely for A1 notation
  const escapedTitle = sheetTitle.replace(/'/g, "''");
  const range = `'${escapedTitle}'`;
  const params = new URLSearchParams({
    majorDimension: 'ROWS',
    valueRenderOption: 'FORMATTED_VALUE',
  });

  const data = await fetchGoogleJson<{ values?: string[][] }>(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?${params.toString()}`,
    accessToken
  );

  return data.values ?? [];
}

function parseCsvRows(csvText: string): string[][] {
  const text = csvText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') {
        i += 1;
      }
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

function decodeJsStringLiteral(escaped: string): string {
  try {
    return JSON.parse(`"${escaped.replace(/\n/g, '\\n').replace(/\r/g, '\\r')}"`) as string;
  } catch {
    return escaped;
  }
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

export interface DirectPublicSpreadsheetResult {
  spreadsheetId: string;
  title: string;
  webViewLink: string;
  sheets: SheetTabInfo[];
  valuesByTitle: Record<string, string[][]>;
  syncedAt: string;
}

/**
 * Fetches a publicly shared Google Spreadsheet ("Anyone with the link can view")
 * directly from the browser via CORS-enabled Google Sheets endpoints (/htmlview + /gviz/tq).
 * Works on static hosts (Vercel, Firebase Hosting, etc.) with zero backend required.
 */
export async function fetchPublicSpreadsheetDirect(
  spreadsheetInput: string
): Promise<DirectPublicSpreadsheetResult> {
  const spreadsheetId = extractSpreadsheetIdFromInput(spreadsheetInput);
  if (!spreadsheetId) {
    throw new Error('Format link atau ID Google Spreadsheet tidak valid.');
  }

  const cacheBust = Date.now();
  const htmlUrl = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(
    spreadsheetId
  )}/htmlview?_t=${cacheBust}`;

  const htmlRes = await fetch(htmlUrl, { mode: 'cors' });
  if (htmlRes.status === 401 || htmlRes.status === 403 || htmlRes.status === 404) {
    throw new Error(
      'Spreadsheet masih bersifat Private atau tidak ditemukan. Ubah setelan Bagikan di Google Sheets menjadi "Siapa saja yang memiliki link dapat melihat".'
    );
  }
  if (!htmlRes.ok) {
    throw new Error(`Gagal mengakses Google Spreadsheet (HTTP ${htmlRes.status}).`);
  }

  const html = await htmlRes.text();
  if (
    html.includes('ServiceLogin') ||
    html.includes('accounts.google.com/v3/signin') ||
    html.includes('accounts.google.com/ServiceLogin')
  ) {
    throw new Error(
      'Spreadsheet masih bersifat Private. Ubah setelan Bagikan di Google Sheets menjadi "Siapa saja yang memiliki link dapat melihat".'
    );
  }

  const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
  const rawPageTitle = titleMatch ? decodeHtmlEntities(titleMatch[1]).trim() : 'MPP Semesta';
  const cleanTitle =
    rawPageTitle.replace(/\s*-\s*Google (?:Sheets|Spreadsheet)\s*$/i, '').trim() || 'MPP Semesta';

  const parsedTabs: Array<{ gid: number; title: string }> = [];
  const seenTitles = new Set<string>();

  const itemsRegex =
    /items\.push\(\s*\{[\s\S]*?name:\s*"((?:[^"\\]|\\.)*)"[\s\S]*?gid:\s*"(\d+)"[\s\S]*?\}\s*\)/g;
  let match: RegExpExecArray | null;
  while ((match = itemsRegex.exec(html)) !== null) {
    const tabTitle = decodeJsStringLiteral(match[1]).trim();
    const gid = parseInt(match[2], 10);
    if (tabTitle && !seenTitles.has(tabTitle)) {
      seenTitles.add(tabTitle);
      parsedTabs.push({ gid: Number.isFinite(gid) ? gid : parsedTabs.length, title: tabTitle });
    }
  }

  if (parsedTabs.length === 0) {
    const menuRegex = /id="sheet-button-(\d+)"[^>]*>\s*<a[^>]*>([^<]+)<\/a>/gi;
    while ((match = menuRegex.exec(html)) !== null) {
      const gid = parseInt(match[1], 10);
      const tabTitle = decodeHtmlEntities(match[2]).trim();
      if (tabTitle && !seenTitles.has(tabTitle)) {
        seenTitles.add(tabTitle);
        parsedTabs.push({ gid: Number.isFinite(gid) ? gid : parsedTabs.length, title: tabTitle });
      }
    }
  }

  if (parsedTabs.length === 0) {
    parsedTabs.push({ gid: 0, title: 'Rekapitulasi' });
  }

  const tabs: SheetTabInfo[] = parsedTabs.map((t, idx) => {
    const kind = classifySheetTab(t.title, idx);
    const monthOrder = kind === 'month' ? extractMonthOrder(t.title) : undefined;
    return {
      sheetId: t.gid,
      title: t.title,
      index: idx,
      kind,
      monthOrder,
    };
  });

  const valuesByTitle: Record<string, string[][]> = {};
  const queue = [...tabs];
  const workers = Array.from({ length: Math.min(4, queue.length) }, async () => {
    while (queue.length > 0) {
      const tab = queue.shift();
      if (!tab) break;
      const csvUrl = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(
        spreadsheetId
      )}/gviz/tq?tqx=out:csv&gid=${encodeURIComponent(String(tab.sheetId))}&_t=${cacheBust}`;
      const csvRes = await fetch(csvUrl, { mode: 'cors' });
      if (!csvRes.ok) {
        continue;
      }
      const csvText = await csvRes.text();
      valuesByTitle[tab.title] = parseCsvRows(csvText);
    }
  });
  await Promise.all(workers);

  if (Object.keys(valuesByTitle).length === 0) {
    throw new Error(
      'Data sheet tidak dapat dibaca. Pastikan link Google Spreadsheet dibagikan sebagai "Siapa saja yang memiliki link dapat melihat".'
    );
  }

  return {
    spreadsheetId,
    title: cleanTitle,
    webViewLink: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
    sheets: tabs,
    valuesByTitle,
    syncedAt: new Date().toISOString(),
  };
}
