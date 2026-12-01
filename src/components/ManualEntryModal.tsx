import React, { useEffect, useState } from 'react';
import { Edit3, Plus, Trash2, X } from 'lucide-react';
import { MppManualEntryDoc, MppManualEntryInput } from '../lib/firestoreSyncService';
import { CANONICAL_LAYANAN_LABELS, CANONICAL_PESERTA_LABELS } from '../lib/mppParser';

interface ManualEntryModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeSheetTitle: string;
  availableSheets: string[];
  wilayahOptions: string[];
  entries: MppManualEntryDoc[];
  isFirebaseAuthenticated: boolean;
  onRequireGoogleAuth: () => void;
  onCreateEntry: (input: MppManualEntryInput) => Promise<void>;
  onUpdateEntry: (entryId: string, input: MppManualEntryInput) => Promise<void>;
  onDeleteEntry: (entryId: string) => Promise<void>;
}

const DEFAULT_FORM = (sheetTitle: string): MppManualEntryInput => ({
  sheetTitle: sheetTitle || 'Rekapitulasi',
  wilayahKerja: '',
  namaMpp: '',
  statusPetugas: 'Onsite',
  statusPks: 'Ada PKS',
  jumlahTransaksi: 0,
  jenisPeserta: CANONICAL_PESERTA_LABELS[1],
  jenisLayanan: CANONICAL_LAYANAN_LABELS[8],
  catatan: '',
});

export const ManualEntryModal: React.FC<ManualEntryModalProps> = ({
  isOpen,
  onClose,
  activeSheetTitle,
  availableSheets,
  wilayahOptions,
  entries,
  isFirebaseAuthenticated,
  onRequireGoogleAuth,
  onCreateEntry,
  onUpdateEntry,
  onDeleteEntry,
}) => {
  const [form, setForm] = useState<MppManualEntryInput>(() => DEFAULT_FORM(activeSheetTitle));
  const [editingId, setEditingId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen && !editingId) {
      setForm((prev) => ({
        ...prev,
        sheetTitle: activeSheetTitle || prev.sheetTitle || 'Rekapitulasi',
      }));
      setErrorMsg(null);
    }
  }, [isOpen, activeSheetTitle, editingId]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isFirebaseAuthenticated) {
      onRequireGoogleAuth();
      return;
    }

    if (!form.wilayahKerja.trim() || !form.namaMpp.trim()) {
      setErrorMsg('Wilayah Kerja dan Nama MPP wajib diisi.');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      if (editingId) {
        await onUpdateEntry(editingId, form);
        setEditingId(null);
      } else {
        await onCreateEntry(form);
      }
      setForm(DEFAULT_FORM(activeSheetTitle));
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal menyimpan data ke database Firebase.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const startEdit = (item: MppManualEntryDoc) => {
    setEditingId(item.entryId);
    setForm({
      sheetTitle: item.sheetTitle,
      wilayahKerja: item.wilayahKerja,
      namaMpp: item.namaMpp,
      statusPetugas: item.statusPetugas,
      statusPks: item.statusPks,
      jumlahTransaksi: item.jumlahTransaksi,
      jenisPeserta: item.jenisPeserta,
      jenisLayanan: item.jenisLayanan,
      catatan: item.catatan,
    });
    setErrorMsg(null);
  };

  const sheetChoices =
    availableSheets.length > 0
      ? availableSheets
      : [activeSheetTitle || 'Rekapitulasi'];

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="manual-entry-modal-title"
    >
      <div className="bg-white border border-slate-200 rounded-2xl max-w-3xl w-full max-h-[90vh] overflow-y-auto shadow-2xl">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-gradient-to-r from-[#0D2546] to-[#081A33] text-white rounded-t-2xl">
          <div>
            <h3 id="manual-entry-modal-title" className="text-base font-bold">
              Input Data Operasional MPP
            </h3>
            <p className="text-xs text-teal-100/85 mt-0.5">
              Seluruh data yang diinput otomatis tersimpan &amp; tersinkron di Cloud Database Firebase
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-300 hover:text-white rounded cursor-pointer"
            aria-label="Tutup dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-6">
          {!isFirebaseAuthenticated && (
            <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-amber-900">
                Hubungkan akun Google Anda untuk menyimpan atau memperbarui input data langsung ke Cloud Database Firebase.
              </p>
              <button
                type="button"
                onClick={onRequireGoogleAuth}
                className="px-3.5 py-2 text-xs font-semibold text-white bg-gradient-to-r from-teal-700 to-emerald-600 rounded-lg cursor-pointer btn-3d-primary whitespace-nowrap"
              >
                Hubungkan Akun Google
              </button>
            </div>
          )}

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Periode / Sheet
                </label>
                <select
                  value={form.sheetTitle}
                  onChange={(e) => setForm((p) => ({ ...p, sheetTitle: e.target.value }))}
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-600 focus:bg-white input-3d"
                >
                  {sheetChoices.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Wilayah Kerja / Kedeputian *
                </label>
                <input
                  type="text"
                  list="wilayah-kerja-datalist"
                  required
                  maxLength={160}
                  value={form.wilayahKerja}
                  onChange={(e) => setForm((p) => ({ ...p, wilayahKerja: e.target.value }))}
                  placeholder="Contoh: KEDEPUTIAN WILAYAH I"
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-600 focus:bg-white input-3d"
                />
                <datalist id="wilayah-kerja-datalist">
                  {wilayahOptions.map((w) => (
                    <option key={w} value={w} />
                  ))}
                </datalist>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Nama Mall Pelayanan Publik (MPP) *
                </label>
                <input
                  type="text"
                  required
                  maxLength={200}
                  value={form.namaMpp}
                  onChange={(e) => setForm((p) => ({ ...p, namaMpp: e.target.value }))}
                  placeholder="Contoh: MPP Kota Medan"
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-600 focus:bg-white input-3d"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Jumlah Transaksi Layanan *
                </label>
                <input
                  type="number"
                  min={0}
                  max={10000000}
                  required
                  value={form.jumlahTransaksi}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      jumlahTransaksi: Math.max(0, parseInt(e.target.value || '0', 10) || 0),
                    }))
                  }
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-600 focus:bg-white input-3d font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Status Petugas
                </label>
                <select
                  value={form.statusPetugas}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      statusPetugas: e.target.value === 'Tidak Ada' ? 'Tidak Ada' : 'Onsite',
                    }))
                  }
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-600 focus:bg-white input-3d"
                >
                  <option value="Onsite">Onsite</option>
                  <option value="Tidak Ada">Tidak Ada</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Status PKS
                </label>
                <select
                  value={form.statusPks}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      statusPks: e.target.value as MppManualEntryInput['statusPks'],
                    }))
                  }
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-600 focus:bg-white input-3d"
                >
                  <option value="Ada PKS">Ada PKS</option>
                  <option value="Tidak Ada PKS">Tidak Ada PKS</option>
                  <option value="Progress PKS">Progress PKS</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Jenis Peserta Dominan
                </label>
                <select
                  value={form.jenisPeserta}
                  onChange={(e) => setForm((p) => ({ ...p, jenisPeserta: e.target.value }))}
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-600 focus:bg-white input-3d"
                >
                  {CANONICAL_PESERTA_LABELS.map((lbl) => (
                    <option key={lbl} value={lbl}>
                      {lbl}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Jenis Layanan
                </label>
                <select
                  value={form.jenisLayanan}
                  onChange={(e) => setForm((p) => ({ ...p, jenisLayanan: e.target.value }))}
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-600 focus:bg-white input-3d"
                >
                  {CANONICAL_LAYANAN_LABELS.map((lbl) => (
                    <option key={lbl} value={lbl}>
                      {lbl}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Catatan Tambahan (Opsional)
              </label>
              <input
                type="text"
                maxLength={500}
                value={form.catatan}
                onChange={(e) => setForm((p) => ({ ...p, catatan: e.target.value }))}
                placeholder="Keterangan singkat tambahan..."
                className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-600 focus:bg-white input-3d"
              />
            </div>

            {errorMsg && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700">
                {errorMsg}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              {editingId && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingId(null);
                    setForm(DEFAULT_FORM(activeSheetTitle));
                  }}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  Batal Edit
                </button>
              )}
              <button
                type="submit"
                disabled={submitting || !isFirebaseAuthenticated}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-gradient-to-r from-teal-700 to-emerald-600 hover:from-teal-600 hover:to-emerald-500 disabled:opacity-60 rounded-lg cursor-pointer btn-3d-primary"
              >
                <Plus className="w-3.5 h-3.5" />
                {submitting
                  ? 'Menyimpan...'
                  : editingId
                  ? 'Perbarui di Firebase'
                  : 'Simpan ke Firebase'}
              </button>
            </div>
          </form>

          {/* Saved Firestore Entries List */}
          <div className="pt-4 border-t border-slate-200 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-semibold text-slate-900">
                Data Input Tersimpan di Firebase ({entries.length})
              </h4>
            </div>

            {entries.length === 0 ? (
              <p className="text-xs text-slate-500">
                Belum ada entri manual yang ditambahkan untuk workspace ini.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                {entries.map((item) => (
                  <div
                    key={item.entryId}
                    className="p-3 bg-white hover:bg-slate-50 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 truncate">
                        {item.namaMpp}{' '}
                        <span className="font-normal text-slate-500">({item.wilayahKerja})</span>
                      </div>
                      <div className="text-xs text-slate-600 mt-0.5 tabular-nums">
                        Sheet: {item.sheetTitle} · {item.statusPetugas} · {item.statusPks} ·{' '}
                        <span className="font-mono font-semibold text-emerald-700">
                          {item.jumlahTransaksi.toLocaleString('id-ID')} transaksi
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => startEdit(item)}
                        className="p-1.5 text-slate-600 hover:text-teal-700 border border-slate-200 rounded-md cursor-pointer"
                        title="Edit entri"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDeleteEntry(item.entryId)}
                        className="p-1.5 text-slate-600 hover:text-rose-700 border border-slate-200 rounded-md cursor-pointer"
                        title="Hapus entri"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
