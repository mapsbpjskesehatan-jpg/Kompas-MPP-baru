import { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { ColumnMapping, SheetTabInfo } from '../types/mpp';
import { db } from './firebaseAuth';
import { handleFirestoreError, OperationType } from './firestoreError';

export const ADMIN_EMAIL = 'maps.bpjskesehatan@gmail.com';
const CHUNK_ROW_LIMIT = 120;
const CHUNK_COL_LIMIT = 120;

export interface MppManualEntryInput {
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

export interface MppManualEntryDoc extends MppManualEntryInput {
  entryId: string;
  workspaceId: string;
  ownerUid: string;
  status: 'active' | 'archived';
}

export interface FirestoreWorkspaceData {
  workspaceId: string;
  spreadsheetId: string;
  title: string;
  webViewLink: string;
  modifiedTime?: string;
  sheets: SheetTabInfo[];
  valuesByTitle: Record<string, string[][]>;
}

export function isVerifiedAdminUser(user: User | null | undefined): boolean {
  return Boolean(
    user &&
      user.emailVerified &&
      user.email &&
      user.email.toLowerCase() === ADMIN_EMAIL
  );
}

export function sanitizeFirestoreId(raw: string, fallback = 'default'): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_\-]/g, '_').replace(/^_+|_+$/g, '');
  return (cleaned || fallback).slice(0, 128);
}

export function getWorkspaceIdForUser(user: User): string {
  if (isVerifiedAdminUser(user)) {
    return 'kompas_mpp_default';
  }
  return `ws_${sanitizeFirestoreId(user.uid, 'user').slice(0, 120)}`;
}

function clampString(val: unknown, maxLen: number, fallback = ''): string {
  const str = typeof val === 'string' ? val.trim() : String(val ?? '').trim();
  if (!str) return fallback;
  return str.slice(0, maxLen);
}

function clampInt(val: unknown, min: number, max: number, fallback = min): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function normalizeColValue(val: number | null | undefined): number | null {
  if (typeof val !== 'number' || !Number.isFinite(val)) return null;
  return clampInt(val, 0, 200, 0);
}

/**
 * Persist or update private user profile in /users/{uid}.
 */
export async function upsertUserProfile(user: User): Promise<void> {
  if (!user.uid || !user.emailVerified) return;
  const uid = sanitizeFirestoreId(user.uid);
  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);

  try {
    const existingSnap = await getDoc(ref);
    const email = clampString(user.email || `${uid}@users.local`, 254);
    const displayName = clampString(user.displayName || email.split('@')[0] || 'Pengguna', 120);

    if (!existingSnap.exists()) {
      await setDoc(ref, {
        uid,
        email,
        displayName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        email,
        displayName,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

/**
 * Guarantee parent workspace document exists before writing mappings/entries/sheets.
 */
export async function ensureWorkspaceExists(
  user: User,
  defaults?: {
    spreadsheetId?: string;
    title?: string;
    webViewLink?: string;
    modifiedTime?: string;
    sheetTabsCount?: number;
  }
): Promise<string> {
  const workspaceId = getWorkspaceIdForUser(user);
  const path = `mpp_workspaces/${workspaceId}`;
  const ref = doc(db, 'mpp_workspaces', workspaceId);

  try {
    const snap = await getDoc(ref);
    const spreadsheetId = sanitizeFirestoreId(
      defaults?.spreadsheetId || 'kompas_mpp_semesta_default',
      'kompas_mpp_semesta_default'
    );
    const title = clampString(defaults?.title || 'MPP Semesta', 200, 'MPP Semesta');
    const webViewLink = clampString(defaults?.webViewLink || '', 500);
    const syncedByLabel = isVerifiedAdminUser(user) ? 'Admin KOMPAS MPP' : 'Pengguna Terverifikasi';
    const sheetTabsCount = clampInt(defaults?.sheetTabsCount ?? 0, 0, 200, 0);

    if (!snap.exists()) {
      const createPayload: Record<string, unknown> = {
        workspaceId,
        ownerUid: sanitizeFirestoreId(user.uid),
        spreadsheetId: spreadsheetId.length >= 10 ? spreadsheetId : 'kompas_mpp_semesta_default',
        title,
        webViewLink,
        syncedByLabel,
        sheetTabsCount,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (defaults?.modifiedTime) {
        createPayload.modifiedTime = clampString(defaults.modifiedTime, 64);
      }
      await setDoc(ref, createPayload);
    } else if (defaults?.spreadsheetId || defaults?.title) {
      const updatePayload: Record<string, unknown> = {
        spreadsheetId: spreadsheetId.length >= 10 ? spreadsheetId : 'kompas_mpp_semesta_default',
        title,
        webViewLink,
        syncedByLabel,
        sheetTabsCount,
        updatedAt: serverTimestamp(),
      };
      if (defaults?.modifiedTime) {
        updatePayload.modifiedTime = clampString(defaults.modifiedTime, 64);
      }
      await updateDoc(ref, updatePayload);
    }

    return workspaceId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

/**
 * Sync spreadsheet metadata, tabs, and row chunks natively to Cloud Firestore.
 */
export async function syncSpreadsheetToFirestore(
  user: User,
  payload: {
    spreadsheetId: string;
    title: string;
    webViewLink?: string;
    modifiedTime?: string;
    sheets: SheetTabInfo[];
    valuesByTitle: Record<string, string[][]>;
  }
): Promise<void> {
  if (!user.emailVerified) return;

  const ownerUid = sanitizeFirestoreId(user.uid);
  const workspaceId = await ensureWorkspaceExists(user, {
    spreadsheetId: payload.spreadsheetId,
    title: payload.title,
    webViewLink: payload.webViewLink,
    modifiedTime: payload.modifiedTime,
    sheetTabsCount: payload.sheets.length,
  });

  for (const tab of payload.sheets.slice(0, 50)) {
    const sheetDocId = `sheet_${sanitizeFirestoreId(String(tab.sheetId), String(tab.index))}`;
    const sheetPath = `mpp_workspaces/${workspaceId}/sheets/${sheetDocId}`;
    const sheetRef = doc(db, 'mpp_workspaces', workspaceId, 'sheets', sheetDocId);

    const rows = payload.valuesByTitle[tab.title];
    const hasRows = Array.isArray(rows);
    const boundedRows = hasRows ? rows.slice(0, 50000) : [];
    const chunkCount = hasRows ? Math.ceil(boundedRows.length / CHUNK_ROW_LIMIT) : 0;

    try {
      const existingSheetSnap = await getDoc(sheetRef);
      const existingChunkCount = existingSheetSnap.exists()
        ? Number(existingSheetSnap.data()?.chunkCount ?? 0)
        : 0;

      if (!existingSheetSnap.exists()) {
        const createSheet: Record<string, unknown> = {
          sheetDocId,
          workspaceId,
          ownerUid,
          sheetId: clampInt(tab.sheetId, 0, 2_000_000_000, tab.index),
          title: clampString(tab.title, 150, `Sheet ${tab.index + 1}`),
          index: clampInt(tab.index, 0, 500, 0),
          kind: tab.kind,
          rowCount: hasRows ? boundedRows.length : 0,
          chunkCount,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (typeof tab.monthOrder === 'number' && Number.isFinite(tab.monthOrder)) {
          createSheet.monthOrder = clampInt(tab.monthOrder, 0, 300000, 0);
        }
        await setDoc(sheetRef, createSheet);
      } else {
        const updateSheet: Record<string, unknown> = {
          sheetId: clampInt(tab.sheetId, 0, 2_000_000_000, tab.index),
          title: clampString(tab.title, 150, `Sheet ${tab.index + 1}`),
          index: clampInt(tab.index, 0, 500, 0),
          kind: tab.kind,
          rowCount: hasRows ? boundedRows.length : Number(existingSheetSnap.data()?.rowCount ?? 0),
          chunkCount: hasRows ? chunkCount : existingChunkCount,
          updatedAt: serverTimestamp(),
        };
        if (typeof tab.monthOrder === 'number' && Number.isFinite(tab.monthOrder)) {
          updateSheet.monthOrder = clampInt(tab.monthOrder, 0, 300000, 0);
        }
        await updateDoc(sheetRef, updateSheet);
      }

      if (hasRows) {
        for (let cIdx = 0; cIdx < chunkCount; cIdx += 1) {
          const slice = boundedRows.slice(cIdx * CHUNK_ROW_LIMIT, (cIdx + 1) * CHUNK_ROW_LIMIT);
          const nativeRows = slice.map((r) => ({
            c: (Array.isArray(r) ? r : []).slice(0, CHUNK_COL_LIMIT).map((cell) =>
              String(cell ?? '').slice(0, 800)
            ),
          }));
          const chunkId = `chunk_${cIdx}`;
          const chunkPath = `${sheetPath}/chunks/${chunkId}`;
          const chunkRef = doc(db, 'mpp_workspaces', workspaceId, 'sheets', sheetDocId, 'chunks', chunkId);

          try {
            const existingChunkSnap = await getDoc(chunkRef);
            if (!existingChunkSnap.exists()) {
              await setDoc(chunkRef, {
                chunkId,
                workspaceId,
                sheetDocId,
                ownerUid,
                chunkIndex: cIdx,
                rows: nativeRows,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            } else {
              await updateDoc(chunkRef, {
                chunkIndex: cIdx,
                rows: nativeRows,
                updatedAt: serverTimestamp(),
              });
            }
          } catch (chunkErr) {
            handleFirestoreError(chunkErr, OperationType.WRITE, chunkPath);
          }
        }

        if (existingChunkCount > chunkCount) {
          const batch = writeBatch(db);
          for (let staleIdx = chunkCount; staleIdx < existingChunkCount; staleIdx += 1) {
            const staleRef = doc(
              db,
              'mpp_workspaces',
              workspaceId,
              'sheets',
              sheetDocId,
              'chunks',
              `chunk_${staleIdx}`
            );
            batch.delete(staleRef);
          }
          await batch.commit();
        }
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, sheetPath);
    }
  }
}

/**
 * Load synced workspace, sheet tabs, and chunked rows directly from Cloud Firestore.
 */
export async function loadWorkspaceFromFirestore(
  user: User
): Promise<FirestoreWorkspaceData | null> {
  if (!user.emailVerified) return null;
  const workspaceId = getWorkspaceIdForUser(user);
  const wsPath = `mpp_workspaces/${workspaceId}`;

  try {
    const wsSnap = await getDoc(doc(db, 'mpp_workspaces', workspaceId));
    if (!wsSnap.exists()) {
      return null;
    }
    const wsData = wsSnap.data();

    const sheetsPath = `${wsPath}/sheets`;
    const sheetsCol = collection(db, 'mpp_workspaces', workspaceId, 'sheets');
    const sheetsQuery = isVerifiedAdminUser(user)
      ? query(sheetsCol)
      : query(sheetsCol, where('ownerUid', '==', sanitizeFirestoreId(user.uid)));

    const sheetsSnap = await getDocs(sheetsQuery);
    const tabs: SheetTabInfo[] = [];
    const valuesByTitle: Record<string, string[][]> = {};

    for (const sDoc of sheetsSnap.docs) {
      const sData = sDoc.data();
      const tabTitle = String(sData.title || '');
      if (!tabTitle) continue;
      const tab: SheetTabInfo = {
        sheetId: Number(sData.sheetId ?? 0),
        title: tabTitle,
        index: Number(sData.index ?? 0),
        kind: (sData.kind as SheetTabInfo['kind']) || 'other',
        monthOrder: typeof sData.monthOrder === 'number' ? sData.monthOrder : undefined,
      };
      tabs.push(tab);

      const chunksCol = collection(db, 'mpp_workspaces', workspaceId, 'sheets', sDoc.id, 'chunks');
      const chunksQuery = isVerifiedAdminUser(user)
        ? query(chunksCol)
        : query(chunksCol, where('ownerUid', '==', sanitizeFirestoreId(user.uid)));

      const chunksSnap = await getDocs(chunksQuery);
      const sortedChunks = chunksSnap.docs
        .map((c) => c.data())
        .sort((a, b) => Number(a.chunkIndex ?? 0) - Number(b.chunkIndex ?? 0));

      const rebuiltRows: string[][] = [];
      for (const ch of sortedChunks) {
        const chunkRows = Array.isArray(ch.rows) ? ch.rows : [];
        for (const rObj of chunkRows) {
          if (rObj && Array.isArray(rObj.c)) {
            rebuiltRows.push(rObj.c.map((cell: unknown) => String(cell ?? '')));
          }
        }
      }
      if (rebuiltRows.length > 0) {
        valuesByTitle[tabTitle] = rebuiltRows;
      }
    }

    tabs.sort((a, b) => a.index - b.index);
    if (tabs.length === 0 && Object.keys(valuesByTitle).length === 0) {
      return null;
    }

    return {
      workspaceId,
      spreadsheetId: String(wsData.spreadsheetId || ''),
      title: String(wsData.title || 'MPP Semesta'),
      webViewLink: String(wsData.webViewLink || ''),
      modifiedTime: typeof wsData.modifiedTime === 'string' ? wsData.modifiedTime : undefined,
      sheets: tabs,
      valuesByTitle,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, wsPath);
  }
}

// ============================================================================
// Column Mappings Persistence (Cloud Firestore)
// ============================================================================

export function buildMappingDocId(spreadsheetId: string, sheetTitle: string): string {
  const sId = sanitizeFirestoreId(spreadsheetId, 'sheet').slice(0, 48);
  const tId = sanitizeFirestoreId(sheetTitle, 'tab').slice(0, 64);
  return `map_${sId}_${tId}`.slice(0, 128);
}

export async function saveColumnMappingToFirestore(
  user: User,
  spreadsheetId: string,
  sheetTitle: string,
  override: Partial<ColumnMapping>
): Promise<void> {
  if (!user.emailVerified) return;
  const workspaceId = await ensureWorkspaceExists(user, { spreadsheetId });
  const mappingId = buildMappingDocId(spreadsheetId, sheetTitle);
  const path = `mpp_workspaces/${workspaceId}/mappings/${mappingId}`;
  const ref = doc(db, 'mpp_workspaces', workspaceId, 'mappings', mappingId);

  try {
    const existingSnap = await getDoc(ref);
    const sanitizedSheetId = sanitizeFirestoreId(spreadsheetId, 'kompas_mpp_semesta_default');
    const cleanSheetTitle = clampString(sheetTitle, 150, 'Rekapitulasi');
    const headerRowIndex = clampInt(override.headerRowIndex ?? 0, 0, 100, 0);

    const commonFields = {
      spreadsheetId: sanitizedSheetId.length >= 10 ? sanitizedSheetId : 'kompas_mpp_semesta_default',
      sheetTitle: cleanSheetTitle,
      headerRowIndex,
      wilayahCol: normalizeColValue(override.wilayahCol),
      mppNameCol: normalizeColValue(override.mppNameCol),
      mppCountCol: normalizeColValue(override.mppCountCol),
      transaksiCol: normalizeColValue(override.transaksiCol),
      statusPetugasCol: normalizeColValue(override.statusPetugasCol),
      statusPksCol: normalizeColValue(override.statusPksCol),
      jenisPesertaCol: normalizeColValue(override.jenisPesertaCol),
      jenisLayananCol: normalizeColValue(override.jenisLayananCol),
      updatedAt: serverTimestamp(),
    };

    if (!existingSnap.exists()) {
      await setDoc(ref, {
        mappingId,
        workspaceId,
        ownerUid: sanitizeFirestoreId(user.uid),
        ...commonFields,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, commonFields);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteColumnMappingFromFirestore(
  user: User,
  spreadsheetId: string,
  sheetTitle: string
): Promise<void> {
  if (!user.emailVerified) return;
  const workspaceId = getWorkspaceIdForUser(user);
  const mappingId = buildMappingDocId(spreadsheetId, sheetTitle);
  const path = `mpp_workspaces/${workspaceId}/mappings/${mappingId}`;
  const ref = doc(db, 'mpp_workspaces', workspaceId, 'mappings', mappingId);

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await deleteDoc(ref);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeColumnMappings(
  user: User,
  onData: (mappingsByKey: Record<string, Partial<ColumnMapping>>) => void
): () => void {
  const workspaceId = getWorkspaceIdForUser(user);
  const path = `mpp_workspaces/${workspaceId}/mappings`;
  const colRef = collection(db, 'mpp_workspaces', workspaceId, 'mappings');
  const q = isVerifiedAdminUser(user)
    ? query(colRef)
    : query(colRef, where('ownerUid', '==', sanitizeFirestoreId(user.uid)));

  return onSnapshot(
    q,
    (snapshot) => {
      const result: Record<string, Partial<ColumnMapping>> = {};
      for (const docSnap of snapshot.docs) {
        const d = docSnap.data();
        const key = `${d.spreadsheetId}_${d.sheetTitle}`;
        result[key] = {
          headerRowIndex: typeof d.headerRowIndex === 'number' ? d.headerRowIndex : 0,
          wilayahCol: typeof d.wilayahCol === 'number' ? d.wilayahCol : null,
          mppNameCol: typeof d.mppNameCol === 'number' ? d.mppNameCol : null,
          mppCountCol: typeof d.mppCountCol === 'number' ? d.mppCountCol : null,
          transaksiCol: typeof d.transaksiCol === 'number' ? d.transaksiCol : null,
          statusPetugasCol: typeof d.statusPetugasCol === 'number' ? d.statusPetugasCol : null,
          statusPksCol: typeof d.statusPksCol === 'number' ? d.statusPksCol : null,
          jenisPesertaCol: typeof d.jenisPesertaCol === 'number' ? d.jenisPesertaCol : null,
          jenisLayananCol: typeof d.jenisLayananCol === 'number' ? d.jenisLayananCol : null,
        };
      }
      onData(result);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

// ============================================================================
// Manual Data Entries Persistence (Cloud Firestore)
// ============================================================================

export function subscribeManualEntries(
  user: User,
  onData: (entries: MppManualEntryDoc[]) => void
): () => void {
  const workspaceId = getWorkspaceIdForUser(user);
  const path = `mpp_workspaces/${workspaceId}/entries`;
  const colRef = collection(db, 'mpp_workspaces', workspaceId, 'entries');
  const q = isVerifiedAdminUser(user)
    ? query(colRef)
    : query(colRef, where('ownerUid', '==', sanitizeFirestoreId(user.uid)));

  return onSnapshot(
    q,
    (snapshot) => {
      const items: MppManualEntryDoc[] = snapshot.docs
        .map((docSnap) => {
          const d = docSnap.data();
          return {
            entryId: String(d.entryId || docSnap.id),
            workspaceId: String(d.workspaceId || workspaceId),
            ownerUid: String(d.ownerUid || ''),
            sheetTitle: String(d.sheetTitle || 'Rekapitulasi'),
            wilayahKerja: String(d.wilayahKerja || ''),
            namaMpp: String(d.namaMpp || ''),
            statusPetugas: (d.statusPetugas === 'Tidak Ada' ? 'Tidak Ada' : 'Onsite') as
              | 'Onsite'
              | 'Tidak Ada',
            statusPks: (
              d.statusPks === 'Tidak Ada PKS' || d.statusPks === 'Progress PKS'
                ? d.statusPks
                : 'Ada PKS'
            ) as 'Ada PKS' | 'Tidak Ada PKS' | 'Progress PKS',
            jumlahTransaksi: Number(d.jumlahTransaksi ?? 0),
            jenisPeserta: String(d.jenisPeserta || 'PBPU'),
            jenisLayanan: String(d.jenisLayanan || 'Permintaan Informasi'),
            catatan: String(d.catatan || ''),
            status: (d.status === 'archived' ? 'archived' : 'active') as 'active' | 'archived',
          };
        })
        .filter((item) => item.status === 'active');
      onData(items);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function createManualEntry(
  user: User,
  input: MppManualEntryInput
): Promise<string> {
  if (!user.emailVerified) {
    throw new Error('Akun Google harus terverifikasi untuk menyimpan data ke Firebase.');
  }

  const workspaceId = await ensureWorkspaceExists(user);
  const entryId = `entry_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const path = `mpp_workspaces/${workspaceId}/entries/${entryId}`;
  const ref = doc(db, 'mpp_workspaces', workspaceId, 'entries', entryId);

  try {
    await setDoc(ref, {
      entryId,
      workspaceId,
      ownerUid: sanitizeFirestoreId(user.uid),
      sheetTitle: clampString(input.sheetTitle, 150, 'Rekapitulasi'),
      wilayahKerja: clampString(input.wilayahKerja, 160),
      namaMpp: clampString(input.namaMpp, 200),
      statusPetugas: input.statusPetugas === 'Tidak Ada' ? 'Tidak Ada' : 'Onsite',
      statusPks:
        input.statusPks === 'Tidak Ada PKS' || input.statusPks === 'Progress PKS'
          ? input.statusPks
          : 'Ada PKS',
      jumlahTransaksi: clampInt(input.jumlahTransaksi, 0, 10_000_000, 0),
      jenisPeserta: clampString(input.jenisPeserta, 100, 'PBPU'),
      jenisLayanan: clampString(input.jenisLayanan, 120, 'Permintaan Informasi'),
      catatan: clampString(input.catatan, 500, ''),
      status: 'active',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return entryId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateManualEntry(
  user: User,
  entryId: string,
  input: MppManualEntryInput
): Promise<void> {
  if (!user.emailVerified) {
    throw new Error('Akun Google harus terverifikasi untuk memperbarui data.');
  }
  const workspaceId = getWorkspaceIdForUser(user);
  const cleanEntryId = sanitizeFirestoreId(entryId);
  const path = `mpp_workspaces/${workspaceId}/entries/${cleanEntryId}`;
  const ref = doc(db, 'mpp_workspaces', workspaceId, 'entries', cleanEntryId);

  try {
    await updateDoc(ref, {
      sheetTitle: clampString(input.sheetTitle, 150, 'Rekapitulasi'),
      wilayahKerja: clampString(input.wilayahKerja, 160),
      namaMpp: clampString(input.namaMpp, 200),
      statusPetugas: input.statusPetugas === 'Tidak Ada' ? 'Tidak Ada' : 'Onsite',
      statusPks:
        input.statusPks === 'Tidak Ada PKS' || input.statusPks === 'Progress PKS'
          ? input.statusPks
          : 'Ada PKS',
      jumlahTransaksi: clampInt(input.jumlahTransaksi, 0, 10_000_000, 0),
      jenisPeserta: clampString(input.jenisPeserta, 100, 'PBPU'),
      jenisLayanan: clampString(input.jenisLayanan, 120, 'Permintaan Informasi'),
      catatan: clampString(input.catatan, 500, ''),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteManualEntry(user: User, entryId: string): Promise<void> {
  if (!user.emailVerified) {
    throw new Error('Akun Google harus terverifikasi untuk menghapus data.');
  }
  const workspaceId = getWorkspaceIdForUser(user);
  const cleanEntryId = sanitizeFirestoreId(entryId);
  const path = `mpp_workspaces/${workspaceId}/entries/${cleanEntryId}`;
  const ref = doc(db, 'mpp_workspaces', workspaceId, 'entries', cleanEntryId);

  try {
    await deleteDoc(ref);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ============================================================================
// Single Login Credentials Persistence (Cloud Firestore, PBKDF2-SHA256)
// ============================================================================

export const SINGLE_LOGIN_CRED_ID = 'single_login';
export const PBKDF2_DEFAULT_ITERATIONS = 100_000;

export interface MppAuthCredentialDoc {
  credId: string;
  workspaceId: string;
  ownerUid: string;
  username: string;
  passwordSalt: string;
  passwordHash: string;
  hashAlgorithm: 'pbkdf2_sha256';
  iterations: number;
  status: 'active';
  updatedByEmail: string;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const clean = hex.trim();
  const arr = new Uint8Array(new ArrayBuffer(clean.length / 2));
  for (let i = 0; i < arr.length; i += 1) {
    arr[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return arr;
}

export async function hashPasswordPbkdf2(
  password: string,
  existingSaltHex?: string,
  iterations = PBKDF2_DEFAULT_ITERATIONS
): Promise<{ saltHex: string; hashHex: string; iterations: number }> {
  const safeIterations = clampInt(iterations, 100_000, 600_000, PBKDF2_DEFAULT_ITERATIONS);
  let saltBytes: Uint8Array<ArrayBuffer>;
  let saltHex: string;

  if (existingSaltHex && /^[a-fA-F0-9]{16,128}$/.test(existingSaltHex)) {
    saltHex = existingSaltHex.toLowerCase();
    saltBytes = hexToBytes(saltHex);
  } else {
    saltBytes = new Uint8Array(new ArrayBuffer(16));
    crypto.getRandomValues(saltBytes);
    saltHex = bytesToHex(saltBytes);
  }

  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );

  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations: safeIterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );

  return {
    saltHex,
    hashHex: bytesToHex(new Uint8Array(derivedBits)),
    iterations: safeIterations,
  };
}

function sanitizeLoginUsername(raw: string): string {
  const trimmed = raw.trim().slice(0, 64);
  if (!/^[a-zA-Z0-9_.\-]{3,64}$/.test(trimmed)) {
    throw new Error(
      'Username harus 3–64 karakter dan hanya boleh berisi huruf, angka, titik (.), garis bawah (_), atau tanda hubung (-).'
    );
  }
  return trimmed;
}

export async function savePrehashedAuthCredentialToFirestore(
  user: User,
  payload: {
    username: string;
    passwordSalt: string;
    passwordHash: string;
    iterations?: number;
  }
): Promise<MppAuthCredentialDoc> {
  if (!user.emailVerified) {
    throw new Error('Akun Google harus terverifikasi untuk menyimpan kredensial ke Firebase.');
  }

  const username = sanitizeLoginUsername(payload.username);
  const passwordSalt = payload.passwordSalt.trim().toLowerCase();
  const passwordHash = payload.passwordHash.trim().toLowerCase();
  if (!/^[a-f0-9]{16,128}$/.test(passwordSalt) || !/^[a-f0-9]{32,256}$/.test(passwordHash)) {
    throw new Error('Format hash kredensial tidak valid.');
  }

  const iterations = clampInt(
    payload.iterations ?? PBKDF2_DEFAULT_ITERATIONS,
    100_000,
    600_000,
    PBKDF2_DEFAULT_ITERATIONS
  );

  const workspaceId = await ensureWorkspaceExists(user);
  const credId = SINGLE_LOGIN_CRED_ID;
  const ownerUid = sanitizeFirestoreId(user.uid);
  const updatedByEmail = clampString(user.email || `${ownerUid}@users.local`, 254);
  const path = `mpp_workspaces/${workspaceId}/auth_credentials/${credId}`;
  const ref = doc(db, 'mpp_workspaces', workspaceId, 'auth_credentials', credId);

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        credId,
        workspaceId,
        ownerUid,
        username,
        passwordSalt,
        passwordHash,
        hashAlgorithm: 'pbkdf2_sha256',
        iterations,
        status: 'active',
        updatedByEmail,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        username,
        passwordSalt,
        passwordHash,
        hashAlgorithm: 'pbkdf2_sha256',
        iterations,
        updatedByEmail,
        updatedAt: serverTimestamp(),
      });
    }

    return {
      credId,
      workspaceId,
      ownerUid,
      username,
      passwordSalt,
      passwordHash,
      hashAlgorithm: 'pbkdf2_sha256',
      iterations,
      status: 'active',
      updatedByEmail,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveAuthCredentialToFirestore(
  user: User,
  username: string,
  password: string
): Promise<MppAuthCredentialDoc> {
  if (!user.emailVerified) {
    throw new Error('Akun Google harus terverifikasi untuk menyimpan kredensial ke Firebase.');
  }
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
    throw new Error('Password harus terdiri dari 8–128 karakter.');
  }
  const cleanUsername = sanitizeLoginUsername(username);
  const hashed = await hashPasswordPbkdf2(password);
  return await savePrehashedAuthCredentialToFirestore(user, {
    username: cleanUsername,
    passwordSalt: hashed.saltHex,
    passwordHash: hashed.hashHex,
    iterations: hashed.iterations,
  });
}

function parseAuthCredentialSnap(
  data: Record<string, unknown>,
  workspaceId: string
): MppAuthCredentialDoc | null {
  const username = typeof data.username === 'string' ? data.username : '';
  const passwordSalt = typeof data.passwordSalt === 'string' ? data.passwordSalt : '';
  const passwordHash = typeof data.passwordHash === 'string' ? data.passwordHash : '';
  const iterations = Number(data.iterations ?? PBKDF2_DEFAULT_ITERATIONS);
  if (!username || !passwordSalt || !passwordHash || data.hashAlgorithm !== 'pbkdf2_sha256') {
    return null;
  }
  return {
    credId: String(data.credId || SINGLE_LOGIN_CRED_ID),
    workspaceId: String(data.workspaceId || workspaceId),
    ownerUid: String(data.ownerUid || ''),
    username,
    passwordSalt,
    passwordHash,
    hashAlgorithm: 'pbkdf2_sha256',
    iterations,
    status: 'active',
    updatedByEmail: String(data.updatedByEmail || ''),
  };
}

export async function loadAuthCredentialFromFirestore(
  user: User
): Promise<MppAuthCredentialDoc | null> {
  if (!user.emailVerified) return null;
  const workspaceId = getWorkspaceIdForUser(user);
  const path = `mpp_workspaces/${workspaceId}/auth_credentials/${SINGLE_LOGIN_CRED_ID}`;
  const ref = doc(db, 'mpp_workspaces', workspaceId, 'auth_credentials', SINGLE_LOGIN_CRED_ID);

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    return parseAuthCredentialSnap(snap.data(), workspaceId);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export function subscribeAuthCredential(
  user: User,
  onData: (cred: MppAuthCredentialDoc | null) => void
): () => void {
  const workspaceId = getWorkspaceIdForUser(user);
  const path = `mpp_workspaces/${workspaceId}/auth_credentials/${SINGLE_LOGIN_CRED_ID}`;
  const ref = doc(db, 'mpp_workspaces', workspaceId, 'auth_credentials', SINGLE_LOGIN_CRED_ID);

  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      onData(parseAuthCredentialSnap(snap.data(), workspaceId));
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, path);
    }
  );
}

