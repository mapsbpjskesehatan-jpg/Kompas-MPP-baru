import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000; // 5 minutes
const RATE_LIMIT_MAX_ATTEMPTS = 15;

// Session signing key from process.env with CSPRNG in-memory fallback
const SESSION_SECRET =
  process.env.SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

interface StoredCredential {
  username: string;
  salt: string;
  hashHex: string;
  algorithm: 'scrypt' | 'pbkdf2_sha256';
  iterations?: number;
  source: 'claimed' | 'cloud_firestore';
  updatedAt?: string;
}

interface SessionRecord {
  username: string;
  expiresAt: number;
}

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

// In-memory + hash-only persisted store for Single Login credential (overridden whenever env password is set)
let claimedCredential: StoredCredential | null = null;
const activeSessions = new Map<string, SessionRecord>();
const loginAttempts = new Map<string, RateLimitBucket>();

function safeStringEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function hashPasswordScrypt(password: string, salt: string): Buffer {
  return crypto.scryptSync(password, salt, 64);
}

function hashPasswordPbkdf2Hex(
  password: string,
  saltHex: string,
  iterations = 100_000
): string {
  return crypto
    .pbkdf2Sync(
      Buffer.from(password, 'utf8'),
      Buffer.from(saltHex, 'hex'),
      iterations,
      32,
      'sha256'
    )
    .toString('hex');
}

function verifyStoredCredential(rawPassword: string, cred: StoredCredential): boolean {
  if (cred.algorithm === 'pbkdf2_sha256') {
    const iterations =
      typeof cred.iterations === 'number' && Number.isFinite(cred.iterations)
        ? Math.max(100_000, Math.min(600_000, Math.round(cred.iterations)))
        : 100_000;
    const actualHex = hashPasswordPbkdf2Hex(rawPassword, cred.salt, iterations);
    return safeStringEqual(actualHex.toLowerCase(), cred.hashHex.toLowerCase());
  }
  const actualBuf = hashPasswordScrypt(rawPassword, cred.salt);
  const expectedBuf = Buffer.from(cred.hashHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function getEnvCredential(): { username: string; password: string } | null {
  const envPassword = process.env.APP_LOGIN_PASSWORD;
  if (!envPassword || envPassword.length === 0) {
    return null;
  }
  const envUsername = process.env.APP_LOGIN_USERNAME?.trim() || 'KompasMPP';
  return {
    username: envUsername,
    password: envPassword,
  };
}

function getAuthMode(): 'env' | 'claimed' | 'unconfigured' {
  if (getEnvCredential()) return 'env';
  if (claimedCredential) return 'claimed';
  return 'unconfigured';
}

function getUsernameHint(): string {
  const envCred = getEnvCredential();
  if (envCred) return envCred.username;
  if (claimedCredential) return claimedCredential.username;
  return process.env.APP_LOGIN_USERNAME?.trim() || 'KompasMPP';
}

function createSignedToken(username: string): string {
  const now = Date.now();
  const jti = crypto.randomUUID();
  const expiresAt = now + SESSION_TTL_MS;

  // Prune expired sessions opportunistically
  for (const [id, rec] of activeSessions.entries()) {
    if (rec.expiresAt <= now) {
      activeSessions.delete(id);
    }
  }
  activeSessions.set(jti, { username, expiresAt });

  const payload = Buffer.from(
    JSON.stringify({
      sub: username,
      jti,
      iat: now,
      exp: expiresAt,
    }),
    'utf8'
  ).toString('base64url');

  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('base64url');

  return `${payload}.${sig}`;
}

function verifyBearerToken(
  authHeader: string | undefined
): { username: string; jti: string } | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = authHeader.slice(7).trim();
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;

  const payloadB64 = token.slice(0, dotIdx);
  const sigB64 = token.slice(dotIdx + 1);
  if (!payloadB64 || !sigB64) return null;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');

  if (!safeStringEqual(sigB64, expectedSig)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8')
    ) as { sub?: unknown; jti?: unknown; exp?: unknown };

    if (
      typeof parsed.sub !== 'string' ||
      typeof parsed.jti !== 'string' ||
      typeof parsed.exp !== 'number'
    ) {
      return null;
    }

    if (parsed.exp <= Date.now()) {
      activeSessions.delete(parsed.jti);
      return null;
    }

    const session = activeSessions.get(parsed.jti);
    if (!session || session.expiresAt <= Date.now()) {
      activeSessions.delete(parsed.jti);
      return null;
    }

    return { username: parsed.sub, jti: parsed.jti };
  } catch {
    return null;
  }
}

function checkRateLimit(clientKey: string): boolean {
  const now = Date.now();
  const bucket = loginAttempts.get(clientKey);
  if (!bucket || bucket.resetAt <= now) {
    loginAttempts.set(clientKey, {
      count: 1,
      resetAt: now + RATE_LIMIT_WINDOW_MS,
    });
    return true;
  }
  if (bucket.count >= RATE_LIMIT_MAX_ATTEMPTS) {
    return false;
  }
  bucket.count += 1;
  return true;
}

function clearRateLimit(clientKey: string): void {
  loginAttempts.delete(clientKey);
}

// ============================================================================
// Cross-User Spreadsheet Sync & Snapshot Store
// ============================================================================

interface ServerSheetTabInfo {
  sheetId: number;
  title: string;
  index: number;
  kind: 'rekapitulasi' | 'month' | 'other';
  monthOrder?: number;
}

interface ServerManualEntry {
  entryId: string;
  sheetTitle: string;
  wilayahKerja: string;
  namaMpp: string;
  statusPetugas: 'Onsite' | 'Tidak Ada';
  statusPks: 'Ada PKS' | 'Tidak Ada PKS' | 'Progress PKS';
  jumlahTransaksi: number;
  jenisPeserta: string;
  jenisLayanan: string;
  catatan: string;
}

interface ServerSpreadsheetSnapshot {
  spreadsheetId: string;
  title: string;
  webViewLink: string;
  modifiedTime?: string;
  sheets: ServerSheetTabInfo[];
  valuesByTitle: Record<string, string[][]>;
  manualEntries?: ServerManualEntry[];
  syncedAt: string;
  syncedBy: string;
  isPublicSource?: boolean;
}

const DATA_DIR = path.resolve(__dirname, '.data');
const SNAPSHOT_FILE = path.resolve(DATA_DIR, 'mpp-snapshot.json');
const AUTH_CREDENTIAL_FILE = path.resolve(DATA_DIR, 'mpp-auth-credential.json');
const FIREBASE_CONFIG_FILE = path.resolve(__dirname, 'firebase-applet-config.json');
const ADMIN_EMAIL = 'maps.bpjskesehatan@gmail.com';
const LIVE_CACHE_TTL_MS = 15_000;
const FETCH_TIMEOUT_MS = 15_000;

let firebaseProjectId = '';
let firebaseCertCache: { certs: Record<string, string>; expiresAt: number } | null = null;

async function loadFirebaseProjectId(): Promise<void> {
  try {
    const raw = await fs.readFile(FIREBASE_CONFIG_FILE, 'utf8');
    const parsed = JSON.parse(raw) as { projectId?: unknown };
    if (typeof parsed.projectId === 'string' && parsed.projectId.trim()) {
      firebaseProjectId = parsed.projectId.trim();
    }
  } catch {
    // Non-fatal if config file is missing
  }
}

async function fetchGoogleFirebaseCerts(): Promise<Record<string, string>> {
  if (firebaseCertCache && Date.now() < firebaseCertCache.expiresAt) {
    return firebaseCertCache.certs;
  }
  const res = await fetchWithTimeout(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com',
    { headers: { Accept: 'application/json' } }
  );
  if (!res.ok) {
    throw new Error('FIREBASE_CERTS_UNAVAILABLE');
  }
  const certs = (await res.json()) as Record<string, string>;
  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const ttlMs = maxAgeMatch ? Math.max(60, parseInt(maxAgeMatch[1], 10)) * 1000 : 3600_000;
  firebaseCertCache = {
    certs,
    expiresAt: Date.now() + ttlMs,
  };
  return certs;
}

async function verifyFirebaseIdToken(
  idToken: string
): Promise<{ uid: string; email: string; emailVerified: boolean } | null> {
  if (!firebaseProjectId || typeof idToken !== 'string') return null;
  const parts = idToken.trim().split('.');
  if (parts.length !== 3) return null;

  const [headerB64, payloadB64, sigB64] = parts;
  if (!headerB64 || !payloadB64 || !sigB64) return null;

  try {
    const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    if (header.alg !== 'RS256' || !header.kid) return null;

    const certs = await fetchGoogleFirebaseCerts();
    const certPem = certs[header.kid];
    if (!certPem) return null;

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const sigValid = verifier.verify(certPem, Buffer.from(sigB64, 'base64url'));
    if (!sigValid) return null;

    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      aud?: unknown;
      iss?: unknown;
      sub?: unknown;
      exp?: unknown;
      iat?: unknown;
      email?: unknown;
      email_verified?: unknown;
    };

    const nowSec = Math.floor(Date.now() / 1000);
    if (payload.aud !== firebaseProjectId) return null;
    if (payload.iss !== `https://securetoken.google.com/${firebaseProjectId}`) return null;
    if (typeof payload.sub !== 'string' || !payload.sub) return null;
    if (typeof payload.exp !== 'number' || payload.exp <= nowSec) return null;
    if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) return null;
    if (typeof payload.email !== 'string' || payload.email_verified !== true) return null;

    return {
      uid: payload.sub,
      email: payload.email.toLowerCase(),
      emailVerified: true,
    };
  } catch {
    return null;
  }
}

async function loadAuthCredentialFromDisk(): Promise<void> {
  try {
    const content = await fs.readFile(AUTH_CREDENTIAL_FILE, 'utf8');
    const parsed = JSON.parse(content) as Partial<StoredCredential>;
    if (
      typeof parsed.username === 'string' &&
      /^[a-zA-Z0-9_.\-]{3,64}$/.test(parsed.username) &&
      typeof parsed.salt === 'string' &&
      /^[a-fA-F0-9]{16,128}$/.test(parsed.salt) &&
      typeof parsed.hashHex === 'string' &&
      /^[a-fA-F0-9]{32,256}$/.test(parsed.hashHex) &&
      parsed.algorithm === 'pbkdf2_sha256'
    ) {
      claimedCredential = {
        username: parsed.username,
        salt: parsed.salt.toLowerCase(),
        hashHex: parsed.hashHex.toLowerCase(),
        algorithm: 'pbkdf2_sha256',
        iterations:
          typeof parsed.iterations === 'number' &&
          parsed.iterations >= 100_000 &&
          parsed.iterations <= 600_000
            ? Math.round(parsed.iterations)
            : 100_000,
        source: parsed.source === 'cloud_firestore' ? 'cloud_firestore' : 'claimed',
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : undefined,
      };
    }
  } catch {
    // No persisted hashed credential on disk yet
  }
}

async function persistAuthCredentialToDisk(cred: StoredCredential): Promise<void> {
  try {
    await fs.mkdir(DATA_DIR, { recursive: true });
    const tempFile = path.resolve(DATA_DIR, `mpp-auth-credential.${process.pid}.tmp`);
    await fs.writeFile(tempFile, JSON.stringify(cred), 'utf8');
    await fs.rename(tempFile, AUTH_CREDENTIAL_FILE);
  } catch (err) {
    console.warn('Gagal menyimpan hash kredensial:', err instanceof Error ? err.message : err);
  }
}

let savedSnapshot: ServerSpreadsheetSnapshot | null = null;
let liveFetchCache: {
  spreadsheetId: string;
  fetchedAt: number;
  data: ServerSpreadsheetSnapshot;
} | null = null;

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

function extractMonthOrderServer(title: string): number | undefined {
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

function classifySheetTabServer(title: string): ServerSheetTabInfo['kind'] {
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
  if (extractMonthOrderServer(normalized) !== undefined) {
    return 'month';
  }
  return 'other';
}

function extractValidSpreadsheetId(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!trimmed || trimmed.length > 512) return null;

  const urlMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]{20,100})/);
  if (urlMatch && urlMatch[1]) {
    return urlMatch[1];
  }
  if (/^[a-zA-Z0-9-_]{20,100}$/.test(trimmed)) {
    return trimmed;
  }
  return null;
}

function sanitizeValuesMatrix(raw: unknown): string[][] {
  if (!Array.isArray(raw)) return [];
  const maxRows = Math.min(raw.length, 25000);
  const rows: string[][] = [];
  for (let i = 0; i < maxRows; i += 1) {
    const row = raw[i];
    if (!Array.isArray(row)) continue;
    const maxCols = Math.min(row.length, 200);
    const cleanedRow: string[] = [];
    for (let j = 0; j < maxCols; j += 1) {
      const cell = row[j];
      cleanedRow.push(cell === null || cell === undefined ? '' : String(cell));
    }
    rows.push(cleanedRow);
  }
  return rows;
}

function sanitizeSheetTabs(raw: unknown): ServerSheetTabInfo[] {
  if (!Array.isArray(raw)) return [];
  const tabs: ServerSheetTabInfo[] = [];
  for (let idx = 0; idx < Math.min(raw.length, 100); idx += 1) {
    const item = raw[idx] as Record<string, unknown> | null;
    if (!item || typeof item !== 'object') continue;
    const title = typeof item.title === 'string' ? item.title.trim().slice(0, 150) : '';
    if (!title) continue;
    const kind = classifySheetTabServer(title);
    const monthOrder = kind === 'month' ? extractMonthOrderServer(title) : undefined;
    tabs.push({
      sheetId: typeof item.sheetId === 'number' && Number.isFinite(item.sheetId) ? item.sheetId : idx,
      title,
      index: typeof item.index === 'number' && Number.isFinite(item.index) ? item.index : idx,
      kind,
      monthOrder,
    });
  }
  return tabs;
}

function sanitizeManualEntries(raw: unknown): ServerManualEntry[] {
  if (!Array.isArray(raw)) return [];
  const list: ServerManualEntry[] = [];
  for (let i = 0; i < Math.min(raw.length, 500); i += 1) {
    const item = raw[i] as Record<string, unknown> | null;
    if (!item || typeof item !== 'object') continue;
    const entryId = typeof item.entryId === 'string' ? item.entryId.trim().slice(0, 128) : '';
    const wilayahKerja =
      typeof item.wilayahKerja === 'string' ? item.wilayahKerja.trim().slice(0, 160) : '';
    const namaMpp = typeof item.namaMpp === 'string' ? item.namaMpp.trim().slice(0, 200) : '';
    if (!entryId || !wilayahKerja || !namaMpp) continue;
    const jumlahNum =
      typeof item.jumlahTransaksi === 'number' && Number.isFinite(item.jumlahTransaksi)
        ? Math.max(0, Math.min(10_000_000, Math.round(item.jumlahTransaksi)))
        : 0;
    list.push({
      entryId,
      sheetTitle:
        typeof item.sheetTitle === 'string' && item.sheetTitle.trim()
          ? item.sheetTitle.trim().slice(0, 150)
          : 'Rekapitulasi',
      wilayahKerja,
      namaMpp,
      statusPetugas: item.statusPetugas === 'Tidak Ada' ? 'Tidak Ada' : 'Onsite',
      statusPks:
        item.statusPks === 'Tidak Ada PKS' || item.statusPks === 'Progress PKS'
          ? item.statusPks
          : 'Ada PKS',
      jumlahTransaksi: jumlahNum,
      jenisPeserta:
        typeof item.jenisPeserta === 'string' && item.jenisPeserta.trim()
          ? item.jenisPeserta.trim().slice(0, 100)
          : 'PBPU',
      jenisLayanan:
        typeof item.jenisLayanan === 'string' && item.jenisLayanan.trim()
          ? item.jenisLayanan.trim().slice(0, 120)
          : 'Permintaan Informasi',
      catatan: typeof item.catatan === 'string' ? item.catatan.trim().slice(0, 500) : '',
    });
  }
  return list;
}

async function loadSnapshotFromDisk(): Promise<void> {
  try {
    const content = await fs.readFile(SNAPSHOT_FILE, 'utf8');
    const parsed = JSON.parse(content) as Partial<ServerSpreadsheetSnapshot>;
    const validId = extractValidSpreadsheetId(parsed.spreadsheetId);
    if (!validId || !Array.isArray(parsed.sheets) || typeof parsed.valuesByTitle !== 'object') {
      return;
    }
    savedSnapshot = {
      spreadsheetId: validId,
      title: typeof parsed.title === 'string' && parsed.title ? parsed.title : 'MPP Semesta',
      webViewLink:
        typeof parsed.webViewLink === 'string' &&
        parsed.webViewLink.startsWith('https://docs.google.com/spreadsheets/')
          ? parsed.webViewLink
          : `https://docs.google.com/spreadsheets/d/${validId}/edit`,
      modifiedTime: typeof parsed.modifiedTime === 'string' ? parsed.modifiedTime : undefined,
      sheets: sanitizeSheetTabs(parsed.sheets),
      valuesByTitle: parsed.valuesByTitle as Record<string, string[][]>,
      manualEntries: sanitizeManualEntries(parsed.manualEntries),
      syncedAt: typeof parsed.syncedAt === 'string' ? parsed.syncedAt : new Date().toISOString(),
      syncedBy: typeof parsed.syncedBy === 'string' ? parsed.syncedBy : 'KompasMPP',
      isPublicSource: Boolean(parsed.isPublicSource),
    };
  } catch {
    // No existing snapshot on disk yet
  }
}

async function persistSnapshotToDisk(snapshot: ServerSpreadsheetSnapshot): Promise<void> {
  try {
    await fs.mkdir(DATA_DIR, { recursive: true });
    const tempFile = path.resolve(DATA_DIR, `mpp-snapshot.${process.pid}.tmp`);
    await fs.writeFile(tempFile, JSON.stringify(snapshot), 'utf8');
    await fs.rename(tempFile, SNAPSHOT_FILE);
  } catch (err) {
    console.warn('Gagal menyimpan snapshot lokal:', err instanceof Error ? err.message : err);
  }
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

async function fetchWithTimeout(url: string, init: RequestInit = {}): Promise<globalThis.Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetch(url, {
      ...init,
      redirect: 'manual',
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchLiveSpreadsheetWithApiKey(
  spreadsheetId: string,
  apiKey: string
): Promise<ServerSpreadsheetSnapshot> {
  const metaParams = new URLSearchParams({
    fields: 'spreadsheetId,properties.title,spreadsheetUrl,sheets.properties(sheetId,title,index)',
  });
  const metaUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}?${metaParams.toString()}`;

  const metaRes = await fetchWithTimeout(metaUrl, {
    headers: { 'X-Goog-Api-Key': apiKey },
  });
  if (metaRes.status === 401 || metaRes.status === 403 || metaRes.status === 404) {
    throw new Error('PRIVATE_OR_INACCESSIBLE');
  }
  if (!metaRes.ok) {
    throw new Error(`GOOGLE_API_ERROR_${metaRes.status}`);
  }

  const metaJson = (await metaRes.json()) as {
    spreadsheetId?: string;
    properties?: { title?: string };
    spreadsheetUrl?: string;
    sheets?: Array<{ properties?: { sheetId?: number; title?: string; index?: number } }>;
  };

  const tabs: ServerSheetTabInfo[] = (metaJson.sheets ?? []).map((s, idx) => {
    const title = s.properties?.title ?? `Sheet ${idx + 1}`;
    const index = s.properties?.index ?? idx;
    const kind = classifySheetTabServer(title);
    const monthOrder = kind === 'month' ? extractMonthOrderServer(title) : undefined;
    return {
      sheetId: s.properties?.sheetId ?? idx,
      title,
      index,
      kind,
      monthOrder,
    };
  });

  const valuesByTitle: Record<string, string[][]> = {};
  if (tabs.length > 0) {
    // Batch fetch in groups of 15 ranges
    for (let i = 0; i < tabs.length; i += 15) {
      const chunk = tabs.slice(i, i + 15);
      const batchParams = new URLSearchParams({
        majorDimension: 'ROWS',
        valueRenderOption: 'FORMATTED_VALUE',
      });
      for (const tab of chunk) {
        const escapedTitle = tab.title.replace(/'/g, "''");
        batchParams.append('ranges', `'${escapedTitle}'`);
      }
      const batchUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId
      )}/values:batchGet?${batchParams.toString()}`;
      const batchRes = await fetchWithTimeout(batchUrl, {
        headers: { 'X-Goog-Api-Key': apiKey },
      });
      if (!batchRes.ok) {
        throw new Error(`GOOGLE_API_BATCH_ERROR_${batchRes.status}`);
      }
      const batchJson = (await batchRes.json()) as {
        valueRanges?: Array<{ values?: string[][] }>;
      };
      const valueRanges = batchJson.valueRanges ?? [];
      chunk.forEach((tab, idx) => {
        valuesByTitle[tab.title] = sanitizeValuesMatrix(valueRanges[idx]?.values ?? []);
      });
    }
  }

  return {
    spreadsheetId: metaJson.spreadsheetId || spreadsheetId,
    title: metaJson.properties?.title || 'MPP Semesta',
    webViewLink:
      metaJson.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
    sheets: tabs,
    valuesByTitle,
    syncedAt: new Date().toISOString(),
    syncedBy: 'Google Sheets API (Server)',
    isPublicSource: true,
  };
}

async function fetchLivePublicSpreadsheet(
  spreadsheetId: string
): Promise<ServerSpreadsheetSnapshot> {
  const htmlUrl = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(
    spreadsheetId
  )}/htmlview`;
  const htmlRes = await fetchWithTimeout(htmlUrl, {
    headers: { Accept: 'text/html' },
  });

  // Google redirects private sheets (302) to accounts.google.com
  if (htmlRes.status >= 300 && htmlRes.status < 400) {
    throw new Error('PRIVATE_OR_INACCESSIBLE');
  }
  if (htmlRes.status === 401 || htmlRes.status === 403 || htmlRes.status === 404) {
    throw new Error('PRIVATE_OR_INACCESSIBLE');
  }
  if (!htmlRes.ok) {
    throw new Error(`PUBLIC_FETCH_ERROR_${htmlRes.status}`);
  }

  const html = await htmlRes.text();
  if (html.includes('ServiceLogin') || html.includes('accounts.google.com/v3/signin')) {
    throw new Error('PRIVATE_OR_INACCESSIBLE');
  }

  const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
  const rawPageTitle = titleMatch ? decodeHtmlEntities(titleMatch[1]).trim() : 'MPP Semesta';
  const cleanTitle = rawPageTitle.replace(/\s*-\s*Google (?:Sheets|Spreadsheet)\s*$/i, '').trim() || 'MPP Semesta';

  const parsedTabs: Array<{ gid: number; title: string }> = [];
  const seenTitles = new Set<string>();

  // Parse JS tab definitions: items.push({name: "...", pageUrl: "...", gid: "..."})
  const itemsRegex = /items\.push\(\s*\{[\s\S]*?name:\s*"((?:[^"\\]|\\.)*)"[\s\S]*?gid:\s*"(\d+)"[\s\S]*?\}\s*\)/g;
  let m: RegExpExecArray | null;
  while ((m = itemsRegex.exec(html)) !== null) {
    const tabTitle = decodeJsStringLiteral(m[1]).trim();
    const gid = parseInt(m[2], 10);
    if (tabTitle && !seenTitles.has(tabTitle)) {
      seenTitles.add(tabTitle);
      parsedTabs.push({ gid: Number.isFinite(gid) ? gid : parsedTabs.length, title: tabTitle });
    }
  }

  // Fallback: parse #sheet-menu anchor text
  if (parsedTabs.length === 0) {
    const menuRegex = /id="sheet-button-(\d+)"[^>]*>\s*<a[^>]*>([^<]+)<\/a>/gi;
    while ((m = menuRegex.exec(html)) !== null) {
      const gid = parseInt(m[1], 10);
      const tabTitle = decodeHtmlEntities(m[2]).trim();
      if (tabTitle && !seenTitles.has(tabTitle)) {
        seenTitles.add(tabTitle);
        parsedTabs.push({ gid: Number.isFinite(gid) ? gid : parsedTabs.length, title: tabTitle });
      }
    }
  }

  if (parsedTabs.length === 0) {
    parsedTabs.push({ gid: 0, title: 'Rekapitulasi' });
  }

  const tabs: ServerSheetTabInfo[] = parsedTabs.map((t, idx) => {
    const kind = classifySheetTabServer(t.title);
    const monthOrder = kind === 'month' ? extractMonthOrderServer(t.title) : undefined;
    return {
      sheetId: t.gid,
      title: t.title,
      index: idx,
      kind,
      monthOrder,
    };
  });

  const valuesByTitle: Record<string, string[][]> = {};
  // Fetch CSV per sheet tab (up to 4 concurrent)
  const queue = [...tabs];
  const workers = Array.from({ length: Math.min(4, queue.length) }, async () => {
    while (queue.length > 0) {
      const tab = queue.shift();
      if (!tab) break;
      const csvUrl = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(
        spreadsheetId
      )}/gviz/tq?tqx=out:csv&gid=${encodeURIComponent(String(tab.sheetId))}`;
      const csvRes = await fetchWithTimeout(csvUrl, {
        headers: { Accept: 'text/csv' },
      });
      if (csvRes.status >= 300 && csvRes.status < 400) {
        throw new Error('PRIVATE_OR_INACCESSIBLE');
      }
      if (!csvRes.ok) {
        continue;
      }
      const csvText = await csvRes.text();
      valuesByTitle[tab.title] = sanitizeValuesMatrix(parseCsvRows(csvText));
    }
  });
  await Promise.all(workers);

  if (Object.keys(valuesByTitle).length === 0) {
    throw new Error('PRIVATE_OR_INACCESSIBLE');
  }

  return {
    spreadsheetId,
    title: cleanTitle,
    webViewLink: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
    sheets: tabs,
    valuesByTitle,
    syncedAt: new Date().toISOString(),
    syncedBy: 'Google Sheets Publik (Server)',
    isPublicSource: true,
  };
}

async function fetchLiveSpreadsheet(spreadsheetId: string): Promise<ServerSpreadsheetSnapshot> {
  const apiKey = process.env.GOOGLE_SHEETS_API_KEY?.trim();
  if (apiKey) {
    try {
      return await fetchLiveSpreadsheetWithApiKey(spreadsheetId, apiKey);
    } catch (err) {
      if (err instanceof Error && err.message === 'PRIVATE_OR_INACCESSIBLE') {
        throw err;
      }
      // Fall through to public link fetch if API key request fails for another reason
    }
  }
  return await fetchLivePublicSpreadsheet(spreadsheetId);
}

async function startServer() {
  await loadFirebaseProjectId();
  await loadAuthCredentialFromDisk();
  await loadSnapshotFromDisk();

  const app = express();
  app.set('trust proxy', 1);

  const defaultJsonParser = express.json({ limit: '16kb' });
  const largeSnapshotJsonParser = express.json({ limit: '15mb' });
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.path === '/api/sheets/snapshot') {
      largeSnapshotJsonParser(req, res, next);
      return;
    }
    defaultJsonParser(req, res, next);
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  app.get('/api/auth/status', (_req: Request, res: Response) => {
    const mode = getAuthMode();
    res.json({
      configured: mode !== 'unconfigured',
      mode,
      usernameHint: getUsernameHint(),
      cloudSynced: claimedCredential?.source === 'cloud_firestore',
    });
  });

  app.post('/api/auth/setup', async (req: Request, res: Response) => {
    const clientKey = req.ip || 'unknown';
    if (!checkRateLimit(`setup:${clientKey}`)) {
      res.status(429).json({
        error: 'Terlalu banyak percobaan. Silakan tunggu beberapa menit.',
      });
      return;
    }

    if (getAuthMode() !== 'unconfigured') {
      res.status(409).json({
        error: 'Akun akses sudah terkonfigurasi. Silakan masuk dengan username dan password.',
      });
      return;
    }

    const rawUsername = req.body?.username;
    const rawPassword = req.body?.password;

    if (typeof rawUsername !== 'string' || typeof rawPassword !== 'string') {
      res.status(400).json({ error: 'Username dan password harus diisi.' });
      return;
    }

    const username = rawUsername.trim();
    if (!/^[a-zA-Z0-9_.\-]{3,64}$/.test(username)) {
      res.status(400).json({
        error:
          'Username harus 3–64 karakter (huruf, angka, titik, garis bawah, atau tanda hubung).',
      });
      return;
    }
    if (rawPassword.length < 8 || rawPassword.length > 128) {
      res.status(400).json({ error: 'Password harus terdiri dari 8–128 karakter.' });
      return;
    }

    const saltHex = crypto.randomBytes(16).toString('hex');
    const iterations = 100_000;
    const hashHex = hashPasswordPbkdf2Hex(rawPassword, saltHex, iterations);
    claimedCredential = {
      username,
      salt: saltHex,
      hashHex,
      algorithm: 'pbkdf2_sha256',
      iterations,
      source: 'claimed',
      updatedAt: new Date().toISOString(),
    };
    await persistAuthCredentialToDisk(claimedCredential);

    clearRateLimit(`setup:${clientKey}`);
    const token = createSignedToken(username);
    res.status(201).json({
      token,
      username,
      mode: 'claimed',
    });
  });

  app.post('/api/auth/login', (req: Request, res: Response) => {
    const clientKey = req.ip || 'unknown';
    if (!checkRateLimit(`login:${clientKey}`)) {
      res.status(429).json({
        error: 'Terlalu banyak percobaan login gagal. Coba lagi dalam 5 menit.',
      });
      return;
    }

    const mode = getAuthMode();
    if (mode === 'unconfigured') {
      res.status(409).json({
        error: 'Password akses belum dikonfigurasi. Lakukan aktivasi akses terlebih dahulu.',
        mode,
      });
      return;
    }

    const rawUsername = req.body?.username;
    const rawPassword = req.body?.password;

    if (typeof rawUsername !== 'string' || typeof rawPassword !== 'string') {
      res.status(400).json({ error: 'Username dan password wajib diisi.' });
      return;
    }

    const username = rawUsername.trim();
    if (!username || !rawPassword || rawPassword.length > 128) {
      res.status(400).json({ error: 'Username dan password tidak valid.' });
      return;
    }

    const envCred = getEnvCredential();
    if (envCred) {
      const salt = crypto.randomBytes(16).toString('hex');
      const expectedHash = hashPasswordScrypt(envCred.password, salt);
      const actualHash = hashPasswordScrypt(rawPassword, salt);
      const userOk = safeStringEqual(username, envCred.username);
      const passOk = crypto.timingSafeEqual(actualHash, expectedHash);
      if (!userOk || !passOk) {
        res.status(401).json({ error: 'Username atau password salah.' });
        return;
      }
      clearRateLimit(`login:${clientKey}`);
      const token = createSignedToken(envCred.username);
      res.json({ token, username: envCred.username, mode: 'env' });
      return;
    }

    if (claimedCredential) {
      const userOk = safeStringEqual(username, claimedCredential.username);
      const passOk = verifyStoredCredential(rawPassword, claimedCredential);
      if (!userOk || !passOk) {
        res.status(401).json({ error: 'Username atau password salah.' });
        return;
      }
      clearRateLimit(`login:${clientKey}`);
      const token = createSignedToken(claimedCredential.username);
      res.json({
        token,
        username: claimedCredential.username,
        mode: 'claimed',
        cloudSynced: claimedCredential.source === 'cloud_firestore',
      });
      return;
    }

    res.status(401).json({ error: 'Autentikasi tidak tersedia.' });
  });

  app.get('/api/auth/pending-cloud-sync', (req: Request, res: Response) => {
    const verified = verifyBearerToken(req.headers.authorization);
    if (!verified) {
      res.status(401).json({ error: 'Sesi tidak valid atau telah berakhir.' });
      return;
    }
    if (!claimedCredential || claimedCredential.algorithm !== 'pbkdf2_sha256') {
      res.json({ hasCredential: false });
      return;
    }
    res.json({
      hasCredential: true,
      username: claimedCredential.username,
      passwordSalt: claimedCredential.salt,
      passwordHash: claimedCredential.hashHex,
      hashAlgorithm: claimedCredential.algorithm,
      iterations: claimedCredential.iterations ?? 100_000,
      source: claimedCredential.source,
    });
  });

  app.post('/api/auth/sync-cloud-credential', async (req: Request, res: Response) => {
    const bearerSession = verifyBearerToken(req.headers.authorization);
    const rawFirebaseIdToken =
      typeof req.body?.firebaseIdToken === 'string' ? req.body.firebaseIdToken : '';
    const verifiedFb = rawFirebaseIdToken
      ? await verifyFirebaseIdToken(rawFirebaseIdToken)
      : null;

    const isAdminFb = Boolean(verifiedFb && verifiedFb.email === ADMIN_EMAIL);
    const isAllowedInitialBootstrap = Boolean(verifiedFb && !claimedCredential);
    if (!bearerSession && !isAdminFb && !isAllowedInitialBootstrap) {
      res.status(401).json({
        error: 'Diperlukan sesi login aktif atau akun Google Admin terverifikasi untuk sinkronisasi kredensial.',
      });
      return;
    }

    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const passwordSalt =
      typeof req.body?.passwordSalt === 'string' ? req.body.passwordSalt.trim().toLowerCase() : '';
    const passwordHash =
      typeof req.body?.passwordHash === 'string' ? req.body.passwordHash.trim().toLowerCase() : '';
    const hashAlgorithm = req.body?.hashAlgorithm;
    const iterations =
      typeof req.body?.iterations === 'number' && Number.isFinite(req.body.iterations)
        ? Math.round(req.body.iterations)
        : 100_000;

    if (
      !/^[a-zA-Z0-9_.\-]{3,64}$/.test(username) ||
      !/^[a-f0-9]{16,128}$/.test(passwordSalt) ||
      passwordSalt.length % 2 !== 0 ||
      !/^[a-f0-9]{32,256}$/.test(passwordHash) ||
      passwordHash.length % 2 !== 0 ||
      hashAlgorithm !== 'pbkdf2_sha256' ||
      iterations < 100_000 ||
      iterations > 600_000
    ) {
      res.status(400).json({ error: 'Payload kredensial hash tidak valid.' });
      return;
    }

    claimedCredential = {
      username,
      salt: passwordSalt,
      hashHex: passwordHash,
      algorithm: 'pbkdf2_sha256',
      iterations,
      source: 'cloud_firestore',
      updatedAt: new Date().toISOString(),
    };
    await persistAuthCredentialToDisk(claimedCredential);

    res.json({
      ok: true,
      username,
      mode: getAuthMode(),
      cloudSynced: true,
    });
  });

  app.get('/api/auth/me', (req: Request, res: Response) => {
    const verified = verifyBearerToken(req.headers.authorization);
    if (!verified) {
      res.status(401).json({ error: 'Sesi tidak valid atau telah berakhir.' });
      return;
    }
    res.json({
      authenticated: true,
      username: verified.username,
    });
  });

  app.post('/api/auth/logout', (req: Request, res: Response) => {
    const verified = verifyBearerToken(req.headers.authorization);
    if (verified) {
      activeSessions.delete(verified.jti);
    }
    res.json({ ok: true });
  });

  // --------------------------------------------------------------------------
  // Cross-User Synchronized Spreadsheet Endpoints (Requires Single Login Bearer)
  // --------------------------------------------------------------------------

  app.get('/api/sheets/data', async (req: Request, res: Response) => {
    const verified = verifyBearerToken(req.headers.authorization);
    if (!verified) {
      res.status(401).json({ error: 'Sesi tidak valid. Silakan login kembali.' });
      return;
    }

    const envSpreadsheetId = extractValidSpreadsheetId(process.env.MPP_SPREADSHEET_ID);
    const targetSpreadsheetId = envSpreadsheetId || savedSnapshot?.spreadsheetId || null;

    if (targetSpreadsheetId) {
      const shouldTryLive =
        Boolean(envSpreadsheetId) ||
        Boolean(process.env.GOOGLE_SHEETS_API_KEY?.trim()) ||
        Boolean(savedSnapshot?.isPublicSource);

      if (shouldTryLive) {
        if (
          liveFetchCache &&
          liveFetchCache.spreadsheetId === targetSpreadsheetId &&
          Date.now() - liveFetchCache.fetchedAt < LIVE_CACHE_TTL_MS
        ) {
          res.json({
            available: true,
            mode: 'server_live',
            ...liveFetchCache.data,
            manualEntries: savedSnapshot?.manualEntries ?? [],
          });
          return;
        }

        try {
          const liveData = await fetchLiveSpreadsheet(targetSpreadsheetId);
          liveFetchCache = {
            spreadsheetId: targetSpreadsheetId,
            fetchedAt: Date.now(),
            data: liveData,
          };
          savedSnapshot = {
            ...liveData,
            modifiedTime: savedSnapshot?.modifiedTime,
            manualEntries: savedSnapshot?.manualEntries,
          };
          void persistSnapshotToDisk(savedSnapshot);
          res.json({
            available: true,
            mode: 'server_live',
            ...liveData,
            manualEntries: savedSnapshot?.manualEntries ?? [],
          });
          return;
        } catch {
          // Fall back cleanly to saved snapshot if sheet is private or temporarily unreachable
        }
      }
    }

    if (savedSnapshot) {
      res.json({
        available: true,
        mode: 'snapshot',
        ...savedSnapshot,
      });
      return;
    }

    res.status(404).json({
      available: false,
      error: 'Belum ada data MPP Semesta yang tersinkron di server.',
    });
  });

  app.post('/api/sheets/snapshot', async (req: Request, res: Response) => {
    const verified = verifyBearerToken(req.headers.authorization);
    if (!verified) {
      res.status(401).json({ error: 'Sesi tidak valid. Silakan login kembali.' });
      return;
    }

    const spreadsheetId = extractValidSpreadsheetId(req.body?.spreadsheetId);
    if (!spreadsheetId) {
      res.status(400).json({ error: 'ID Google Spreadsheet tidak valid.' });
      return;
    }

    const sheets = sanitizeSheetTabs(req.body?.sheets);
    if (sheets.length === 0) {
      res.status(400).json({ error: 'Daftar sheet tidak valid.' });
      return;
    }

    const incomingValues = req.body?.valuesByTitle;
    if (!incomingValues || typeof incomingValues !== 'object' || Array.isArray(incomingValues)) {
      res.status(400).json({ error: 'Data nilai sheet tidak valid.' });
      return;
    }

    const validTitles = new Set(sheets.map((s) => s.title));
    const mergedValues: Record<string, string[][]> = {};

    if (savedSnapshot && savedSnapshot.spreadsheetId === spreadsheetId) {
      for (const [k, v] of Object.entries(savedSnapshot.valuesByTitle)) {
        if (validTitles.has(k)) {
          mergedValues[k] = v;
        }
      }
    }

    for (const [title, matrix] of Object.entries(incomingValues as Record<string, unknown>)) {
      if (validTitles.has(title)) {
        mergedValues[title] = sanitizeValuesMatrix(matrix);
      }
    }

    const title =
      typeof req.body?.title === 'string' && req.body.title.trim()
        ? req.body.title.trim().slice(0, 200)
        : 'MPP Semesta';
    const rawLink = typeof req.body?.webViewLink === 'string' ? req.body.webViewLink.trim() : '';
    const webViewLink = rawLink.startsWith('https://docs.google.com/spreadsheets/')
      ? rawLink
      : `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`;
    const modifiedTime =
      typeof req.body?.modifiedTime === 'string' ? req.body.modifiedTime : savedSnapshot?.modifiedTime;
    const syncedBy =
      typeof req.body?.syncedBy === 'string' && req.body.syncedBy.trim()
        ? req.body.syncedBy.trim().slice(0, 120)
        : verified.username;

    const manualEntries =
      req.body?.manualEntries !== undefined
        ? sanitizeManualEntries(req.body.manualEntries)
        : savedSnapshot?.manualEntries ?? [];

    savedSnapshot = {
      spreadsheetId,
      title,
      webViewLink,
      modifiedTime,
      sheets,
      valuesByTitle: mergedValues,
      manualEntries,
      syncedAt: new Date().toISOString(),
      syncedBy,
      isPublicSource: savedSnapshot?.spreadsheetId === spreadsheetId ? savedSnapshot.isPublicSource : false,
    };

    await persistSnapshotToDisk(savedSnapshot);
    res.json({
      ok: true,
      syncedAt: savedSnapshot.syncedAt,
      tabsStored: Object.keys(mergedValues).length,
    });
  });

  app.post('/api/sheets/public-source', async (req: Request, res: Response) => {
    const verified = verifyBearerToken(req.headers.authorization);
    if (!verified) {
      res.status(401).json({ error: 'Sesi tidak valid. Silakan login kembali.' });
      return;
    }

    const spreadsheetId = extractValidSpreadsheetId(req.body?.spreadsheetInput);
    if (!spreadsheetId) {
      res.status(400).json({ error: 'Format link atau ID Google Spreadsheet tidak valid.' });
      return;
    }

    try {
      const liveData = await fetchLiveSpreadsheet(spreadsheetId);
      liveData.syncedBy = `${verified.username} (Link Publik)`;
      liveFetchCache = {
        spreadsheetId,
        fetchedAt: Date.now(),
        data: liveData,
      };
      savedSnapshot = liveData;
      await persistSnapshotToDisk(savedSnapshot);

      res.json({
        available: true,
        mode: 'server_live',
        ...liveData,
      });
    } catch (err) {
      const isPrivate = err instanceof Error && err.message === 'PRIVATE_OR_INACCESSIBLE';
      res.status(isPrivate ? 403 : 502).json({
        error: isPrivate
          ? 'Spreadsheet masih bersifat Private atau tidak ditemukan. Ubah setelan Bagikan di Google Sheets menjadi "Siapa saja yang memiliki link dapat melihat", atau hubungkan langsung dengan akun Google pemilik.'
          : 'Gagal mengambil data langsung dari Google Spreadsheet. Pastikan link valid dan dapat diakses.',
      });
    }
  });

  // Never let unknown /api/* requests fall through to SPA HTML
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'Endpoint API tidak ditemukan.' });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response, next: NextFunction) => {
      if (_req.path.startsWith('/api')) {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`KOMPAS MPP server running on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
