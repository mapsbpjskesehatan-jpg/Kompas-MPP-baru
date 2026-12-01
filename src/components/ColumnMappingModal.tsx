import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { ColumnMapping, SpreadsheetFileMeta } from '../types/mpp';
import { extractSpreadsheetIdFromInput } from '../lib/googleSheetsService';

interface ColumnMappingModalProps {
  isOpen: boolean;
  onClose: () => void;
  headers: string[];
  currentMapping: ColumnMapping;
  onSaveMapping: (override: Partial<ColumnMapping>) => void;
  onResetMapping: () => void;
  availableFiles: SpreadsheetFileMeta[];
  activeFileId: string;
  onSelectSpreadsheetId: (id: string) => void;
  rawRows?: string[][];
  onConnectGoogle?: () => void;
  googleEmail?: string | null;
}

export const ColumnMappingModal: React.FC<ColumnMappingModalProps> = ({
  isOpen,
  onClose,
  headers,
  currentMapping,
  onSaveMapping,
  onResetMapping,
  availableFiles,
  activeFileId,
  onSelectSpreadsheetId,
  rawRows = [],
  onConnectGoogle,
  googleEmail,
}) => {
  const [headerRowIndex, setHeaderRowIndex] = useState<string>('0');
  const [wilayahCol, setWilayahCol] = useState<string>('');
  const [mppNameCol, setMppNameCol] = useState<string>('');
  const [mppCountCol, setMppCountCol] = useState<string>('');
  const [transaksiCol, setTransaksiCol] = useState<string>('');
  const [statusPetugasCol, setStatusPetugasCol] = useState<string>('');
  const [jenisPesertaCol, setJenisPesertaCol] = useState<string>('');
  const [jenisLayananCol, setJenisLayananCol] = useState<string>('');
  const [customLink, setCustomLink] = useState('');
  const [linkError, setLinkError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setHeaderRowIndex(String(currentMapping.headerRowIndex ?? 0));
      setWilayahCol(currentMapping.wilayahCol !== null ? String(currentMapping.wilayahCol) : '');
      setMppNameCol(currentMapping.mppNameCol !== null ? String(currentMapping.mppNameCol) : '');
      setMppCountCol(currentMapping.mppCountCol !== null ? String(currentMapping.mppCountCol) : '');
      setTransaksiCol(currentMapping.transaksiCol !== null ? String(currentMapping.transaksiCol) : '');
      setStatusPetugasCol(
        currentMapping.statusPetugasCol !== null ? String(currentMapping.statusPetugasCol) : ''
      );
      setJenisPesertaCol(
        currentMapping.jenisPesertaCol !== null ? String(currentMapping.jenisPesertaCol) : ''
      );
      setJenisLayananCol(
        currentMapping.jenisLayananCol !== null ? String(currentMapping.jenisLayananCol) : ''
      );
      setLinkError(null);
    }
  }, [isOpen, currentMapping]);

  if (!isOpen) return null;

  const parseColVal = (v: string): number | null => (v === '' ? null : parseInt(v, 10));

  const handleApplyMapping = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveMapping({
      headerRowIndex: parseInt(headerRowIndex, 10) || 0,
      wilayahCol: parseColVal(wilayahCol),
      mppNameCol: parseColVal(mppNameCol),
      mppCountCol: parseColVal(mppCountCol),
      transaksiCol: parseColVal(transaksiCol),
      statusPetugasCol: parseColVal(statusPetugasCol),
      jenisPesertaCol: parseColVal(jenisPesertaCol),
      jenisLayananCol: parseColVal(jenisLayananCol),
    });
    onClose();
  };

  const handleApplyLink = () => {
    const id = extractSpreadsheetIdFromInput(customLink);
    if (!id) {
      setLinkError('Tautan atau ID Google Spreadsheet tidak valid.');
      return;
    }
    setLinkError(null);
    onSelectSpreadsheetId(id);
    setCustomLink('');
    onClose();
  };

  const selectedHeaderIdx = parseInt(headerRowIndex, 10) || 0;
  const activeHeaders =
    rawRows[selectedHeaderIdx]?.length
      ? rawRows[selectedHeaderIdx].map((h, i) => (h?.trim() ? h.trim() : `Kolom ${i + 1}`))
      : headers;

  const renderSelect = (
    label: string,
    value: string,
    onChange: (val: string) => void
  ) => (
    <div>
      <label className="block text-xs font-medium text-slate-700 mb-1">{label}</label>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-md focus:outline-none focus:border-teal-600"
      >
        <option value="">-- Otomatis / Tidak Dipakai --</option>
        {activeHeaders.map((h, idx) => (
          <option key={idx} value={String(idx)}>
            Kolom {idx + 1}: {h}
          </option>
        ))}
      </select>
    </div>
  );

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="mapping-modal-title"
    >
      <div className="bg-white border border-slate-200 rounded-lg max-w-2xl w-full max-h-[90vh] overflow-y-auto shadow-lg">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 id="mapping-modal-title" className="text-base font-semibold text-slate-900">
              Sumber Spreadsheet &amp; Pemetaan Kolom
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Pilih file MPP Semesta, tautkan URL spreadsheet langsung, atau sesuaikan kolom
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
            aria-label="Tutup dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-6">
          {/* Spreadsheet source selector */}
          <div className="space-y-3">
            <h4 className="text-sm font-semibold text-slate-900">Sumber Google Spreadsheet</h4>
            {availableFiles.length > 0 && (
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  File ditemukan di Google Drive Anda
                </label>
                <select
                  value={activeFileId}
                  onChange={(e) => {
                    onSelectSpreadsheetId(e.target.value);
                    onClose();
                  }}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-md focus:outline-none focus:border-teal-600"
                >
                  {availableFiles.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Atau tempel tautan / ID Spreadsheet secara langsung
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={customLink}
                  onChange={(e) => setCustomLink(e.target.value)}
                  placeholder="https://docs.google.com/spreadsheets/d/..."
                  className="flex-1 px-3 py-2 text-sm bg-white border border-slate-200 rounded-md focus:outline-none focus:border-teal-600"
                />
                <button
                  type="button"
                  onClick={handleApplyLink}
                  className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  Gunakan Tautan
                </button>
              </div>
              {linkError && <p className="text-xs text-rose-600 mt-1">{linkError}</p>}
            </div>

            {onConnectGoogle && (
              <div className="pt-1 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                <span>
                  {googleEmail
                    ? `Google Drive terhubung: ${googleEmail}`
                    : 'Butuh memilih spreadsheet privat dari Google Drive?'}
                </span>
                {!googleEmail && (
                  <button
                    type="button"
                    onClick={onConnectGoogle}
                    className="font-medium text-teal-700 hover:text-teal-900 cursor-pointer"
                  >
                    Hubungkan Google Drive (Opsional)
                  </button>
                )}
              </div>
            )}
          </div>

          <hr className="border-slate-200" />

          {/* Column mapping form */}
          <form onSubmit={handleApplyMapping} className="space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-semibold text-slate-900">
                Pemetaan Kolom Sheet Aktif
              </h4>
              <button
                type="button"
                onClick={() => {
                  onResetMapping();
                  onClose();
                }}
                className="text-xs font-medium text-teal-700 hover:text-teal-900 cursor-pointer"
              >
                Reset Deteksi Otomatis
              </button>
            </div>

            {rawRows.length > 0 && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Baris Judul Kolom (Header Row)
                </label>
                <select
                  value={headerRowIndex}
                  onChange={(e) => setHeaderRowIndex(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-md focus:outline-none focus:border-teal-600"
                >
                  {rawRows.slice(0, 20).map((row, idx) => (
                    <option key={idx} value={String(idx)}>
                      Baris {idx + 1}: {row.filter(Boolean).slice(0, 5).join(' | ') || '(kosong)'}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {activeHeaders.length === 0 ? (
              <p className="text-xs text-slate-500">
                Belum ada header kolom yang terbaca dari sheet saat ini.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {renderSelect('Wilayah Kerja', wilayahCol, setWilayahCol)}
                {renderSelect('Nama MPP', mppNameCol, setMppNameCol)}
                {renderSelect('Jumlah MPP (jika agregat)', mppCountCol, setMppCountCol)}
                {renderSelect('Jumlah Transaksi', transaksiCol, setTransaksiCol)}
                {renderSelect('Status Petugas di MPP', statusPetugasCol, setStatusPetugasCol)}
                {renderSelect('Jenis Peserta', jenisPesertaCol, setJenisPesertaCol)}
                {renderSelect('Jenis Layanan', jenisLayananCol, setJenisLayananCol)}
              </div>
            )}

            {(currentMapping.pesertaBreakdownCols.length > 0 ||
              currentMapping.petugasBreakdownCols.length > 0 ||
              currentMapping.layananBreakdownCols.length > 0) && (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-600 space-y-1">
                {currentMapping.pesertaBreakdownCols.length > 0 && (
                  <div>
                    <span className="font-medium text-slate-800">Kolom Jenis Peserta: </span>
                    {currentMapping.pesertaBreakdownCols.map((c) => c.label).join(' · ')}
                  </div>
                )}
                {currentMapping.petugasBreakdownCols.length > 0 && (
                  <div>
                    <span className="font-medium text-slate-800">Kolom Petugas: </span>
                    {currentMapping.petugasBreakdownCols.map((c) => c.label).join(' · ')}
                  </div>
                )}
                {currentMapping.layananBreakdownCols.length > 0 && (
                  <div>
                    <span className="font-medium text-slate-800">Kolom Jenis Layanan: </span>
                    {currentMapping.layananBreakdownCols.map((c) => c.label).join(' · ')}
                  </div>
                )}
              </div>
            )}

            <div className="pt-4 border-t border-slate-100 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md transition-colors cursor-pointer"
              >
                Simpan Pemetaan
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
