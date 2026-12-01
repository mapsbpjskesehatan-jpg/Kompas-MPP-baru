import React, { useState } from 'react';
import { CategoryMetric, FilterState, WilayahAggregation } from '../types/mpp';

const formatNumber = (val: number) => val.toLocaleString('id-ID');

const PESERTA_COLOR_MAP: Record<string, { bar: string; text: string }> = {
  'PBI/PBPU Pemda Kelas 3': { bar: 'bg-blue-600', text: 'text-blue-700' },
  PBPU: { bar: 'bg-emerald-600', text: 'text-emerald-700' },
  PPU: { bar: 'bg-amber-500', text: 'text-amber-700' },
};

const STRATEGIC_COLOR_PALETTE: { bar: string; text: string }[] = [
  { bar: 'bg-teal-600', text: 'text-teal-700' },
  { bar: 'bg-blue-600', text: 'text-blue-700' },
  { bar: 'bg-indigo-600', text: 'text-indigo-700' },
  { bar: 'bg-emerald-600', text: 'text-emerald-700' },
  { bar: 'bg-amber-500', text: 'text-amber-700' },
  { bar: 'bg-sky-500', text: 'text-sky-700' },
  { bar: 'bg-violet-600', text: 'text-violet-700' },
  { bar: 'bg-cyan-600', text: 'text-cyan-700' },
  { bar: 'bg-rose-600', text: 'text-rose-700' },
  { bar: 'bg-orange-500', text: 'text-orange-700' },
];

function getCategoryColor(
  label: string,
  index: number,
  palette: 'peserta' | 'layanan' | 'default',
  fallbackBar: string
): { bar: string; text: string } {
  if (palette === 'peserta' && PESERTA_COLOR_MAP[label]) {
    return PESERTA_COLOR_MAP[label];
  }
  if (palette === 'peserta' || palette === 'layanan') {
    return STRATEGIC_COLOR_PALETTE[index % STRATEGIC_COLOR_PALETTE.length];
  }
  return { bar: fallbackBar, text: 'text-slate-900' };
}

interface WilayahSectionProps {
  wilayahList: WilayahAggregation[];
  selectedWilayah: string;
  onSelectWilayah: (wilayah: string) => void;
  isMonthlyMode?: boolean;
}

export const WilayahBreakdownPanel: React.FC<WilayahSectionProps> = ({
  wilayahList,
  selectedWilayah,
  onSelectWilayah,
  isMonthlyMode = false,
}) => {
  const [sortBy, setSortBy] = useState<'transaksi' | 'mpp'>('transaksi');

  const sorted = [...wilayahList].sort((a, b) =>
    sortBy === 'transaksi' || isMonthlyMode
      ? b.jumlahTransaksi - a.jumlahTransaksi || b.jumlahMpp - a.jumlahMpp
      : b.jumlahMpp - a.jumlahMpp || b.jumlahTransaksi - a.jumlahTransaksi
  );

  const maxTransaksi = Math.max(1, ...sorted.map((w) => w.jumlahTransaksi));
  const maxMpp = Math.max(1, ...sorted.map((w) => w.jumlahMpp));

  return (
    <section className="bg-white rounded-xl p-6 surface-3d">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-slate-100">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            {isMonthlyMode
              ? 'Rekapitulasi Nama KC & Volume Transaksi'
              : 'Wilayah Kerja, Jumlah MPP & Volume Transaksi'}
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            {isMonthlyMode
              ? 'Klik baris Nama KC untuk memfilter data Jenis Peserta dan Jenis Layanan'
              : 'Klik baris wilayah kerja untuk memfilter seluruh metrik dashboard secara langsung'}
          </p>
        </div>

        {!isMonthlyMode && (
          <div className="flex items-center gap-1 p-1 bg-slate-100/90 rounded-lg shrink-0 bar-3d-track">
            <button
              type="button"
              onClick={() => setSortBy('transaksi')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                sortBy === 'transaksi'
                  ? 'bg-gradient-to-b from-[#16365C] to-[#0B1F3A] text-white btn-3d-navy'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Urut Transaksi
            </button>
            <button
              type="button"
              onClick={() => setSortBy('mpp')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                sortBy === 'mpp'
                  ? 'bg-gradient-to-b from-[#16365C] to-[#0B1F3A] text-white btn-3d-navy'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Urut Jumlah MPP
            </button>
          </div>
        )}
      </div>

      {sorted.length === 0 ? (
        <div className="py-12 text-center text-sm text-slate-500">
          {isMonthlyMode
            ? 'Tidak ada data Nama KC yang sesuai dengan filter aktif.'
            : 'Tidak ada data wilayah kerja yang sesuai dengan filter aktif.'}
        </div>
      ) : (
        <div className="mt-4 divide-y divide-slate-100">
          {isMonthlyMode ? (
            <div className="grid grid-cols-12 gap-4 py-2 text-xs font-medium text-slate-500">
              <div className="col-span-5">Nama KC</div>
              <div className="col-span-7 text-right">Jumlah Transaksi &amp; Proporsi</div>
            </div>
          ) : (
            <div className="hidden md:grid md:grid-cols-[minmax(0,2.2fr)_minmax(0,1.15fr)_84px_96px_minmax(0,2.1fr)] gap-4 py-2 text-xs font-medium text-slate-500">
              <div>Wilayah Kerja</div>
              <div className="text-right">Jumlah MPP</div>
              <div className="text-right text-emerald-700">Onsite</div>
              <div className="text-right text-rose-700">Tidak Ada</div>
              <div className="text-right">Jumlah Transaksi &amp; Proporsi</div>
            </div>
          )}

          {sorted.map((item, idx) => {
            const isSelected = selectedWilayah === item.wilayahKerja;
            const txWidth = Math.max(2, (item.jumlahTransaksi / maxTransaksi) * 100);
            const mppWidth = Math.max(4, (item.jumlahMpp / maxMpp) * 100);
            const rankLabel = String(idx + 1).padStart(2, '0');
            const isTopThree = idx < 3;

            return (
              <button
                key={item.wilayahKerja}
                type="button"
                onClick={() =>
                  onSelectWilayah(isSelected ? 'all' : item.wilayahKerja)
                }
                className={`w-full text-left py-3.5 px-2.5 -mx-2.5 rounded-lg transition-colors cursor-pointer ${
                  isMonthlyMode
                    ? 'grid grid-cols-12 gap-4 items-center'
                    : 'flex flex-col gap-3 md:grid md:grid-cols-[minmax(0,2.2fr)_minmax(0,1.15fr)_84px_96px_minmax(0,2.1fr)] md:gap-4 md:items-center'
                } ${
                  isSelected
                    ? 'bg-sky-50/90 ring-1 ring-sky-200'
                    : 'hover:bg-slate-50/90'
                }`}
              >
                <div className={isMonthlyMode ? 'col-span-5 min-w-0' : 'min-w-0'}>
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`font-mono text-xs font-semibold tabular-nums shrink-0 ${
                        isSelected
                          ? 'text-sky-700'
                          : isTopThree
                          ? 'text-amber-600'
                          : 'text-slate-400'
                      }`}
                    >
                      {rankLabel}
                    </span>
                    <span
                      className={`text-sm font-medium truncate ${
                        isSelected ? 'text-sky-900' : 'text-slate-900'
                      }`}
                      title={item.wilayahKerja}
                    >
                      {item.wilayahKerja}
                    </span>
                  </div>
                </div>

                {!isMonthlyMode && (
                  <>
                    <div className="flex items-center justify-between md:block md:text-right">
                      <span className="text-xs text-slate-500 md:hidden">Jumlah MPP</span>
                      <div className="w-28 md:w-full text-right">
                        <div className="font-mono text-sm font-semibold text-indigo-950 tabular-nums">
                          {formatNumber(item.jumlahMpp)}
                        </div>
                        <div className="mt-1.5 h-2 w-full bg-indigo-100/80 rounded-full bar-3d-track overflow-hidden flex justify-end">
                          <div
                            className="h-full bg-gradient-to-r from-indigo-500 to-indigo-600 rounded-full bar-3d-fill transition-all duration-300"
                            style={{ width: `${mppWidth}%` }}
                          />
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between md:block md:text-right">
                      <span className="text-xs text-slate-500 md:hidden">Onsite</span>
                      <span className="font-mono text-sm font-semibold text-emerald-700 tabular-nums">
                        {formatNumber(item.onsiteCount)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between md:block md:text-right">
                      <span className="text-xs text-slate-500 md:hidden">Tidak Ada</span>
                      <span className="font-mono text-sm font-semibold text-rose-700 tabular-nums">
                        {formatNumber(item.tidakAdaCount)}
                      </span>
                    </div>
                  </>
                )}

                <div className={isMonthlyMode ? 'col-span-7' : ''}>
                  <div className="flex items-baseline justify-end gap-2">
                    <span className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                      {formatNumber(item.jumlahTransaksi)}
                    </span>
                    <span className="font-mono text-xs text-teal-700 font-medium tabular-nums">
                      ({item.shareTransaksi.toFixed(1)}%)
                    </span>
                  </div>
                  <div className="mt-1.5 h-2.5 w-full bg-slate-100 rounded-full bar-3d-track overflow-hidden">
                    <div
                      className={`h-full rounded-full bar-3d-fill transition-all duration-300 ${
                        isSelected
                          ? 'bg-gradient-to-r from-sky-600 to-teal-600'
                          : isTopThree
                          ? 'bg-gradient-to-r from-blue-600 via-teal-500 to-emerald-500'
                          : 'bg-gradient-to-r from-sky-500 to-teal-500'
                      }`}
                      style={{ width: `${txWidth}%` }}
                    />
                  </div>
                </div>
              </button>
            );
          })}

          {!isMonthlyMode && sorted.length > 1 && (
            <div className="hidden md:grid md:grid-cols-[minmax(0,2.2fr)_minmax(0,1.15fr)_84px_96px_minmax(0,2.1fr)] gap-4 items-center pt-3.5 mt-1 text-xs font-semibold text-slate-700">
              <div>Total ({sorted.length} Wilayah)</div>
              <div className="text-right font-mono text-indigo-950 tabular-nums">
                {formatNumber(sorted.reduce((acc, w) => acc + w.jumlahMpp, 0))}
              </div>
              <div className="text-right font-mono text-emerald-700 tabular-nums">
                {formatNumber(sorted.reduce((acc, w) => acc + w.onsiteCount, 0))}
              </div>
              <div className="text-right font-mono text-rose-700 tabular-nums">
                {formatNumber(sorted.reduce((acc, w) => acc + w.tidakAdaCount, 0))}
              </div>
              <div className="text-right font-mono text-slate-900 tabular-nums">
                {formatNumber(sorted.reduce((acc, w) => acc + w.jumlahTransaksi, 0))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};

interface StatusPetugasPanelProps {
  items: CategoryMetric[];
  selectedStatus: string;
  onSelectStatus: (status: string) => void;
  subtitleOverride?: string;
}

function getStatusTone(label: string): { bar: string; text: string; indicator: string } {
  const lower = label.toLowerCase().trim();
  if (
    lower.includes('tidak ada') ||
    lower.includes('tanpa petugas') ||
    lower.includes('kosong') ||
    lower.includes('nonaktif') ||
    lower.includes('non-aktif') ||
    lower.includes('tutup') ||
    lower === 'tidak'
  ) {
    return {
      bar: 'bg-rose-600',
      text: 'text-rose-700',
      indicator: 'Tidak Ada Petugas',
    };
  }
  if (
    lower.includes('bergilir') ||
    lower.includes('daring') ||
    lower.includes('online') ||
    lower.includes('hybrid') ||
    lower.includes('terbatas') ||
    lower.includes('belum')
  ) {
    return {
      bar: 'bg-amber-500',
      text: 'text-amber-700',
      indicator: 'Parsial / Terjadwal',
    };
  }
  if (lower.includes('onsite') || lower.includes('on site') || lower.includes('on-site')) {
    return {
      bar: 'bg-emerald-600',
      text: 'text-emerald-700',
      indicator: 'Petugas Onsite',
    };
  }
  return {
    bar: 'bg-teal-600',
    text: 'text-teal-700',
    indicator: 'Tersedia / Onsite',
  };
}

export const StatusPetugasPanel: React.FC<StatusPetugasPanelProps> = ({
  items,
  selectedStatus,
  onSelectStatus,
  subtitleOverride,
}) => {
  return (
    <section className="bg-white border border-slate-200/90 rounded-xl p-6 shadow-xs flex flex-col justify-between">
      <div>
        <div className="pb-4 border-b border-slate-100">
          <h2 className="text-base font-semibold text-slate-900">Status Petugas di MPP</h2>
          <p className="text-xs text-slate-500 mt-1">
            {subtitleOverride ??
              'Distribusi petugas Onsite dan Tidak Ada pada setiap titik layanan MPP'}
          </p>
        </div>

        {items.length > 0 && (
          <div className="mt-5">
            <div className="h-3.5 w-full rounded-sm overflow-hidden flex bg-slate-100 gap-px">
              {items.map((item) => {
                const tone = getStatusTone(item.label);
                return (
                  <button
                    key={item.label}
                    type="button"
                    title={`${item.label}: ${item.mppCount ?? 0} MPP (${item.share.toFixed(1)}%)`}
                    onClick={() =>
                      onSelectStatus(selectedStatus === item.label ? 'all' : item.label)
                    }
                    className={`${tone.bar} h-full transition-opacity hover:opacity-85 cursor-pointer`}
                    style={{ width: `${Math.max(2, item.share)}%` }}
                  />
                );
              })}
            </div>
          </div>
        )}

        {items.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">
            Data status petugas tidak ditemukan pada filter aktif.
          </div>
        ) : (
          <div className="mt-5 divide-y divide-slate-100">
            {items.map((item) => {
              const isSelected = selectedStatus === item.label;
              const tone = getStatusTone(item.label);
              return (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => onSelectStatus(isSelected ? 'all' : item.label)}
                  className={`w-full text-left py-3 px-2.5 -mx-2.5 rounded-lg flex items-center justify-between gap-4 transition-colors cursor-pointer ${
                    isSelected ? 'bg-sky-50/90 ring-1 ring-sky-200' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className={`inline-block w-2.5 h-2.5 rounded-xs shrink-0 ${tone.bar}`} />
                      <span className="text-sm font-medium text-slate-900 truncate">
                        {item.label}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5 pl-4.5">
                      {tone.indicator} · {formatNumber(item.count)} transaksi
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className={`font-mono text-sm font-semibold tabular-nums ${tone.text}`}>
                      {formatNumber(item.mppCount ?? 0)} MPP
                    </div>
                    <div className="font-mono text-xs text-slate-500 tabular-nums">
                      {item.share.toFixed(1)}%
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
};

interface CategoryBarPanelProps {
  title: string;
  subtitle: string;
  items: CategoryMetric[];
  selectedValue: string;
  onSelect: (value: string) => void;
  barColorClass?: string;
  palette?: 'peserta' | 'layanan' | 'default';
}

export const CategoryBreakdownPanel: React.FC<CategoryBarPanelProps> = ({
  title,
  subtitle,
  items,
  selectedValue,
  onSelect,
  barColorClass = 'bg-slate-800',
  palette = 'default',
}) => {
  const maxVal = Math.max(1, ...items.map((i) => i.count));
  const totalCount = items.reduce((acc, i) => acc + i.count, 0);

  return (
    <section className="bg-white rounded-xl p-6 surface-3d">
      <div className="pb-4 border-b border-slate-100 flex items-baseline justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">{title}</h2>
          <p className="text-xs text-slate-500 mt-1">{subtitle}</p>
        </div>
        <span className="font-mono text-xs font-medium text-slate-500 tabular-nums shrink-0">
          {items.length} kategori
        </span>
      </div>

      {items.length > 0 && totalCount > 0 && palette !== 'default' && (
        <div className="mt-4">
          <div className="h-3.5 w-full rounded-md bar-3d-track overflow-hidden flex bg-slate-100 gap-px">
            {items
              .filter((item) => item.count > 0)
              .map((item, idx) => {
                const color = getCategoryColor(item.label, idx, palette, barColorClass);
                return (
                  <button
                    key={`mix-${item.label}`}
                    type="button"
                    title={`${item.label}: ${formatNumber(item.count)} (${item.share.toFixed(1)}%)`}
                    onClick={() => onSelect(selectedValue === item.label ? 'all' : item.label)}
                    className={`${color.bar} h-full bar-3d-fill transition-opacity hover:opacity-85 cursor-pointer`}
                    style={{ width: `${Math.max(1.5, item.share)}%` }}
                  />
                );
              })}
          </div>
        </div>
      )}

      {items.length === 0 ? (
        <div className="py-10 text-center text-sm text-slate-500">
          Belum ada rincian data untuk kategori ini.
        </div>
      ) : (
        <div className="mt-4 space-y-2.5">
          {items.map((item, idx) => {
            const isSelected = selectedValue === item.label;
            const widthPct = item.count > 0 ? Math.max(2, (item.count / maxVal) * 100) : 0;
            const color = getCategoryColor(item.label, idx, palette, barColorClass);

            return (
              <button
                key={item.label}
                type="button"
                onClick={() => onSelect(isSelected ? 'all' : item.label)}
                className={`w-full text-left p-2.5 -mx-2.5 rounded-lg transition-colors cursor-pointer ${
                  isSelected ? 'bg-sky-50/90 ring-1 ring-sky-200' : 'hover:bg-slate-50/90'
                }`}
              >
                <div className="flex items-baseline justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0">
                    {palette !== 'default' && (
                      <span className={`inline-block w-2.5 h-2.5 rounded-xs shrink-0 ${color.bar}`} />
                    )}
                    <span
                      className={`text-sm font-medium truncate ${
                        isSelected ? 'text-sky-900' : 'text-slate-900'
                      }`}
                      title={item.label}
                    >
                      {item.label}
                    </span>
                  </div>
                  <div className="flex items-baseline gap-2 shrink-0">
                    <span className={`font-mono text-sm font-semibold tabular-nums ${color.text}`}>
                      {formatNumber(item.count)}
                    </span>
                    <span className="font-mono text-xs text-slate-500 tabular-nums w-12 text-right">
                      {item.share.toFixed(1)}%
                    </span>
                  </div>
                </div>
                <div className="mt-1.5 h-2.5 w-full bg-slate-100 rounded-full bar-3d-track overflow-hidden">
                  <div
                    className={`h-full rounded-full bar-3d-fill transition-all duration-300 ${color.bar}`}
                    style={{ width: `${widthPct}%` }}
                  />
                </div>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
};

interface TopWilayahHighlightsProps {
  wilayahList: WilayahAggregation[];
  selectedWilayah: string;
  onSelectWilayah: (wilayah: string) => void;
}

export const TopWilayahHighlightsPanel: React.FC<TopWilayahHighlightsProps> = ({
  wilayahList,
  selectedWilayah,
  onSelectWilayah,
}) => {
  const topByMpp = [...wilayahList]
    .sort(
      (a, b) =>
        b.jumlahMpp - a.jumlahMpp || b.jumlahTransaksi - a.jumlahTransaksi
    )
    .slice(0, 5);

  const topByTransaksi = [...wilayahList]
    .sort(
      (a, b) =>
        b.jumlahTransaksi - a.jumlahTransaksi || b.jumlahMpp - a.jumlahMpp
    )
    .slice(0, 5);

  const maxMpp = Math.max(1, ...topByMpp.map((w) => w.jumlahMpp));
  const totalMppAll = wilayahList.reduce((acc, w) => acc + w.jumlahMpp, 0);
  const maxTransaksi = Math.max(1, ...topByTransaksi.map((w) => w.jumlahTransaksi));

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
      {/* Top 5 Wilayah Kerja - Jumlah MPP Terbanyak */}
      <section className="bg-white rounded-xl p-6 surface-3d">
        <div className="pb-4 border-b border-slate-100 flex items-baseline justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Top 5 Wilayah Kerja — Jumlah MPP Terbanyak
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Wilayah kerja dengan sebaran unit Mall Pelayanan Publik tertinggi
            </p>
          </div>
          <span className="font-mono text-xs font-semibold text-indigo-700 tabular-nums shrink-0">
            Top 5
          </span>
        </div>

        {topByMpp.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">
            Belum ada data wilayah kerja pada filter aktif.
          </div>
        ) : (
          <div className="mt-4 space-y-2.5">
            {topByMpp.map((item, idx) => {
              const isSelected = selectedWilayah === item.wilayahKerja;
              const widthPct = item.jumlahMpp > 0 ? Math.max(4, (item.jumlahMpp / maxMpp) * 100) : 0;
              const mppShare = totalMppAll > 0 ? (item.jumlahMpp / totalMppAll) * 100 : 0;
              const rankLabel = String(idx + 1).padStart(2, '0');

              return (
                <button
                  key={`top-mpp-${item.wilayahKerja}`}
                  type="button"
                  onClick={() =>
                    onSelectWilayah(isSelected ? 'all' : item.wilayahKerja)
                  }
                  className={`w-full text-left p-2.5 -mx-2.5 rounded-lg transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-sky-50/90 ring-1 ring-sky-200'
                      : 'hover:bg-slate-50/90'
                  }`}
                >
                  <div className="flex items-baseline justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`font-mono text-xs font-semibold tabular-nums shrink-0 ${
                          isSelected
                            ? 'text-sky-700'
                            : idx < 3
                            ? 'text-amber-600'
                            : 'text-slate-400'
                        }`}
                      >
                        {rankLabel}
                      </span>
                      <span
                        className={`text-sm font-medium truncate ${
                          isSelected ? 'text-sky-900' : 'text-slate-900'
                        }`}
                        title={item.wilayahKerja}
                      >
                        {item.wilayahKerja}
                      </span>
                    </div>
                    <div className="flex items-baseline gap-2 shrink-0">
                      <span className="font-mono text-sm font-semibold text-indigo-900 tabular-nums">
                        {formatNumber(item.jumlahMpp)} MPP
                      </span>
                      <span className="font-mono text-xs text-slate-500 tabular-nums w-12 text-right">
                        {mppShare.toFixed(1)}%
                      </span>
                    </div>
                  </div>
                  <div className="mt-1.5 h-2.5 w-full bg-indigo-50/90 rounded-full bar-3d-track overflow-hidden">
                    <div
                      className="h-full rounded-full bar-3d-fill transition-all duration-300 bg-gradient-to-r from-indigo-600 to-sky-500"
                      style={{ width: `${widthPct}%` }}
                    />
                  </div>
                  <div className="mt-1 flex items-center justify-between text-xs text-slate-500 pl-6 tabular-nums">
                    <span>
                      Onsite {formatNumber(item.onsiteCount)} · Tidak Ada{' '}
                      {formatNumber(item.tidakAdaCount)}
                    </span>
                    <span className="font-mono">
                      {formatNumber(item.jumlahTransaksi)} transaksi
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Top 5 Wilayah Kerja - Jumlah Transaksi Terbanyak */}
      <section className="bg-white rounded-xl p-6 surface-3d">
        <div className="pb-4 border-b border-slate-100 flex items-baseline justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Top 5 Wilayah Kerja — Jumlah Transaksi Terbanyak
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Wilayah kerja dengan volume pelayanan peserta tertinggi
            </p>
          </div>
          <span className="font-mono text-xs font-semibold text-teal-700 tabular-nums shrink-0">
            Top 5
          </span>
        </div>

        {topByTransaksi.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">
            Belum ada data wilayah kerja pada filter aktif.
          </div>
        ) : (
          <div className="mt-4 space-y-2.5">
            {topByTransaksi.map((item, idx) => {
              const isSelected = selectedWilayah === item.wilayahKerja;
              const widthPct =
                item.jumlahTransaksi > 0
                  ? Math.max(4, (item.jumlahTransaksi / maxTransaksi) * 100)
                  : 0;
              const rankLabel = String(idx + 1).padStart(2, '0');

              return (
                <button
                  key={`top-tx-${item.wilayahKerja}`}
                  type="button"
                  onClick={() =>
                    onSelectWilayah(isSelected ? 'all' : item.wilayahKerja)
                  }
                  className={`w-full text-left p-2.5 -mx-2.5 rounded-lg transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-sky-50/90 ring-1 ring-sky-200'
                      : 'hover:bg-slate-50/90'
                  }`}
                >
                  <div className="flex items-baseline justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`font-mono text-xs font-semibold tabular-nums shrink-0 ${
                          isSelected
                            ? 'text-sky-700'
                            : idx < 3
                            ? 'text-amber-600'
                            : 'text-slate-400'
                        }`}
                      >
                        {rankLabel}
                      </span>
                      <span
                        className={`text-sm font-medium truncate ${
                          isSelected ? 'text-sky-900' : 'text-slate-900'
                        }`}
                        title={item.wilayahKerja}
                      >
                        {item.wilayahKerja}
                      </span>
                    </div>
                    <div className="flex items-baseline gap-2 shrink-0">
                      <span className="font-mono text-sm font-semibold text-teal-700 tabular-nums">
                        {formatNumber(item.jumlahTransaksi)}
                      </span>
                      <span className="font-mono text-xs text-slate-500 tabular-nums w-12 text-right">
                        {item.shareTransaksi.toFixed(1)}%
                      </span>
                    </div>
                  </div>
                  <div className="mt-1.5 h-2.5 w-full bg-slate-100 rounded-full bar-3d-track overflow-hidden">
                    <div
                      className="h-full rounded-full bar-3d-fill transition-all duration-300 bg-gradient-to-r from-blue-600 via-teal-500 to-emerald-500"
                      style={{ width: `${widthPct}%` }}
                    />
                  </div>
                  <div className="mt-1 flex items-center justify-between text-xs text-slate-500 pl-6 tabular-nums">
                    <span>{formatNumber(item.jumlahMpp)} MPP terdata</span>
                    <span className="font-mono">
                      Onsite {formatNumber(item.onsiteCount)} · Tidak Ada{' '}
                      {formatNumber(item.tidakAdaCount)}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};

interface StatusPksPanelProps {
  items: CategoryMetric[];
  selectedStatus: string;
  onSelectStatus: (status: string) => void;
  canFilter?: boolean;
  subtitle?: string;
}

const PKS_STYLE_MAP: Record<
  string,
  { bar: string; text: string; bgTint: string; track: string; desc: string }
> = {
  'Ada PKS': {
    bar: 'bg-emerald-600',
    text: 'text-emerald-700',
    bgTint: 'bg-emerald-50/50 border-emerald-200/70',
    track: 'bg-emerald-100/80',
    desc: 'Perjanjian Kerja Sama aktif / tersedia',
  },
  'Tidak Ada PKS': {
    bar: 'bg-rose-600',
    text: 'text-rose-700',
    bgTint: 'bg-rose-50/50 border-rose-200/70',
    track: 'bg-rose-100/80',
    desc: 'Belum memiliki dokumen PKS',
  },
  'Progress PKS': {
    bar: 'bg-amber-500',
    text: 'text-amber-700',
    bgTint: 'bg-amber-50/50 border-amber-200/70',
    track: 'bg-amber-100/80',
    desc: 'Sedang dalam proses penyusunan / perpanjangan',
  },
};

export const StatusPksPanel: React.FC<StatusPksPanelProps> = ({
  items,
  selectedStatus,
  onSelectStatus,
  canFilter = true,
  subtitle = 'Rekapitulasi status Perjanjian Kerja Sama (Ada PKS, Tidak Ada PKS, Progress PKS)',
}) => {
  const totalCount = items.reduce((acc, item) => acc + item.count, 0);

  return (
    <section className="bg-white rounded-xl p-5 surface-3d">
      <div className="pb-4 border-b border-slate-100 flex flex-wrap items-baseline justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Status PKS
          </h2>
          <p className="text-xs text-slate-500 mt-1">{subtitle}</p>
        </div>
        <div className="font-mono text-xs font-semibold text-slate-600 tabular-nums shrink-0">
          Total: <span className="text-slate-900">{formatNumber(totalCount)}</span>
        </div>
      </div>

      {totalCount > 0 && (
        <div className="mt-4">
          <div className="h-4 w-full rounded-md bar-3d-track overflow-hidden flex bg-slate-100 gap-px">
            {items
              .filter((item) => item.count > 0)
              .map((item) => {
                const style = PKS_STYLE_MAP[item.label] ?? {
                  bar: 'bg-teal-600',
                  text: 'text-teal-700',
                  bgTint: 'bg-slate-50 border-slate-200',
                  track: 'bg-slate-100',
                  desc: '',
                };
                return (
                  <button
                    key={`pks-mix-${item.label}`}
                    type="button"
                    disabled={!canFilter}
                    title={`${item.label}: ${formatNumber(item.count)} (${item.share.toFixed(1)}%)`}
                    onClick={() =>
                      canFilter &&
                      onSelectStatus(selectedStatus === item.label ? 'all' : item.label)
                    }
                    className={`${style.bar} h-full bar-3d-fill transition-opacity ${
                      canFilter ? 'hover:opacity-85 cursor-pointer' : 'cursor-default'
                    }`}
                    style={{ width: `${Math.max(2, item.share)}%` }}
                  />
                );
              })}
          </div>
        </div>
      )}

      <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-4">
        {items.map((item) => {
          const isSelected = selectedStatus === item.label;
          const style = PKS_STYLE_MAP[item.label] ?? {
            bar: 'bg-teal-600',
            text: 'text-teal-700',
            bgTint: 'bg-slate-50 border-slate-200',
            track: 'bg-slate-100',
            desc: '',
          };
          const barWidth = totalCount > 0 && item.count > 0 ? Math.max(3, item.share) : 0;

          return (
            <button
              key={item.label}
              type="button"
              disabled={!canFilter}
              onClick={() =>
                canFilter &&
                onSelectStatus(isSelected ? 'all' : item.label)
              }
              className={`text-left rounded-lg border p-4 transition-colors ${
                canFilter ? 'cursor-pointer' : 'cursor-default'
              } ${
                isSelected
                  ? 'bg-sky-50/90 border-sky-300 ring-1 ring-sky-200'
                  : `${style.bgTint} hover:border-slate-300`
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className={`inline-block w-2.5 h-2.5 rounded-xs shrink-0 ${style.bar}`} />
                  <span className="text-sm font-semibold text-slate-900 truncate">
                    {item.label}
                  </span>
                </div>
                <span className="font-mono text-xs font-medium text-slate-500 tabular-nums shrink-0">
                  {item.share.toFixed(1)}%
                </span>
              </div>

              <div className={`mt-2.5 font-mono text-2xl font-bold tabular-nums ${style.text}`}>
                {formatNumber(item.count)}
              </div>

              <div className={`mt-2.5 h-2 w-full rounded-full bar-3d-track overflow-hidden ${style.track}`}>
                <div
                  className={`h-full rounded-full bar-3d-fill transition-all duration-300 ${style.bar}`}
                  style={{ width: `${barWidth}%` }}
                />
              </div>

              {style.desc && (
                <div className="mt-2 text-xs text-slate-500 truncate" title={style.desc}>
                  {style.desc}
                </div>
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
};

interface ActiveFilterStripProps {
  filters: FilterState;
  onClearKey: (key: keyof FilterState) => void;
  onResetAll: () => void;
  isMonthlyMode?: boolean;
}

export const ActiveFilterStrip: React.FC<ActiveFilterStripProps> = ({
  filters,
  onClearKey,
  onResetAll,
  isMonthlyMode = false,
}) => {
  const entries: { key: keyof FilterState; label: string; value: string }[] = [];
  if (filters.wilayahKerja !== 'all') {
    entries.push({
      key: 'wilayahKerja',
      label: isMonthlyMode ? 'Nama KC' : 'Wilayah',
      value: filters.wilayahKerja,
    });
  }
  if (!isMonthlyMode && filters.statusPetugas !== 'all') {
    entries.push({ key: 'statusPetugas', label: 'Status Petugas', value: filters.statusPetugas });
  }
  if (!isMonthlyMode && filters.statusPks !== 'all') {
    entries.push({ key: 'statusPks', label: 'Status PKS', value: filters.statusPks });
  }
  if (filters.jenisPeserta !== 'all') {
    entries.push({ key: 'jenisPeserta', label: 'Jenis Peserta', value: filters.jenisPeserta });
  }
  if (filters.jenisLayanan !== 'all') {
    entries.push({ key: 'jenisLayanan', label: 'Jenis Layanan', value: filters.jenisLayanan });
  }
  if (filters.searchQuery.trim() !== '') {
    entries.push({ key: 'searchQuery', label: 'Pencarian', value: filters.searchQuery });
  }

  if (entries.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-3 text-xs text-slate-700 px-4 py-2.5 bg-sky-50/70 border border-sky-200/80 rounded-lg">
      <span className="font-semibold text-sky-900">Filter aktif:</span>
      {entries.map((item, idx) => (
        <React.Fragment key={item.key}>
          {idx > 0 && <span aria-hidden="true" className="text-sky-300">·</span>}
          <button
            type="button"
            onClick={() => onClearKey(item.key)}
            className="inline-flex items-center gap-1.5 text-slate-800 hover:text-rose-700 transition-colors cursor-pointer"
          >
            <span className="text-slate-500">{item.label}:</span>
            <span className="font-semibold text-sky-900">{item.value}</span>
            <span className="text-slate-400">×</span>
          </button>
        </React.Fragment>
      ))}
      <button
        type="button"
        onClick={onResetAll}
        className="ml-auto text-teal-700 hover:text-teal-900 font-semibold cursor-pointer whitespace-nowrap"
      >
        Reset semua
      </button>
    </div>
  );
};
