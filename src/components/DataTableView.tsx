import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Download, Search } from 'lucide-react';
import {
  CANONICAL_LAYANAN_LABELS,
  CANONICAL_PESERTA_LABELS,
  classifyPetugasStatus,
} from '../lib/mppParser';
import { MppRecord, WilayahAggregation } from '../types/mpp';

interface DataTableViewProps {
  records: MppRecord[];
  sheetTitle: string;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  isMonthlyMode?: boolean;
  wilayahSummaries?: WilayahAggregation[];
}

type SortField =
  | 'bulan'
  | 'wilayahKerja'
  | 'jumlahMppWilayah'
  | 'namaMpp'
  | 'onsiteVal'
  | 'tidakAdaVal'
  | 'statusDisplay'
  | 'jenisPeserta'
  | 'jenisLayanan'
  | 'jumlahTransaksi';

interface EnrichedRow {
  rec: MppRecord;
  jumlahMppWilayah: number;
  onsiteVal: number;
  tidakAdaVal: number;
  statusDisplay: string;
}

export const DataTableView: React.FC<DataTableViewProps> = ({
  records,
  sheetTitle,
  searchQuery,
  onSearchChange,
  isMonthlyMode = false,
  wilayahSummaries = [],
}) => {
  const [sortField, setSortField] = useState<SortField>('jumlahTransaksi');
  const [sortAsc, setSortAsc] = useState(false);

  const showMonthColumn = useMemo(() => {
    const distinctMonths = new Set(records.map((r) => r.bulan).filter(Boolean));
    return distinctMonths.size > 1;
  }, [records]);

  const wilayahLookup = useMemo(() => {
    const map = new Map<string, WilayahAggregation>();
    for (const w of wilayahSummaries) {
      map.set(w.wilayahKerja.trim().toLowerCase(), w);
    }
    return map;
  }, [wilayahSummaries]);

  const enrichedRows = useMemo<EnrichedRow[]>(() => {
    return records.map((rec) => {
      const wInfo = wilayahLookup.get(rec.wilayahKerja.trim().toLowerCase());
      const jumlahMppWilayah = wInfo ? wInfo.jumlahMpp : rec.jumlahMpp;

      let onsiteVal = 0;
      let tidakAdaVal = 0;
      const breakdownEntries = Object.entries(rec.petugasBreakdown);

      if (breakdownEntries.length > 0) {
        for (const [k, v] of breakdownEntries) {
          const cls = classifyPetugasStatus(k);
          if (cls === 'onsite') onsiteVal += v;
          else if (cls === 'tidak_ada') tidakAdaVal += v;
        }
      } else if (rec.statusPetugas && rec.statusPetugas !== 'Belum Tercatat') {
        const cls = classifyPetugasStatus(rec.statusPetugas);
        const unitCount = rec.jumlahMpp > 0 ? rec.jumlahMpp : 1;
        if (cls === 'onsite') onsiteVal = unitCount;
        else if (cls === 'tidak_ada') tidakAdaVal = unitCount;
      } else if (wInfo) {
        onsiteVal = wInfo.onsiteCount;
        tidakAdaVal = wInfo.tidakAdaCount;
      }

      let statusDisplay = rec.statusPetugas;
      if (onsiteVal > 0 && tidakAdaVal > 0) {
        statusDisplay = 'Onsite & Tidak Ada';
      } else if (onsiteVal > 0) {
        statusDisplay = 'Onsite';
      } else if (tidakAdaVal > 0) {
        statusDisplay = 'Tidak Ada';
      } else if (
        (!statusDisplay || statusDisplay === 'Belum Tercatat') &&
        wInfo &&
        (wInfo.onsiteCount > 0 || wInfo.tidakAdaCount > 0)
      ) {
        if (wInfo.onsiteCount > 0 && wInfo.tidakAdaCount > 0) {
          statusDisplay = 'Onsite & Tidak Ada';
        } else if (wInfo.onsiteCount > 0) {
          statusDisplay = 'Onsite';
        } else {
          statusDisplay = 'Tidak Ada';
        }
      }

      return {
        rec,
        jumlahMppWilayah,
        onsiteVal,
        tidakAdaVal,
        statusDisplay,
      };
    });
  }, [records, wilayahLookup]);

  const sortedRows = useMemo(() => {
    const copy = [...enrichedRows];
    copy.sort((a, b) => {
      if (
        sortField === 'jumlahTransaksi' ||
        sortField === 'jumlahMppWilayah' ||
        sortField === 'onsiteVal' ||
        sortField === 'tidakAdaVal'
      ) {
        const numA = sortField === 'jumlahTransaksi' ? a.rec.jumlahTransaksi : a[sortField];
        const numB = sortField === 'jumlahTransaksi' ? b.rec.jumlahTransaksi : b[sortField];
        return sortAsc ? numA - numB : numB - numA;
      }
      const valA =
        sortField === 'statusDisplay' ? a.statusDisplay : a.rec[sortField] ?? '';
      const valB =
        sortField === 'statusDisplay' ? b.statusDisplay : b.rec[sortField] ?? '';
      return sortAsc ? valA.localeCompare(valB, 'id') : valB.localeCompare(valA, 'id');
    });
    return copy;
  }, [enrichedRows, sortField, sortAsc]);

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortAsc(!sortAsc);
    } else {
      setSortField(field);
      const isNumeric =
        field === 'jumlahTransaksi' ||
        field === 'jumlahMppWilayah' ||
        field === 'onsiteVal' ||
        field === 'tidakAdaVal';
      setSortAsc(!isNumeric);
    }
  };

  const handleExportCsv = () => {
    const escapeCsv = (val: string | number) => {
      const str = String(val ?? '');
      if (str.includes(',') || str.includes('"') || str.includes('\n')) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };

    const headers = isMonthlyMode
      ? [
          ...(showMonthColumn ? ['Bulan'] : []),
          'Nama KC',
          ...CANONICAL_PESERTA_LABELS,
          ...CANONICAL_LAYANAN_LABELS,
          'Total Transaksi',
        ]
      : [
          'Wilayah Kerja',
          'Jumlah MPP (Wilayah)',
          'Nama MPP',
          'Onsite',
          'Tidak Ada',
          'Status Petugas',
          'Jenis Peserta',
          'Jenis Layanan',
          'Jumlah Transaksi',
        ];

    const lines = [
      headers.join(','),
      ...sortedRows.map(({ rec, jumlahMppWilayah, onsiteVal, tidakAdaVal, statusDisplay }) =>
        (isMonthlyMode
          ? [
              ...(showMonthColumn ? [rec.bulan ?? ''] : []),
              rec.wilayahKerja,
              ...CANONICAL_PESERTA_LABELS.map((lbl) => rec.pesertaBreakdown[lbl] ?? 0),
              ...CANONICAL_LAYANAN_LABELS.map((lbl) => rec.layananBreakdown[lbl] ?? 0),
              rec.jumlahTransaksi,
            ]
          : [
              rec.wilayahKerja,
              jumlahMppWilayah,
              rec.namaMpp,
              onsiteVal,
              tidakAdaVal,
              statusDisplay,
              rec.jenisPeserta,
              rec.jenisLayanan,
              rec.jumlahTransaksi,
            ]
        )
          .map(escapeCsv)
          .join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `kompas-mpp-${sheetTitle.toLowerCase().replace(/\s+/g, '-')}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const renderSortIcon = (field: SortField) => {
    if (sortField !== field) return null;
    return sortAsc ? (
      <ArrowUp className="w-3.5 h-3.5 inline ml-1 text-teal-300" />
    ) : (
      <ArrowDown className="w-3.5 h-3.5 inline ml-1 text-teal-300" />
    );
  };

  return (
    <section className="bg-white rounded-xl overflow-hidden surface-3d">
      <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4 bg-gradient-to-r from-slate-50/90 to-white">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Rincian Data Layanan MPP — {sheetTitle}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            Menampilkan {sortedRows.length.toLocaleString('id-ID')} baris data aktif
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder={isMonthlyMode ? 'Cari Nama KC, layanan...' : 'Cari MPP, wilayah, layanan...'}
              className="pl-9 pr-3 py-1.5 text-sm bg-white border border-slate-200/90 rounded-md focus:outline-none focus:border-teal-600 w-56 sm:w-64 input-3d"
            />
          </div>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={sortedRows.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-gradient-to-b from-[#16365C] to-[#0B1F3A] hover:from-[#1D4473] hover:to-[#102B4F] disabled:opacity-50 rounded-md cursor-pointer whitespace-nowrap shrink-0 btn-3d-navy"
          >
            <Download className="w-3.5 h-3.5 text-teal-300" />
            Ekspor CSV
          </button>
        </div>
      </div>

      {sortedRows.length === 0 ? (
        <div className="py-12 px-6 text-center text-sm text-slate-500">
          Tidak ada baris data yang cocok dengan kriteria pencarian atau filter saat ini.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-gradient-to-r from-[#0B1F3A] via-[#102E54] to-[#0F2744] shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] text-slate-100 text-xs font-medium">
                <th className="py-3 px-3.5 w-11 text-right font-mono text-slate-300">#</th>
                {isMonthlyMode && showMonthColumn && (
                  <th className="py-3 px-3.5">
                    <button
                      type="button"
                      onClick={() => handleSort('bulan')}
                      className="hover:text-teal-200 cursor-pointer whitespace-nowrap transition-colors"
                    >
                      Bulan {renderSortIcon('bulan')}
                    </button>
                  </th>
                )}
                <th className="py-3 px-3.5">
                  <button
                    type="button"
                    onClick={() => handleSort('wilayahKerja')}
                    className="hover:text-teal-200 cursor-pointer whitespace-nowrap transition-colors"
                  >
                    {isMonthlyMode ? 'Nama KC' : 'Wilayah Kerja'} {renderSortIcon('wilayahKerja')}
                  </button>
                </th>
                {!isMonthlyMode && (
                  <>
                    <th className="py-3 px-3.5 text-right">
                      <button
                        type="button"
                        onClick={() => handleSort('jumlahMppWilayah')}
                        className="hover:text-teal-200 cursor-pointer whitespace-nowrap transition-colors"
                      >
                        Jml MPP {renderSortIcon('jumlahMppWilayah')}
                      </button>
                    </th>
                    <th className="py-3 px-3.5">
                      <button
                        type="button"
                        onClick={() => handleSort('namaMpp')}
                        className="hover:text-teal-200 cursor-pointer whitespace-nowrap transition-colors"
                      >
                        Nama MPP {renderSortIcon('namaMpp')}
                      </button>
                    </th>
                    <th className="py-3 px-3.5 text-right">
                      <button
                        type="button"
                        onClick={() => handleSort('onsiteVal')}
                        className="text-emerald-300 hover:text-emerald-200 cursor-pointer whitespace-nowrap transition-colors"
                      >
                        Onsite {renderSortIcon('onsiteVal')}
                      </button>
                    </th>
                    <th className="py-3 px-3.5 text-right">
                      <button
                        type="button"
                        onClick={() => handleSort('tidakAdaVal')}
                        className="text-rose-300 hover:text-rose-200 cursor-pointer whitespace-nowrap transition-colors"
                      >
                        Tidak Ada {renderSortIcon('tidakAdaVal')}
                      </button>
                    </th>
                    <th className="py-3 px-3.5">
                      <button
                        type="button"
                        onClick={() => handleSort('statusDisplay')}
                        className="hover:text-teal-200 cursor-pointer whitespace-nowrap transition-colors"
                      >
                        Status Petugas {renderSortIcon('statusDisplay')}
                      </button>
                    </th>
                  </>
                )}
                <th className="py-3 px-3.5">
                  <button
                    type="button"
                    onClick={() => handleSort('jenisPeserta')}
                    className="hover:text-teal-200 cursor-pointer whitespace-nowrap transition-colors"
                  >
                    Jenis Peserta {renderSortIcon('jenisPeserta')}
                  </button>
                </th>
                <th className="py-3 px-3.5">
                  <button
                    type="button"
                    onClick={() => handleSort('jenisLayanan')}
                    className="hover:text-teal-200 cursor-pointer whitespace-nowrap transition-colors"
                  >
                    Jenis Layanan {renderSortIcon('jenisLayanan')}
                  </button>
                </th>
                <th className="py-3 px-3.5 text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('jumlahTransaksi')}
                    className="hover:text-teal-200 cursor-pointer whitespace-nowrap transition-colors"
                  >
                    Transaksi {renderSortIcon('jumlahTransaksi')}
                  </button>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {sortedRows.map(
                ({ rec, jumlahMppWilayah, onsiteVal, tidakAdaVal, statusDisplay }, index) => {
                  const pesertaEntries = Object.entries(rec.pesertaBreakdown).filter(
                    ([, v]) => v > 0
                  );
                  const pesertaSummary =
                    pesertaEntries.length > 0
                      ? pesertaEntries
                          .sort((a, b) => b[1] - a[1])
                          .slice(0, 3)
                          .map(([k, v]) => `${k}: ${v.toLocaleString('id-ID')}`)
                          .join(' · ')
                      : rec.jenisPeserta;

                  const layananEntries = Object.entries(rec.layananBreakdown).filter(
                    ([, v]) => v > 0
                  );
                  const layananSummary =
                    layananEntries.length > 0
                      ? layananEntries
                          .sort((a, b) => b[1] - a[1])
                          .slice(0, 3)
                          .map(([k, v]) => `${k}: ${v.toLocaleString('id-ID')}`)
                          .join(' · ')
                      : rec.jenisLayanan;

                  const statusLower = statusDisplay.toLowerCase();
                  const statusColor =
                    statusLower === 'tidak ada' ||
                    statusLower.includes('kosong') ||
                    statusLower.includes('nonaktif')
                      ? 'text-rose-700'
                      : statusLower.includes('&') ||
                        statusLower.includes('bergilir') ||
                        statusLower.includes('daring') ||
                        statusLower.includes('belum')
                      ? 'text-amber-700'
                      : 'text-emerald-700';

                  return (
                    <tr
                      key={rec.id}
                      className="even:bg-slate-50/50 hover:bg-sky-50/70 transition-colors"
                    >
                      <td className="py-2.5 px-3.5 text-right font-mono text-xs text-slate-400 tabular-nums">
                        {index + 1}
                      </td>
                      {isMonthlyMode && showMonthColumn && (
                        <td className="py-2.5 px-3.5 font-medium text-sky-800 whitespace-nowrap">
                          {rec.bulan ?? '—'}
                        </td>
                      )}
                      <td className="py-2.5 px-3.5 font-semibold text-slate-900 whitespace-nowrap">
                        {rec.wilayahKerja}
                      </td>
                      {!isMonthlyMode && (
                        <>
                          <td className="py-2.5 px-3.5 text-right font-mono font-semibold text-indigo-950 tabular-nums whitespace-nowrap">
                            {jumlahMppWilayah.toLocaleString('id-ID')}
                          </td>
                          <td className="py-2.5 px-3.5 text-slate-800">{rec.namaMpp}</td>
                          <td className="py-2.5 px-3.5 text-right font-mono font-semibold text-emerald-700 tabular-nums whitespace-nowrap">
                            {onsiteVal.toLocaleString('id-ID')}
                          </td>
                          <td className="py-2.5 px-3.5 text-right font-mono font-semibold text-rose-700 tabular-nums whitespace-nowrap">
                            {tidakAdaVal.toLocaleString('id-ID')}
                          </td>
                          <td className={`py-2.5 px-3.5 font-medium whitespace-nowrap ${statusColor}`}>
                            {statusDisplay}
                          </td>
                        </>
                      )}
                      <td
                        className="py-2.5 px-3.5 text-slate-600 text-xs max-w-xs truncate"
                        title={pesertaSummary}
                      >
                        {pesertaSummary}
                      </td>
                      <td
                        className="py-2.5 px-3.5 text-slate-600 text-xs max-w-xs truncate"
                        title={layananSummary}
                      >
                        {layananSummary}
                      </td>
                      <td className="py-2.5 px-3.5 text-right font-mono font-semibold text-teal-700 tabular-nums whitespace-nowrap">
                        {rec.jumlahTransaksi.toLocaleString('id-ID')}
                      </td>
                    </tr>
                  );
                }
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};
