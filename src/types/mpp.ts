export type PeriodKey = 'rekapitulasi' | string;

export interface SheetTabInfo {
  sheetId: number;
  title: string;
  index: number;
  kind: 'rekapitulasi' | 'month' | 'other';
  monthOrder?: number;
}

export interface SpreadsheetFileMeta {
  id: string;
  name: string;
  mimeType?: string;
  webViewLink?: string;
  modifiedTime?: string;
}

export interface ColumnMapping {
  headerRowIndex: number;
  wilayahCol: number | null;
  mppNameCol: number | null;
  mppCountCol: number | null;
  transaksiCol: number | null;
  statusPetugasCol: number | null;
  statusPksCol: number | null;
  jenisPesertaCol: number | null;
  jenisLayananCol: number | null;
  bulanCol: number | null;
  /** Optional cross-tab numeric columns mapped directly to Jenis Peserta categories */
  pesertaBreakdownCols: { colIndex: number; label: string }[];
  /** Optional cross-tab numeric columns mapped directly to Jenis Layanan categories */
  layananBreakdownCols: { colIndex: number; label: string }[];
  /** Optional cross-tab numeric columns mapped directly to Status Petugas categories */
  petugasBreakdownCols: { colIndex: number; label: string }[];
  /** Optional cross-tab numeric columns mapped directly to Status PKS categories */
  pksBreakdownCols: { colIndex: number; label: string }[];
}

export interface MppRecord {
  id: string;
  rowIndex: number;
  wilayahKerja: string;
  namaMpp: string;
  jumlahMpp: number;
  jumlahTransaksi: number;
  statusPetugas: string;
  statusPks?: string;
  jenisPeserta: string;
  jenisLayanan: string;
  bulan?: string;
  /** Breakdown map when sheet uses cross-tab columns for participant segments */
  pesertaBreakdown: Record<string, number>;
  /** Breakdown map when sheet uses cross-tab columns for service types */
  layananBreakdown: Record<string, number>;
  /** Breakdown map when sheet uses cross-tab columns for staff status */
  petugasBreakdown: Record<string, number>;
  /** Breakdown map when sheet uses cross-tab columns for PKS status */
  pksBreakdown: Record<string, number>;
  rawRow: string[];
}

export interface ParsedSheetResult {
  sheetTitle: string;
  headers: string[];
  rawRows: string[][];
  mapping: ColumnMapping;
  records: MppRecord[];
  /** If the sheet has no recognized header/rows */
  warnings: string[];
}

export interface WilayahAggregation {
  wilayahKerja: string;
  jumlahMpp: number;
  jumlahTransaksi: number;
  shareTransaksi: number;
  mppNames: string[];
  statusPetugasCounts: Record<string, number>;
  onsiteCount: number;
  tidakAdaCount: number;
  pesertaCounts: Record<string, number>;
}

export interface CategoryMetric {
  label: string;
  count: number;
  share: number;
  mppCount?: number;
}

export interface DashboardSummary {
  totalWilayahKerja: number;
  totalMpp: number;
  totalTransaksi: number;
  avgTransaksiPerMpp: number;
  statusPetugasList: CategoryMetric[];
  statusPksList: CategoryMetric[];
  jenisPesertaList: CategoryMetric[];
  jenisLayananList: CategoryMetric[];
  wilayahList: WilayahAggregation[];
  petugasOnsiteCount: number;
  petugasTidakAdaCount: number;
  petugasOnsiteShare: number;
}

export interface FilterState {
  wilayahKerja: string;
  statusPetugas: string;
  statusPks: string;
  jenisPeserta: string;
  jenisLayanan: string;
  searchQuery: string;
}
