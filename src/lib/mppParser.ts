import {
  CategoryMetric,
  ColumnMapping,
  DashboardSummary,
  FilterState,
  MppRecord,
  ParsedSheetResult,
  WilayahAggregation,
} from '../types/mpp';

const HEADER_KEYWORDS = [
  'wilayah',
  'kedeputian',
  'kantor cabang',
  'mpp',
  'mall pelayanan',
  'transaksi',
  'layanan',
  'peserta',
  'petugas',
  'status',
  'jumlah',
  'total',
  'ppu',
  'pbpu',
  'pbi',
  'bp',
  'fktp',
  'kelas rawat',
  'identitas',
  'peralihan',
  'pemutakhiran',
  'informasi',
  'pengaduan',
  'keluarga',
  'wni',
  'kabupaten',
  'kota',
  'bulan',
  'pks',
];

const PESERTA_PATTERNS: RegExp[] = [
  /pbi\s*\/?\s*pbpu/i,
  /pemda\s*kelas\s*3/i,
  /\bppu\b/i,
  /\bpbpu\b/i,
  /\bpbi\b/i,
  /\bbp\b/i,
  /\bmandiri\b/i,
  /bukan\s*pekerja/i,
  /pekerja\s*penerima\s*upah/i,
  /\bapbn\b/i,
  /\bapbd\b/i,
  /non[\s-]*peserta/i,
  /badan\s*usaha/i,
];

function isTotalOrPercentHeader(header: string): boolean {
  const lower = header.trim().toLowerCase();
  return (
    lower === 'total' ||
    lower === 'jumlah' ||
    lower === 'grand total' ||
    lower === 'subtotal' ||
    lower === 'sub total' ||
    /^total\s+/i.test(lower) ||
    /^jumlah\s+/i.test(lower) ||
    /^jml\s+/i.test(lower) ||
    lower.includes('%') ||
    lower.includes('persen') ||
    lower.includes('rasio')
  );
}

export const CANONICAL_PESERTA_LABELS = [
  'PBI/PBPU Pemda Kelas 3',
  'PBPU',
  'PPU',
] as const;

export const CANONICAL_LAYANAN_LABELS = [
  'Pendaftaran PBPU Baru',
  'Penambahan/Pengurangan Anggota Keluarga',
  'Perubahan FKTP',
  'Perubahan Kelas Rawat',
  'Perubahan Identitas',
  'Peralihan Jenis Kepesertaan',
  'Pengaktifan dan Penonaktifan WNI dari dan ke Luar Negeri',
  'Pemutakhiran Data',
  'Permintaan Informasi',
  'Penanganan Pengaduan',
] as const;

export const CANONICAL_PKS_LABELS = [
  'Ada PKS',
  'Tidak Ada PKS',
  'Progress PKS',
] as const;

export function normalizePksLabel(raw: string): string {
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();
  if (
    lower.includes('tidak ada') ||
    lower.includes('belum ada') ||
    lower.includes('tanpa pks') ||
    lower.includes('non pks') ||
    lower.includes('non-pks') ||
    lower === 'tidak' ||
    lower === 'belum'
  ) {
    return 'Tidak Ada PKS';
  }
  if (
    lower.includes('progress') ||
    lower.includes('progres') ||
    lower.includes('proses') ||
    lower.includes('draft') ||
    lower.includes('perpanjangan')
  ) {
    return 'Progress PKS';
  }
  if (
    lower.includes('ada pks') ||
    lower.includes('sudah pks') ||
    lower.includes('memiliki pks') ||
    lower.includes('pks ada') ||
    lower === 'ada' ||
    lower === 'sudah' ||
    lower === 'ya' ||
    lower === 'aktif'
  ) {
    return 'Ada PKS';
  }
  return trimmed;
}

function normalizePesertaColLabel(header: string): string {
  const trimmed = header.trim();
  const lower = trimmed.toLowerCase();
  if (/pbi.*pbpu|pemda.*kelas\s*(3|iii)|pbi.*pemda/i.test(lower)) {
    return 'PBI/PBPU Pemda Kelas 3';
  }
  if (/^\s*pbpu(\s*\/?\s*mandiri)?\s*$/i.test(lower)) {
    return 'PBPU';
  }
  if (/^\s*ppu(\b|\s*\()/i.test(lower) || /pekerja\s*penerima\s*upah/i.test(lower)) {
    return 'PPU';
  }
  return trimmed;
}

const LAYANAN_CANONICAL_RULES: { pattern: RegExp; label: string }[] = [
  {
    pattern: /pendaftaran\s*pbpu(\s*baru)?/i,
    label: 'Pendaftaran PBPU Baru',
  },
  {
    pattern: /(penambahan|pengurangan).*(anggota|keluarga)|anggota\s*keluarga/i,
    label: 'Penambahan/Pengurangan Anggota Keluarga',
  },
  {
    pattern: /perubahan\s*fktp|\bfktp\b/i,
    label: 'Perubahan FKTP',
  },
  {
    pattern: /perubahan\s*kelas(\s*rawat)?|\bkelas\s*rawat\b/i,
    label: 'Perubahan Kelas Rawat',
  },
  {
    pattern: /perubahan\s*identitas|\bidentitas\b/i,
    label: 'Perubahan Identitas',
  },
  {
    pattern: /peralihan(\s*jenis)?\s*kepesertaan|\bperalihan\b/i,
    label: 'Peralihan Jenis Kepesertaan',
  },
  {
    pattern: /(pengaktifan|penonaktifan).*wni|wni.*luar\s*negeri|luar\s*negeri/i,
    label: 'Pengaktifan dan Penonaktifan WNI dari dan ke Luar Negeri',
  },
  {
    pattern: /pemutakhiran(\s*data)?/i,
    label: 'Pemutakhiran Data',
  },
  {
    pattern: /permintaan\s*informasi|\binformasi\b/i,
    label: 'Permintaan Informasi',
  },
  {
    pattern: /penanganan\s*pengaduan|\bpengaduan\b/i,
    label: 'Penanganan Pengaduan',
  },
];

const LAYANAN_KEYWORDS = [
  'pendaftaran',
  'registrasi',
  'penambahan',
  'pengurangan',
  'anggota keluarga',
  'fktp',
  'kelas rawat',
  'identitas',
  'peralihan',
  'pengaktifan',
  'penonaktifan',
  'wni',
  'luar negeri',
  'pemutakhiran',
  'perubahan data',
  'ubah data',
  'informasi',
  'pengaduan',
  'cek status',
  'aktivasi',
  'reaktivasi',
  'administrasi',
  'mutasi',
  'cetak',
  'konsultasi',
  'mobile jkn',
  'jkn',
  'pandawa',
  'klaim',
];

function isLayananLabel(lowerHeader: string): boolean {
  return (
    LAYANAN_CANONICAL_RULES.some((rule) => rule.pattern.test(lowerHeader)) ||
    LAYANAN_KEYWORDS.some((kw) => lowerHeader.includes(kw))
  );
}

function normalizeLayananColLabel(header: string): string {
  const trimmed = header.trim();
  for (const rule of LAYANAN_CANONICAL_RULES) {
    if (rule.pattern.test(trimmed)) {
      return rule.label;
    }
  }
  return trimmed;
}

const PETUGAS_STATUS_KEYWORDS = [
  'onsite',
  'on site',
  'on-site',
  'petugas onsite',
  'hadir',
  'aktif',
  'standby',
  'stand by',
  'tetap',
  'bergilir',
  'wfo',
  'daring',
  'online',
  'luring',
  'offline',
  'hybrid',
  'kosong',
  'petugas tidak ada',
  'tanpa petugas',
  'cuti',
  'izin',
];

export function parseIndonesianNumber(raw: string | undefined | null): number {
  if (!raw) return 0;
  const trimmed = String(raw).trim();
  if (!trimmed || trimmed === '-' || trimmed === '—') return 0;

  // Indonesian thousands separator: 1.250 or 12.345.678
  if (/^-?\d{1,3}(\.\d{3})+$/.test(trimmed)) {
    return parseInt(trimmed.replace(/\./g, ''), 10) || 0;
  }
  // English thousands separator: 1,250 or 12,345,678
  if (/^-?\d{1,3}(,\d{3})+$/.test(trimmed)) {
    return parseInt(trimmed.replace(/,/g, ''), 10) || 0;
  }
  // Decimal with comma (e.g. 1.250,50)
  if (/^-?\d{1,3}(\.\d{3})*,\d+$/.test(trimmed)) {
    const normalized = trimmed.replace(/\./g, '').replace(',', '.');
    return Math.round(parseFloat(normalized)) || 0;
  }

  const cleaned = trimmed.replace(/[^0-9.-]/g, '');
  const num = parseFloat(cleaned);
  return Number.isFinite(num) ? Math.round(num) : 0;
}

function isSummaryRow(cells: string[]): boolean {
  const firstNonEmpty = cells
    .slice(0, 4)
    .map((c) => c.trim().toLowerCase())
    .filter(Boolean);

  for (const val of firstNonEmpty) {
    if (
      val === 'total' ||
      val === 'jumlah' ||
      val === 'grand total' ||
      val === 'subtotal' ||
      val === 'sub total' ||
      val.startsWith('total ') ||
      val.startsWith('jumlah ') ||
      val.startsWith('grand total') ||
      val.startsWith('rata-rata') ||
      val.startsWith('rekapitulasi') ||
      val.startsWith('catatan') ||
      val.startsWith('sumber') ||
      val.startsWith('keterangan')
    ) {
      return true;
    }
  }
  return false;
}

function detectHeaderRowIndex(rows: string[][], monthlyOnlyMode = false): number {
  const maxScan = Math.min(rows.length, monthlyOnlyMode ? 100 : 25);
  let bestRow = 0;
  let bestScore = -1;

  for (let i = 0; i < maxScan; i++) {
    const row = rows[i] ?? [];
    const nonEmpty = row.map((c) => c.trim()).filter(Boolean);
    if (nonEmpty.length < 2) continue;

    let score = nonEmpty.length;
    for (const cell of nonEmpty) {
      const lower = cell.toLowerCase();
      if (monthlyOnlyMode) {
        if (/^(nama\s*kc|kantor\s*cabang|\bkc\b)$/i.test(lower)) {
          score += 8;
        }
        if (
          CANONICAL_PESERTA_LABELS.some(
            (lbl) => normalizePesertaColLabel(cell) === lbl
          ) ||
          CANONICAL_LAYANAN_LABELS.some(
            (lbl) => normalizeLayananColLabel(cell) === lbl
          )
        ) {
          score += 6;
        }
      }
      if (HEADER_KEYWORDS.some((kw) => lower.includes(kw))) {
        score += 4;
      }
      // Penalize rows that are mostly numbers (likely data rows)
      if (/^\d+([.,]\d+)?$/.test(cell)) {
        score -= 2;
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestRow = i;
    }
  }

  return bestRow;
}

function normalizeText(val: string | undefined | null): string {
  return (val ?? '').trim();
}

function isColumnNumeric(rows: string[][], headerRowIndex: number, colIndex: number): boolean {
  const sampleValues = rows
    .slice(headerRowIndex + 1, headerRowIndex + 21)
    .map((r) => (r[colIndex] ?? '').trim())
    .filter((v) => v !== '' && v !== '-' && v !== '—');
  if (sampleValues.length === 0) return false;
  const numericCount = sampleValues.filter((v) => /^[-+]?[\d.,]+$/.test(v)).length;
  return numericCount >= Math.ceil(sampleValues.length * 0.6);
}

const ROMAN_1_TO_12 = '(?:i|ii|iii|iv|v|vi|vii|viii|ix|x|xi|xii)';
const ROMAN_WILAYAH_EXACT_RE = new RegExp(`^${ROMAN_1_TO_12}\\.?$`, 'i');
const ROMAN_WILAYAH_PREFIX_RE = new RegExp(
  `^(?:(?:kedeputian|deputi)\\s*)?(?:wilayah\\s*kerja|wilayah|wil\\.?|kepwil|kw|regional|region)\\s*${ROMAN_1_TO_12}\\.?$`,
  'i'
);

export function isRomanWilayahLabel(raw: string | undefined | null): boolean {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return false;
  return ROMAN_WILAYAH_EXACT_RE.test(trimmed) || ROMAN_WILAYAH_PREFIX_RE.test(trimmed);
}

function isColumnRomanWilayah(
  rows: string[][],
  headerRowIndex: number,
  colIndex: number
): boolean {
  const sampleValues = rows
    .slice(headerRowIndex + 1, headerRowIndex + 21)
    .map((r) => (r[colIndex] ?? '').trim())
    .filter((v) => v !== '' && v !== '-' && v !== '—');
  if (sampleValues.length === 0) return false;
  const romanCount = sampleValues.filter((v) => isRomanWilayahLabel(v)).length;
  return romanCount >= Math.ceil(sampleValues.length * 0.6);
}

function matchColumn(
  headers: string[],
  exactPatterns: RegExp[],
  partialPatterns: RegExp[],
  excludeIndices: Set<number>,
  rejectNumeric?: { rows: string[][]; headerRowIndex: number },
  rejectRomanWilayah?: boolean
): number | null {
  for (const pattern of exactPatterns) {
    for (let i = 0; i < headers.length; i++) {
      if (excludeIndices.has(i)) continue;
      const h = headers[i].trim().toLowerCase();
      if (h && pattern.test(h)) {
        if (rejectNumeric && isColumnNumeric(rejectNumeric.rows, rejectNumeric.headerRowIndex, i)) {
          continue;
        }
        if (
          rejectRomanWilayah &&
          rejectNumeric &&
          isColumnRomanWilayah(rejectNumeric.rows, rejectNumeric.headerRowIndex, i)
        ) {
          continue;
        }
        return i;
      }
    }
  }
  for (const pattern of partialPatterns) {
    for (let i = 0; i < headers.length; i++) {
      if (excludeIndices.has(i)) continue;
      const h = headers[i].trim().toLowerCase();
      if (h && pattern.test(h)) {
        if (rejectNumeric && isColumnNumeric(rejectNumeric.rows, rejectNumeric.headerRowIndex, i)) {
          continue;
        }
        if (
          rejectRomanWilayah &&
          rejectNumeric &&
          isColumnRomanWilayah(rejectNumeric.rows, rejectNumeric.headerRowIndex, i)
        ) {
          continue;
        }
        return i;
      }
    }
  }
  return null;
}

export function detectColumnMapping(
  rows: string[][],
  monthlyOnlyMode = false
): {
  mapping: ColumnMapping;
  headers: string[];
  parentHeaders: string[];
} {
  if (rows.length === 0) {
    return {
      headers: [],
      parentHeaders: [],
      mapping: {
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
    };
  }

  const headerRowIndex = detectHeaderRowIndex(rows, monthlyOnlyMode);
  const rawHeaderRow = rows[headerRowIndex] ?? [];
  const prevRow = headerRowIndex > 0 ? rows[headerRowIndex - 1] ?? [] : [];

  const maxCols = Math.max(
    rawHeaderRow.length,
    prevRow.length,
    ...rows.slice(headerRowIndex, headerRowIndex + 10).map((r) => r.length)
  );

  // Forward-fill parent group headers if previous row looks like a grouped multi-column header
  const prevNonEmptyCount = prevRow.filter((c) => c.trim() !== '').length;
  const hasGroupHeaderRow =
    headerRowIndex > 0 &&
    prevNonEmptyCount >= 1 &&
    prevNonEmptyCount < rawHeaderRow.filter((c) => c.trim() !== '').length;

  const parentHeaders: string[] = [];
  let lastParent = '';
  for (let c = 0; c < maxCols; c++) {
    if (hasGroupHeaderRow) {
      const val = normalizeText(prevRow[c]);
      if (val) lastParent = val;
      parentHeaders.push(lastParent);
    } else {
      parentHeaders.push('');
    }
  }

  const headers: string[] = [];
  for (let c = 0; c < maxCols; c++) {
    const child = normalizeText(rawHeaderRow[c]);
    const parent = parentHeaders[c];
    if (child) {
      headers.push(child);
    } else if (parent) {
      headers.push(parent);
    } else {
      headers.push(`Kolom ${c + 1}`);
    }
  }

  const used = new Set<number>();

  // Skip serial number column ("No", "No.")
  for (let i = 0; i < headers.length; i++) {
    const h = headers[i].toLowerCase().trim();
    if (h === 'no' || h === 'no.' || h === 'nomor' || h === '#') {
      used.add(i);
    }
  }

  const textOnlyCheck = { rows, headerRowIndex };

  const wilayahCol = matchColumn(
    headers,
    [
      /^nama\s*kc$/,
      /^nama\s*kantor\s*cabang$/,
      /^kantor\s*cabang$/,
      /^cabang$/,
      /^kc$/,
      /^wilayah\s*kerja$/,
      /^wilayah$/,
      /^kedeputian(\s*wilayah)?$/,
    ],
    [
      /nama\s*kc/,
      /wilayah\s*kerja/,
      /kantor\s*cabang/,
      /\bcabang\b/,
      /\bkc\b/,
      /kedeputian/,
      /wilayah/,
      /region/,
      /area/,
      /unit\s*kerja/,
    ],
    used,
    textOnlyCheck,
    true
  );
  if (wilayahCol !== null) used.add(wilayahCol);

  const mppCountCol = matchColumn(
    headers,
    [/^(jumlah|jml|total|banyak)\s*mpp$/],
    [/(jumlah|jml|total)\s*mpp/],
    used
  );
  if (mppCountCol !== null) used.add(mppCountCol);

  const mppNameCol = matchColumn(
    headers,
    [/^(nama\s*)?mpp$/, /^mall\s*pelayanan\s*publik$/, /^lokasi(\s*mpp)?$/, /^kab(\.|upaten)?\s*\/?\s*kota$/],
    [/nama\s*mpp/, /mall\s*pelayanan/, /\bmpp\b/, /lokasi/, /kabupaten/, /kota/, /daerah/],
    used,
    textOnlyCheck
  );
  if (mppNameCol !== null) used.add(mppNameCol);

  const statusPetugasCol = matchColumn(
    headers,
    [
      /^status\s*petugas(\s*(di\s*)?mpp)?$/,
      /^petugas\s*(onsite\s*\/?\s*tidak\s*ada)?$/,
      /^petugas(\s*mpp)?$/,
      /^kehadiran(\s*petugas)?$/,
    ],
    [
      /petugas.*onsite.*tidak\s*ada/,
      /onsite.*tidak\s*ada/,
      /status\s*petugas/,
      /kehadiran/,
      /ketersediaan\s*petugas/,
      /keberadaan\s*petugas/,
      /^(?!.*(?:tidak\s*ada|on[\s-]*site)).*petugas/,
      /status\s*layanan/,
      /\bpic\b/,
    ],
    used,
    textOnlyCheck
  );
  if (statusPetugasCol !== null) used.add(statusPetugasCol);

  const statusPksCol = monthlyOnlyMode
    ? null
    : matchColumn(
        headers,
        [/^status\s*pks(\s*mpp)?$/, /^keterangan\s*pks$/, /^pks(\s*mpp)?$/],
        [
          /status\s*pks/,
          /keterangan\s*pks/,
          /^(?!.*(?:tidak\s*ada|ada\s*pks|progress|progres|proses|belum|tanpa|sudah)).*\bpks\b/,
        ],
        used,
        textOnlyCheck
      );
  if (statusPksCol !== null) used.add(statusPksCol);

  const jenisPesertaCol = matchColumn(
    headers,
    [/^jenis\s*peserta$/, /^segmen(\s*peserta)?$/, /^segmentasi$/, /^kepesertaan$/],
    [
      /jenis\s*peserta/,
      /segmen/,
      /^(?!.*peralihan).*kepesertaan/,
      /kategori\s*peserta/,
      /\bpeserta\b/,
    ],
    used,
    textOnlyCheck
  );
  if (jenisPesertaCol !== null) used.add(jenisPesertaCol);

  const jenisLayananCol = matchColumn(
    headers,
    [/^jenis\s*layanan$/, /^layanan$/, /^kategori\s*layanan$/, /^nama\s*layanan$/],
    [/jenis\s*layanan/, /kategori\s*layanan/, /nama\s*layanan/, /keperluan/, /sub\s*layanan/, /\blayanan\b/],
    used,
    textOnlyCheck
  );
  if (jenisLayananCol !== null) used.add(jenisLayananCol);

  const transaksiCol = matchColumn(
    headers,
    [
      /^(jumlah|jml|total)\s*transaksi$/,
      /^transaksi$/,
      /^(jumlah|jml|total)\s*(kunjungan|layanan|pelayanan)$/,
      /^total$/,
      /^jumlah$/,
    ],
    [
      /transaksi/,
      /kunjungan/,
      /realisasi/,
      /jumlah\s*layanan/,
      /total\s*layanan/,
      /^(total|jumlah)\s*$/,
    ],
    used
  );
  if (transaksiCol !== null) used.add(transaksiCol);

  const bulanCol = matchColumn(
    headers,
    [/^bulan$/, /^periode$/, /^month$/],
    [/bulan/, /periode/],
    used
  );
  if (bulanCol !== null) used.add(bulanCol);

  // Identify cross-tab numeric breakdown columns
  const pesertaBreakdownCols: { colIndex: number; label: string }[] = [];
  const layananBreakdownCols: { colIndex: number; label: string }[] = [];
  const petugasBreakdownCols: { colIndex: number; label: string }[] = [];
  const pksBreakdownCols: { colIndex: number; label: string }[] = [];

  for (let i = 0; i < headers.length; i++) {
    if (used.has(i)) continue;
    const h = headers[i].trim();
    const hLower = h.toLowerCase();
    const pLower = (parentHeaders[i] ?? '').toLowerCase();
    if (!h || h.startsWith('Kolom ')) continue;

    // Never classify total/subtotal/percentage columns as category breakdowns
    if (isTotalOrPercentHeader(h)) continue;

    // Check if column values look numeric in sample rows
    const sampleValues = rows
      .slice(headerRowIndex + 1, headerRowIndex + 16)
      .map((r) => (r[i] ?? '').trim())
      .filter(Boolean);
    const numericCount = sampleValues.filter((v) => /^[-+]?[\d.,]+$/.test(v) || v === '-').length;
    const looksNumeric = sampleValues.length === 0 || numericCount >= Math.ceil(sampleValues.length * 0.5);
    if (!looksNumeric) continue;

    const isSpecificLayanan = isLayananLabel(hLower);
    const normalizedLayanan = normalizeLayananColLabel(h);
    const normalizedPeserta = normalizePesertaColLabel(h);

    const isPksCol =
      !monthlyOnlyMode &&
      (pLower.includes('pks') || /\bpks\b/i.test(hLower));

    const isBareTidakAdaCol = /^(jumlah\s*|jml\s*|total\s*)?tidak\s*ada$/i.test(hLower);
    const isExplicitPetugasTidakAdaCol =
      /petugas\s*(tidak\s*ada|kosong|non[\s-]*aktif)|tidak\s*ada\s*petugas|tanpa\s*petugas/i.test(
        hLower
      );
    const isOnsiteCol =
      hLower.includes('onsite') || hLower.includes('on site') || hLower.includes('on-site');

    if (isPksCol) {
      pksBreakdownCols.push({ colIndex: i, label: normalizePksLabel(h) });
    } else if (
      !monthlyOnlyMode &&
      !isBareTidakAdaCol &&
      (isExplicitPetugasTidakAdaCol ||
        isOnsiteCol ||
        (pLower.includes('petugas') && !hLower.includes('tidak ada')) ||
        PETUGAS_STATUS_KEYWORDS.some((kw) => hLower === kw))
    ) {
      petugasBreakdownCols.push({ colIndex: i, label: normalizePetugasLabel(h) });
    } else if (
      pLower.includes('layanan') ||
      pLower.includes('pelayanan') ||
      isSpecificLayanan
    ) {
      if (
        !monthlyOnlyMode ||
        (CANONICAL_LAYANAN_LABELS as readonly string[]).includes(normalizedLayanan)
      ) {
        layananBreakdownCols.push({ colIndex: i, label: normalizedLayanan });
      }
    } else if (
      pLower.includes('peserta') ||
      pLower.includes('segmen') ||
      PESERTA_PATTERNS.some((pat) => pat.test(hLower))
    ) {
      if (
        !monthlyOnlyMode ||
        (CANONICAL_PESERTA_LABELS as readonly string[]).includes(normalizedPeserta)
      ) {
        pesertaBreakdownCols.push({ colIndex: i, label: normalizedPeserta });
      }
    }
  }

  return {
    headers,
    parentHeaders,
    mapping: {
      headerRowIndex,
      wilayahCol,
      mppNameCol: monthlyOnlyMode ? null : mppNameCol,
      mppCountCol: monthlyOnlyMode ? null : mppCountCol,
      transaksiCol,
      statusPetugasCol: monthlyOnlyMode ? null : statusPetugasCol,
      statusPksCol: monthlyOnlyMode ? null : statusPksCol,
      jenisPesertaCol,
      jenisLayananCol,
      bulanCol,
      pesertaBreakdownCols,
      layananBreakdownCols,
      petugasBreakdownCols: monthlyOnlyMode ? [] : petugasBreakdownCols,
      pksBreakdownCols: monthlyOnlyMode ? [] : pksBreakdownCols,
    },
  };
}

export function parseSheetData(
  sheetTitle: string,
  rows: string[][],
  overrideMapping?: Partial<ColumnMapping>,
  monthlyOnlyMode = false
): ParsedSheetResult {
  const warnings: string[] = [];
  if (!rows || rows.length === 0) {
    return {
      sheetTitle,
      headers: [],
      rawRows: [],
      mapping: {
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
      records: [],
      warnings: [`Sheet "${sheetTitle}" kosong atau belum memiliki data.`],
    };
  }

  const detected = detectColumnMapping(rows, monthlyOnlyMode);
  const mapping: ColumnMapping = {
    ...detected.mapping,
    ...overrideMapping,
  };

  if (mapping.wilayahCol === null && mapping.mppNameCol === null) {
    warnings.push(
      monthlyOnlyMode
        ? 'Kolom Nama KC belum terdeteksi otomatis. Gunakan menu "Sumber & Kolom" untuk menyesuaikan kolom.'
        : 'Kolom Wilayah Kerja atau Nama MPP belum terdeteksi otomatis. Gunakan menu "Sumber & Kolom" untuk menyesuaikan kolom.'
    );
  }

  const wilayahHeaderLabel =
    mapping.wilayahCol !== null
      ? (detected.headers[mapping.wilayahCol] ?? '').trim().toLowerCase()
      : '';
  const mppHeaderLabel =
    mapping.mppNameCol !== null
      ? (detected.headers[mapping.mppNameCol] ?? '').trim().toLowerCase()
      : '';

  const dataRows = rows.slice(mapping.headerRowIndex + 1);
  const records: MppRecord[] = [];
  let lastWilayah = '';

  dataRows.forEach((row, idx) => {
    const trimmedCells = row.map((c) => (c ?? '').trim());
    const hasAnyContent = trimmedCells.some((c) => c !== '');
    if (!hasAnyContent) return;
    if (isSummaryRow(trimmedCells)) return;

    const rawWilayah = mapping.wilayahCol !== null ? normalizeText(row[mapping.wilayahCol]) : '';
    const rawMppName =
      !monthlyOnlyMode && mapping.mppNameCol !== null ? normalizeText(row[mapping.mppNameCol]) : '';
    const rawStatus =
      !monthlyOnlyMode && mapping.statusPetugasCol !== null
        ? normalizeText(row[mapping.statusPetugasCol])
        : '';
    const rawPks =
      !monthlyOnlyMode && mapping.statusPksCol !== null
        ? normalizeText(row[mapping.statusPksCol])
        : '';
    const rawPeserta = mapping.jenisPesertaCol !== null ? normalizeText(row[mapping.jenisPesertaCol]) : '';
    const rawLayanan = mapping.jenisLayananCol !== null ? normalizeText(row[mapping.jenisLayananCol]) : '';
    const rawBulan = mapping.bulanCol !== null ? normalizeText(row[mapping.bulanCol]) : '';

    // Skip repeated sub-header rows (e.g., a second "Nama KC" header before regional summary tables)
    if (
      (wilayahHeaderLabel && rawWilayah.toLowerCase() === wilayahHeaderLabel) ||
      (mppHeaderLabel && rawMppName.toLowerCase() === mppHeaderLabel)
    ) {
      return;
    }

    // Skip Wilayah I..XII recapitulation rows or labels
    if (isRomanWilayahLabel(rawWilayah)) {
      if (!rawMppName || isRomanWilayahLabel(rawMppName)) {
        return;
      }
    }
    if (!rawWilayah && isRomanWilayahLabel(rawMppName)) {
      return;
    }

    // Skip unlabeled subtotal / grand-total rows when KC/Wilayah is the row identifier
    if (
      mapping.wilayahCol !== null &&
      mapping.mppNameCol === null &&
      !rawWilayah &&
      (monthlyOnlyMode || (!rawStatus && !rawPks && !rawPeserta && !rawLayanan))
    ) {
      return;
    }

    // Also skip unlabeled numeric-only subtotal/total rows in general MPP sheets
    if (
      (mapping.wilayahCol !== null || mapping.mppNameCol !== null) &&
      !rawWilayah &&
      !rawMppName &&
      !rawStatus &&
      !rawPks &&
      !rawPeserta &&
      !rawLayanan
    ) {
      return;
    }

    // Forward-fill merged Wilayah Kerja cells when row contains MPP or metric data
    let wilayahKerja = isRomanWilayahLabel(rawWilayah) ? '' : rawWilayah;
    if (wilayahKerja) {
      lastWilayah = wilayahKerja;
    } else if (!monthlyOnlyMode && lastWilayah && (rawMppName || rawStatus || rawPks || rawPeserta || rawLayanan)) {
      wilayahKerja = lastWilayah;
    }

    const pesertaBreakdown: Record<string, number> = {};
    let pesertaSum = 0;
    for (const col of mapping.pesertaBreakdownCols) {
      const val = parseIndonesianNumber(row[col.colIndex]);
      pesertaBreakdown[col.label] = val;
      pesertaSum += val;
    }

    const layananBreakdown: Record<string, number> = {};
    let layananSum = 0;
    for (const col of mapping.layananBreakdownCols) {
      const val = parseIndonesianNumber(row[col.colIndex]);
      layananBreakdown[col.label] = val;
      layananSum += val;
    }

    const petugasBreakdown: Record<string, number> = {};
    let petugasSum = 0;
    for (const col of mapping.petugasBreakdownCols) {
      const val = parseIndonesianNumber(row[col.colIndex]);
      if (val > 0) {
        petugasBreakdown[col.label] = val;
        petugasSum += val;
      }
    }

    const pksBreakdown: Record<string, number> = {};
    let pksSum = 0;
    for (const col of mapping.pksBreakdownCols) {
      const val = parseIndonesianNumber(row[col.colIndex]);
      if (val > 0) {
        pksBreakdown[col.label] = (pksBreakdown[col.label] ?? 0) + val;
        pksSum += val;
      }
    }

    let jumlahTransaksi =
      mapping.transaksiCol !== null ? parseIndonesianNumber(row[mapping.transaksiCol]) : 0;

    if (mapping.transaksiCol === null) {
      if (pesertaSum > 0) {
        jumlahTransaksi = pesertaSum;
      } else if (layananSum > 0) {
        jumlahTransaksi = layananSum;
      } else if (rawMppName || rawWilayah || rawLayanan || rawPeserta) {
        // Row-level transaction log (1 row = 1 transaction)
        jumlahTransaksi = 1;
      }
    } else if (jumlahTransaksi === 0 && (pesertaSum > 0 || layananSum > 0)) {
      jumlahTransaksi = Math.max(pesertaSum, layananSum);
    }

    const jumlahMpp =
      mapping.mppCountCol !== null
        ? parseIndonesianNumber(row[mapping.mppCountCol]) || (rawMppName ? 1 : 0)
        : rawMppName
        ? 1
        : petugasSum > 0
        ? petugasSum
        : pksSum > 0
        ? pksSum
        : 0;

    // Skip rows that have neither region/MPP nor any transaction/breakdown value
    if (
      !wilayahKerja &&
      !rawMppName &&
      jumlahTransaksi === 0 &&
      pesertaSum === 0 &&
      layananSum === 0 &&
      petugasSum === 0 &&
      pksSum === 0
    ) {
      return;
    }

    const normalizedRawStatus = rawStatus ? normalizePetugasLabel(rawStatus) : '';
    const finalStatusPetugas =
      normalizedRawStatus ||
      (Object.keys(petugasBreakdown).length > 0
        ? Object.keys(petugasBreakdown).join(', ')
        : 'Belum Tercatat');

    const normalizedRawPks = rawPks ? normalizePksLabel(rawPks) : '';
    const finalStatusPks =
      normalizedRawPks ||
      (Object.keys(pksBreakdown).length > 0
        ? Object.keys(pksBreakdown).join(', ')
        : undefined);

    const topPesertaEntry = Object.entries(pesertaBreakdown)
      .filter(([, v]) => v > 0)
      .sort((a, b) => b[1] - a[1])[0];

    const normRawPeserta = rawPeserta ? normalizePesertaColLabel(rawPeserta) : '';
    const finalJenisPeserta =
      normRawPeserta ||
      (topPesertaEntry
        ? topPesertaEntry[0]
        : Object.keys(pesertaBreakdown).length > 0
        ? Object.keys(pesertaBreakdown).join(', ')
        : 'Belum Tercatat');

    const topLayananEntry = Object.entries(layananBreakdown)
      .filter(([, v]) => v > 0)
      .sort((a, b) => b[1] - a[1])[0];

    const normRawLayanan = rawLayanan ? normalizeLayananColLabel(rawLayanan) : '';
    const finalJenisLayanan =
      normRawLayanan ||
      (topLayananEntry
        ? topLayananEntry[0]
        : Object.keys(layananBreakdown).length > 0
        ? Object.keys(layananBreakdown).join(', ')
        : 'Belum Tercatat');

    records.push({
      id: `${sheetTitle}-${idx}`,
      rowIndex: mapping.headerRowIndex + 2 + idx,
      wilayahKerja: wilayahKerja || 'Tidak Tercatat',
      namaMpp: rawMppName || (wilayahKerja ? `MPP ${wilayahKerja}` : `MPP Baris ${idx + 1}`),
      jumlahMpp,
      jumlahTransaksi,
      statusPetugas: finalStatusPetugas,
      statusPks: finalStatusPks,
      jenisPeserta: finalJenisPeserta,
      jenisLayanan: finalJenisLayanan,
      bulan: rawBulan || (monthlyOnlyMode ? sheetTitle : undefined),
      pesertaBreakdown,
      layananBreakdown,
      petugasBreakdown,
      pksBreakdown,
      rawRow: trimmedCells,
    });
  });

  return {
    sheetTitle,
    headers: detected.headers,
    rawRows: rows,
    mapping,
    records,
    warnings,
  };
}

function getEffectiveRecordTransaksi(record: MppRecord, filters: FilterState): number {
  if (
    filters.jenisPeserta !== 'all' &&
    Object.keys(record.pesertaBreakdown).length > 0
  ) {
    return record.pesertaBreakdown[filters.jenisPeserta] ?? 0;
  }
  if (
    filters.jenisLayanan !== 'all' &&
    Object.keys(record.layananBreakdown).length > 0
  ) {
    return record.layananBreakdown[filters.jenisLayanan] ?? 0;
  }
  return record.jumlahTransaksi;
}

export function filterRecords(records: MppRecord[], filters: FilterState): MppRecord[] {
  const query = filters.searchQuery.trim().toLowerCase();

  return records.filter((rec) => {
    if (
      filters.wilayahKerja !== 'all' &&
      rec.wilayahKerja.trim().toLowerCase() !== filters.wilayahKerja.trim().toLowerCase()
    ) {
      return false;
    }

    if (filters.statusPetugas !== 'all') {
      const targetClass =
        filters.statusPetugas === 'Onsite'
          ? 'onsite'
          : filters.statusPetugas === 'Tidak Ada'
          ? 'tidak_ada'
          : null;
      const hasBreakdown = Object.keys(rec.petugasBreakdown).length > 0;
      if (hasBreakdown) {
        if (targetClass) {
          const matchesBreakdown = Object.entries(rec.petugasBreakdown).some(
            ([k, v]) => v > 0 && classifyPetugasStatus(k) === targetClass
          );
          if (!matchesBreakdown) return false;
        } else if (!rec.petugasBreakdown[filters.statusPetugas]) {
          return false;
        }
      } else if (targetClass) {
        if (classifyPetugasStatus(rec.statusPetugas) !== targetClass) return false;
      } else if (rec.statusPetugas !== filters.statusPetugas) {
        return false;
      }
    }

    if (filters.statusPks !== 'all') {
      const hasPksBreakdown = Object.keys(rec.pksBreakdown).length > 0;
      if (hasPksBreakdown) {
        if (!rec.pksBreakdown[filters.statusPks]) return false;
      } else if (rec.statusPks !== filters.statusPks) {
        return false;
      }
    }

    if (filters.jenisPeserta !== 'all') {
      const hasBreakdown = Object.keys(rec.pesertaBreakdown).length > 0;
      if (hasBreakdown) {
        if (!rec.pesertaBreakdown[filters.jenisPeserta]) return false;
      } else if (rec.jenisPeserta !== filters.jenisPeserta) {
        return false;
      }
    }

    if (filters.jenisLayanan !== 'all') {
      const hasBreakdown = Object.keys(rec.layananBreakdown).length > 0;
      if (hasBreakdown) {
        if (!rec.layananBreakdown[filters.jenisLayanan]) return false;
      } else if (rec.jenisLayanan !== filters.jenisLayanan) {
        return false;
      }
    }

    if (query) {
      const haystack = [
        rec.wilayahKerja,
        rec.namaMpp,
        rec.statusPetugas,
        rec.jenisPeserta,
        rec.jenisLayanan,
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(query)) return false;
    }

    return true;
  });
}

function isAllUpperMultiChar(val: string): boolean {
  const letters = val.replace(/[^a-zA-Z]/g, '');
  return letters.length > 3 && letters === letters.toUpperCase();
}

function choosePreferredLabel(existing: string | undefined, incoming: string): string {
  if (!existing) return incoming;
  if (isAllUpperMultiChar(existing) && !isAllUpperMultiChar(incoming)) {
    return incoming;
  }
  return existing;
}

export function extractFilterOptions(records: MppRecord[]) {
  const wilayahMap = new Map<string, string>();
  const pesertaSet = new Set<string>();
  const layananSet = new Set<string>();

  for (const r of records) {
    if (r.wilayahKerja) {
      const key = r.wilayahKerja.trim().toLowerCase();
      wilayahMap.set(key, choosePreferredLabel(wilayahMap.get(key), r.wilayahKerja.trim()));
    }

    if (Object.keys(r.pesertaBreakdown).length > 0) {
      Object.keys(r.pesertaBreakdown).forEach((k) => pesertaSet.add(k));
    } else if (r.jenisPeserta) {
      pesertaSet.add(r.jenisPeserta);
    }

    if (Object.keys(r.layananBreakdown).length > 0) {
      Object.keys(r.layananBreakdown).forEach((k) => layananSet.add(k));
    } else if (r.jenisLayanan) {
      layananSet.add(r.jenisLayanan);
    }
  }

  return {
    wilayahOptions: Array.from(wilayahMap.values()).sort((a, b) => a.localeCompare(b, 'id')),
    statusOptions: ['Onsite', 'Tidak Ada'],
    pesertaOptions: Array.from(pesertaSet).sort((a, b) => a.localeCompare(b, 'id')),
    layananOptions: Array.from(layananSet).sort((a, b) => a.localeCompare(b, 'id')),
  };
}

export function normalizePetugasLabel(raw: string): string {
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();
  if (/^(jumlah\s*)?(petugas\s*)?on[\s-]*site$/i.test(lower)) {
    return 'Onsite';
  }
  if (/^(jumlah\s*)?(petugas\s*)?(tidak\s*ada|tanpa\s*petugas)(\s*petugas)?$/i.test(lower)) {
    return 'Tidak Ada';
  }
  return trimmed;
}

/**
 * Extracts explicit "Rekapitulasi Petugas" (Onsite / Tidak Ada) mini-summary block if present
 * in the spreadsheet (e.g. a dedicated summary table inside Rekapitulasi sheet).
 */
export function extractRekapitulasiPetugasBlock(rows: string[][]): {
  onsite: number;
  tidakAda: number;
  statusList: CategoryMetric[];
} | null {
  if (!rows || rows.length === 0) return null;

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r] ?? [];
    for (let c = 0; c < row.length; c++) {
      const cell = (row[c] ?? '').trim().toLowerCase();
      if (
        cell.includes('rekapitulasi petugas') ||
        cell.includes('rekap petugas') ||
        cell === 'petugas mpp'
      ) {
        let onsite: number | null = null;
        let tidakAda: number | null = null;

        // Scan up to 8 rows below and nearby columns for "Onsite" and "Tidak Ada"
        for (let rr = r + 1; rr <= Math.min(rows.length - 1, r + 8); rr++) {
          const subRow = rows[rr] ?? [];
          for (let cc = Math.max(0, c - 1); cc <= Math.min(subRow.length - 1, c + 3); cc++) {
            const label = (subRow[cc] ?? '').trim().toLowerCase();
            if (!label) continue;
            // Find adjacent numeric cell to the right
            let numVal: number | null = null;
            for (let nc = cc + 1; nc <= Math.min(subRow.length - 1, cc + 2); nc++) {
              const rawNum = (subRow[nc] ?? '').trim();
              if (rawNum && /^[-+]?[\d.,]+$/.test(rawNum)) {
                numVal = parseIndonesianNumber(rawNum);
                break;
              }
            }
            if (numVal === null) continue;

            if (
              onsite === null &&
              (label.includes('onsite') || label.includes('on site') || label.includes('on-site'))
            ) {
              onsite = numVal;
            } else if (
              tidakAda === null &&
              (label.includes('petugas tidak ada') ||
                label.includes('tidak ada petugas') ||
                label.includes('tanpa petugas'))
            ) {
              tidakAda = numVal;
            }
          }
        }

        if (onsite !== null || tidakAda !== null) {
          const onVal = onsite ?? 0;
          const offVal = tidakAda ?? 0;
          const total = onVal + offVal;
          const statusList: CategoryMetric[] = [];
          if (onVal > 0 || onsite !== null) {
            statusList.push({
              label: 'Onsite',
              count: onVal,
              mppCount: onVal,
              share: total > 0 ? (onVal / total) * 100 : 0,
            });
          }
          if (offVal > 0 || tidakAda !== null) {
            statusList.push({
              label: 'Tidak Ada',
              count: offVal,
              mppCount: offVal,
              share: total > 0 ? (offVal / total) * 100 : 0,
            });
          }
          statusList.sort((a, b) => (b.mppCount ?? 0) - (a.mppCount ?? 0));
          return { onsite: onVal, tidakAda: offVal, statusList };
        }
      }
    }
  }
  return null;
}

/**
 * Extracts explicit "Rekapitulasi Jumlah Peserta" summary block (supporting PBI/PBPU Pemda Kelas 3, PBPU, PPU)
 * if present anywhere in the Rekapitulasi sheet.
 */
export function extractRekapitulasiPesertaBlock(rows: string[][]): CategoryMetric[] | null {
  if (!rows || rows.length === 0) return null;

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r] ?? [];
    for (let c = 0; c < row.length; c++) {
      const cell = (row[c] ?? '').trim().toLowerCase();
      if (
        cell.includes('rekapitulasi jumlah peserta') ||
        cell.includes('rekapitulasi peserta') ||
        cell.includes('rekap jumlah peserta') ||
        cell === 'jumlah peserta'
      ) {
        const foundMap = new Map<string, number>();

        // Scan vertical pairs (label -> numeric cell to the right) within 8 rows below
        for (let rr = r + 1; rr <= Math.min(rows.length - 1, r + 8); rr++) {
          const subRow = rows[rr] ?? [];
          for (let cc = Math.max(0, c - 1); cc <= Math.min(subRow.length - 1, c + 4); cc++) {
            const rawLabel = (subRow[cc] ?? '').trim();
            const lowerLabel = rawLabel.toLowerCase();
            if (!rawLabel || isTotalOrPercentHeader(rawLabel)) continue;

            if (PESERTA_PATTERNS.some((pat) => pat.test(lowerLabel))) {
              for (let nc = cc + 1; nc <= Math.min(subRow.length - 1, cc + 2); nc++) {
                const rawNum = (subRow[nc] ?? '').trim();
                if (rawNum && /^[-+]?[\d.,]+$/.test(rawNum)) {
                  const numVal = parseIndonesianNumber(rawNum);
                  const normLabel = normalizePesertaColLabel(rawLabel);
                  foundMap.set(normLabel, numVal);
                  break;
                }
              }
            }
          }
        }

        // Also scan horizontal sub-headers (e.g. PBI/PBPU Pemda Kelas 3 | PBPU | PPU in r+1, values in r+2)
        if (foundMap.size === 0 && r + 2 < rows.length) {
          const headerRow = rows[r + 1] ?? [];
          const valRow = rows[r + 2] ?? [];
          for (let cc = c; cc <= Math.min(headerRow.length - 1, c + 6); cc++) {
            const rawLabel = (headerRow[cc] ?? '').trim();
            const lowerLabel = rawLabel.toLowerCase();
            if (!rawLabel || isTotalOrPercentHeader(rawLabel)) continue;
            if (PESERTA_PATTERNS.some((pat) => pat.test(lowerLabel))) {
              const rawNum = (valRow[cc] ?? '').trim();
              if (rawNum && /^[-+]?[\d.,]+$/.test(rawNum)) {
                foundMap.set(normalizePesertaColLabel(rawLabel), parseIndonesianNumber(rawNum));
              }
            }
          }
        }

        if (foundMap.size > 0) {
          const total = Array.from(foundMap.values()).reduce((a, b) => a + b, 0);
          return Array.from(foundMap.entries())
            .map(([label, count]) => ({
              label,
              count,
              share: total > 0 ? (count / total) * 100 : 0,
            }))
            .sort((a, b) => b.count - a.count);
        }
      }
    }
  }
  return null;
}

/**
 * Extracts explicit "Rekapitulasi Jenis Layanan" summary block (supporting all 10 BPJS MPP service categories)
 * if present anywhere in the Rekapitulasi sheet.
 */
export function extractRekapitulasiLayananBlock(rows: string[][]): CategoryMetric[] | null {
  if (!rows || rows.length === 0) return null;

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r] ?? [];
    for (let c = 0; c < row.length; c++) {
      const cell = (row[c] ?? '').trim().toLowerCase();
      if (
        cell.includes('rekapitulasi jenis layanan') ||
        cell.includes('rekap jenis layanan') ||
        cell.includes('rekapitulasi layanan') ||
        cell.includes('rekap layanan') ||
        cell === 'jenis layanan'
      ) {
        const foundMap = new Map<string, number>();

        // Scan vertical pairs (label -> numeric cell to the right) within 16 rows below
        for (let rr = r + 1; rr <= Math.min(rows.length - 1, r + 16); rr++) {
          const subRow = rows[rr] ?? [];
          for (let cc = Math.max(0, c - 1); cc <= Math.min(subRow.length - 1, c + 4); cc++) {
            const rawLabel = (subRow[cc] ?? '').trim();
            const lowerLabel = rawLabel.toLowerCase();
            if (!rawLabel || isTotalOrPercentHeader(rawLabel)) continue;

            if (isLayananLabel(lowerLabel)) {
              for (let nc = cc + 1; nc <= Math.min(subRow.length - 1, cc + 3); nc++) {
                const rawNum = (subRow[nc] ?? '').trim();
                if (rawNum && /^[-+]?[\d.,]+$/.test(rawNum)) {
                  const numVal = parseIndonesianNumber(rawNum);
                  const normLabel = normalizeLayananColLabel(rawLabel);
                  foundMap.set(normLabel, numVal);
                  break;
                }
              }
            }
          }
        }

        // Also scan horizontal sub-headers (e.g. 10 service columns in r+1, values in r+2)
        if (foundMap.size === 0 && r + 2 < rows.length) {
          const headerRow = rows[r + 1] ?? [];
          const valRow = rows[r + 2] ?? [];
          for (let cc = c; cc <= Math.min(headerRow.length - 1, c + 15); cc++) {
            const rawLabel = (headerRow[cc] ?? '').trim();
            const lowerLabel = rawLabel.toLowerCase();
            if (!rawLabel || isTotalOrPercentHeader(rawLabel)) continue;
            if (isLayananLabel(lowerLabel)) {
              const rawNum = (valRow[cc] ?? '').trim();
              if (rawNum && /^[-+]?[\d.,]+$/.test(rawNum)) {
                foundMap.set(normalizeLayananColLabel(rawLabel), parseIndonesianNumber(rawNum));
              }
            }
          }
        }

        if (foundMap.size > 0) {
          const total = Array.from(foundMap.values()).reduce((a, b) => a + b, 0);
          return Array.from(foundMap.entries())
            .map(([label, count]) => ({
              label,
              count,
              share: total > 0 ? (count / total) * 100 : 0,
            }))
            .sort((a, b) => b.count - a.count);
        }
      }
    }
  }
  return null;
}

/**
 * Extracts explicit "Rekapitulasi Status PKS" summary block (Ada PKS, Tidak Ada PKS, Progress PKS)
 * if present anywhere in the spreadsheet.
 */
export function extractRekapitulasiPksBlock(rows: string[][]): CategoryMetric[] | null {
  if (!rows || rows.length === 0) return null;

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r] ?? [];
    for (let c = 0; c < row.length; c++) {
      const cell = (row[c] ?? '').trim().toLowerCase();
      if (
        cell.includes('rekapitulasi status pks') ||
        cell.includes('rekapitulasi pks') ||
        cell.includes('rekap status pks') ||
        cell.includes('rekap pks') ||
        cell === 'status pks' ||
        cell === 'status pks mpp'
      ) {
        const foundMap = new Map<string, number>();

        // Scan vertical pairs (label -> numeric cell to the right) within 8 rows below
        for (let rr = r + 1; rr <= Math.min(rows.length - 1, r + 8); rr++) {
          const subRow = rows[rr] ?? [];
          for (let cc = Math.max(0, c - 1); cc <= Math.min(subRow.length - 1, c + 4); cc++) {
            const rawLabel = (subRow[cc] ?? '').trim();
            const lowerLabel = rawLabel.toLowerCase();
            if (!rawLabel || isTotalOrPercentHeader(rawLabel)) continue;

            if (
              lowerLabel.includes('pks') ||
              lowerLabel === 'ada' ||
              lowerLabel === 'tidak ada' ||
              lowerLabel.includes('progress') ||
              lowerLabel.includes('proses')
            ) {
              for (let nc = cc + 1; nc <= Math.min(subRow.length - 1, cc + 2); nc++) {
                const rawNum = (subRow[nc] ?? '').trim();
                if (rawNum && /^[-+]?[\d.,]+$/.test(rawNum)) {
                  const normLabel = normalizePksLabel(rawLabel);
                  if ((CANONICAL_PKS_LABELS as readonly string[]).includes(normLabel)) {
                    foundMap.set(normLabel, parseIndonesianNumber(rawNum));
                  }
                  break;
                }
              }
            }
          }
        }

        // Also scan horizontal sub-headers (e.g. Ada PKS | Tidak Ada PKS | Progress PKS)
        if (foundMap.size === 0 && r + 2 < rows.length) {
          const headerRow = rows[r + 1] ?? [];
          const valRow = rows[r + 2] ?? [];
          for (let cc = c; cc <= Math.min(headerRow.length - 1, c + 6); cc++) {
            const rawLabel = (headerRow[cc] ?? '').trim();
            const lowerLabel = rawLabel.toLowerCase();
            if (!rawLabel || isTotalOrPercentHeader(rawLabel)) continue;
            if (
              lowerLabel.includes('pks') ||
              lowerLabel === 'ada' ||
              lowerLabel === 'tidak ada' ||
              lowerLabel.includes('progress') ||
              lowerLabel.includes('proses')
            ) {
              const rawNum = (valRow[cc] ?? '').trim();
              if (rawNum && /^[-+]?[\d.,]+$/.test(rawNum)) {
                const normLabel = normalizePksLabel(rawLabel);
                if ((CANONICAL_PKS_LABELS as readonly string[]).includes(normLabel)) {
                  foundMap.set(normLabel, parseIndonesianNumber(rawNum));
                }
              }
            }
          }
        }

        if (foundMap.size > 0) {
          const total = CANONICAL_PKS_LABELS.reduce(
            (acc, lbl) => acc + (foundMap.get(lbl) ?? 0),
            0
          );
          return CANONICAL_PKS_LABELS.map((lbl) => {
            const count = foundMap.get(lbl) ?? 0;
            return {
              label: lbl,
              count,
              mppCount: count,
              share: total > 0 ? (count / total) * 100 : 0,
            };
          });
        }
      }
    }
  }
  return null;
}

export function classifyPetugasStatus(label: string): 'onsite' | 'tidak_ada' | 'other' {
  const lower = label.toLowerCase().trim();
  if (
    lower.includes('tidak ada') ||
    lower.includes('tanpa petugas') ||
    lower.includes('kosong') ||
    lower.includes('nonaktif') ||
    lower.includes('non-aktif') ||
    lower.includes('belum ada') ||
    lower.includes('libur') ||
    lower.includes('tutup') ||
    lower === 'tidak' ||
    lower === 'none'
  ) {
    return 'tidak_ada';
  }
  if (
    lower.includes('onsite') ||
    lower.includes('on site') ||
    lower.includes('on-site') ||
    lower.includes('aktif') ||
    lower.includes('hadir') ||
    lower === 'ada' ||
    lower.includes('ada petugas') ||
    lower.includes('stand') ||
    lower.includes('wfo') ||
    lower.includes('tetap') ||
    lower.includes('bergilir') ||
    lower.includes('luring') ||
    lower.includes('hybrid') ||
    lower.includes('tersedia')
  ) {
    return 'onsite';
  }
  return 'other';
}

export function aggregateDashboardData(
  records: MppRecord[],
  mapping: ColumnMapping,
  filters: FilterState
): DashboardSummary {
  const usesExplicitMppCount = mapping.mppCountCol !== null && mapping.mppNameCol === null;

  const wilayahMap = new Map<
    string,
    {
      displayName: string;
      mppSet: Set<string>;
      explicitMppSum: number;
      transaksi: number;
      statusCounts: Map<string, Set<string>>;
      onsiteMppSet: Set<string>;
      onsiteExplicitSum: number;
      tidakAdaMppSet: Set<string>;
      tidakAdaExplicitSum: number;
      pesertaCounts: Map<string, number>;
    }
  >();

  const statusMap = new Map<
    string,
    { transaksi: number; mppSet: Set<string>; explicitCount: number }
  >();
  const pksMap = new Map<
    string,
    { transaksi: number; mppSet: Set<string>; explicitCount: number }
  >();
  const pesertaMap = new Map<string, { transaksi: number; mppSet: Set<string> }>();
  const layananMap = new Map<string, { transaksi: number; mppSet: Set<string> }>();
  const globalMppSet = new Set<string>();
  let globalExplicitMppSum = 0;
  let totalTransaksi = 0;

  for (const rec of records) {
    const tx = getEffectiveRecordTransaksi(rec, filters);
    totalTransaksi += tx;
    const wilayahKey = rec.wilayahKerja.trim().toLowerCase();
    const mppKey = `${wilayahKey}::${rec.namaMpp.trim().toLowerCase()}`;
    globalMppSet.add(mppKey);
    globalExplicitMppSum += rec.jumlahMpp;

    // Wilayah aggregation
    if (!wilayahMap.has(wilayahKey)) {
      wilayahMap.set(wilayahKey, {
        displayName: rec.wilayahKerja.trim(),
        mppSet: new Set(),
        explicitMppSum: 0,
        transaksi: 0,
        statusCounts: new Map(),
        onsiteMppSet: new Set(),
        onsiteExplicitSum: 0,
        tidakAdaMppSet: new Set(),
        tidakAdaExplicitSum: 0,
        pesertaCounts: new Map(),
      });
    }
    const wEntry = wilayahMap.get(wilayahKey)!;
    wEntry.displayName = choosePreferredLabel(wEntry.displayName, rec.wilayahKerja.trim());
    wEntry.mppSet.add(rec.namaMpp);
    wEntry.explicitMppSum += rec.jumlahMpp;
    wEntry.transaksi += tx;

    // Status petugas
    const hasPetugasBreakdown = Object.keys(rec.petugasBreakdown).length > 0;
    const statusKeys = hasPetugasBreakdown
      ? Object.entries(rec.petugasBreakdown)
      : [[rec.statusPetugas, tx] as [string, number]];

    for (const [rawStatusLabel, countVal] of statusKeys) {
      const cls = classifyPetugasStatus(rawStatusLabel);
      if (filters.statusPetugas === 'Onsite' && cls !== 'onsite') continue;
      if (filters.statusPetugas === 'Tidak Ada' && cls !== 'tidak_ada') continue;
      if (
        filters.statusPetugas !== 'all' &&
        filters.statusPetugas !== 'Onsite' &&
        filters.statusPetugas !== 'Tidak Ada' &&
        rawStatusLabel !== filters.statusPetugas
      ) {
        continue;
      }

      const statusLabel =
        cls === 'onsite' ? 'Onsite' : cls === 'tidak_ada' ? 'Tidak Ada' : rawStatusLabel;

      if (!wEntry.statusCounts.has(statusLabel)) {
        wEntry.statusCounts.set(statusLabel, new Set());
      }
      wEntry.statusCounts.get(statusLabel)!.add(rec.namaMpp);

      if (cls === 'onsite') {
        wEntry.onsiteMppSet.add(rec.namaMpp);
        if (hasPetugasBreakdown) {
          wEntry.onsiteExplicitSum += countVal;
        } else if (usesExplicitMppCount) {
          wEntry.onsiteExplicitSum += rec.jumlahMpp;
        }
      } else if (cls === 'tidak_ada') {
        wEntry.tidakAdaMppSet.add(rec.namaMpp);
        if (hasPetugasBreakdown) {
          wEntry.tidakAdaExplicitSum += countVal;
        } else if (usesExplicitMppCount) {
          wEntry.tidakAdaExplicitSum += rec.jumlahMpp;
        }
      }

      if (!statusMap.has(statusLabel)) {
        statusMap.set(statusLabel, { transaksi: 0, mppSet: new Set(), explicitCount: 0 });
      }
      const sEntry = statusMap.get(statusLabel)!;
      sEntry.transaksi += hasPetugasBreakdown ? tx : typeof countVal === 'number' ? countVal : tx;
      sEntry.explicitCount += hasPetugasBreakdown
        ? countVal
        : usesExplicitMppCount
        ? rec.jumlahMpp
        : 0;
      sEntry.mppSet.add(mppKey);
    }

    // Status PKS
    const hasPksBreakdown = Object.keys(rec.pksBreakdown).length > 0;
    if (hasPksBreakdown) {
      for (const [rawPksLabel, countVal] of Object.entries(rec.pksBreakdown)) {
        const pksLabel = normalizePksLabel(rawPksLabel);
        if (filters.statusPks !== 'all' && pksLabel !== filters.statusPks) continue;
        if (!pksMap.has(pksLabel)) {
          pksMap.set(pksLabel, { transaksi: 0, mppSet: new Set(), explicitCount: 0 });
        }
        const pkEntry = pksMap.get(pksLabel)!;
        pkEntry.transaksi += tx;
        pkEntry.explicitCount += countVal;
        pkEntry.mppSet.add(mppKey);
      }
    } else if (rec.statusPks) {
      const pksLabel = normalizePksLabel(rec.statusPks);
      if (filters.statusPks === 'all' || pksLabel === filters.statusPks) {
        if (!pksMap.has(pksLabel)) {
          pksMap.set(pksLabel, { transaksi: 0, mppSet: new Set(), explicitCount: 0 });
        }
        const pkEntry = pksMap.get(pksLabel)!;
        pkEntry.transaksi += tx;
        pkEntry.explicitCount += usesExplicitMppCount ? rec.jumlahMpp : 0;
        pkEntry.mppSet.add(mppKey);
      }
    }

    // Jenis Peserta
    if (mapping.pesertaBreakdownCols.length > 0 || Object.keys(rec.pesertaBreakdown).length > 0) {
      for (const [label, val] of Object.entries(rec.pesertaBreakdown)) {
        if (filters.jenisPeserta !== 'all' && label !== filters.jenisPeserta) continue;
        if (!pesertaMap.has(label)) {
          pesertaMap.set(label, { transaksi: 0, mppSet: new Set() });
        }
        const pEntry = pesertaMap.get(label)!;
        pEntry.transaksi += val;
        if (val > 0) pEntry.mppSet.add(mppKey);
        wEntry.pesertaCounts.set(label, (wEntry.pesertaCounts.get(label) ?? 0) + val);
      }
    } else {
      const pCount = tx > 0 ? tx : 1;
      if (!pesertaMap.has(rec.jenisPeserta)) {
        pesertaMap.set(rec.jenisPeserta, { transaksi: 0, mppSet: new Set() });
      }
      const pEntry = pesertaMap.get(rec.jenisPeserta)!;
      pEntry.transaksi += pCount;
      pEntry.mppSet.add(mppKey);
      wEntry.pesertaCounts.set(
        rec.jenisPeserta,
        (wEntry.pesertaCounts.get(rec.jenisPeserta) ?? 0) + pCount
      );
    }

    // Jenis Layanan
    if (mapping.layananBreakdownCols.length > 0 || Object.keys(rec.layananBreakdown).length > 0) {
      for (const [label, val] of Object.entries(rec.layananBreakdown)) {
        if (filters.jenisLayanan !== 'all' && label !== filters.jenisLayanan) continue;
        if (!layananMap.has(label)) {
          layananMap.set(label, { transaksi: 0, mppSet: new Set() });
        }
        const lEntry = layananMap.get(label)!;
        lEntry.transaksi += val;
        if (val > 0) lEntry.mppSet.add(mppKey);
      }
    } else {
      if (!layananMap.has(rec.jenisLayanan)) {
        layananMap.set(rec.jenisLayanan, { transaksi: 0, mppSet: new Set() });
      }
      const lEntry = layananMap.get(rec.jenisLayanan)!;
      lEntry.transaksi += tx > 0 ? tx : 1;
      lEntry.mppSet.add(mppKey);
    }
  }

  const totalMpp = usesExplicitMppCount ? globalExplicitMppSum : globalMppSet.size;

  const usesPetugasBreakdownCols = mapping.petugasBreakdownCols.length > 0;
  const usesExplicitPetugas = usesPetugasBreakdownCols || usesExplicitMppCount;

  const wilayahList: WilayahAggregation[] = Array.from(wilayahMap.values())
    .map((data) => {
      const jumlahMpp = usesExplicitMppCount ? data.explicitMppSum : data.mppSet.size;
      const onsiteCount = usesExplicitPetugas
        ? data.onsiteExplicitSum
        : data.onsiteMppSet.size;
      const tidakAdaCount = usesExplicitPetugas
        ? data.tidakAdaExplicitSum
        : data.tidakAdaMppSet.size;
      const statusPetugasCounts: Record<string, number> = {};
      data.statusCounts.forEach((set, label) => {
        statusPetugasCounts[label] = set.size;
      });
      const pesertaCounts: Record<string, number> = {
        'PBI/PBPU Pemda Kelas 3': data.pesertaCounts.get('PBI/PBPU Pemda Kelas 3') ?? 0,
        PBPU: data.pesertaCounts.get('PBPU') ?? 0,
        PPU: data.pesertaCounts.get('PPU') ?? 0,
      };
      data.pesertaCounts.forEach((val, label) => {
        if (!(label in pesertaCounts)) {
          pesertaCounts[label] = val;
        }
      });
      return {
        wilayahKerja: data.displayName,
        jumlahMpp,
        jumlahTransaksi: data.transaksi,
        shareTransaksi: totalTransaksi > 0 ? (data.transaksi / totalTransaksi) * 100 : 0,
        mppNames: Array.from(data.mppSet).sort((a, b) => a.localeCompare(b, 'id')),
        statusPetugasCounts,
        onsiteCount,
        tidakAdaCount,
        pesertaCounts,
      };
    })
    .sort((a, b) => b.jumlahTransaksi - a.jumlahTransaksi || b.jumlahMpp - a.jumlahMpp);

  const totalStatusMpp = Array.from(statusMap.values()).reduce(
    (acc, item) =>
      acc + (usesPetugasBreakdownCols || usesExplicitMppCount ? item.explicitCount : item.mppSet.size),
    0
  );

  const statusPetugasList: CategoryMetric[] = Array.from(statusMap.entries())
    .map(([label, item]) => {
      const mppCount =
        usesPetugasBreakdownCols || usesExplicitMppCount ? item.explicitCount : item.mppSet.size;
      return {
        label,
        count: item.transaksi,
        mppCount,
        share: totalStatusMpp > 0 ? (mppCount / totalStatusMpp) * 100 : 0,
      };
    })
    .sort((a, b) => (b.mppCount ?? 0) - (a.mppCount ?? 0) || b.count - a.count);

  const totalPesertaSum = Array.from(pesertaMap.values()).reduce(
    (acc, item) => acc + item.transaksi,
    0
  );
  const jenisPesertaList: CategoryMetric[] = Array.from(pesertaMap.entries())
    .map(([label, item]) => ({
      label,
      count: item.transaksi,
      mppCount: item.mppSet.size,
      share: totalPesertaSum > 0 ? (item.transaksi / totalPesertaSum) * 100 : 0,
    }))
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      const ia = (CANONICAL_PESERTA_LABELS as readonly string[]).indexOf(a.label);
      const ib = (CANONICAL_PESERTA_LABELS as readonly string[]).indexOf(b.label);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });

  const totalLayananSum = Array.from(layananMap.values()).reduce(
    (acc, item) => acc + item.transaksi,
    0
  );
  const jenisLayananList: CategoryMetric[] = Array.from(layananMap.entries())
    .map(([label, item]) => ({
      label,
      count: item.transaksi,
      mppCount: item.mppSet.size,
      share: totalLayananSum > 0 ? (item.transaksi / totalLayananSum) * 100 : 0,
    }))
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      const ia = (CANONICAL_LAYANAN_LABELS as readonly string[]).indexOf(a.label);
      const ib = (CANONICAL_LAYANAN_LABELS as readonly string[]).indexOf(b.label);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });

  const petugasOnsiteCount = statusPetugasList
    .filter((s) => classifyPetugasStatus(s.label) === 'onsite')
    .reduce((acc, s) => acc + (s.mppCount ?? 0), 0);

  const petugasTidakAdaCount = statusPetugasList
    .filter((s) => classifyPetugasStatus(s.label) === 'tidak_ada')
    .reduce((acc, s) => acc + (s.mppCount ?? 0), 0);

  const totalPetugasClassified = petugasOnsiteCount + petugasTidakAdaCount;
  const onsiteDenom = totalPetugasClassified > 0 ? totalPetugasClassified : totalMpp;

  const totalPksCount = Array.from(pksMap.values()).reduce(
    (acc, item) =>
      acc +
      (mapping.pksBreakdownCols.length > 0 || usesExplicitMppCount
        ? item.explicitCount
        : item.mppSet.size),
    0
  );

  const statusPksList: CategoryMetric[] =
    pksMap.size > 0
      ? CANONICAL_PKS_LABELS.map((lbl) => {
          const item = pksMap.get(lbl);
          const mppCount = item
            ? mapping.pksBreakdownCols.length > 0 || usesExplicitMppCount
              ? item.explicitCount
              : item.mppSet.size
            : 0;
          return {
            label: lbl,
            count: mppCount,
            mppCount,
            share: totalPksCount > 0 ? (mppCount / totalPksCount) * 100 : 0,
          };
        })
      : [];

  return {
    totalWilayahKerja: wilayahList.filter((w) => w.wilayahKerja !== 'Tidak Tercatat').length || wilayahList.length,
    totalMpp,
    totalTransaksi,
    avgTransaksiPerMpp: totalMpp > 0 ? Math.round(totalTransaksi / totalMpp) : 0,
    statusPetugasList,
    statusPksList,
    jenisPesertaList,
    jenisLayananList,
    wilayahList,
    petugasOnsiteCount,
    petugasTidakAdaCount,
    petugasOnsiteShare: onsiteDenom > 0 ? Math.min(100, (petugasOnsiteCount / onsiteDenom) * 100) : 0,
  };
}
