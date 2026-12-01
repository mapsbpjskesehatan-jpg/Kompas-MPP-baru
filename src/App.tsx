import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  Activity,
  Building2,
  Calendar,
  ExternalLink,
  KeyRound,
  Layers,
  LayoutDashboard,
  LogOut,
  MapPin,
  Menu,
  PlusCircle,
  RefreshCw,
  SlidersHorizontal,
  Table2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  clearAccessToken,
  getAccessToken,
  googleSignIn,
  initAuth,
  logout,
} from './lib/firebaseAuth';
import {
  extractSpreadsheetIdFromInput,
  findMppSemestaSpreadsheets,
  getDriveFileMeta,
  getSheetValues,
  getSpreadsheetStructure,
  GoogleApiError,
} from './lib/googleSheetsService';
import {
  aggregateDashboardData,
  CANONICAL_LAYANAN_LABELS,
  CANONICAL_PESERTA_LABELS,
  CANONICAL_PKS_LABELS,
  extractFilterOptions,
  extractRekapitulasiLayananBlock,
  extractRekapitulasiPesertaBlock,
  extractRekapitulasiPetugasBlock,
  extractRekapitulasiPksBlock,
  filterRecords,
  parseSheetData,
} from './lib/mppParser';
import {
  ColumnMapping,
  FilterState,
  MppRecord,
  ParsedSheetResult,
  SheetTabInfo,
  SpreadsheetFileMeta,
} from './types/mpp';
import {
  createManualEntry,
  deleteColumnMappingFromFirestore,
  deleteManualEntry,
  loadWorkspaceFromFirestore,
  MppAuthCredentialDoc,
  MppManualEntryDoc,
  MppManualEntryInput,
  saveAuthCredentialToFirestore,
  saveColumnMappingToFirestore,
  savePrehashedAuthCredentialToFirestore,
  subscribeAuthCredential,
  subscribeColumnMappings,
  subscribeManualEntries,
  syncSpreadsheetToFirestore,
  updateManualEntry,
  upsertUserProfile,
} from './lib/firestoreSyncService';
import { GoogleSignInButton } from './components/GoogleSignInButton';
import { SingleLoginScreen } from './components/SingleLoginScreen';
import {
  ActiveFilterStrip,
  CategoryBreakdownPanel,
  StatusPksPanel,
  TopWilayahHighlightsPanel,
  WilayahBreakdownPanel,
} from './components/DashboardCharts';
import { DataTableView } from './components/DataTableView';
import { ColumnMappingModal } from './components/ColumnMappingModal';
import { ManualEntryModal } from './components/ManualEntryModal';
import { AuthCredentialModal } from './components/AuthCredentialModal';

type ViewTab = 'overview' | 'wilayah' | 'table';

const INITIAL_FILTERS: FilterState = {
  wilayahKerja: 'all',
  statusPetugas: 'all',
  statusPks: 'all',
  jenisPeserta: 'all',
  jenisLayanan: 'all',
  searchQuery: '',
};

const AUTO_SYNC_INTERVAL_MS = 30_000;
const KOMPAS_MPP_LOGO = '/assets/aistudio/Logo_KOMPAS_MPP_BPJS_Kesehatan_1534f40d.png';

function formatTimeId(date: Date | null): string {
  if (!date) return '—';
  return date.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function getMappingStorageKey(spreadsheetId: string, sheetTitle: string): string {
  return `mpp_col_map_${spreadsheetId}_${sheetTitle}`;
}

export default function App() {
  const [singleAuth, setSingleAuth] = useState<{ token: string; username: string } | null>(
    null
  );
  const [user, setUser] = useState<User | null>(null);
  const [needsAuth, setNeedsAuth] = useState<boolean>(true);
  const [isLoggingIn, setIsLoggingIn] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [activeView, setActiveView] = useState<ViewTab>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState<boolean>(false);

  // Spreadsheet discovery & structure
  const [availableFiles, setAvailableFiles] = useState<SpreadsheetFileMeta[]>([]);
  const [excelMatches, setExcelMatches] = useState<SpreadsheetFileMeta[]>([]);
  const [activeFile, setActiveFile] = useState<SpreadsheetFileMeta | null>(null);
  const [spreadsheetUrl, setSpreadsheetUrl] = useState<string>('');
  const [sheetTabs, setSheetTabs] = useState<SheetTabInfo[]>([]);
  const [selectedSheetTitle, setSelectedSheetTitle] = useState<string>('');

  // Raw values & parsed data
  const [rawValues, setRawValues] = useState<string[][]>([]);
  const [rekapRawValues, setRekapRawValues] = useState<string[][]>([]);
  const [mappingOverride, setMappingOverride] = useState<Partial<ColumnMapping>>({});
  const [filters, setFilters] = useState<FilterState>(INITIAL_FILTERS);

  // Loading & sync states
  const [isInitialLoading, setIsInitialLoading] = useState<boolean>(false);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [autoSyncEnabled, setAutoSyncEnabled] = useState<boolean>(true);
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);
  const [dataError, setDataError] = useState<string | null>(null);
  const [errorCategory, setErrorCategory] = useState<
    'none' | 'api_disabled' | 'insufficient_scope' | 'not_found' | 'xlsx_only' | 'other'
  >('none');
  const [quickLinkInput, setQuickLinkInput] = useState<string>('');
  const [publicSourceInput, setPublicSourceInput] = useState<string>('');
  const [isConnectingPublic, setIsConnectingPublic] = useState<boolean>(false);
  const [isMappingModalOpen, setIsMappingModalOpen] = useState<boolean>(false);
  const [syncSourceMode, setSyncSourceMode] = useState<'oauth' | 'server_live' | 'snapshot' | null>(
    null
  );
  const [serverValuesByTitle, setServerValuesByTitle] = useState<Record<string, string[][]>>({});

  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [isManualEntryModalOpen, setIsManualEntryModalOpen] = useState<boolean>(false);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState<boolean>(false);
  const [firestoreManualEntries, setFirestoreManualEntries] = useState<MppManualEntryDoc[]>([]);
  const [serverManualEntries, setServerManualEntries] = useState<MppManualEntryDoc[]>([]);
  const [cloudCredential, setCloudCredential] = useState<MppAuthCredentialDoc | null>(null);
  const [firestoreMappingsByKey, setFirestoreMappingsByKey] = useState<
    Record<string, Partial<ColumnMapping>>
  >({});

  const hasFirestoreEntriesSnapshotRef = useRef<boolean>(false);
  const didBootstrapCloudCredRef = useRef<boolean>(false);

  const manualEntries = useMemo<MppManualEntryDoc[]>(() => {
    const map = new Map<string, MppManualEntryDoc>();
    for (const item of serverManualEntries) {
      map.set(item.entryId, item);
    }
    for (const item of firestoreManualEntries) {
      map.set(item.entryId, item);
    }
    if (
      firebaseUser?.emailVerified &&
      firebaseUser.email?.toLowerCase() === 'maps.bpjskesehatan@gmail.com' &&
      hasFirestoreEntriesSnapshotRef.current
    ) {
      return firestoreManualEntries;
    }
    return Array.from(map.values());
  }, [serverManualEntries, firestoreManualEntries, firebaseUser]);

  const lastModifiedRef = useRef<string | undefined>(undefined);
  const lastValuesHashRef = useRef<string>('');
  const activeFileIdRef = useRef<string>('');
  const oauthDirectReadableRef = useRef<boolean>(false);
  const hasServerDataRef = useRef<boolean>(false);
  const singleAuthTokenRef = useRef<string | null>(null);
  const userEmailRef = useRef<string | null>(null);
  const firebaseUserRef = useRef<User | null>(null);
  const manualEntriesRef = useRef<MppManualEntryDoc[]>([]);

  useEffect(() => {
    singleAuthTokenRef.current = singleAuth?.token ?? null;
  }, [singleAuth?.token]);

  useEffect(() => {
    userEmailRef.current = user?.email ?? firebaseUser?.email ?? null;
  }, [user?.email, firebaseUser?.email]);

  useEffect(() => {
    firebaseUserRef.current = firebaseUser;
  }, [firebaseUser]);

  useEffect(() => {
    manualEntriesRef.current = manualEntries;
  }, [manualEntries]);

  useEffect(() => {
    const unsubscribe = initAuth(
      (authedUser) => {
        setUser(authedUser);
        setFirebaseUser(authedUser);
        setNeedsAuth(false);
      },
      () => {
        setNeedsAuth(true);
      },
      (fbUser) => {
        setFirebaseUser(fbUser);
        if (fbUser) {
          setUser((prev) => prev ?? fbUser);
        }
      }
    );
    return () => unsubscribe();
  }, []);

  // Attach Firestore real-time listeners & upsert profile when Firebase user is verified
  useEffect(() => {
    if (!firebaseUser || !firebaseUser.emailVerified) {
      hasFirestoreEntriesSnapshotRef.current = false;
      didBootstrapCloudCredRef.current = false;
      return;
    }

    void upsertUserProfile(firebaseUser);
    const unsubEntries = subscribeManualEntries(firebaseUser, (items) => {
      hasFirestoreEntriesSnapshotRef.current = true;
      setFirestoreManualEntries(items);
    });
    const unsubMappings = subscribeColumnMappings(firebaseUser, (maps) => {
      setFirestoreMappingsByKey(maps);
    });
    const unsubAuthCred = subscribeAuthCredential(firebaseUser, (cred) => {
      setCloudCredential(cred);
      if (cred) {
        didBootstrapCloudCredRef.current = true;
        void (async () => {
          try {
            const idToken = await firebaseUser.getIdToken();
            const authToken = singleAuthTokenRef.current;
            await fetch('/api/auth/sync-cloud-credential', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
              },
              body: JSON.stringify({
                firebaseIdToken: idToken,
                username: cred.username,
                passwordSalt: cred.passwordSalt,
                passwordHash: cred.passwordHash,
                hashAlgorithm: cred.hashAlgorithm,
                iterations: cred.iterations,
              }),
            });
          } catch {
            // Non-blocking credential sync
          }
        })();
      } else if (!didBootstrapCloudCredRef.current && singleAuthTokenRef.current) {
        didBootstrapCloudCredRef.current = true;
        void (async () => {
          try {
            const res = await fetch('/api/auth/pending-cloud-sync', {
              headers: { Authorization: `Bearer ${singleAuthTokenRef.current}` },
              cache: 'no-store',
            });
            if (!res.ok) return;
            const pending = (await res.json()) as {
              hasCredential?: boolean;
              username?: string;
              passwordSalt?: string;
              passwordHash?: string;
              iterations?: number;
            };
            if (
              pending.hasCredential &&
              pending.username &&
              pending.passwordSalt &&
              pending.passwordHash
            ) {
              await savePrehashedAuthCredentialToFirestore(firebaseUser, {
                username: pending.username,
                passwordSalt: pending.passwordSalt,
                passwordHash: pending.passwordHash,
                iterations: pending.iterations,
              });
            }
          } catch {
            // Non-blocking initial credential bootstrap to Firestore
          }
        })();
      }
    });

    return () => {
      unsubEntries();
      unsubMappings();
      unsubAuthCred();
    };
  }, [firebaseUser]);

  const handleApiError = useCallback((err: unknown) => {
    if (err instanceof GoogleApiError) {
      if (err.status === 401) {
        clearAccessToken();
        setNeedsAuth(true);
        setAuthError(
          'Sesi Google Anda telah berakhir. Silakan masuk kembali untuk melanjutkan sinkronisasi.'
        );
        return;
      }

      const lowerMsg = err.message.toLowerCase();
      if (
        err.reason === 'accessNotConfigured' ||
        lowerMsg.includes('has not been used in project') ||
        lowerMsg.includes('is disabled')
      ) {
        setErrorCategory('api_disabled');
        setDataError(
          `Layanan Google API belum diaktifkan pada proyek Google Cloud (${err.message}). Anda dapat mengaktifkan Google Drive API & Google Sheets API di Google Cloud Console, atau tempel tautan spreadsheet langsung di bawah jika Google Sheets API sudah aktif.`
        );
        return;
      }

      if (
        err.status === 403 &&
        (err.reason === 'insufficientPermissions' ||
          lowerMsg.includes('insufficient') ||
          lowerMsg.includes('permission') ||
          lowerMsg.includes('scope'))
      ) {
        setErrorCategory('insufficient_scope');
        setDataError(
          `Akses ditolak (${err.message}). Pastikan Anda mencentang izin Google Drive dan Google Sheets pada jendela login Google, serta file MPP Semesta dapat diakses oleh akun ${user?.email ?? 'Anda'}.`
        );
        return;
      }

      setErrorCategory('other');
      setDataError(`${err.message} (HTTP ${err.status})`);
      return;
    }

    const msg =
      err instanceof Error ? err.message : 'Terjadi kesalahan saat memuat data spreadsheet.';
    setErrorCategory('other');
    setDataError(msg);
  }, [user?.email]);

  // Load saved column mapping override (Firestore prioritized, fallback to localStorage)
  useEffect(() => {
    if (!activeFile?.id || !selectedSheetTitle) {
      setMappingOverride({});
      return;
    }
    const firestoreOverride = firestoreMappingsByKey[`${activeFile.id}_${selectedSheetTitle}`];
    if (firestoreOverride) {
      setMappingOverride(firestoreOverride);
      return;
    }
    try {
      const saved = localStorage.getItem(
        getMappingStorageKey(activeFile.id, selectedSheetTitle)
      );
      setMappingOverride(saved ? JSON.parse(saved) : {});
    } catch {
      setMappingOverride({});
    }
  }, [activeFile?.id, selectedSheetTitle, firestoreMappingsByKey]);

  const pushSnapshotToServer = useCallback(
    async (payload: {
      spreadsheetId: string;
      title: string;
      webViewLink?: string;
      modifiedTime?: string;
      sheets: SheetTabInfo[];
      valuesByTitle: Record<string, string[][]>;
      manualEntries?: MppManualEntryDoc[];
    }) => {
      const authToken = singleAuthTokenRef.current;
      if (
        !authToken ||
        (Object.keys(payload.valuesByTitle).length === 0 && !payload.manualEntries)
      ) {
        return;
      }
      try {
        await fetch('/api/sheets/snapshot', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({
            ...payload,
            manualEntries: payload.manualEntries ?? manualEntriesRef.current,
            syncedBy: userEmailRef.current || 'KompasMPP',
          }),
        });
        hasServerDataRef.current = true;
      } catch {
        // Non-blocking snapshot upload
      }
    },
    []
  );

  const syncRemainingTabsToServer = useCallback(
    async (
      googleToken: string,
      fileMeta: {
        spreadsheetId: string;
        title: string;
        webViewLink?: string;
        modifiedTime?: string;
        sheets: SheetTabInfo[];
      },
      alreadyFetched: Record<string, string[][]>
    ) => {
      const remaining = fileMeta.sheets.filter((s) => !alreadyFetched[s.title]);
      if (remaining.length === 0) return;

      const fetched: Record<string, string[][]> = {};
      const queue = [...remaining];
      const workers = Array.from({ length: Math.min(2, queue.length) }, async () => {
        while (queue.length > 0) {
          const tab = queue.shift();
          if (!tab) break;
          try {
            const vals = await getSheetValues(googleToken, fileMeta.spreadsheetId, tab.title);
            fetched[tab.title] = vals;
          } catch {
            // Skip tabs that fail individually
          }
        }
      });
      await Promise.all(workers);

      if (Object.keys(fetched).length > 0) {
        await pushSnapshotToServer({
          spreadsheetId: fileMeta.spreadsheetId,
          title: fileMeta.title,
          webViewLink: fileMeta.webViewLink,
          modifiedTime: fileMeta.modifiedTime,
          sheets: fileMeta.sheets,
          valuesByTitle: fetched,
        });
        if (firebaseUserRef.current?.emailVerified) {
          void syncSpreadsheetToFirestore(firebaseUserRef.current, {
            spreadsheetId: fileMeta.spreadsheetId,
            title: fileMeta.title,
            webViewLink: fileMeta.webViewLink,
            modifiedTime: fileMeta.modifiedTime,
            sheets: fileMeta.sheets,
            valuesByTitle: fetched,
          });
        }
      }
    },
    [pushSnapshotToServer]
  );

  const loadFromServerSync = useCallback(
    async (silent = false, preserveSelectedTab = true): Promise<boolean> => {
      const authToken = singleAuthTokenRef.current;
      if (!authToken) return false;

      if (!silent) {
        setIsSyncing(true);
      }
      try {
        const res = await fetch('/api/sheets/data', {
          headers: {
            Authorization: `Bearer ${authToken}`,
          },
          cache: 'no-store',
        });

        if (!res.ok) {
          return false;
        }

        const data = (await res.json()) as {
          available?: boolean;
          mode?: 'server_live' | 'snapshot';
          spreadsheetId?: string;
          title?: string;
          webViewLink?: string;
          modifiedTime?: string;
          sheets?: SheetTabInfo[];
          valuesByTitle?: Record<string, string[][]>;
          manualEntries?: MppManualEntryDoc[];
          syncedAt?: string;
        };

        if (!data.available || !data.spreadsheetId || !Array.isArray(data.sheets)) {
          return false;
        }

        if (Array.isArray(data.manualEntries)) {
          setServerManualEntries(data.manualEntries);
        }

        const valuesMap = data.valuesByTitle ?? {};
        hasServerDataRef.current = true;
        setServerValuesByTitle(valuesMap);
        setSyncSourceMode(data.mode === 'server_live' ? 'server_live' : 'snapshot');

        activeFileIdRef.current = data.spreadsheetId;
        lastModifiedRef.current = data.modifiedTime;
        setActiveFile({
          id: data.spreadsheetId,
          name: data.title || 'MPP Semesta',
          webViewLink: data.webViewLink,
          modifiedTime: data.modifiedTime,
        });
        setSpreadsheetUrl(
          data.webViewLink || `https://docs.google.com/spreadsheets/d/${data.spreadsheetId}/edit`
        );
        setSheetTabs(data.sheets);

        const rekapTabMatch =
          data.sheets.find((t) => {
            const lower = t.title.trim().toLowerCase();
            return (
              lower === 'rekapitulasi' ||
              lower === 'rekap' ||
              (t.kind === 'rekapitulasi' && !lower.includes('petugas'))
            );
          }) ?? data.sheets.find((t) => t.kind === 'rekapitulasi');

        const rekapPetugasMatch =
          data.sheets.find((t) => {
            const lower = t.title.trim().toLowerCase();
            return (lower.includes('rekap') && lower.includes('petugas')) || lower === 'petugas';
          }) ?? rekapTabMatch;

        const targetTab =
          (preserveSelectedTab &&
            selectedSheetTitle &&
            data.sheets.find((t) => t.title === selectedSheetTitle)) ||
          rekapTabMatch ||
          data.sheets[0];

        if (targetTab) {
          setSelectedSheetTitle(targetTab.title);
          const nextValues = valuesMap[targetTab.title] ?? [];
          const hash = JSON.stringify(nextValues);
          if (hash !== lastValuesHashRef.current) {
            lastValuesHashRef.current = hash;
            setRawValues(nextValues);
          }
          const rekapTitle = rekapPetugasMatch?.title;
          if (rekapTitle && valuesMap[rekapTitle]) {
            setRekapRawValues(valuesMap[rekapTitle]);
          } else if (targetTab.title === rekapTabMatch?.title) {
            setRekapRawValues(nextValues);
          }
        }

        setLastSyncedAt(data.syncedAt ? new Date(data.syncedAt) : new Date());
        setDataError(null);
        setErrorCategory('none');
        return true;
      } catch {
        return false;
      } finally {
        if (!silent) {
          setIsSyncing(false);
        }
      }
    },
    [selectedSheetTitle]
  );

  const connectPublicSpreadsheetLink = useCallback(
    async (linkOrId: string): Promise<boolean> => {
      const authToken = singleAuthTokenRef.current;
      if (!authToken) return false;
      setIsConnectingPublic(true);
      setDataError(null);
      setErrorCategory('none');
      try {
        const res = await fetch('/api/sheets/public-source', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({ spreadsheetInput: linkOrId }),
        });

        const data = (await res.json().catch(() => ({}))) as {
          available?: boolean;
          error?: string;
        };

        if (!res.ok || !data.available) {
          setErrorCategory('other');
          setDataError(
            data.error ||
              'Gagal menghubungkan link Google Spreadsheet. Pastikan link dibagikan sebagai "Siapa saja yang memiliki link dapat melihat".'
          );
          return false;
        }

        oauthDirectReadableRef.current = false;
        await loadFromServerSync(false, false);
        return true;
      } catch {
        setErrorCategory('other');
        setDataError('Gagal menghubungi server untuk sinkronisasi link spreadsheet.');
        return false;
      } finally {
        setIsConnectingPublic(false);
      }
    },
    [loadFromServerSync]
  );

  const fetchSheetContent = useCallback(
    async (
      token: string,
      spreadsheetId: string,
      sheetTitle: string,
      silent = false,
      rekapTitle?: string,
      snapshotMeta?: {
        title: string;
        webViewLink?: string;
        modifiedTime?: string;
        sheets: SheetTabInfo[];
      }
    ): Promise<Record<string, string[][]> | null> => {
      if (!silent) {
        setIsSyncing(true);
      }
      try {
        const fetchTasks: [Promise<string[][]>, Promise<string[][]> | null] = [
          getSheetValues(token, spreadsheetId, sheetTitle),
          rekapTitle && rekapTitle !== sheetTitle
            ? getSheetValues(token, spreadsheetId, rekapTitle).catch(() => [])
            : null,
        ];
        const values = await fetchTasks[0];
        const hash = JSON.stringify(values);
        if (hash !== lastValuesHashRef.current) {
          lastValuesHashRef.current = hash;
          setRawValues(values);
        }

        const collected: Record<string, string[][]> = {
          [sheetTitle]: values,
        };

        if (rekapTitle && rekapTitle === sheetTitle) {
          setRekapRawValues(values);
        } else if (fetchTasks[1]) {
          const rekapVals = await fetchTasks[1];
          if (rekapVals.length > 0) {
            setRekapRawValues(rekapVals);
            if (rekapTitle) {
              collected[rekapTitle] = rekapVals;
            }
          }
        }

        setServerValuesByTitle((prev) => ({ ...prev, ...collected }));
        setSyncSourceMode('oauth');
        oauthDirectReadableRef.current = true;
        setLastSyncedAt(new Date());
        setDataError(null);
        setErrorCategory('none');

        const sheetsToSave = snapshotMeta?.sheets ?? sheetTabs;
        if (sheetsToSave.length > 0) {
          const syncPayload = {
            spreadsheetId,
            title: snapshotMeta?.title ?? activeFile?.name ?? 'MPP Semesta',
            webViewLink: snapshotMeta?.webViewLink ?? activeFile?.webViewLink,
            modifiedTime: snapshotMeta?.modifiedTime ?? lastModifiedRef.current,
            sheets: sheetsToSave,
            valuesByTitle: collected,
          };
          void pushSnapshotToServer(syncPayload);
          if (firebaseUserRef.current?.emailVerified) {
            void syncSpreadsheetToFirestore(firebaseUserRef.current, syncPayload);
          }
        }

        return collected;
      } catch (err) {
        if (!hasServerDataRef.current) {
          handleApiError(err);
        } else {
          oauthDirectReadableRef.current = false;
        }
        return null;
      } finally {
        setIsSyncing(false);
      }
    },
    [activeFile?.name, activeFile?.webViewLink, handleApiError, pushSnapshotToServer, sheetTabs]
  );

  const loadSpreadsheetById = useCallback(
    async (token: string, spreadsheetId: string, preferredSheetTitle?: string) => {
      if (!hasServerDataRef.current) {
        setIsInitialLoading(true);
      }
      setDataError(null);
      setErrorCategory('none');
      try {
        const [meta, structure] = await Promise.all([
          getDriveFileMeta(token, spreadsheetId),
          getSpreadsheetStructure(token, spreadsheetId),
        ]);

        localStorage.setItem('mpp_preferred_spreadsheet_id', structure.spreadsheetId);
        activeFileIdRef.current = structure.spreadsheetId;
        lastModifiedRef.current = meta?.modifiedTime;
        oauthDirectReadableRef.current = true;
        setSyncSourceMode('oauth');
        setActiveFile({
          id: structure.spreadsheetId,
          name: structure.title || meta?.name || 'MPP Semesta',
          webViewLink: structure.spreadsheetUrl || meta?.webViewLink,
          modifiedTime: meta?.modifiedTime,
        });
        setSpreadsheetUrl(structure.spreadsheetUrl);
        setSheetTabs(structure.sheets);

        const rekapTabMatch =
          structure.sheets.find((t) => {
            const lower = t.title.trim().toLowerCase();
            return (
              lower === 'rekapitulasi' ||
              lower === 'rekap' ||
              (t.kind === 'rekapitulasi' && !lower.includes('petugas'))
            );
          }) ?? structure.sheets.find((t) => t.kind === 'rekapitulasi');

        const rekapPetugasMatch =
          structure.sheets.find((t) => {
            const lower = t.title.trim().toLowerCase();
            return (lower.includes('rekap') && lower.includes('petugas')) || lower === 'petugas';
          }) ?? rekapTabMatch;

        const targetTab =
          (preferredSheetTitle &&
            structure.sheets.find((t) => t.title === preferredSheetTitle)) ||
          rekapTabMatch ||
          structure.sheets[0];

        if (!targetTab) {
          setSelectedSheetTitle('');
          setRawValues([]);
          setErrorCategory('other');
          setDataError('Spreadsheet tidak memiliki sheet yang dapat dibaca.');
          return;
        }

        setSelectedSheetTitle(targetTab.title);
        lastValuesHashRef.current = '';
        const collected = await fetchSheetContent(
          token,
          structure.spreadsheetId,
          targetTab.title,
          true,
          rekapPetugasMatch?.title,
          {
            title: structure.title || meta?.name || 'MPP Semesta',
            webViewLink: structure.spreadsheetUrl || meta?.webViewLink,
            modifiedTime: meta?.modifiedTime,
            sheets: structure.sheets,
          }
        );

        if (collected) {
          void syncRemainingTabsToServer(
            token,
            {
              spreadsheetId: structure.spreadsheetId,
              title: structure.title || meta?.name || 'MPP Semesta',
              webViewLink: structure.spreadsheetUrl || meta?.webViewLink,
              modifiedTime: meta?.modifiedTime,
              sheets: structure.sheets,
            },
            collected
          );
        }
      } catch (err) {
        oauthDirectReadableRef.current = false;
        const serverAvailable =
          hasServerDataRef.current || (await loadFromServerSync(true, true));
        if (!serverAvailable) {
          handleApiError(err);
        }
      } finally {
        setIsInitialLoading(false);
      }
    },
    [fetchSheetContent, handleApiError, loadFromServerSync, syncRemainingTabsToServer]
  );

  const discoverAndLoadSpreadsheet = useCallback(
    async (token: string) => {
      if (!hasServerDataRef.current) {
        setIsInitialLoading(true);
      }
      setDataError(null);
      setErrorCategory('none');
      try {
        const savedId = localStorage.getItem('mpp_preferred_spreadsheet_id');
        const discovery = await findMppSemestaSpreadsheets(token, 'MPP Semesta');

        const allChoices =
          discovery.googleSheets.length > 0
            ? discovery.googleSheets
            : discovery.recentSpreadsheets;

        setAvailableFiles(allChoices);
        setExcelMatches(discovery.excelFiles);

        if (discovery.googleSheets.length > 0) {
          const preferred =
            (savedId && discovery.googleSheets.find((f) => f.id === savedId)) ||
            discovery.googleSheets[0];
          await loadSpreadsheetById(token, preferred.id);
          return;
        }

        if (savedId) {
          try {
            await loadSpreadsheetById(token, savedId);
            return;
          } catch {
            localStorage.removeItem('mpp_preferred_spreadsheet_id');
          }
        }

        // Different Google account that doesn't own MPP Semesta: stay synced with server data!
        oauthDirectReadableRef.current = false;
        const serverAvailable =
          hasServerDataRef.current || (await loadFromServerSync(true, true));
        if (serverAvailable) {
          return;
        }

        setActiveFile(null);
        setSheetTabs([]);
        setRawValues([]);

        if (discovery.excelFiles.length > 0) {
          setErrorCategory('xlsx_only');
          setDataError(
            `Ditemukan file "${discovery.excelFiles[0].name}" dalam format Excel (.xlsx). Google Sheets API hanya dapat membaca format Google Spreadsheet asli.`
          );
        } else {
          setErrorCategory('not_found');
          setDataError(
            'File Google Spreadsheet bernama "MPP Semesta" belum ditemukan di akun Google Drive yang sedang login.'
          );
        }
      } catch (err) {
        // If Drive search fails, try saved spreadsheet ID directly via Sheets API
        const savedId = localStorage.getItem('mpp_preferred_spreadsheet_id');
        if (savedId) {
          try {
            await loadSpreadsheetById(token, savedId);
            return;
          } catch {
            // fall through
          }
        }
        oauthDirectReadableRef.current = false;
        const serverAvailable =
          hasServerDataRef.current || (await loadFromServerSync(true, true));
        if (!serverAvailable) {
          handleApiError(err);
        }
      } finally {
        setIsInitialLoading(false);
      }
    },
    [handleApiError, loadFromServerSync, loadSpreadsheetById]
  );

  // Trigger initial server sync + Firestore recovery + optional Google OAuth sync once Single Login succeeds
  useEffect(() => {
    if (!singleAuth) return;
    let cancelled = false;

    (async () => {
      if (!activeFileIdRef.current) {
        setIsInitialLoading(true);
      }
      const loadedFromServer = await loadFromServerSync(true, false);
      if (cancelled) return;

      // If server snapshot is empty (e.g., cold start), restore workspace directly from Cloud Firestore
      if (!loadedFromServer && firebaseUser?.emailVerified) {
        try {
          const fbWorkspace = await loadWorkspaceFromFirestore(firebaseUser);
          if (fbWorkspace && !cancelled) {
            setServerValuesByTitle(fbWorkspace.valuesByTitle);
            setSyncSourceMode('snapshot');
            activeFileIdRef.current = fbWorkspace.spreadsheetId;
            lastModifiedRef.current = fbWorkspace.modifiedTime;
            setActiveFile({
              id: fbWorkspace.spreadsheetId,
              name: fbWorkspace.title,
              webViewLink: fbWorkspace.webViewLink,
              modifiedTime: fbWorkspace.modifiedTime,
            });
            setSpreadsheetUrl(fbWorkspace.webViewLink);
            setSheetTabs(fbWorkspace.sheets);

            const defaultTab =
              fbWorkspace.sheets.find((t) => {
                const lower = t.title.trim().toLowerCase();
                return lower === 'rekapitulasi' || lower === 'rekap';
              }) ?? fbWorkspace.sheets[0];

            if (defaultTab) {
              setSelectedSheetTitle(defaultTab.title);
              setRawValues(fbWorkspace.valuesByTitle[defaultTab.title] ?? []);
            }
            setLastSyncedAt(new Date());
            void pushSnapshotToServer({
              spreadsheetId: fbWorkspace.spreadsheetId,
              title: fbWorkspace.title,
              webViewLink: fbWorkspace.webViewLink,
              modifiedTime: fbWorkspace.modifiedTime,
              sheets: fbWorkspace.sheets,
              valuesByTitle: fbWorkspace.valuesByTitle,
            });
          }
        } catch {
          // Non-fatal fallback
        }
      }

      if (!needsAuth) {
        const token = await getAccessToken();
        if (token && !cancelled) {
          await discoverAndLoadSpreadsheet(token);
        }
      }
      if (!cancelled) {
        setIsInitialLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    singleAuth,
    needsAuth,
    firebaseUser,
    loadFromServerSync,
    discoverAndLoadSpreadsheet,
    pushSnapshotToServer,
  ]);

  // Handle period/sheet switching
  const handleSelectSheetTab = async (title: string) => {
    if (!activeFile?.id || title === selectedSheetTitle) return;
    setSelectedSheetTitle(title);
    setFilters(INITIAL_FILTERS);
    lastValuesHashRef.current = '';

    const rekapPetugasTitle =
      sheetTabs.find((t) => {
        const lower = t.title.trim().toLowerCase();
        return (lower.includes('rekap') && lower.includes('petugas')) || lower === 'petugas';
      })?.title ||
      sheetTabs.find((t) => t.kind === 'rekapitulasi')?.title;

    if (oauthDirectReadableRef.current && !needsAuth) {
      const token = await getAccessToken();
      if (token) {
        await fetchSheetContent(token, activeFile.id, title, false, rekapPetugasTitle);
        return;
      }
    }

    // Server-synced / cross-user mode: read tab immediately from synced values map & refresh quietly
    const cachedTabValues = serverValuesByTitle[title];
    if (cachedTabValues) {
      lastValuesHashRef.current = JSON.stringify(cachedTabValues);
      setRawValues(cachedTabValues);
    } else {
      setRawValues([]);
    }
    if (rekapPetugasTitle && serverValuesByTitle[rekapPetugasTitle]) {
      setRekapRawValues(serverValuesByTitle[rekapPetugasTitle]);
    }
    void loadFromServerSync(true, true);
  };

  // Manual sync
  const handleManualSync = useCallback(async () => {
    if (oauthDirectReadableRef.current && !needsAuth) {
      const token = await getAccessToken();
      if (token) {
        if (!activeFile?.id) {
          await discoverAndLoadSpreadsheet(token);
          return;
        }

        setIsSyncing(true);
        try {
          const [meta, structure] = await Promise.all([
            getDriveFileMeta(token, activeFile.id),
            getSpreadsheetStructure(token, activeFile.id),
          ]);
          lastModifiedRef.current = meta?.modifiedTime;
          setActiveFile((prev) =>
            prev
              ? {
                  ...prev,
                  name: structure.title || meta?.name || prev.name,
                  modifiedTime: meta?.modifiedTime,
                  webViewLink: structure.spreadsheetUrl || meta?.webViewLink,
                }
              : null
          );
          setSheetTabs(structure.sheets);

          const rekapSheetTitle =
            structure.sheets.find((s) => {
              const lower = s.title.trim().toLowerCase();
              return (lower.includes('rekap') && lower.includes('petugas')) || lower === 'petugas';
            })?.title ||
            structure.sheets.find((s) => s.kind === 'rekapitulasi')?.title;
          const targetTitle =
            structure.sheets.find((s) => s.title === selectedSheetTitle)?.title ||
            structure.sheets.find((s) => {
              const lower = s.title.trim().toLowerCase();
              return (
                lower === 'rekapitulasi' ||
                lower === 'rekap' ||
                (s.kind === 'rekapitulasi' && !lower.includes('petugas'))
              );
            })?.title ||
            rekapSheetTitle ||
            structure.sheets[0]?.title;

          if (targetTitle) {
            if (targetTitle !== selectedSheetTitle) {
              setSelectedSheetTitle(targetTitle);
            }
            const collected = await fetchSheetContent(
              token,
              activeFile.id,
              targetTitle,
              true,
              rekapSheetTitle,
              {
                title: structure.title || meta?.name || 'MPP Semesta',
                webViewLink: structure.spreadsheetUrl || meta?.webViewLink,
                modifiedTime: meta?.modifiedTime,
                sheets: structure.sheets,
              }
            );
            if (collected) {
              void syncRemainingTabsToServer(
                token,
                {
                  spreadsheetId: activeFile.id,
                  title: structure.title || meta?.name || 'MPP Semesta',
                  webViewLink: structure.spreadsheetUrl || meta?.webViewLink,
                  modifiedTime: meta?.modifiedTime,
                  sheets: structure.sheets,
                },
                collected
              );
            }
          }
          return;
        } catch (err) {
          oauthDirectReadableRef.current = false;
          const ok = await loadFromServerSync(false, true);
          if (!ok) {
            handleApiError(err);
          }
          return;
        } finally {
          setIsSyncing(false);
        }
      }
    }

    const syncedFromServer = await loadFromServerSync(false, true);
    if (!syncedFromServer && !needsAuth) {
      const token = await getAccessToken();
      if (token) {
        await discoverAndLoadSpreadsheet(token);
      }
    }
  }, [
    activeFile?.id,
    discoverAndLoadSpreadsheet,
    fetchSheetContent,
    handleApiError,
    loadFromServerSync,
    needsAuth,
    selectedSheetTitle,
    syncRemainingTabsToServer,
  ]);

  // Automatic background polling & window focus refresh (works for both OAuth owner & server-synced users)
  useEffect(() => {
    if (!singleAuth || !autoSyncEnabled || !activeFile?.id || !selectedSheetTitle) {
      return;
    }

    const checkForUpdates = async () => {
      if (oauthDirectReadableRef.current && !needsAuth) {
        const token = await getAccessToken();
        if (token && activeFileIdRef.current) {
          try {
            const meta = await getDriveFileMeta(token, activeFileIdRef.current);
            const modifiedChanged =
              meta?.modifiedTime && meta.modifiedTime !== lastModifiedRef.current;

            let updatedSheets = sheetTabs;
            let updatedTitle = activeFile?.name || 'MPP Semesta';
            let updatedLink = activeFile?.webViewLink;

            if (modifiedChanged && meta) {
              lastModifiedRef.current = meta.modifiedTime;
              const structure = await getSpreadsheetStructure(token, activeFileIdRef.current);
              updatedSheets = structure.sheets;
              updatedTitle = structure.title || meta.name;
              updatedLink = structure.spreadsheetUrl || meta.webViewLink;
              setSheetTabs(structure.sheets);
              setActiveFile((prev) =>
                prev
                  ? {
                      ...prev,
                      name: updatedTitle,
                      modifiedTime: meta.modifiedTime,
                    }
                  : null
              );
            }

            const rekapTitle =
              updatedSheets.find((t) => {
                const lower = t.title.trim().toLowerCase();
                return (
                  (lower.includes('rekap') && lower.includes('petugas')) || lower === 'petugas'
                );
              })?.title ||
              updatedSheets.find((t) => t.kind === 'rekapitulasi')?.title;

            const collected = await fetchSheetContent(
              token,
              activeFileIdRef.current,
              selectedSheetTitle,
              true,
              rekapTitle,
              {
                title: updatedTitle,
                webViewLink: updatedLink,
                modifiedTime: meta?.modifiedTime ?? lastModifiedRef.current,
                sheets: updatedSheets,
              }
            );

            if (modifiedChanged && collected) {
              void syncRemainingTabsToServer(
                token,
                {
                  spreadsheetId: activeFileIdRef.current,
                  title: updatedTitle,
                  webViewLink: updatedLink,
                  modifiedTime: meta?.modifiedTime,
                  sheets: updatedSheets,
                },
                collected
              );
            }
            return;
          } catch (err) {
            if (err instanceof GoogleApiError && err.status === 401 && !hasServerDataRef.current) {
              handleApiError(err);
              return;
            }
          }
        }
      }

      await loadFromServerSync(true, true);
    };

    const intervalId = window.setInterval(checkForUpdates, AUTO_SYNC_INTERVAL_MS);
    const onFocus = () => {
      if (document.visibilityState === 'visible') {
        void checkForUpdates();
      }
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [
    singleAuth,
    needsAuth,
    autoSyncEnabled,
    activeFile?.id,
    activeFile?.name,
    activeFile?.webViewLink,
    selectedSheetTitle,
    sheetTabs,
    fetchSheetContent,
    handleApiError,
    loadFromServerSync,
    syncRemainingTabsToServer,
  ]);

  const handleLogin = async () => {
    setIsLoggingIn(true);
    setAuthError(null);
    try {
      const result = await googleSignIn();
      setUser(result.user);
      setNeedsAuth(false);
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Gagal masuk dengan akun Google. Pastikan popup tidak diblokir.';
      setAuthError(message);
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    if (singleAuth?.token) {
      fetch('/api/auth/logout', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${singleAuth.token}`,
        },
      }).catch(() => {});
    }
    setSingleAuth(null);
    await logout();
    oauthDirectReadableRef.current = false;
    hasServerDataRef.current = false;
    hasFirestoreEntriesSnapshotRef.current = false;
    didBootstrapCloudCredRef.current = false;
    setSyncSourceMode(null);
    setServerValuesByTitle({});
    setUser(null);
    setFirebaseUser(null);
    setFirestoreManualEntries([]);
    setServerManualEntries([]);
    setCloudCredential(null);
    setIsAuthModalOpen(false);
    setFirestoreMappingsByKey({});
    setNeedsAuth(true);
    setActiveFile(null);
    setSheetTabs([]);
    setRawValues([]);
    setRekapRawValues([]);
    setFilters(INITIAL_FILTERS);
  };

  // Organize sheet tabs into Rekapitulasi (All), Monthly tabs, and Other tabs
  const { rekapTab, rekapPetugasTab, monthlyTabs, otherTabs } = useMemo(() => {
    const rekap =
      sheetTabs.find((t) => {
        const lower = t.title.trim().toLowerCase();
        return (
          lower === 'rekapitulasi' ||
          lower === 'rekap' ||
          (t.kind === 'rekapitulasi' && !lower.includes('petugas'))
        );
      }) ??
      sheetTabs.find((t) => t.kind === 'rekapitulasi') ??
      null;
    const rekapPetugas =
      sheetTabs.find((t) => {
        const lower = t.title.trim().toLowerCase();
        return (lower.includes('rekap') && lower.includes('petugas')) || lower === 'petugas';
      }) ?? rekap;
    const months = sheetTabs
      .filter((t) => t.kind === 'month')
      .sort((a, b) => (a.monthOrder ?? a.index) - (b.monthOrder ?? b.index));
    const others = sheetTabs.filter(
      (t) => t.kind === 'other' && t.title !== rekap?.title
    );
    return {
      rekapTab: rekap,
      rekapPetugasTab: rekapPetugas,
      monthlyTabs: months,
      otherTabs: others,
    };
  }, [sheetTabs]);

  const activeTab = useMemo(
    () => sheetTabs.find((t) => t.title === selectedSheetTitle) ?? null,
    [sheetTabs, selectedSheetTitle]
  );
  const isMonthlyMode = activeTab?.kind === 'month';

  // Parse active sheet values + merge manual Firestore entries for active sheet
  const parsedSheet: ParsedSheetResult = useMemo(() => {
    return parseSheetData(
      selectedSheetTitle || 'Rekapitulasi',
      rawValues,
      mappingOverride,
      isMonthlyMode
    );
  }, [selectedSheetTitle, rawValues, mappingOverride, isMonthlyMode]);

  const activeManualRecords: MppRecord[] = useMemo(() => {
    const activeTabTitle = selectedSheetTitle || 'Rekapitulasi';
    return manualEntries
      .filter((entry) => entry.sheetTitle === activeTabTitle)
      .map((entry, idx) => ({
        id: entry.entryId,
        rowIndex: 100000 + idx,
        wilayahKerja: entry.wilayahKerja,
        namaMpp: entry.namaMpp,
        jumlahMpp: 1,
        jumlahTransaksi: entry.jumlahTransaksi,
        statusPetugas: entry.statusPetugas,
        statusPks: entry.statusPks,
        jenisPeserta: entry.jenisPeserta,
        jenisLayanan: entry.jenisLayanan,
        pesertaBreakdown: { [entry.jenisPeserta]: entry.jumlahTransaksi },
        layananBreakdown: { [entry.jenisLayanan]: entry.jumlahTransaksi },
        petugasBreakdown: { [entry.statusPetugas]: 1 },
        pksBreakdown: { [entry.statusPks]: 1 },
        rawRow: [
          entry.wilayahKerja,
          entry.namaMpp,
          entry.statusPetugas,
          entry.statusPks,
          String(entry.jumlahTransaksi),
          entry.jenisPeserta,
          entry.jenisLayanan,
          entry.catatan,
        ],
      }));
  }, [manualEntries, selectedSheetTitle]);

  const combinedRecords = useMemo(() => {
    if (activeManualRecords.length === 0) return parsedSheet.records;
    return [...parsedSheet.records, ...activeManualRecords];
  }, [parsedSheet.records, activeManualRecords]);

  const filterOptions = useMemo(() => {
    const rawOpts = extractFilterOptions(combinedRecords);
    if (!isMonthlyMode) return rawOpts;
    return {
      wilayahOptions: rawOpts.wilayahOptions,
      statusOptions: [],
      pesertaOptions: CANONICAL_PESERTA_LABELS.filter((lbl) =>
        rawOpts.pesertaOptions.includes(lbl)
      ),
      layananOptions: CANONICAL_LAYANAN_LABELS.filter((lbl) =>
        rawOpts.layananOptions.includes(lbl)
      ),
    };
  }, [combinedRecords, isMonthlyMode]);

  const activeSheetHasStatusCol =
    parsedSheet.mapping.statusPetugasCol !== null ||
    parsedSheet.mapping.petugasBreakdownCols.length > 0 ||
    activeManualRecords.length > 0;

  const activeSheetHasPksCol =
    parsedSheet.mapping.statusPksCol !== null ||
    parsedSheet.mapping.pksBreakdownCols.length > 0 ||
    activeManualRecords.length > 0;

  const filteredRecords = useMemo(() => {
    const effectiveFilters: FilterState = {
      ...filters,
      statusPetugas:
        !activeSheetHasStatusCol && filters.statusPetugas !== 'all'
          ? 'all'
          : filters.statusPetugas,
      statusPks:
        !activeSheetHasPksCol && filters.statusPks !== 'all'
          ? 'all'
          : filters.statusPks,
    };
    return filterRecords(combinedRecords, effectiveFilters);
  }, [combinedRecords, filters, activeSheetHasStatusCol, activeSheetHasPksCol]);

  const summary = useMemo(
    () => aggregateDashboardData(filteredRecords, parsedSheet.mapping, filters),
    [filteredRecords, parsedSheet.mapping, filters]
  );

  // Extract Rekapitulasi Jumlah Peserta (PBI/PBPU Pemda Kelas 3, PBPU, PPU)
  const rekapPesertaSummary = useMemo(() => {
    const activeHasRealPeserta =
      parsedSheet.mapping.pesertaBreakdownCols.length > 0 ||
      summary.jenisPesertaList.some((item) => item.label !== 'Belum Tercatat');

    const sanitizeMonthlyPeserta = (items: typeof summary.jenisPesertaList) =>
      isMonthlyMode
        ? items.filter((item) =>
            (CANONICAL_PESERTA_LABELS as readonly string[]).includes(item.label)
          )
        : items;

    if (activeHasRealPeserta) {
      return {
        items: sanitizeMonthlyPeserta(summary.jenisPesertaList),
        fromRekapBlock: false,
      };
    }

    const activeBlock = extractRekapitulasiPesertaBlock(rawValues);
    if (activeBlock && activeBlock.length > 0) {
      return {
        items: sanitizeMonthlyPeserta(activeBlock),
        fromRekapBlock: true,
      };
    }

    if (!isMonthlyMode) {
      const rekapBlock = extractRekapitulasiPesertaBlock(rekapRawValues);
      if (rekapBlock && rekapBlock.length > 0) {
        return {
          items: rekapBlock,
          fromRekapBlock: true,
        };
      }
    }

    return {
      items: sanitizeMonthlyPeserta(summary.jenisPesertaList),
      fromRekapBlock: false,
    };
  }, [
    parsedSheet.mapping.pesertaBreakdownCols.length,
    summary.jenisPesertaList,
    rawValues,
    rekapRawValues,
    isMonthlyMode,
  ]);

  // Extract Rekapitulasi Jenis Layanan (10 service categories)
  const rekapLayananSummary = useMemo(() => {
    const activeHasRealLayanan =
      parsedSheet.mapping.layananBreakdownCols.length > 0 ||
      summary.jenisLayananList.some((item) => item.label !== 'Belum Tercatat');

    const sanitizeMonthlyLayanan = (items: typeof summary.jenisLayananList) =>
      isMonthlyMode
        ? items.filter((item) =>
            (CANONICAL_LAYANAN_LABELS as readonly string[]).includes(item.label)
          )
        : items;

    if (activeHasRealLayanan) {
      return {
        items: sanitizeMonthlyLayanan(summary.jenisLayananList),
        fromRekapBlock: false,
      };
    }

    const activeBlock = extractRekapitulasiLayananBlock(rawValues);
    if (activeBlock && activeBlock.length > 0) {
      return {
        items: sanitizeMonthlyLayanan(activeBlock),
        fromRekapBlock: true,
      };
    }

    if (!isMonthlyMode) {
      const rekapBlock = extractRekapitulasiLayananBlock(rekapRawValues);
      if (rekapBlock && rekapBlock.length > 0) {
        return {
          items: rekapBlock,
          fromRekapBlock: true,
        };
      }
    }

    return {
      items: sanitizeMonthlyLayanan(summary.jenisLayananList),
      fromRekapBlock: false,
    };
  }, [
    parsedSheet.mapping.layananBreakdownCols.length,
    summary.jenisLayananList,
    rawValues,
    rekapRawValues,
    isMonthlyMode,
  ]);

  // Petugas Onsite / Tidak Ada sourced from Rekapitulasi Petugas (or Rekapitulasi sheet) + manual Firestore entries
  const rekapPetugasSummary = useMemo(() => {
    const sourceRows = rekapRawValues.length > 0 ? rekapRawValues : rawValues;
    const sourceTitle = rekapPetugasTab?.title || rekapTab?.title || selectedSheetTitle || 'Rekapitulasi';
    let rekapMappingOverride: Partial<ColumnMapping> = {};
    if (activeFile?.id && sourceTitle) {
      const fbOverride = firestoreMappingsByKey[`${activeFile.id}_${sourceTitle}`];
      if (fbOverride) {
        rekapMappingOverride = fbOverride;
      } else {
        try {
          const saved = localStorage.getItem(
            getMappingStorageKey(activeFile.id, sourceTitle)
          );
          if (saved) rekapMappingOverride = JSON.parse(saved);
        } catch {
          // ignore
        }
      }
    }

    const noRegionOrSearchFilter =
      filters.wilayahKerja === 'all' &&
      filters.statusPetugas === 'all' &&
      filters.searchQuery.trim() === '';

    // 1. Check if there is an explicit "Rekapitulasi Petugas" summary block in the sheet
    const explicitBlock = noRegionOrSearchFilter
      ? extractRekapitulasiPetugasBlock(sourceRows)
      : null;

    const matchingManualEntries = manualEntries.filter(
      (entry) =>
        entry.sheetTitle === sourceTitle ||
        (!isMonthlyMode && selectedSheetTitle && entry.sheetTitle === selectedSheetTitle)
    );
    const manualRekapRecords: MppRecord[] = matchingManualEntries.map((entry, idx) => ({
      id: entry.entryId,
      rowIndex: 200000 + idx,
      wilayahKerja: entry.wilayahKerja,
      namaMpp: entry.namaMpp,
      jumlahMpp: 1,
      jumlahTransaksi: entry.jumlahTransaksi,
      statusPetugas: entry.statusPetugas,
      statusPks: entry.statusPks,
      jenisPeserta: entry.jenisPeserta,
      jenisLayanan: entry.jenisLayanan,
      pesertaBreakdown: { [entry.jenisPeserta]: entry.jumlahTransaksi },
      layananBreakdown: { [entry.jenisLayanan]: entry.jumlahTransaksi },
      petugasBreakdown: { [entry.statusPetugas]: 1 },
      pksBreakdown: { [entry.statusPks]: 1 },
      rawRow: [],
    }));

    const parsedRekap = parseSheetData(sourceTitle, sourceRows, rekapMappingOverride);
    const combinedRekapRecords =
      manualRekapRecords.length > 0
        ? [...parsedRekap.records, ...manualRekapRecords]
        : parsedRekap.records;
    const rekapFilters: FilterState = {
      ...filters,
      jenisPeserta: 'all',
      jenisLayanan: 'all',
    };
    const filteredRekap = filterRecords(combinedRekapRecords, rekapFilters);
    const agg = aggregateDashboardData(filteredRekap, parsedRekap.mapping, rekapFilters);

    if (explicitBlock) {
      const manualOnsite = matchingManualEntries.filter(
        (e) => e.statusPetugas === 'Onsite'
      ).length;
      const manualTidakAda = matchingManualEntries.filter(
        (e) => e.statusPetugas === 'Tidak Ada'
      ).length;
      const totalOnsite = explicitBlock.onsite + manualOnsite;
      const totalTidakAda = explicitBlock.tidakAda + manualTidakAda;
      const totalBlock = totalOnsite + totalTidakAda;
      const statusList = explicitBlock.statusList.map((item) => {
        if (item.label === 'Onsite') {
          return {
            ...item,
            count: totalOnsite,
            mppCount: totalOnsite,
            share: totalBlock > 0 ? (totalOnsite / totalBlock) * 100 : 0,
          };
        }
        if (item.label === 'Tidak Ada') {
          return {
            ...item,
            count: totalTidakAda,
            mppCount: totalTidakAda,
            share: totalBlock > 0 ? (totalTidakAda / totalBlock) * 100 : 0,
          };
        }
        return item;
      });

      return {
        ...agg,
        sourceTitle,
        petugasOnsiteCount: totalOnsite,
        petugasTidakAdaCount: totalTidakAda,
        petugasOnsiteShare: totalBlock > 0 ? (totalOnsite / totalBlock) * 100 : 0,
        statusPetugasList: statusList,
      };
    }

    return {
      ...agg,
      sourceTitle,
    };
  }, [
    rekapRawValues,
    rawValues,
    rekapPetugasTab?.title,
    rekapTab?.title,
    selectedSheetTitle,
    activeFile?.id,
    filters,
    manualEntries,
    firestoreMappingsByKey,
    isMonthlyMode,
  ]);

  // Extract Rekapitulasi Status PKS MPP (Ada PKS, Tidak Ada PKS, Progress PKS)
  const rekapPksSummary = useMemo(() => {
    if (isMonthlyMode) {
      return {
        items: [],
        canFilter: false,
        subtitle: '',
      };
    }

    if (summary.statusPksList.length > 0) {
      return {
        items: summary.statusPksList,
        canFilter: activeSheetHasPksCol,
        subtitle: `Rekapitulasi status Perjanjian Kerja Sama pada sheet ${selectedSheetTitle}`,
      };
    }

    const activeBlock = extractRekapitulasiPksBlock(rawValues);
    if (activeBlock && activeBlock.length > 0) {
      return {
        items: activeBlock,
        canFilter: false,
        subtitle: `Rekapitulasi status Perjanjian Kerja Sama pada sheet ${selectedSheetTitle}`,
      };
    }

    if (rekapPetugasSummary.statusPksList.length > 0) {
      return {
        items: rekapPetugasSummary.statusPksList,
        canFilter: false,
        subtitle: `Rekapitulasi status Perjanjian Kerja Sama pada sheet ${rekapPetugasSummary.sourceTitle}`,
      };
    }

    const rekapBlock = extractRekapitulasiPksBlock(rekapRawValues);
    if (rekapBlock && rekapBlock.length > 0) {
      return {
        items: rekapBlock,
        canFilter: false,
        subtitle: `Rekapitulasi status Perjanjian Kerja Sama pada sheet ${rekapPetugasSummary.sourceTitle}`,
      };
    }

    return {
      items: CANONICAL_PKS_LABELS.map((label) => ({
        label,
        count: 0,
        mppCount: 0,
        share: 0,
      })),
      canFilter: false,
      subtitle:
        'Rekapitulasi status Perjanjian Kerja Sama (Ada PKS, Tidak Ada PKS, Progress PKS)',
    };
  }, [
    isMonthlyMode,
    summary.statusPksList,
    activeSheetHasPksCol,
    selectedSheetTitle,
    rawValues,
    rekapRawValues,
    rekapPetugasSummary.statusPksList,
    rekapPetugasSummary.sourceTitle,
  ]);

  const wilayahWithPetugas = useMemo(() => {
    if (isMonthlyMode) return summary.wilayahList;
    const hasOwnStatus = summary.wilayahList.some(
      (w) => w.onsiteCount > 0 || w.tidakAdaCount > 0
    );
    if (hasOwnStatus || rekapPetugasSummary.wilayahList.length === 0) {
      return summary.wilayahList;
    }

    const lookup = new Map(
      rekapPetugasSummary.wilayahList.map((w) => [
        w.wilayahKerja.trim().toLowerCase(),
        w,
      ])
    );

    const merged = summary.wilayahList.map((w) => {
      const match = lookup.get(w.wilayahKerja.trim().toLowerCase());
      if (!match) return w;
      return {
        ...w,
        onsiteCount: match.onsiteCount,
        tidakAdaCount: match.tidakAdaCount,
        statusPetugasCounts: match.statusPetugasCounts,
      };
    });

    if (filters.statusPetugas === 'Onsite') {
      return merged.filter((w) => w.onsiteCount > 0);
    }
    if (filters.statusPetugas === 'Tidak Ada') {
      return merged.filter((w) => w.tidakAdaCount > 0);
    }
    return merged;
  }, [
    isMonthlyMode,
    summary.wilayahList,
    rekapPetugasSummary.wilayahList,
    filters.statusPetugas,
  ]);

  const topWilayahCandidates = useMemo(() => {
    if (isMonthlyMode) return [];
    if (filters.wilayahKerja === 'all') return wilayahWithPetugas;

    const baseFilters: FilterState = {
      ...filters,
      wilayahKerja: 'all',
    };
    const effectiveBaseFilters: FilterState = {
      ...baseFilters,
      statusPetugas:
        !activeSheetHasStatusCol && baseFilters.statusPetugas !== 'all'
          ? 'all'
          : baseFilters.statusPetugas,
      statusPks:
        !activeSheetHasPksCol && baseFilters.statusPks !== 'all'
          ? 'all'
          : baseFilters.statusPks,
    };
    const baseRecords = filterRecords(combinedRecords, effectiveBaseFilters);
    const baseAgg = aggregateDashboardData(baseRecords, parsedSheet.mapping, baseFilters);

    const hasOwnStatus = baseAgg.wilayahList.some(
      (w) => w.onsiteCount > 0 || w.tidakAdaCount > 0
    );
    if (hasOwnStatus || rekapPetugasSummary.wilayahList.length === 0) {
      return baseAgg.wilayahList;
    }

    const lookup = new Map(
      rekapPetugasSummary.wilayahList.map((w) => [
        w.wilayahKerja.trim().toLowerCase(),
        w,
      ])
    );
    const merged = baseAgg.wilayahList.map((w) => {
      const match = lookup.get(w.wilayahKerja.trim().toLowerCase());
      if (!match) return w;
      return {
        ...w,
        onsiteCount: match.onsiteCount,
        tidakAdaCount: match.tidakAdaCount,
        statusPetugasCounts: match.statusPetugasCounts,
      };
    });
    if (filters.statusPetugas === 'Onsite') {
      return merged.filter((w) => w.onsiteCount > 0);
    }
    if (filters.statusPetugas === 'Tidak Ada') {
      return merged.filter((w) => w.tidakAdaCount > 0);
    }
    return merged;
  }, [
    isMonthlyMode,
    filters,
    wilayahWithPetugas,
    activeSheetHasStatusCol,
    activeSheetHasPksCol,
    combinedRecords,
    parsedSheet.mapping,
    rekapPetugasSummary.wilayahList,
  ]);

  const handleSaveMapping = (override: Partial<ColumnMapping>) => {
    if (activeFile?.id && selectedSheetTitle) {
      localStorage.setItem(
        getMappingStorageKey(activeFile.id, selectedSheetTitle),
        JSON.stringify(override)
      );
      if (firebaseUser?.emailVerified) {
        void saveColumnMappingToFirestore(
          firebaseUser,
          activeFile.id,
          selectedSheetTitle,
          override
        );
      }
    }
    setMappingOverride(override);
  };

  const handleResetMapping = () => {
    if (activeFile?.id && selectedSheetTitle) {
      localStorage.removeItem(getMappingStorageKey(activeFile.id, selectedSheetTitle));
      if (firebaseUser?.emailVerified) {
        void deleteColumnMappingFromFirestore(firebaseUser, activeFile.id, selectedSheetTitle);
      }
    }
    setMappingOverride({});
  };

  useEffect(() => {
    if (
      !hasFirestoreEntriesSnapshotRef.current ||
      !firebaseUser?.emailVerified ||
      !activeFile?.id ||
      sheetTabs.length === 0
    ) {
      return;
    }
    void pushSnapshotToServer({
      spreadsheetId: activeFile.id,
      title: activeFile.name,
      webViewLink: activeFile.webViewLink,
      modifiedTime: lastModifiedRef.current,
      sheets: sheetTabs,
      valuesByTitle: serverValuesByTitle,
      manualEntries,
    });
  }, [
    manualEntries,
    firebaseUser,
    activeFile?.id,
    activeFile?.name,
    activeFile?.webViewLink,
    sheetTabs,
    serverValuesByTitle,
    pushSnapshotToServer,
  ]);

  const handleCreateManualEntry = async (input: MppManualEntryInput) => {
    if (!firebaseUser) {
      throw new Error('Silakan hubungkan akun Google untuk menyimpan ke Firebase.');
    }
    await createManualEntry(firebaseUser, input);
  };

  const handleUpdateManualEntry = async (entryId: string, input: MppManualEntryInput) => {
    if (!firebaseUser) {
      throw new Error('Silakan hubungkan akun Google untuk memperbarui data.');
    }
    await updateManualEntry(firebaseUser, entryId, input);
  };

  const handleDeleteManualEntry = async (entryId: string) => {
    if (!firebaseUser) {
      throw new Error('Silakan hubungkan akun Google untuk menghapus data.');
    }
    await deleteManualEntry(firebaseUser, entryId);
  };

  const handleSelectCustomSpreadsheet = async (spreadsheetId: string) => {
    const token = !needsAuth ? await getAccessToken() : null;
    if (token) {
      try {
        await loadSpreadsheetById(token, spreadsheetId);
        return;
      } catch {
        // Fall through to server public-link source attempt
      }
    }
    await connectPublicSpreadsheetLink(spreadsheetId);
  };

  const handleGoogleSignInForLoginScreen = async (): Promise<User | null> => {
    const result = await googleSignIn();
    setUser(result.user);
    setFirebaseUser(result.user);
    setNeedsAuth(false);
    return result.user;
  };

  const handleSaveCloudCredential = async (nextUsername: string, nextPassword: string) => {
    if (!firebaseUser || !firebaseUser.emailVerified) {
      throw new Error(
        'Akun Google terverifikasi diperlukan untuk menyimpan kredensial ke Cloud Firestore.'
      );
    }
    const saved = await saveAuthCredentialToFirestore(firebaseUser, nextUsername, nextPassword);
    setCloudCredential(saved);
    const idToken = await firebaseUser.getIdToken();
    const syncRes = await fetch('/api/auth/sync-cloud-credential', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(singleAuth?.token ? { Authorization: `Bearer ${singleAuth.token}` } : {}),
      },
      body: JSON.stringify({
        firebaseIdToken: idToken,
        username: saved.username,
        passwordSalt: saved.passwordSalt,
        passwordHash: saved.passwordHash,
        hashAlgorithm: saved.hashAlgorithm,
        iterations: saved.iterations,
      }),
    });
    if (!syncRes.ok) {
      throw new Error(
        'Kredensial tersimpan di Cloud Firestore, tetapi gagal disinkronkan ke sesi server.'
      );
    }
    setSingleAuth((prev) => (prev ? { ...prev, username: saved.username } : prev));
  };

  // Single-Login Gate
  if (!singleAuth) {
    return (
      <SingleLoginScreen
        onLoginSuccess={(session) => setSingleAuth(session)}
        firebaseUser={firebaseUser}
        onGoogleSyncRequest={handleGoogleSignInForLoginScreen}
      />
    );
  }

  const activePeriodLabel =
    selectedSheetTitle === rekapTab?.title
      ? `Semua Data (${selectedSheetTitle})`
      : selectedSheetTitle || 'Memuat Sheet';

  return (
    <div className="min-h-screen workspace-3d-canvas flex">
      {/* Mobile Sidebar Backdrop */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/50 backdrop-blur-[1px] lg:hidden"
          onClick={() => setMobileNavOpen(false)}
        />
      )}

      {/* Left Executive Navy Sidebar (256px) */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-64 bg-gradient-to-b from-[#0D2546] via-[#091B34] to-[#061224] text-slate-200 border-r border-white/10 shadow-[8px_0_28px_-6px_rgba(7,19,38,0.48)] flex flex-col justify-between transition-transform duration-200 lg:static lg:translate-x-0 ${
          mobileNavOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex flex-col min-h-0 flex-1">
          <div className="px-4 py-3.5 border-b border-white/10 flex items-center justify-between gap-2 bg-gradient-to-r from-white/[0.05] to-transparent">
            <div className="bg-white rounded-xl px-3 py-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,1),inset_0_-2px_0_rgba(203,213,225,0.65),0_8px_18px_-4px_rgba(0,0,0,0.42)] flex items-center justify-center flex-1 min-w-0">
              <img
                src={KOMPAS_MPP_LOGO}
                alt="Logo KOMPAS MPP BPJS Kesehatan"
                referrerPolicy="no-referrer"
                className="h-9 w-auto max-w-full object-contain"
              />
            </div>
            <button
              type="button"
              onClick={() => setMobileNavOpen(false)}
              className="lg:hidden p-1.5 text-slate-300 hover:text-white cursor-pointer shrink-0"
              aria-label="Tutup menu"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-4 space-y-6 overflow-y-auto flex-1">
            {/* Primary Navigation */}
            <nav className="space-y-1">
              <div className="px-2 pb-1.5 text-xs font-medium text-slate-400">
                Tampilan Dashboard
              </div>
              <button
                type="button"
                onClick={() => {
                  setActiveView('overview');
                  setMobileNavOpen(false);
                }}
                className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg transition-all cursor-pointer whitespace-nowrap ${
                  activeView === 'overview'
                    ? 'bg-gradient-to-r from-teal-500/25 to-emerald-500/15 text-teal-100 ring-1 ring-teal-400/35 shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_6px_14px_-4px_rgba(0,0,0,0.35)]'
                    : 'text-slate-300 hover:bg-white/5 hover:text-white'
                }`}
              >
                <LayoutDashboard className="w-4 h-4 shrink-0" />
                Ringkasan Eksekutif
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveView('wilayah');
                  setMobileNavOpen(false);
                }}
                className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg transition-all cursor-pointer whitespace-nowrap ${
                  activeView === 'wilayah'
                    ? 'bg-gradient-to-r from-teal-500/25 to-emerald-500/15 text-teal-100 ring-1 ring-teal-400/35 shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_6px_14px_-4px_rgba(0,0,0,0.35)]'
                    : 'text-slate-300 hover:bg-white/5 hover:text-white'
                }`}
              >
                <MapPin className="w-4 h-4 shrink-0" />
                {isMonthlyMode ? 'Rekapitulasi Nama KC' : 'Wilayah & Unit MPP'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveView('table');
                  setMobileNavOpen(false);
                }}
                className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg transition-all cursor-pointer whitespace-nowrap ${
                  activeView === 'table'
                    ? 'bg-gradient-to-r from-teal-500/25 to-emerald-500/15 text-teal-100 ring-1 ring-teal-400/35 shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_6px_14px_-4px_rgba(0,0,0,0.35)]'
                    : 'text-slate-300 hover:bg-white/5 hover:text-white'
                }`}
              >
                <Table2 className="w-4 h-4 shrink-0" />
                Data Lengkap &amp; Ekspor
              </button>
            </nav>

            {/* Period / Sheet Selector */}
            <div className="space-y-1">
              <div className="px-2 pb-1.5 text-xs font-medium text-slate-400">
                Periode Data (Sheet)
              </div>

              {rekapTab && (
                <button
                  type="button"
                  onClick={() => {
                    void handleSelectSheetTab(rekapTab.title);
                    setMobileNavOpen(false);
                  }}
                  className={`w-full flex items-center justify-between px-3 py-2 text-sm rounded-lg transition-all cursor-pointer ${
                    selectedSheetTitle === rekapTab.title
                      ? 'bg-gradient-to-r from-emerald-600 to-teal-600 text-white font-medium btn-3d-primary'
                      : 'text-slate-300 hover:bg-white/5 hover:text-white'
                  }`}
                >
                  <span className="truncate">Semua ({rekapTab.title})</span>
                </button>
              )}

              {monthlyTabs.length > 0 && (
                <div className="pt-2 space-y-0.5">
                  <div className="px-2 py-1 text-xs text-slate-400">Per Bulan</div>
                  {monthlyTabs.map((tab) => (
                    <button
                      key={tab.sheetId}
                      type="button"
                      onClick={() => {
                        void handleSelectSheetTab(tab.title);
                        setMobileNavOpen(false);
                      }}
                      className={`w-full flex items-center justify-between px-3 py-1.5 text-sm rounded-lg transition-all cursor-pointer ${
                        selectedSheetTitle === tab.title
                          ? 'bg-gradient-to-r from-sky-600 to-blue-600 text-white font-medium shadow-[inset_0_1px_0_rgba(255,255,255,0.28),inset_0_-1.5px_0_rgba(0,0,0,0.25),0_6px_14px_-4px_rgba(2,132,199,0.45)]'
                          : 'text-slate-300 hover:bg-white/5 hover:text-white'
                      }`}
                    >
                      <span className="truncate">{tab.title}</span>
                    </button>
                  ))}
                </div>
              )}

              {otherTabs.length > 0 && (
                <div className="pt-2 space-y-0.5">
                  <div className="px-2 py-1 text-xs text-slate-400">Sheet Lainnya</div>
                  {otherTabs.map((tab) => (
                    <button
                      key={tab.sheetId}
                      type="button"
                      onClick={() => {
                        void handleSelectSheetTab(tab.title);
                        setMobileNavOpen(false);
                      }}
                      className={`w-full flex items-center justify-between px-3 py-1.5 text-sm rounded-lg transition-colors cursor-pointer ${
                        selectedSheetTitle === tab.title
                          ? 'bg-sky-600 text-white font-medium shadow-xs'
                          : 'text-slate-300 hover:bg-white/5 hover:text-white'
                      }`}
                    >
                      <span className="truncate">{tab.title}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Bottom Source & Account Section */}
        <div className="p-4 border-t border-white/10 space-y-3 bg-[#07162B]">
          <div className="space-y-1.5 text-xs">
            <div className="flex items-center justify-between text-slate-400">
              <span>Sumber</span>
              <span className="font-medium text-white truncate max-w-[140px]" title={activeFile?.name}>
                {activeFile?.name ?? 'Belum terhubung'}
              </span>
            </div>
            <div className="flex items-center justify-between text-slate-400">
              <span>Sinkronisasi</span>
              <span className="font-mono text-teal-300 tabular-nums">
                {formatTimeId(lastSyncedAt)}
              </span>
            </div>
            <label className="flex items-center justify-between text-slate-300 pt-1 cursor-pointer">
              <span>Auto-refresh (30d)</span>
              <input
                type="checkbox"
                checked={autoSyncEnabled}
                onChange={(e) => setAutoSyncEnabled(e.target.checked)}
                className="accent-teal-400 cursor-pointer"
              />
            </label>
          </div>

          <div className="space-y-2 pt-1">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setIsMappingModalOpen(true)}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-100 bg-white/10 border border-white/15 rounded-md hover:bg-white/15 transition-colors cursor-pointer whitespace-nowrap"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-teal-300" />
                Sumber &amp; Kolom
              </button>
              {spreadsheetUrl && (
                <a
                  href={spreadsheetUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Buka Spreadsheet di Tab Baru"
                  className="p-1.5 text-slate-200 bg-white/10 border border-white/15 rounded-md hover:bg-white/15 hover:text-white transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
            <button
              type="button"
              onClick={() => setIsAuthModalOpen(true)}
              className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-100 bg-white/10 border border-white/15 rounded-md hover:bg-white/15 transition-colors cursor-pointer whitespace-nowrap"
            >
              <KeyRound className="w-3.5 h-3.5 text-amber-300" />
              Akun Login (Cloud)
            </button>
          </div>

          <div className="pt-2 border-t border-white/10 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white truncate">
                {singleAuth.username}
              </div>
              <div className="text-xs text-slate-400 truncate">
                {syncSourceMode === 'oauth'
                  ? user?.email || 'Google Terhubung'
                  : syncSourceMode === 'server_live'
                  ? 'Sinkronisasi Server Live'
                  : activeFile
                  ? 'Data Sinkronisasi Server'
                  : user?.email || 'Belum terhubung'}
              </div>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              title="Keluar sesi"
              className="p-1.5 text-slate-400 hover:text-rose-300 rounded cursor-pointer shrink-0 transition-colors"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar Contract */}
        <header className="bg-white/95 backdrop-blur-xs border-b border-slate-200/90 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.08)] px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 hover:text-slate-900 border border-slate-200 rounded-md cursor-pointer shrink-0"
              aria-label="Buka menu navigasi"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2.5 sm:gap-3 text-sm min-w-0">
              <img
                src={KOMPAS_MPP_LOGO}
                alt="Logo KOMPAS MPP BPJS Kesehatan"
                referrerPolicy="no-referrer"
                className="h-7 sm:h-8 w-auto object-contain shrink-0"
              />
              <span className="text-slate-300 hidden sm:inline" aria-hidden="true">
                /
              </span>
              <span className="text-teal-700 font-medium truncate hidden sm:inline">
                {activePeriodLabel}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0 ml-auto">
            <button
              type="button"
              onClick={() => setIsManualEntryModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 sm:px-3.5 py-2 text-xs font-semibold text-white bg-gradient-to-r from-[#143763] to-[#081A33] hover:from-[#19457C] hover:to-[#0C2547] rounded-lg cursor-pointer whitespace-nowrap shrink-0 btn-3d-navy"
            >
              <PlusCircle className="w-3.5 h-3.5 text-teal-300" />
              <span>Input Data</span>
              <span className="hidden sm:inline">MPP</span>
            </button>
            <button
              type="button"
              onClick={() =>
                !activeFile && needsAuth ? void handleLogin() : void handleManualSync()
              }
              disabled={isSyncing || isInitialLoading || isLoggingIn || isConnectingPublic}
              className="inline-flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 text-xs font-semibold text-white bg-gradient-to-r from-teal-700 to-emerald-600 hover:from-teal-600 hover:to-emerald-500 disabled:opacity-60 rounded-lg cursor-pointer whitespace-nowrap shrink-0 btn-3d-primary"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`}
              />
              {!activeFile && needsAuth
                ? isLoggingIn
                  ? 'Menghubungkan...'
                  : 'Hubungkan'
                : isSyncing
                ? 'Menyinkronkan...'
                : 'Sinkronkan'}
            </button>
          </div>
        </header>

        {/* Workspace Filter Toolbar */}
        <div className="bg-white/90 border-b border-slate-200/90 shadow-[0_4px_14px_-8px_rgba(15,23,42,0.12)] px-6 py-3">
          <div
            className={`max-w-7xl mx-auto grid grid-cols-1 sm:grid-cols-2 ${
              isMonthlyMode
                ? 'lg:grid-cols-4'
                : activeSheetHasPksCol
                ? 'lg:grid-cols-6'
                : 'lg:grid-cols-5'
            } gap-3`}
          >
            {/* Period / Month Selector */}
            <div>
              <label
                htmlFor="filter-periode"
                className="block text-xs font-medium text-slate-500 mb-1"
              >
                Periode / Sheet
              </label>
              <div className="relative">
                <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <select
                  id="filter-periode"
                  value={selectedSheetTitle}
                  onChange={(e) => void handleSelectSheetTab(e.target.value)}
                  disabled={sheetTabs.length === 0}
                  className="w-full pl-8 pr-3 py-1.5 text-sm bg-slate-50 border border-slate-200/90 rounded-md focus:outline-none focus:border-teal-600 focus:bg-white input-3d"
                >
                  {rekapTab && (
                    <option value={rekapTab.title}>
                      Semua Data ({rekapTab.title})
                    </option>
                  )}
                  {monthlyTabs.length > 0 && (
                    <optgroup label="Data Per Bulan">
                      {monthlyTabs.map((tab) => (
                        <option key={tab.sheetId} value={tab.title}>
                          {tab.title}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {otherTabs.length > 0 && (
                    <optgroup label="Sheet Lainnya">
                      {otherTabs.map((tab) => (
                        <option key={tab.sheetId} value={tab.title}>
                          {tab.title}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </div>
            </div>

            {/* Wilayah Kerja / Nama KC Filter */}
            <div>
              <label
                htmlFor="filter-wilayah"
                className="block text-xs font-medium text-slate-500 mb-1"
              >
                {isMonthlyMode ? 'Nama KC' : 'Wilayah Kerja'}
              </label>
              <select
                id="filter-wilayah"
                value={filters.wilayahKerja}
                onChange={(e) =>
                  setFilters((prev) => ({ ...prev, wilayahKerja: e.target.value }))
                }
                className="w-full px-3 py-1.5 text-sm bg-slate-50 border border-slate-200/90 rounded-md focus:outline-none focus:border-teal-600 focus:bg-white input-3d"
              >
                <option value="all">
                  {isMonthlyMode
                    ? `Semua KC (${filterOptions.wilayahOptions.length})`
                    : `Semua Wilayah (${filterOptions.wilayahOptions.length})`}
                </option>
                {filterOptions.wilayahOptions.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>

            {/* Status Petugas Filter (Rekapitulasi only) */}
            {!isMonthlyMode && (
              <div>
                <label
                  htmlFor="filter-petugas"
                  className="block text-xs font-medium text-slate-500 mb-1"
                >
                  Status Petugas
                </label>
                <select
                  id="filter-petugas"
                  value={filters.statusPetugas}
                  onChange={(e) =>
                    setFilters((prev) => ({ ...prev, statusPetugas: e.target.value }))
                  }
                  className="w-full px-3 py-1.5 text-sm bg-slate-50 border border-slate-200/90 rounded-md focus:outline-none focus:border-teal-600 focus:bg-white input-3d"
                >
                  <option value="all">Semua Status ({filterOptions.statusOptions.length})</option>
                  {filterOptions.statusOptions.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Status PKS Filter (Rekapitulasi with PKS column) */}
            {!isMonthlyMode && activeSheetHasPksCol && (
              <div>
                <label
                  htmlFor="filter-pks"
                  className="block text-xs font-medium text-slate-500 mb-1"
                >
                  Status PKS
                </label>
                <select
                  id="filter-pks"
                  value={filters.statusPks}
                  onChange={(e) =>
                    setFilters((prev) => ({ ...prev, statusPks: e.target.value }))
                  }
                  className="w-full px-3 py-1.5 text-sm bg-slate-50 border border-slate-200/90 rounded-md focus:outline-none focus:border-teal-600 focus:bg-white input-3d"
                >
                  <option value="all">Semua PKS (3)</option>
                  {CANONICAL_PKS_LABELS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Jenis Peserta Filter */}
            <div>
              <label
                htmlFor="filter-peserta"
                className="block text-xs font-medium text-slate-500 mb-1"
              >
                Jenis Peserta
              </label>
              <select
                id="filter-peserta"
                value={filters.jenisPeserta}
                onChange={(e) =>
                  setFilters((prev) => ({ ...prev, jenisPeserta: e.target.value }))
                }
                className="w-full px-3 py-1.5 text-sm bg-slate-50 border border-slate-200/90 rounded-md focus:outline-none focus:border-teal-600 focus:bg-white input-3d"
              >
                <option value="all">Semua Peserta ({filterOptions.pesertaOptions.length})</option>
                {filterOptions.pesertaOptions.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>

            {/* Jenis Layanan Filter */}
            <div>
              <label
                htmlFor="filter-layanan"
                className="block text-xs font-medium text-slate-500 mb-1"
              >
                Jenis Layanan
              </label>
              <select
                id="filter-layanan"
                value={filters.jenisLayanan}
                onChange={(e) =>
                  setFilters((prev) => ({ ...prev, jenisLayanan: e.target.value }))
                }
                className="w-full px-3 py-1.5 text-sm bg-slate-50 border border-slate-200/90 rounded-md focus:outline-none focus:border-teal-600 focus:bg-white input-3d"
              >
                <option value="all">Semua Layanan ({filterOptions.layananOptions.length})</option>
                {filterOptions.layananOptions.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* Main Viewport */}
        <main className="flex-1 px-6 py-6">
          <div className="max-w-7xl mx-auto space-y-6">
            {/* Strategic Executive Banner */}
            <section className="relative overflow-hidden hero-3d text-white rounded-2xl p-6 flex flex-wrap items-center justify-between gap-6">
              <div className="hero-3d-grid absolute inset-0 pointer-events-none" aria-hidden="true" />
              <div
                className="absolute -right-16 -top-16 w-64 h-64 rounded-full bg-teal-400/15 blur-2xl pointer-events-none"
                aria-hidden="true"
              />
              <div className="relative z-10 flex flex-wrap items-center gap-4">
                <div className="bg-white rounded-xl px-3.5 py-2 shadow-[inset_0_1px_0_rgba(255,255,255,1),inset_0_-2px_0_rgba(203,213,225,0.65),0_12px_26px_-6px_rgba(0,0,0,0.45)] shrink-0">
                  <img
                    src={KOMPAS_MPP_LOGO}
                    alt="Logo KOMPAS MPP BPJS Kesehatan"
                    referrerPolicy="no-referrer"
                    className="h-11 sm:h-12 w-auto object-contain"
                  />
                </div>
                <div>
                  <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white">
                    KOMPAS MPP
                  </h1>
                  <p className="text-xs sm:text-sm text-teal-100/90 mt-0.5">
                    Kendali Operasional Monitoring Pelayanan dan Analisis MPP
                  </p>
                </div>
              </div>
            </section>

            {/* Active Filters Strip */}
            <ActiveFilterStrip
              filters={filters}
              isMonthlyMode={isMonthlyMode}
              onClearKey={(key) =>
                setFilters((prev) => ({
                  ...prev,
                  [key]: key === 'searchQuery' ? '' : 'all',
                }))
              }
              onResetAll={() => setFilters(INITIAL_FILTERS)}
            />

            {/* Diagnostic & Actionable Error Panel */}
            {dataError && (
              <div className="bg-white border border-rose-200 rounded-lg p-6 space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="max-w-2xl">
                    <h3 className="text-base font-semibold text-rose-800">
                      Spreadsheet Belum Terbaca
                    </h3>
                    <p className="text-sm text-rose-700 mt-1 leading-relaxed">{dataError}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {(errorCategory === 'insufficient_scope' || errorCategory === 'api_disabled') && (
                      <button
                        type="button"
                        onClick={() => void handleLogin()}
                        className="px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                      >
                        Masuk Ulang &amp; Centang Izin
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleManualSync()}
                      className="px-3.5 py-2 text-xs font-medium text-white bg-rose-700 hover:bg-rose-800 rounded-md cursor-pointer whitespace-nowrap"
                    >
                      Coba Muat Ulang
                    </button>
                  </div>
                </div>

                {/* Excel (.xlsx) conversion instructions */}
                {excelMatches.length > 0 && (
                  <div className="p-4 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-900 space-y-1.5">
                    <div className="font-semibold">
                      File Excel Terdeteksi: {excelMatches.map((f) => f.name).join(', ')}
                    </div>
                    <p>
                      Buka file tersebut di Google Drive, klik menu{' '}
                      <span className="font-semibold">File → Simpan sebagai Google Spreadsheet</span>,
                      lalu klik <span className="font-semibold">Coba Muat Ulang</span>.
                    </p>
                  </div>
                )}

                {/* Quick Paste Google Sheets URL directly */}
                <div className="pt-4 border-t border-slate-100 space-y-2">
                  <label className="block text-xs font-medium text-slate-700">
                    Tempel Link Google Spreadsheet MPP Semesta Secara Langsung
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      value={quickLinkInput}
                      onChange={(e) => setQuickLinkInput(e.target.value)}
                      placeholder="https://docs.google.com/spreadsheets/d/..."
                      className="flex-1 min-w-[260px] px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:border-teal-600 focus:bg-white"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const extracted = extractSpreadsheetIdFromInput(quickLinkInput);
                        if (!extracted) {
                          setDataError('Format link atau ID Google Spreadsheet tidak valid.');
                          return;
                        }
                        setQuickLinkInput('');
                        void handleSelectCustomSpreadsheet(extracted);
                      }}
                      className="px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Buka Link Spreadsheet
                    </button>
                  </div>
                </div>

                {/* Recent Spreadsheets picker if MPP Semesta exact name wasn't matched */}
                {availableFiles.length > 0 && (
                  <div className="pt-4 border-t border-slate-100 space-y-2">
                    <div className="text-xs font-medium text-slate-700">
                      Spreadsheet lain yang ditemukan di Google Drive ({user?.email}):
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {availableFiles.slice(0, 8).map((file) => (
                        <button
                          key={file.id}
                          type="button"
                          onClick={() => void handleSelectCustomSpreadsheet(file.id)}
                          className="text-left px-3 py-2 text-xs border border-slate-200 rounded-md hover:border-teal-600 hover:bg-teal-50/40 transition-colors cursor-pointer flex items-center justify-between gap-2"
                        >
                          <span className="font-medium text-slate-900 truncate">
                            {file.name}
                          </span>
                          <span className="text-teal-700 shrink-0">Pilih</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Parser Warnings */}
            {!dataError && parsedSheet.warnings.length > 0 && !isInitialLoading && (
              <div className="bg-white border border-amber-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-4">
                <p className="text-xs text-amber-800">{parsedSheet.warnings[0]}</p>
                <button
                  type="button"
                  onClick={() => setIsMappingModalOpen(true)}
                  className="px-3 py-1.5 text-xs font-medium text-amber-900 bg-amber-50 border border-amber-200 rounded-md hover:bg-amber-100 cursor-pointer whitespace-nowrap"
                >
                  Sesuaikan Pemetaan Kolom
                </button>
              </div>
            )}

            {/* Google Spreadsheet Connection Prompt (shown only when no server sync, no Google OAuth, and no Firestore manual entries) */}
            {!activeFile && needsAuth && !isInitialLoading && manualEntries.length === 0 ? (
              <section className="bg-white rounded-2xl p-8 surface-3d">
                <div className="max-w-2xl space-y-6">
                  <div>
                    <h2 className="text-lg font-bold text-slate-900">
                      Hubungkan Google Spreadsheet MPP Semesta
                    </h2>
                    <p className="text-sm text-slate-600 mt-2 leading-relaxed">
                      Anda telah masuk sebagai{' '}
                      <span className="font-semibold text-slate-900">{singleAuth.username}</span>.
                      Hubungkan sumber data{' '}
                      <span className="font-semibold text-slate-900">MPP Semesta</span> sekali
                      melalui akun Google pemilik atau tautan berbagi agar semua pengguna dapat
                      melihat dashboard yang sinkron otomatis.
                    </p>
                  </div>

                  {authError && (
                    <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700">
                      {authError}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-4">
                    <GoogleSignInButton
                      onClick={handleLogin}
                      disabled={isLoggingIn}
                      label={isLoggingIn ? 'Menghubungkan...' : 'Sign in with Google'}
                    />
                  </div>

                  <div className="pt-5 border-t border-slate-200/80 space-y-2">
                    <label
                      htmlFor="public-sheet-link"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Atau Tempel Tautan Google Spreadsheet (Siapa Saja yang Memiliki Link)
                    </label>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const extracted = extractSpreadsheetIdFromInput(publicSourceInput);
                        if (!extracted) {
                          setDataError('Format link atau ID Google Spreadsheet tidak valid.');
                          return;
                        }
                        void connectPublicSpreadsheetLink(publicSourceInput);
                      }}
                      className="flex flex-wrap gap-2"
                    >
                      <input
                        id="public-sheet-link"
                        type="text"
                        value={publicSourceInput}
                        onChange={(e) => setPublicSourceInput(e.target.value)}
                        placeholder="https://docs.google.com/spreadsheets/d/..."
                        className="flex-1 min-w-[260px] px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-600 focus:bg-white input-3d"
                      />
                      <button
                        type="submit"
                        disabled={isConnectingPublic}
                        className="px-4 py-2 text-xs font-semibold text-white bg-gradient-to-r from-[#143763] to-[#081A33] disabled:opacity-60 rounded-lg cursor-pointer whitespace-nowrap shrink-0 btn-3d-navy"
                      >
                        {isConnectingPublic ? 'Memuat...' : 'Sinkronkan Link'}
                      </button>
                    </form>
                  </div>
                </div>
              </section>
            ) : isInitialLoading ? (
              <div className="space-y-6 animate-pulse">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  {[1, 2, 3, 4].map((i) => (
                    <div
                      key={i}
                      className="h-28 bg-white border border-slate-200 rounded-lg p-5"
                    >
                      <div className="h-3 w-24 bg-slate-200 rounded" />
                      <div className="h-7 w-32 bg-slate-200 rounded mt-4" />
                    </div>
                  ))}
                </div>
                <div className="h-80 bg-white border border-slate-200 rounded-lg" />
              </div>
            ) : !dataError && combinedRecords.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-lg p-12 text-center">
                <Building2 className="w-8 h-8 text-slate-400 mx-auto mb-3" />
                <h2 className="text-base font-semibold text-slate-900">
                  Belum Ada Data Terbaca di Sheet &ldquo;{selectedSheetTitle}&rdquo;
                </h2>
                <p className="text-xs text-slate-500 max-w-md mx-auto mt-1.5">
                  Pastikan sheet memiliki baris header dan data layanan MPP, atau sesuaikan
                  pemetaan kolom jika nama kolom di spreadsheet berbeda.
                </p>
                <div className="mt-5 flex items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => setIsMappingModalOpen(true)}
                    className="px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer"
                  >
                    Atur Pemetaan Kolom
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleManualSync()}
                    className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md cursor-pointer"
                  >
                    Muat Ulang Data
                  </button>
                </div>
              </div>
            ) : (
              <>
                {/* KPI Strip */}
                {isMonthlyMode ? (
                  <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="bg-gradient-to-br from-indigo-50/95 via-white to-slate-50/70 rounded-xl p-5 kpi-card-3d flex items-start justify-between gap-4">
                      <div>
                        <div className="text-xs font-semibold text-indigo-900/75">
                          Nama KC Terdata
                        </div>
                        <div className="mt-2 font-mono text-3xl font-bold text-indigo-950 tabular-nums">
                          {summary.totalWilayahKerja.toLocaleString('id-ID')}
                        </div>
                        <div className="mt-2 text-xs text-slate-600">
                          Rekapitulasi bulan {selectedSheetTitle}
                        </div>
                      </div>
                      <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-500 to-indigo-700 text-white flex items-center justify-center shrink-0 icon-3d">
                        <MapPin className="w-4 h-4" />
                      </div>
                    </div>

                    <div className="bg-gradient-to-br from-sky-50/95 via-white to-slate-50/70 rounded-xl p-5 kpi-card-3d flex items-start justify-between gap-4">
                      <div>
                        <div className="text-xs font-semibold text-sky-900/75">
                          Total Jenis Peserta
                        </div>
                        <div className="mt-2 font-mono text-3xl font-bold text-sky-950 tabular-nums">
                          {rekapPesertaSummary.items
                            .reduce((acc, item) => acc + item.count, 0)
                            .toLocaleString('id-ID')}
                        </div>
                        <div className="mt-2 text-xs text-slate-600">
                          PBI/PBPU Pemda Kelas 3 · PBPU · PPU
                        </div>
                      </div>
                      <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-sky-500 to-blue-700 text-white flex items-center justify-center shrink-0 icon-3d">
                        <Users className="w-4 h-4" />
                      </div>
                    </div>

                    <div className="bg-gradient-to-br from-emerald-50/95 via-white to-slate-50/70 rounded-xl p-5 kpi-card-3d flex items-start justify-between gap-4">
                      <div>
                        <div className="text-xs font-semibold text-emerald-900/75">
                          Total Jenis Layanan
                        </div>
                        <div className="mt-2 font-mono text-3xl font-bold text-emerald-800 tabular-nums">
                          {rekapLayananSummary.items
                            .reduce((acc, item) => acc + item.count, 0)
                            .toLocaleString('id-ID')}
                        </div>
                        <div className="mt-2 text-xs text-slate-600">
                          10 kategori layanan bulan {selectedSheetTitle}
                        </div>
                      </div>
                      <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-700 text-white flex items-center justify-center shrink-0 icon-3d">
                        <Layers className="w-4 h-4" />
                      </div>
                    </div>
                  </section>
                ) : (
                  <div className="space-y-4">
                    <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                      <div className="bg-gradient-to-br from-indigo-50/95 via-white to-slate-50/70 rounded-xl p-5 kpi-card-3d flex items-start justify-between gap-3">
                        <div>
                          <div className="text-xs font-semibold text-indigo-900/75">
                            Wilayah Kerja Terdata
                          </div>
                          <div className="mt-2 font-mono text-3xl font-bold text-indigo-950 tabular-nums">
                            {summary.totalWilayahKerja.toLocaleString('id-ID')}
                          </div>
                          <div className="mt-2 text-xs text-slate-600">
                            Cakupan sheet {selectedSheetTitle}
                          </div>
                        </div>
                        <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-500 to-indigo-700 text-white flex items-center justify-center shrink-0 icon-3d">
                          <MapPin className="w-4 h-4" />
                        </div>
                      </div>

                      <div className="bg-gradient-to-br from-sky-50/95 via-white to-slate-50/70 rounded-xl p-5 kpi-card-3d flex items-start justify-between gap-3">
                        <div>
                          <div className="text-xs font-semibold text-sky-900/75">
                            Total Mall Pelayanan Publik
                          </div>
                          <div className="mt-2 font-mono text-3xl font-bold text-sky-950 tabular-nums">
                            {summary.totalMpp.toLocaleString('id-ID')}
                          </div>
                          <div className="mt-2 text-xs text-slate-600 tabular-nums">
                            Rata-rata{' '}
                            {summary.totalWilayahKerja > 0
                              ? (summary.totalMpp / summary.totalWilayahKerja).toFixed(1)
                              : '0'}{' '}
                            MPP / wilayah
                          </div>
                        </div>
                        <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-sky-500 to-blue-700 text-white flex items-center justify-center shrink-0 icon-3d">
                          <Building2 className="w-4 h-4" />
                        </div>
                      </div>

                      <div className="bg-gradient-to-br from-emerald-50/95 via-white to-slate-50/70 rounded-xl p-5 kpi-card-3d flex items-start justify-between gap-3">
                        <div>
                          <div className="text-xs font-semibold text-emerald-900/75">
                            Total Transaksi Layanan
                          </div>
                          <div className="mt-2 font-mono text-3xl font-bold text-emerald-800 tabular-nums">
                            {summary.totalTransaksi.toLocaleString('id-ID')}
                          </div>
                          <div className="mt-2 text-xs text-slate-600 tabular-nums">
                            Rata-rata {summary.avgTransaksiPerMpp.toLocaleString('id-ID')} / MPP
                          </div>
                        </div>
                        <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-700 text-white flex items-center justify-center shrink-0 icon-3d">
                          <Activity className="w-4 h-4" />
                        </div>
                      </div>

                      <div className="bg-gradient-to-br from-teal-50/85 via-white to-rose-50/70 rounded-xl p-5 kpi-card-3d">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <div className="text-xs font-semibold text-slate-600">
                              Status Petugas
                            </div>
                            <div className="mt-2 flex items-baseline gap-3">
                              <div>
                                <span className="font-mono text-2xl font-bold text-emerald-700 tabular-nums">
                                  {rekapPetugasSummary.petugasOnsiteCount.toLocaleString('id-ID')}
                                </span>
                                <span className="text-xs font-medium text-emerald-800 ml-1">
                                  Onsite
                                </span>
                              </div>
                              <span className="text-slate-300" aria-hidden="true">/</span>
                              <div>
                                <span className="font-mono text-2xl font-bold text-rose-700 tabular-nums">
                                  {rekapPetugasSummary.petugasTidakAdaCount.toLocaleString('id-ID')}
                                </span>
                                <span className="text-xs font-medium text-rose-800 ml-1">
                                  Tidak Ada
                                </span>
                              </div>
                            </div>
                          </div>
                          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#143763] to-[#081A33] text-teal-300 flex items-center justify-center shrink-0 icon-3d">
                            <UserCheck className="w-4 h-4" />
                          </div>
                        </div>
                        <div className="mt-3 h-2 w-full rounded-full bg-rose-200/90 bar-3d-track overflow-hidden">
                          <div
                            className="h-full bg-gradient-to-r from-emerald-500 to-teal-500 rounded-full bar-3d-fill transition-all duration-300"
                            style={{ width: `${rekapPetugasSummary.petugasOnsiteShare}%` }}
                          />
                        </div>
                        <div className="mt-1.5 text-xs text-slate-600 tabular-nums">
                          Sheet {rekapPetugasSummary.sourceTitle} ·{' '}
                          {rekapPetugasSummary.petugasOnsiteShare.toFixed(1)}% Onsite
                        </div>
                      </div>
                    </section>

                    <StatusPksPanel
                      items={rekapPksSummary.items}
                      selectedStatus={filters.statusPks}
                      onSelectStatus={(status) =>
                        setFilters((prev) => ({ ...prev, statusPks: status }))
                      }
                      canFilter={rekapPksSummary.canFilter}
                      subtitle={rekapPksSummary.subtitle}
                    />
                  </div>
                )}

                {/* View-specific content */}
                {activeView === 'overview' && (
                  <div className="space-y-6">
                    {/* Row 1: Jenis Peserta & Jenis Layanan */}
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
                      <CategoryBreakdownPanel
                        title="Jenis Peserta"
                        subtitle={
                          rekapPesertaSummary.fromRekapBlock
                            ? `Rekapitulasi jumlah peserta (PBI/PBPU Pemda Kelas 3, PBPU, PPU)`
                            : `Rekapitulasi jumlah peserta pada sheet ${selectedSheetTitle} (PBI/PBPU Pemda Kelas 3, PBPU, PPU)`
                        }
                        items={rekapPesertaSummary.items}
                        selectedValue={filters.jenisPeserta}
                        onSelect={(v) =>
                          setFilters((prev) => ({ ...prev, jenisPeserta: v }))
                        }
                        palette="peserta"
                      />
                      <CategoryBreakdownPanel
                        title="Jenis Layanan"
                        subtitle={
                          rekapLayananSummary.fromRekapBlock
                            ? 'Rekapitulasi jenis layanan sesuai kolom spreadsheet'
                            : `Rekapitulasi jenis layanan pada sheet ${selectedSheetTitle}`
                        }
                        items={rekapLayananSummary.items}
                        selectedValue={filters.jenisLayanan}
                        onSelect={(v) =>
                          setFilters((prev) => ({ ...prev, jenisLayanan: v }))
                        }
                        palette="layanan"
                      />
                    </div>

                    {/* Row 2: Top 5 Wilayah Kerja (Jumlah MPP & Transaksi) */}
                    {!isMonthlyMode && (
                      <TopWilayahHighlightsPanel
                        wilayahList={topWilayahCandidates}
                        selectedWilayah={filters.wilayahKerja}
                        onSelectWilayah={(w) =>
                          setFilters((prev) => ({ ...prev, wilayahKerja: w }))
                        }
                      />
                    )}

                    {/* Row 3: Wilayah / Nama KC */}
                    <WilayahBreakdownPanel
                      wilayahList={wilayahWithPetugas}
                      selectedWilayah={filters.wilayahKerja}
                      onSelectWilayah={(w) =>
                        setFilters((prev) => ({ ...prev, wilayahKerja: w }))
                      }
                      isMonthlyMode={isMonthlyMode}
                    />

                    {/* Row 3: Rincian Data Table */}
                    <DataTableView
                      records={filteredRecords}
                      sheetTitle={selectedSheetTitle || 'Rekapitulasi'}
                      searchQuery={filters.searchQuery}
                      onSearchChange={(q) =>
                        setFilters((prev) => ({ ...prev, searchQuery: q }))
                      }
                      isMonthlyMode={isMonthlyMode}
                      wilayahSummaries={wilayahWithPetugas}
                    />
                  </div>
                )}

                {activeView === 'wilayah' && (
                  <div className="space-y-6">
                    {!isMonthlyMode && (
                      <TopWilayahHighlightsPanel
                        wilayahList={topWilayahCandidates}
                        selectedWilayah={filters.wilayahKerja}
                        onSelectWilayah={(w) =>
                          setFilters((prev) => ({ ...prev, wilayahKerja: w }))
                        }
                      />
                    )}

                    <WilayahBreakdownPanel
                      wilayahList={wilayahWithPetugas}
                      selectedWilayah={filters.wilayahKerja}
                      onSelectWilayah={(w) =>
                        setFilters((prev) => ({ ...prev, wilayahKerja: w }))
                      }
                      isMonthlyMode={isMonthlyMode}
                    />

                    {!isMonthlyMode && (
                      <section className="bg-white rounded-xl p-6 surface-3d">
                        <div className="pb-4 border-b border-slate-100">
                          <h2 className="text-base font-semibold text-slate-900">
                            Daftar Unit MPP per Wilayah Kerja
                          </h2>
                          <p className="text-xs text-slate-500 mt-1">
                            Rincian unit MPP, petugas Onsite/Tidak Ada, dan volume transaksi pada
                            setiap wilayah kerja
                          </p>
                        </div>

                        <div className="mt-4 divide-y divide-slate-100">
                          {wilayahWithPetugas.map((w) => (
                            <div key={w.wilayahKerja} className="py-4">
                              <div className="flex flex-wrap items-baseline justify-between gap-2">
                                <h3 className="text-sm font-semibold text-slate-900">
                                  {w.wilayahKerja}
                                </h3>
                                <div className="text-xs text-slate-600 font-mono tabular-nums">
                                  {w.jumlahMpp} MPP ·{' '}
                                  <span className="text-emerald-700 font-medium">
                                    {w.onsiteCount} Onsite
                                  </span>{' '}
                                  ·{' '}
                                  <span className="text-rose-700 font-medium">
                                    {w.tidakAdaCount} Tidak Ada
                                  </span>{' '}
                                  · {w.jumlahTransaksi.toLocaleString('id-ID')} transaksi (
                                  {w.shareTransaksi.toFixed(1)}%)
                                </div>
                              </div>
                              <div className="mt-2 text-xs text-slate-600 leading-relaxed">
                                {w.mppNames.join(' · ')}
                              </div>
                            </div>
                          ))}
                        </div>
                      </section>
                    )}
                  </div>
                )}

                {activeView === 'table' && (
                  <DataTableView
                    records={filteredRecords}
                    sheetTitle={selectedSheetTitle || 'Rekapitulasi'}
                    searchQuery={filters.searchQuery}
                    onSearchChange={(q) =>
                      setFilters((prev) => ({ ...prev, searchQuery: q }))
                    }
                    isMonthlyMode={isMonthlyMode}
                    wilayahSummaries={wilayahWithPetugas}
                  />
                )}
              </>
            )}
          </div>
        </main>
      </div>

      {/* Column Mapping & Spreadsheet Source Modal */}
      <ColumnMappingModal
        isOpen={isMappingModalOpen}
        onClose={() => setIsMappingModalOpen(false)}
        headers={parsedSheet.headers}
        currentMapping={parsedSheet.mapping}
        onSaveMapping={handleSaveMapping}
        onResetMapping={handleResetMapping}
        availableFiles={availableFiles}
        activeFileId={activeFile?.id ?? ''}
        onSelectSpreadsheetId={(id) => void handleSelectCustomSpreadsheet(id)}
        rawRows={rawValues}
        onConnectGoogle={() => void handleLogin()}
        googleEmail={user?.email ?? null}
      />

      {/* Manual MPP Data Entry Modal (Cloud Firestore) */}
      <ManualEntryModal
        isOpen={isManualEntryModalOpen}
        onClose={() => setIsManualEntryModalOpen(false)}
        activeSheetTitle={selectedSheetTitle || 'Rekapitulasi'}
        availableSheets={sheetTabs.map((t) => t.title)}
        wilayahOptions={filterOptions.wilayahOptions}
        entries={manualEntries}
        isFirebaseAuthenticated={Boolean(firebaseUser?.emailVerified)}
        onRequireGoogleAuth={() => void handleLogin()}
        onCreateEntry={handleCreateManualEntry}
        onUpdateEntry={handleUpdateManualEntry}
        onDeleteEntry={handleDeleteManualEntry}
      />

      {/* Single Login Cloud Credential Modal */}
      <AuthCredentialModal
        isOpen={isAuthModalOpen}
        onClose={() => setIsAuthModalOpen(false)}
        cloudCredential={cloudCredential}
        currentUsername={singleAuth.username}
        isFirebaseAuthenticated={Boolean(firebaseUser?.emailVerified)}
        onRequireGoogleAuth={() => void handleLogin()}
        onSaveCredential={handleSaveCloudCredential}
      />
    </div>
  );
}
