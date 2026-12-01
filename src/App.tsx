import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  Activity,
  Building2,
  Calendar,
  Check,
  ChevronDown,
  ExternalLink,
  Layers,
  LayoutDashboard,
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
} from './lib/firebaseAuth';
import {
  extractSpreadsheetIdFromInput,
  fetchPublicSpreadsheetDirect,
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
  MppManualEntryDoc,
  MppManualEntryInput,
  saveColumnMappingToFirestore,
  subscribeColumnMappings,
  subscribeManualEntries,
  syncSpreadsheetToFirestore,
  updateManualEntry,
  upsertUserProfile,
} from './lib/firestoreSyncService';
import { GoogleSignInButton } from './components/GoogleSignInButton';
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
const DEFAULT_MPP_SPREADSHEET_ID = '1QMr6nKzyMDZAVLUbCXctArwNt0JOz8WHvpedV9rEWSU';
const DEFAULT_MPP_SPREADSHEET_URL = `https://docs.google.com/spreadsheets/d/${DEFAULT_MPP_SPREADSHEET_ID}/edit`;
const PUBLIC_SPREADSHEET_STORAGE_KEY = 'mpp_public_spreadsheet_id';
const LOCAL_MANUAL_ENTRIES_STORAGE_KEY = 'mpp_local_manual_entries';

function readLocalManualEntries(): MppManualEntryDoc[] {
  try {
    const raw = localStorage.getItem(LOCAL_MANUAL_ENTRIES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as MppManualEntryDoc[]) : [];
  } catch {
    return [];
  }
}

function writeLocalManualEntries(entries: MppManualEntryDoc[]): void {
  try {
    localStorage.setItem(LOCAL_MANUAL_ENTRIES_STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // ignore storage quota errors
  }
}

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
  const [selectedMonths, setSelectedMonths] = useState<string[]>([]);
  const [sidebarMonthMenuOpen, setSidebarMonthMenuOpen] = useState<boolean>(false);
  const [toolbarPeriodMenuOpen, setToolbarPeriodMenuOpen] = useState<boolean>(false);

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
  const [publicSourceInput, setPublicSourceInput] = useState<string>(DEFAULT_MPP_SPREADSHEET_URL);
  const [isConnectingPublic, setIsConnectingPublic] = useState<boolean>(false);
  const [isMappingModalOpen, setIsMappingModalOpen] = useState<boolean>(false);
  const [syncSourceMode, setSyncSourceMode] = useState<'oauth' | 'server_live' | 'snapshot' | null>(
    null
  );
  const [serverValuesByTitle, setServerValuesByTitle] = useState<Record<string, string[][]>>({});

  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [isManualEntryModalOpen, setIsManualEntryModalOpen] = useState<boolean>(false);
  const [firestoreManualEntries, setFirestoreManualEntries] = useState<MppManualEntryDoc[]>([]);
  const [serverManualEntries, setServerManualEntries] = useState<MppManualEntryDoc[]>(() =>
    readLocalManualEntries()
  );
  const [firestoreMappingsByKey, setFirestoreMappingsByKey] = useState<
    Record<string, Partial<ColumnMapping>>
  >({});

  const hasFirestoreEntriesSnapshotRef = useRef<boolean>(false);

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
  const userEmailRef = useRef<string | null>(null);
  const firebaseUserRef = useRef<User | null>(null);
  const manualEntriesRef = useRef<MppManualEntryDoc[]>([]);
  const selectedSheetTitleRef = useRef<string>('');
  const selectedMonthsRef = useRef<string[]>([]);
  const toolbarPeriodMenuRef = useRef<HTMLDivElement | null>(null);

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
    selectedSheetTitleRef.current = selectedSheetTitle;
  }, [selectedSheetTitle]);

  useEffect(() => {
    selectedMonthsRef.current = selectedMonths;
  }, [selectedMonths]);

  useEffect(() => {
    if (!toolbarPeriodMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (
        toolbarPeriodMenuRef.current &&
        !toolbarPeriodMenuRef.current.contains(e.target as Node)
      ) {
        setToolbarPeriodMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setToolbarPeriodMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [toolbarPeriodMenuOpen]);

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

    return () => {
      unsubEntries();
      unsubMappings();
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
      if (Object.keys(payload.valuesByTitle).length === 0 && !payload.manualEntries) {
        return;
      }
      try {
        await fetch('/api/sheets/snapshot', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            ...payload,
            manualEntries: payload.manualEntries ?? manualEntriesRef.current,
            syncedBy: userEmailRef.current || 'KOMPAS MPP',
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

  const applyLoadedWorkspace = useCallback(
    (
      data: {
        mode?: 'server_live' | 'snapshot';
        spreadsheetId: string;
        title?: string;
        webViewLink?: string;
        modifiedTime?: string;
        sheets: SheetTabInfo[];
        valuesByTitle?: Record<string, string[][]>;
        manualEntries?: MppManualEntryDoc[];
        syncedAt?: string;
      },
      preserveSelectedTab = true
    ) => {
      if (Array.isArray(data.manualEntries)) {
        setServerManualEntries(data.manualEntries);
      }

      const valuesMap = data.valuesByTitle ?? {};
      hasServerDataRef.current = true;
      setServerValuesByTitle(valuesMap);
      setSyncSourceMode(data.mode === 'snapshot' ? 'snapshot' : 'server_live');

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

      const loadedSheets = data.sheets;
      const currentSelectedMonths = selectedMonthsRef.current;
      const validSelectedMonths = preserveSelectedTab
        ? currentSelectedMonths.filter((m) => loadedSheets.some((t) => t.title === m))
        : [];

      const currentSelectedTitle = selectedSheetTitleRef.current;
      const targetTab =
        (validSelectedMonths.length > 0 &&
          loadedSheets.find((t) => t.title === validSelectedMonths[0])) ||
        (preserveSelectedTab &&
          currentSelectedTitle &&
          loadedSheets.find((t) => t.title === currentSelectedTitle)) ||
        rekapTabMatch ||
        loadedSheets[0];

      if (validSelectedMonths.length > 0) {
        if (
          validSelectedMonths.length !== currentSelectedMonths.length ||
          validSelectedMonths.some((m, i) => m !== currentSelectedMonths[i])
        ) {
          selectedMonthsRef.current = validSelectedMonths;
          setSelectedMonths(validSelectedMonths);
        }
      } else if (currentSelectedMonths.length > 0) {
        selectedMonthsRef.current = [];
        setSelectedMonths([]);
      }

      if (targetTab) {
        selectedSheetTitleRef.current = targetTab.title;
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
    },
    []
  );

  const loadFromServerSync = useCallback(
    async (silent = false, preserveSelectedTab = true): Promise<boolean> => {
      if (!silent) {
        setIsSyncing(true);
      }
      try {
        try {
          const res = await fetch('/api/sheets/data', {
            cache: 'no-store',
          });
          const isJson = res.headers
            .get('content-type')
            ?.toLowerCase()
            .includes('application/json');

          if (res.ok && isJson) {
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

            if (data.available && data.spreadsheetId && Array.isArray(data.sheets)) {
              applyLoadedWorkspace(
                {
                  mode: data.mode,
                  spreadsheetId: data.spreadsheetId,
                  title: data.title,
                  webViewLink: data.webViewLink,
                  modifiedTime: data.modifiedTime,
                  sheets: data.sheets,
                  valuesByTitle: data.valuesByTitle,
                  manualEntries: data.manualEntries,
                  syncedAt: data.syncedAt,
                },
                preserveSelectedTab
              );
              return true;
            }
          }
        } catch {
          // Backend API unavailable (e.g., static deploy on Vercel/Firebase Hosting) -> fall through to direct fetch
        }

        // Fallback: fetch public Google Spreadsheet directly from browser (works on Vercel & static hosting)
        const storedPublicId = localStorage.getItem(PUBLIC_SPREADSHEET_STORAGE_KEY);
        const targetId =
          activeFileIdRef.current || storedPublicId || DEFAULT_MPP_SPREADSHEET_ID;
        const directData = await fetchPublicSpreadsheetDirect(targetId);
        applyLoadedWorkspace(
          {
            ...directData,
            mode: 'server_live',
          },
          preserveSelectedTab
        );
        return true;
      } catch {
        return false;
      } finally {
        if (!silent) {
          setIsSyncing(false);
        }
      }
    },
    [applyLoadedWorkspace]
  );

  const connectPublicSpreadsheetLink = useCallback(
    async (linkOrId: string): Promise<boolean> => {
      setIsConnectingPublic(true);
      setDataError(null);
      setErrorCategory('none');
      try {
        try {
          const res = await fetch('/api/sheets/public-source', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ spreadsheetInput: linkOrId }),
          });
          const isJson = res.headers
            .get('content-type')
            ?.toLowerCase()
            .includes('application/json');

          if (res.ok && isJson) {
            const data = (await res.json().catch(() => ({}))) as {
              available?: boolean;
              spreadsheetId?: string;
            };
            if (data.available) {
              if (data.spreadsheetId) {
                localStorage.setItem(PUBLIC_SPREADSHEET_STORAGE_KEY, data.spreadsheetId);
              }
              oauthDirectReadableRef.current = false;
              await loadFromServerSync(false, false);
              return true;
            }
          } else if (
            isJson &&
            res.status !== 404 &&
            res.status !== 405
          ) {
            const errPayload = (await res.json().catch(() => ({}))) as { error?: string };
            setErrorCategory('other');
            setDataError(
              errPayload.error ||
                'Gagal menghubungkan link Google Spreadsheet. Pastikan link dibagikan sebagai "Siapa saja yang memiliki link dapat melihat".'
            );
            return false;
          }
        } catch {
          // Backend API unavailable (Vercel static / Firebase Hosting) -> fall back to browser-direct fetch
        }

        const directData = await fetchPublicSpreadsheetDirect(linkOrId);
        localStorage.setItem(PUBLIC_SPREADSHEET_STORAGE_KEY, directData.spreadsheetId);
        oauthDirectReadableRef.current = false;
        applyLoadedWorkspace(
          {
            ...directData,
            mode: 'server_live',
          },
          false
        );
        return true;
      } catch (err) {
        setErrorCategory('other');
        setDataError(
          err instanceof Error && err.message
            ? err.message
            : 'Gagal menghubungkan link Google Spreadsheet. Pastikan link dibagikan sebagai "Siapa saja yang memiliki link dapat melihat".'
        );
        return false;
      } finally {
        setIsConnectingPublic(false);
      }
    },
    [applyLoadedWorkspace, loadFromServerSync]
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
          selectedSheetTitleRef.current = '';
          setSelectedSheetTitle('');
          setRawValues([]);
          setErrorCategory('other');
          setDataError('Spreadsheet tidak memiliki sheet yang dapat dibaca.');
          return;
        }

        selectedSheetTitleRef.current = targetTab.title;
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
          await loadSpreadsheetById(token, preferred.id, selectedSheetTitleRef.current || undefined);
          return;
        }

        if (savedId) {
          try {
            await loadSpreadsheetById(token, savedId, selectedSheetTitleRef.current || undefined);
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
            await loadSpreadsheetById(token, savedId, selectedSheetTitleRef.current || undefined);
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

  // Trigger initial server sync + Firestore recovery + optional Google OAuth sync on mount
  useEffect(() => {
    let cancelled = false;

    (async () => {
      if (!activeFileIdRef.current) {
        setIsInitialLoading(true);
      }
      const loadedFromServer = await loadFromServerSync(
        true,
        Boolean(selectedSheetTitleRef.current)
      );
      if (cancelled) return;

      // If server snapshot is empty (e.g., cold start), try built-in spreadsheet link or Firestore recovery
      if (!loadedFromServer && !cancelled) {
        let recovered = false;
        if (firebaseUser?.emailVerified) {
          try {
            const fbWorkspace = await loadWorkspaceFromFirestore(firebaseUser);
            if (fbWorkspace && !cancelled) {
              recovered = true;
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

              const currentSelectedMonths = selectedMonthsRef.current;
              const validMonths = currentSelectedMonths.filter((m) =>
                fbWorkspace.sheets.some((t) => t.title === m)
              );
              const currentSelected = selectedSheetTitleRef.current;
              const defaultTab =
                (validMonths.length > 0
                  ? fbWorkspace.sheets.find((t) => t.title === validMonths[0])
                  : undefined) ??
                (currentSelected
                  ? fbWorkspace.sheets.find((t) => t.title === currentSelected)
                  : undefined) ??
                fbWorkspace.sheets.find((t) => {
                  const lower = t.title.trim().toLowerCase();
                  return lower === 'rekapitulasi' || lower === 'rekap';
                }) ??
                fbWorkspace.sheets[0];

              if (validMonths.length > 0) {
                selectedMonthsRef.current = validMonths;
                setSelectedMonths(validMonths);
              }

              if (defaultTab) {
                selectedSheetTitleRef.current = defaultTab.title;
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
        if (!recovered && !cancelled) {
          await connectPublicSpreadsheetLink(DEFAULT_MPP_SPREADSHEET_ID);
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
    needsAuth,
    firebaseUser,
    loadFromServerSync,
    connectPublicSpreadsheetLink,
    discoverAndLoadSpreadsheet,
    pushSnapshotToServer,
  ]);

  // Handle period/sheet switching (single non-month sheet such as Rekapitulasi)
  const handleSelectSheetTab = async (title: string) => {
    if (
      !activeFile?.id ||
      (title === selectedSheetTitleRef.current && selectedMonthsRef.current.length === 0)
    ) {
      return;
    }
    selectedMonthsRef.current = [];
    setSelectedMonths([]);
    selectedSheetTitleRef.current = title;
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

  // Handle multi-month checkbox selection
  const applyMonthSelection = async (nextMonthsRaw: string[]) => {
    if (!activeFile?.id) return;

    const orderedMonthTabs = sheetTabs
      .filter((t) => t.kind === 'month')
      .sort((a, b) => (a.monthOrder ?? a.index) - (b.monthOrder ?? b.index));
    const orderMap = new Map(orderedMonthTabs.map((t, idx) => [t.title, idx]));

    const nextMonths = Array.from(new Set(nextMonthsRaw))
      .filter((title) => orderMap.has(title))
      .sort((a, b) => (orderMap.get(a) ?? 0) - (orderMap.get(b) ?? 0));

    if (nextMonths.length === 0) {
      const rekapFallback =
        sheetTabs.find((t) => {
          const lower = t.title.trim().toLowerCase();
          return (
            lower === 'rekapitulasi' ||
            lower === 'rekap' ||
            (t.kind === 'rekapitulasi' && !lower.includes('petugas'))
          );
        }) ??
        sheetTabs.find((t) => t.kind === 'rekapitulasi') ??
        sheetTabs[0];
      if (rekapFallback) {
        await handleSelectSheetTab(rekapFallback.title);
      } else {
        selectedMonthsRef.current = [];
        setSelectedMonths([]);
      }
      return;
    }

    const wasMonthly = selectedMonthsRef.current.length > 0;
    selectedMonthsRef.current = nextMonths;
    setSelectedMonths(nextMonths);

    const primaryTitle = nextMonths[0];
    selectedSheetTitleRef.current = primaryTitle;
    setSelectedSheetTitle(primaryTitle);

    if (!wasMonthly) {
      setFilters(INITIAL_FILTERS);
    } else {
      setFilters((prev) => ({
        ...prev,
        statusPetugas: 'all',
        statusPks: 'all',
      }));
    }

    const primaryValues = serverValuesByTitle[primaryTitle] ?? [];
    lastValuesHashRef.current = JSON.stringify(primaryValues);
    setRawValues(primaryValues);

    if (oauthDirectReadableRef.current && !needsAuth) {
      const missingMonths = nextMonths.filter((m) => !serverValuesByTitle[m]);
      if (missingMonths.length > 0) {
        const token = await getAccessToken();
        if (token) {
          const rekapPetugasTitle =
            sheetTabs.find((t) => {
              const lower = t.title.trim().toLowerCase();
              return (lower.includes('rekap') && lower.includes('petugas')) || lower === 'petugas';
            })?.title ||
            sheetTabs.find((t) => t.kind === 'rekapitulasi')?.title;

          for (const mTitle of missingMonths) {
            await fetchSheetContent(token, activeFile.id, mTitle, true, rekapPetugasTitle);
          }
          return;
        }
      }
    }

    void loadFromServerSync(true, true);
  };

  const handleToggleMonth = (monthTitle: string) => {
    const current = selectedMonthsRef.current;
    const next = current.includes(monthTitle)
      ? current.filter((m) => m !== monthTitle)
      : [...current, monthTitle];
    void applyMonthSelection(next);
  };

  const handleSelectAllMonths = () => {
    const allMonthTitles = sheetTabs
      .filter((t) => t.kind === 'month')
      .map((t) => t.title);
    if (allMonthTitles.length === 0) return;
    void applyMonthSelection(allMonthTitles);
  };

  const handleClearMonthsToRekap = () => {
    void applyMonthSelection([]);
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
          const activeMonths = selectedMonthsRef.current.filter((m) =>
            structure.sheets.some((s) => s.title === m)
          );
          const activeSelected = selectedSheetTitleRef.current;
          const targetTitle =
            (activeMonths.length > 0 ? activeMonths[0] : undefined) ||
            structure.sheets.find((s) => s.title === activeSelected)?.title ||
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
            if (targetTitle !== activeSelected) {
              selectedSheetTitleRef.current = targetTitle;
              setSelectedSheetTitle(targetTitle);
            }
            const collected: Record<string, string[][]> = {};
            const tabsToFetch =
              activeMonths.length > 1 ? activeMonths : [targetTitle];
            for (const tabTitle of tabsToFetch) {
              const tabCollected = await fetchSheetContent(
                token,
                activeFile.id,
                tabTitle,
                true,
                rekapSheetTitle,
                {
                  title: structure.title || meta?.name || 'MPP Semesta',
                  webViewLink: structure.spreadsheetUrl || meta?.webViewLink,
                  modifiedTime: meta?.modifiedTime,
                  sheets: structure.sheets,
                }
              );
              if (tabCollected) {
                Object.assign(collected, tabCollected);
              }
            }
            if (Object.keys(collected).length > 0) {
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
    syncRemainingTabsToServer,
  ]);

  // Automatic background polling & window focus refresh (works for both OAuth owner & server-synced users)
  useEffect(() => {
    if (!autoSyncEnabled || !activeFile?.id || !selectedSheetTitle) {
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

            const tabsToRefresh =
              selectedMonthsRef.current.length > 0
                ? selectedMonthsRef.current
                : [selectedSheetTitle];
            const collected: Record<string, string[][]> = {};
            for (const tabTitle of tabsToRefresh) {
              const tabCollected = await fetchSheetContent(
                token,
                activeFileIdRef.current,
                tabTitle,
                true,
                rekapTitle,
                {
                  title: updatedTitle,
                  webViewLink: updatedLink,
                  modifiedTime: meta?.modifiedTime ?? lastModifiedRef.current,
                  sheets: updatedSheets,
                }
              );
              if (tabCollected) {
                Object.assign(collected, tabCollected);
              }
            }

            if (modifiedChanged && Object.keys(collected).length > 0) {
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
  const isMonthlyMode = selectedMonths.length > 0 || activeTab?.kind === 'month';

  const selectedMonthsLabel = useMemo(() => {
    if (selectedMonths.length === 0) return selectedSheetTitle || 'Rekapitulasi';
    if (selectedMonths.length === 1) return selectedMonths[0];
    if (selectedMonths.length === 2) return `${selectedMonths[0]} & ${selectedMonths[1]}`;
    if (monthlyTabs.length > 0 && selectedMonths.length === monthlyTabs.length) {
      return `Semua Bulan (${selectedMonths.length} bulan)`;
    }
    return `${selectedMonths.length} Bulan (${selectedMonths.join(', ')})`;
  }, [selectedMonths, selectedSheetTitle, monthlyTabs.length]);

  const selectedMonthsCompactLabel = useMemo(() => {
    if (selectedMonths.length === 0) return '';
    if (selectedMonths.length === 1) return selectedMonths[0];
    if (selectedMonths.length === 2) return `${selectedMonths[0]}, ${selectedMonths[1]}`;
    return `${selectedMonths.length} Bulan Dipilih`;
  }, [selectedMonths]);

  // Parse active sheet(s) values + merge manual Firestore entries
  const parsedSheet: ParsedSheetResult = useMemo(() => {
    if (selectedMonths.length > 0) {
      const parsedList = selectedMonths.map((monthTitle) => {
        const rows =
          serverValuesByTitle[monthTitle] ??
          (monthTitle === selectedSheetTitle ? rawValues : []);
        let monthMappingOverride: Partial<ColumnMapping> = {};
        if (activeFile?.id) {
          const fbOverride = firestoreMappingsByKey[`${activeFile.id}_${monthTitle}`];
          if (fbOverride) {
            monthMappingOverride = fbOverride;
          } else {
            try {
              const saved = localStorage.getItem(
                getMappingStorageKey(activeFile.id, monthTitle)
              );
              if (saved) monthMappingOverride = JSON.parse(saved);
            } catch {
              // ignore
            }
          }
        }
        return parseSheetData(monthTitle, rows, monthMappingOverride, true);
      });

      const primaryParsed =
        parsedList.find((p) => p.rawRows.length > 0) ?? parsedList[0];
      const mergedRecords = parsedList.flatMap((p) => p.records);
      const uniqueWarnings = Array.from(
        new Set(parsedList.flatMap((p) => p.warnings))
      );

      return {
        sheetTitle: selectedMonthsLabel,
        headers: primaryParsed?.headers ?? [],
        rawRows: primaryParsed?.rawRows ?? [],
        mapping: primaryParsed?.mapping ?? {
          headerRowIndex: 0,
          wilayahCol: null,
          mppNameCol: null,
          mppCountCol: null,
          transaksiCol: null,
          statusPetugasCol: null,
          statusPksCol: null,
          jenisPesertaCol: null,
          jenisLayananCol: null,
          bulanCol: null,
          pesertaBreakdownCols: [],
          layananBreakdownCols: [],
          petugasBreakdownCols: [],
          pksBreakdownCols: [],
        },
        records: mergedRecords,
        warnings: mergedRecords.length > 0 ? [] : uniqueWarnings,
      };
    }

    return parseSheetData(
      selectedSheetTitle || 'Rekapitulasi',
      rawValues,
      mappingOverride,
      isMonthlyMode
    );
  }, [
    selectedMonths,
    selectedMonthsLabel,
    serverValuesByTitle,
    selectedSheetTitle,
    rawValues,
    activeFile?.id,
    firestoreMappingsByKey,
    mappingOverride,
    isMonthlyMode,
  ]);

  const activeManualRecords: MppRecord[] = useMemo(() => {
    const targetTitles =
      selectedMonths.length > 0
        ? new Set(selectedMonths)
        : new Set([selectedSheetTitle || 'Rekapitulasi']);
    return manualEntries
      .filter((entry) => targetTitles.has(entry.sheetTitle))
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
        bulan: entry.sheetTitle,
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
  }, [manualEntries, selectedMonths, selectedSheetTitle]);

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
    if (firebaseUser?.emailVerified) {
      await createManualEntry(firebaseUser, input);
      return;
    }
    try {
      const res = await fetch('/api/sheets/manual-entries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      const isJson = res.headers.get('content-type')?.toLowerCase().includes('application/json');
      if (res.status !== 404 && res.status !== 405 && isJson) {
        const payload = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          manualEntries?: MppManualEntryDoc[];
        };
        if (!res.ok) {
          throw new Error(payload.error || 'Gagal menyimpan entri manual ke server.');
        }
        if (Array.isArray(payload.manualEntries)) {
          setServerManualEntries(payload.manualEntries);
          writeLocalManualEntries(payload.manualEntries);
        }
        if (!activeFileIdRef.current) {
          await loadFromServerSync(true, true);
        }
        return;
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Gagal menyimpan')) {
        throw err;
      }
    }

    const newEntry: MppManualEntryDoc = {
      entryId: `entry_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      workspaceId: activeFileIdRef.current || DEFAULT_MPP_SPREADSHEET_ID,
      ownerUid: 'local',
      status: 'active',
      ...input,
    };
    const next = [...serverManualEntries, newEntry];
    setServerManualEntries(next);
    writeLocalManualEntries(next);
  };

  const handleUpdateManualEntry = async (entryId: string, input: MppManualEntryInput) => {
    if (firebaseUser?.emailVerified) {
      await updateManualEntry(firebaseUser, entryId, input);
      return;
    }
    try {
      const res = await fetch(`/api/sheets/manual-entries/${encodeURIComponent(entryId)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      const isJson = res.headers.get('content-type')?.toLowerCase().includes('application/json');
      if (res.status !== 404 && res.status !== 405 && isJson) {
        const payload = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          manualEntries?: MppManualEntryDoc[];
        };
        if (!res.ok) {
          throw new Error(payload.error || 'Gagal memperbarui entri manual di server.');
        }
        if (Array.isArray(payload.manualEntries)) {
          setServerManualEntries(payload.manualEntries);
          writeLocalManualEntries(payload.manualEntries);
        }
        return;
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Gagal memperbarui')) {
        throw err;
      }
    }

    const updatedEntry: MppManualEntryDoc = {
      entryId,
      workspaceId: activeFileIdRef.current || DEFAULT_MPP_SPREADSHEET_ID,
      ownerUid: 'local',
      status: 'active',
      ...input,
    };
    const next = serverManualEntries.some((item) => item.entryId === entryId)
      ? serverManualEntries.map((item) => (item.entryId === entryId ? updatedEntry : item))
      : [...serverManualEntries, updatedEntry];
    setServerManualEntries(next);
    writeLocalManualEntries(next);
  };

  const handleDeleteManualEntry = async (entryId: string) => {
    if (firebaseUser?.emailVerified) {
      await deleteManualEntry(firebaseUser, entryId);
      return;
    }
    try {
      const res = await fetch(`/api/sheets/manual-entries/${encodeURIComponent(entryId)}`, {
        method: 'DELETE',
      });
      const isJson = res.headers.get('content-type')?.toLowerCase().includes('application/json');
      if (res.status !== 404 && res.status !== 405 && isJson) {
        const payload = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          manualEntries?: MppManualEntryDoc[];
        };
        if (!res.ok) {
          throw new Error(payload.error || 'Gagal menghapus entri manual dari server.');
        }
        if (Array.isArray(payload.manualEntries)) {
          setServerManualEntries(payload.manualEntries);
          writeLocalManualEntries(payload.manualEntries);
        }
        return;
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Gagal menghapus')) {
        throw err;
      }
    }

    const next = serverManualEntries.filter((item) => item.entryId !== entryId);
    setServerManualEntries(next);
    writeLocalManualEntries(next);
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

  const activePeriodLabel =
    selectedMonths.length > 0
      ? selectedMonthsLabel
      : selectedSheetTitle === rekapTab?.title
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

      {/* Left Executive Navy Sidebar (256px, viewport-height sticky with internal scroll) */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-64 h-dvh bg-gradient-to-b from-[#0D2546] via-[#091B34] to-[#061224] text-slate-200 border-r border-white/10 shadow-[8px_0_28px_-6px_rgba(7,19,38,0.48)] flex flex-col justify-between transition-transform duration-200 lg:sticky lg:top-0 lg:h-dvh lg:self-start lg:shrink-0 lg:translate-x-0 ${
          mobileNavOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex flex-col min-h-0 flex-1 overflow-hidden">
          <div className="px-4 py-3.5 border-b border-white/10 flex items-center justify-between gap-2 bg-gradient-to-r from-white/[0.05] to-transparent shrink-0">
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

          <div className="p-4 space-y-6 overflow-y-auto overscroll-contain flex-1 min-h-0">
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
                <div className="pt-2 space-y-1.5">
                  <div className="flex items-center justify-between px-2 py-0.5">
                    <span className="text-xs text-slate-400">Per Bulan (Centang)</span>
                    {selectedMonths.length > 0 && (
                      <span className="font-mono text-[11px] font-semibold text-sky-300 tabular-nums">
                        {selectedMonths.length}/{monthlyTabs.length}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    id="sidebar-month-select"
                    aria-expanded={sidebarMonthMenuOpen}
                    onClick={() => setSidebarMonthMenuOpen((prev) => !prev)}
                    title={selectedMonths.length > 0 ? selectedMonths.join(', ') : 'Pilih satu atau lebih bulan'}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-sm rounded-lg border transition-all cursor-pointer focus:outline-none focus:ring-2 focus:ring-sky-400/60 ${
                      selectedMonths.length > 0
                        ? 'bg-gradient-to-r from-sky-600 to-blue-600 border-sky-400/50 text-white font-medium shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_6px_14px_-4px_rgba(2,132,199,0.45)]'
                        : 'bg-[#0B1E38] border-white/15 text-slate-200 hover:bg-white/10 hover:border-white/25'
                    }`}
                  >
                    <span className="truncate">
                      {selectedMonths.length > 0
                        ? selectedMonthsCompactLabel
                        : `Pilih Bulan (${monthlyTabs.length})`}
                    </span>
                    <ChevronDown
                      className={`w-4 h-4 shrink-0 text-slate-200 transition-transform duration-150 ${
                        sidebarMonthMenuOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>

                  {sidebarMonthMenuOpen && (
                    <div className="rounded-lg bg-[#08172C] border border-white/15 p-2 space-y-1.5 shadow-inner">
                      <div className="flex items-center justify-between gap-2 px-1 pb-1.5 border-b border-white/10 text-[11px]">
                        <button
                          type="button"
                          onClick={handleSelectAllMonths}
                          className="text-teal-300 hover:text-teal-200 font-medium cursor-pointer"
                        >
                          Pilih Semua
                        </button>
                        {selectedMonths.length > 0 && (
                          <button
                            type="button"
                            onClick={handleClearMonthsToRekap}
                            className="text-slate-400 hover:text-white cursor-pointer"
                          >
                            Reset
                          </button>
                        )}
                      </div>
                      <div className="max-h-52 overflow-y-auto overscroll-contain space-y-0.5 pr-0.5">
                        {monthlyTabs.map((tab) => {
                          const isChecked = selectedMonths.includes(tab.title);
                          return (
                            <label
                              key={tab.sheetId}
                              className={`flex items-center gap-2.5 px-2 py-1.5 rounded-md text-xs transition-colors cursor-pointer select-none ${
                                isChecked
                                  ? 'bg-sky-500/20 text-white font-medium'
                                  : 'text-slate-300 hover:bg-white/5 hover:text-white'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => handleToggleMonth(tab.title)}
                                className="sr-only"
                              />
                              <span
                                className={`w-4 h-4 rounded-xs border flex items-center justify-center shrink-0 transition-colors ${
                                  isChecked
                                    ? 'bg-sky-500 border-sky-400 text-white'
                                    : 'border-slate-500 bg-[#0B1E38]'
                                }`}
                              >
                                {isChecked && <Check className="w-3 h-3 stroke-[2.5]" />}
                              </span>
                              <span className="truncate">{tab.title}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}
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
        <div className="p-4 border-t border-white/10 space-y-3 bg-[#07162B] shrink-0">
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

          <div className="pt-1">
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
          </div>

          <div className="pt-2 border-t border-white/10">
            <div className="text-xs font-semibold text-white truncate">Akses Langsung Aktif</div>
            <div className="text-xs text-slate-400 truncate">
              {syncSourceMode === 'oauth'
                ? user?.email || 'Google Terhubung'
                : syncSourceMode === 'server_live'
                ? 'Sinkronisasi Server Live'
                : activeFile
                ? 'Data Sinkronisasi Server'
                : 'Siap dihubungkan ke sumber data'}
            </div>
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
              onClick={() => void handleManualSync()}
              disabled={isSyncing || isInitialLoading || isLoggingIn || isConnectingPublic}
              className="inline-flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 text-xs font-semibold text-white bg-gradient-to-r from-teal-700 to-emerald-600 hover:from-teal-600 hover:to-emerald-500 disabled:opacity-60 rounded-lg cursor-pointer whitespace-nowrap shrink-0 btn-3d-primary"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`}
              />
              {isSyncing ? 'Menyinkronkan...' : 'Sinkronkan'}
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
            {/* Period / Multi-Month Selector */}
            <div ref={toolbarPeriodMenuRef} className="relative">
              <label
                htmlFor="filter-periode"
                className="block text-xs font-medium text-slate-500 mb-1"
              >
                Periode / Sheet
              </label>
              <button
                type="button"
                id="filter-periode"
                aria-expanded={toolbarPeriodMenuOpen}
                disabled={sheetTabs.length === 0}
                onClick={() => setToolbarPeriodMenuOpen((prev) => !prev)}
                title={selectedMonths.length > 0 ? selectedMonths.join(', ') : activePeriodLabel}
                className="w-full flex items-center justify-between gap-2 pl-8 pr-2.5 py-1.5 text-sm text-left bg-slate-50 border border-slate-200/90 rounded-md focus:outline-none focus:border-teal-600 focus:bg-white disabled:opacity-50 cursor-pointer input-3d relative"
              >
                <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <span className="truncate text-slate-800 font-medium">
                  {selectedMonths.length > 0
                    ? selectedMonthsCompactLabel
                    : activePeriodLabel}
                </span>
                <ChevronDown
                  className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform duration-150 ${
                    toolbarPeriodMenuOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {toolbarPeriodMenuOpen && sheetTabs.length > 0 && (
                <div className="absolute left-0 right-0 sm:min-w-[260px] mt-1.5 z-40 bg-white border border-slate-200 rounded-xl shadow-[0_14px_34px_-8px_rgba(15,23,42,0.22)] p-2.5 space-y-2">
                  {rekapTab && (
                    <button
                      type="button"
                      onClick={() => {
                        void handleSelectSheetTab(rekapTab.title);
                        setToolbarPeriodMenuOpen(false);
                      }}
                      className={`w-full flex items-center justify-between px-2.5 py-2 text-xs rounded-lg transition-colors cursor-pointer ${
                        selectedMonths.length === 0 && selectedSheetTitle === rekapTab.title
                          ? 'bg-emerald-50 text-emerald-900 font-semibold ring-1 ring-emerald-200'
                          : 'text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <span className="truncate">Semua Data ({rekapTab.title})</span>
                      {selectedMonths.length === 0 && selectedSheetTitle === rekapTab.title && (
                        <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      )}
                    </button>
                  )}

                  {monthlyTabs.length > 0 && (
                    <div className="pt-1 border-t border-slate-100 space-y-1.5">
                      <div className="flex items-center justify-between px-1">
                        <span className="text-[11px] font-semibold text-slate-500">
                          Data Per Bulan (Bisa &gt; 1)
                        </span>
                        <div className="flex items-center gap-2 text-[11px]">
                          <button
                            type="button"
                            onClick={handleSelectAllMonths}
                            className="text-teal-700 hover:text-teal-900 font-medium cursor-pointer"
                          >
                            Semua
                          </button>
                          {selectedMonths.length > 0 && (
                            <button
                              type="button"
                              onClick={handleClearMonthsToRekap}
                              className="text-slate-400 hover:text-rose-600 cursor-pointer"
                            >
                              Reset
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="max-h-56 overflow-y-auto overscroll-contain space-y-0.5 pr-0.5">
                        {monthlyTabs.map((tab) => {
                          const isChecked = selectedMonths.includes(tab.title);
                          return (
                            <label
                              key={tab.sheetId}
                              className={`flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs transition-colors cursor-pointer select-none ${
                                isChecked
                                  ? 'bg-sky-50 text-sky-900 font-semibold'
                                  : 'text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => handleToggleMonth(tab.title)}
                                className="sr-only"
                              />
                              <span
                                className={`w-4 h-4 rounded-xs border flex items-center justify-center shrink-0 transition-colors ${
                                  isChecked
                                    ? 'bg-sky-600 border-sky-600 text-white'
                                    : 'border-slate-300 bg-white'
                                }`}
                              >
                                {isChecked && <Check className="w-3 h-3 stroke-[2.5]" />}
                              </span>
                              <span className="truncate">{tab.title}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {otherTabs.length > 0 && (
                    <div className="pt-1 border-t border-slate-100 space-y-0.5">
                      <div className="px-1 text-[11px] font-semibold text-slate-500">
                        Sheet Lainnya
                      </div>
                      {otherTabs.map((tab) => (
                        <button
                          key={tab.sheetId}
                          type="button"
                          onClick={() => {
                            void handleSelectSheetTab(tab.title);
                            setToolbarPeriodMenuOpen(false);
                          }}
                          className={`w-full flex items-center justify-between px-2.5 py-1.5 text-xs rounded-lg transition-colors cursor-pointer ${
                            selectedMonths.length === 0 && selectedSheetTitle === tab.title
                              ? 'bg-sky-50 text-sky-900 font-semibold'
                              : 'text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <span className="truncate">{tab.title}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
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
        <main className="flex-1 min-w-0 px-4 sm:px-6 py-6">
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
                      Dashboard dapat langsung diakses tanpa login. Tempel tautan berbagi Google
                      Spreadsheet{' '}
                      <span className="font-semibold text-slate-900">MPP Semesta</span> di bawah
                      (atau hubungkan akun Google pemilik secara opsional) agar seluruh data
                      tersinkron otomatis.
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
                          Rekapitulasi bulan {selectedMonthsLabel}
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
                          10 kategori layanan bulan {selectedMonthsLabel}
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
                    {/* Row 1 & 2: Jenis Peserta & Jenis Layanan (2 rows, full width, natural height) */}
                    <div className="grid grid-cols-1 gap-6">
                      <CategoryBreakdownPanel
                        title="Jenis Peserta"
                        subtitle={
                          rekapPesertaSummary.fromRekapBlock
                            ? `Rekapitulasi jumlah peserta (PBI/PBPU Pemda Kelas 3, PBPU, PPU)`
                            : `Rekapitulasi jumlah peserta pada ${isMonthlyMode ? `bulan ${selectedMonthsLabel}` : `sheet ${selectedSheetTitle}`} (PBI/PBPU Pemda Kelas 3, PBPU, PPU)`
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
                            : `Rekapitulasi jenis layanan pada ${isMonthlyMode ? `bulan ${selectedMonthsLabel}` : `sheet ${selectedSheetTitle}`}`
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
                      sheetTitle={
                        selectedMonths.length > 0
                          ? selectedMonthsLabel
                          : selectedSheetTitle || 'Rekapitulasi'
                      }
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
                    sheetTitle={
                      selectedMonths.length > 0
                        ? selectedMonthsLabel
                        : selectedSheetTitle || 'Rekapitulasi'
                    }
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

      {/* Manual MPP Data Entry Modal */}
      <ManualEntryModal
        isOpen={isManualEntryModalOpen}
        onClose={() => setIsManualEntryModalOpen(false)}
        activeSheetTitle={selectedSheetTitle || 'Rekapitulasi'}
        availableSheets={sheetTabs.map((t) => t.title)}
        wilayahOptions={filterOptions.wilayahOptions}
        entries={manualEntries}
        isFirebaseAuthenticated={Boolean(firebaseUser?.emailVerified)}
        onCreateEntry={handleCreateManualEntry}
        onUpdateEntry={handleUpdateManualEntry}
        onDeleteEntry={handleDeleteManualEntry}
      />
    </div>
  );
}
