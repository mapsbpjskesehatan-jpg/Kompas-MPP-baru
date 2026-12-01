import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  ShieldCheck,
  Smartphone,
  User,
  X,
} from 'lucide-react';
import { MppAuthCredentialDoc } from '../lib/firestoreSyncService';

interface AuthCredentialModalProps {
  isOpen: boolean;
  onClose: () => void;
  cloudCredential: MppAuthCredentialDoc | null;
  currentUsername: string;
  isFirebaseAuthenticated: boolean;
  onRequireGoogleAuth: () => void;
  onSaveCredential: (username: string, password: string) => Promise<void>;
}

export const AuthCredentialModal: React.FC<AuthCredentialModalProps> = ({
  isOpen,
  onClose,
  cloudCredential,
  currentUsername,
  isFirebaseAuthenticated,
  onRequireGoogleAuth,
  onSaveCredential,
}) => {
  const [username, setUsername] = useState<string>(
    cloudCredential?.username || currentUsername || 'KompasMPP'
  );
  const [password, setPassword] = useState<string>('');
  const [confirmPassword, setConfirmPassword] = useState<string>('');
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState<boolean>(false);

  const liveAppUrl = typeof window !== 'undefined' ? window.location.origin : '';

  const handleCopyLiveUrl = async () => {
    if (!liveAppUrl) return;
    try {
      await navigator.clipboard.writeText(liveAppUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2500);
    } catch {
      // Fallback ignored if clipboard permission unavailable
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setUsername(cloudCredential?.username || currentUsername || 'KompasMPP');
    setPassword('');
    setConfirmPassword('');
    setErrorMsg(null);
    setSuccessMsg(null);
    setCopiedUrl(false);
  }, [isOpen, cloudCredential?.username, currentUsername]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    const trimmedUser = username.trim();
    if (!/^[a-zA-Z0-9_.\-]{3,64}$/.test(trimmedUser)) {
      setErrorMsg(
        'Username harus 3–64 karakter (huruf, angka, titik, garis bawah, atau tanda hubung).'
      );
      return;
    }
    if (password.length < 8 || password.length > 128) {
      setErrorMsg('Password harus terdiri dari 8–128 karakter.');
      return;
    }
    if (password !== confirmPassword) {
      setErrorMsg('Konfirmasi password tidak cocok.');
      return;
    }

    setIsSaving(true);
    try {
      await onSaveCredential(trimmedUser, password);
      setPassword('');
      setConfirmPassword('');
      setSuccessMsg(
        `Kredensial login "${trimmedUser}" berhasil dienkripsi (PBKDF2-SHA256) dan disimpan ke Cloud Firestore.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Gagal menyimpan username dan password ke Cloud Firestore.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-cred-modal-title"
    >
      <div className="bg-white rounded-2xl max-w-lg w-full overflow-hidden surface-3d border border-slate-200 max-h-[92vh] overflow-y-auto">
        <div className="px-6 py-4 bg-gradient-to-r from-[#0B2242] via-[#133864] to-[#0D5B61] text-white flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
              <KeyRound className="w-4 h-4 text-teal-200" />
            </div>
            <div>
              <h2 id="auth-cred-modal-title" className="text-base font-bold leading-tight">
                Pengaturan Akun Login (Cloud Database)
              </h2>
              <p className="text-xs text-teal-100/90 mt-0.5">
                Simpan &amp; kelola username dan password Single Login di Firebase Firestore
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-200 hover:text-white hover:bg-white/10 cursor-pointer"
            aria-label="Tutup pengaturan akun login"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {/* Cloud Sync Summary */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div
                className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                  cloudCredential
                    ? 'bg-emerald-100 text-emerald-700'
                    : 'bg-amber-100 text-amber-700'
                }`}
              >
                <Cloud className="w-4 h-4" />
              </div>
              <div>
                <div className="text-xs font-semibold text-slate-900">
                  {cloudCredential
                    ? 'Tersimpan di Cloud Firestore'
                    : 'Belum Tersimpan di Cloud Firestore'}
                </div>
                <div className="text-xs text-slate-600 mt-0.5">
                  {cloudCredential ? (
                    <>
                      Username aktif:{' '}
                      <span className="font-mono font-semibold text-slate-900">
                        {cloudCredential.username}
                      </span>{' '}
                      · Enkripsi PBKDF2-SHA256 ({cloudCredential.iterations.toLocaleString('id-ID')} iterasi)
                    </>
                  ) : (
                    'Simpan username dan password melalui formulir di bawah agar tersinkron ke Cloud Database.'
                  )}
                </div>
              </div>
            </div>
            <ShieldCheck className="w-4 h-4 text-teal-600 shrink-0 mt-0.5" />
          </div>

          {/* Akses Perangkat Lain & Live */}
          <div className="rounded-xl border border-teal-200 bg-teal-50/60 p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-teal-900">
                <Smartphone className="w-4 h-4 text-teal-700 shrink-0" />
                <span>Akses Perangkat Lain &amp; Live</span>
              </div>
              <button
                type="button"
                onClick={() => void handleCopyLiveUrl()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold rounded-lg bg-white border border-teal-200 text-teal-800 hover:bg-teal-100/70 cursor-pointer"
              >
                {copiedUrl ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Tersalin</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Salin Link</span>
                  </>
                )}
              </button>
            </div>
            {liveAppUrl && (
              <div className="px-2.5 py-1.5 rounded-lg bg-white/90 border border-teal-100 font-mono text-[11px] text-slate-700 truncate select-all">
                {liveAppUrl}
              </div>
            )}
            <p className="text-[11px] text-teal-900/80 leading-relaxed">
              Perangkat lain (HP, tablet, laptop) dapat membuka tautan live/Share App lalu masuk dengan{' '}
              <span className="font-semibold">Single Login ({username || 'KompasMPP'})</span>. Data spreadsheet dan input manual Cloud tetap sinkron tanpa harus login email admin.
            </p>
          </div>

          {!isFirebaseAuthenticated ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 space-y-3">
              <p className="text-xs text-amber-900 leading-relaxed font-medium">
                Hubungkan akun Google terverifikasi Anda terlebih dahulu untuk menyimpan atau
                memperbarui username dan password ke database Cloud Firestore.
              </p>
              <button
                type="button"
                onClick={onRequireGoogleAuth}
                className="px-4 py-2 text-xs font-semibold text-white bg-gradient-to-r from-[#143763] to-[#081A33] rounded-lg cursor-pointer btn-3d-navy"
              >
                Hubungkan Akun Google
              </button>
            </div>
          ) : (
            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
              <div>
                <label
                  htmlFor="cloud-auth-username"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  Username Single Login
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="cloud-auth-username"
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="KompasMPP"
                    required
                    className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-600 focus:bg-white input-3d"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="cloud-auth-password"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  Password Baru (Disimpan dalam Hash Aman)
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="cloud-auth-password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimal 8 karakter"
                    required
                    className="w-full pl-9 pr-10 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-600 focus:bg-white input-3d"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                    aria-label={showPassword ? 'Sembunyikan password' : 'Tampilkan password'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="cloud-auth-confirm"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  Konfirmasi Password Baru
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="cloud-auth-confirm"
                    type={showPassword ? 'text' : 'password'}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Ulangi password baru"
                    required
                    className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-600 focus:bg-white input-3d"
                  />
                </div>
              </div>

              {errorMsg && (
                <div
                  role="alert"
                  className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700 font-medium"
                >
                  {errorMsg}
                </div>
              )}

              {successMsg && (
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800 font-medium flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <span>{successMsg}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer"
                >
                  Tutup
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-4 py-2 text-xs font-semibold text-white bg-gradient-to-r from-teal-700 to-emerald-600 hover:from-teal-600 hover:to-emerald-500 disabled:opacity-60 rounded-lg cursor-pointer btn-3d-primary"
                >
                  {isSaving ? 'Menyimpan...' : 'Simpan ke Cloud Database'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
