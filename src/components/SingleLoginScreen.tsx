import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, KeyRound, Lock, ShieldCheck, User } from 'lucide-react';

const KOMPAS_MPP_LOGO = '/assets/aistudio/Logo_KOMPAS_MPP_BPJS_Kesehatan_1534f40d.png';

interface SingleLoginScreenProps {
  onLoginSuccess: (session: { token: string; username: string }) => void;
}

type AuthStatusMode = 'loading' | 'env' | 'claimed' | 'unconfigured';

export const SingleLoginScreen: React.FC<SingleLoginScreenProps> = ({
  onLoginSuccess,
}) => {
  const [authMode, setAuthMode] = useState<AuthStatusMode>('loading');
  const [username, setUsername] = useState<string>('KompasMPP');
  const [password, setPassword] = useState<string>('');
  const [confirmPassword, setConfirmPassword] = useState<string>('');
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch('/api/auth/status', { cache: 'no-store' });
        if (!res.ok) throw new Error('Status tidak tersedia');
        const data = (await res.json()) as {
          mode?: 'env' | 'claimed' | 'unconfigured';
          usernameHint?: string;
        };
        if (!active) return;
        setAuthMode(data.mode ?? 'unconfigured');
        if (data.usernameHint) {
          setUsername(data.usernameHint);
        }
      } catch {
        if (!active) return;
        setAuthMode('env');
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const isSetupMode = authMode === 'unconfigured';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const trimmedUser = username.trim();
    if (!trimmedUser || !password) {
      setErrorMsg('Username dan password wajib diisi.');
      return;
    }

    if (isSetupMode) {
      if (password.length < 8) {
        setErrorMsg('Password minimal 8 karakter.');
        return;
      }
      if (password !== confirmPassword) {
        setErrorMsg('Konfirmasi password tidak cocok.');
        return;
      }
    }

    setIsSubmitting(true);
    try {
      const endpoint = isSetupMode ? '/api/auth/setup' : '/api/auth/login';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: trimmedUser,
          password,
        }),
      });

      const body = (await res.json().catch(() => ({}))) as {
        token?: string;
        username?: string;
        error?: string;
        mode?: AuthStatusMode;
      };

      if (!res.ok || !body.token || !body.username) {
        if (body.mode && body.mode !== authMode) {
          setAuthMode(body.mode);
        }
        setErrorMsg(body.error || 'Gagal masuk. Periksa kembali username dan password.');
        return;
      }

      onLoginSuccess({
        token: body.token,
        username: body.username,
      });
    } catch {
      setErrorMsg('Tidak dapat terhubung ke server autentikasi.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen workspace-3d-canvas flex flex-col justify-between">
      <header className="bg-white/95 backdrop-blur-xs border-b border-slate-200/90 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.08)] px-6 py-3">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-8">
          <img
            src={KOMPAS_MPP_LOGO}
            alt="Logo KOMPAS MPP BPJS Kesehatan"
            referrerPolicy="no-referrer"
            className="h-9 w-auto object-contain shrink-0"
          />
          <span className="text-xs font-medium text-slate-600 hidden sm:inline whitespace-nowrap">
            Kendali Operasional Monitoring Pelayanan dan Analisis MPP
          </span>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-6 py-10">
        <div className="max-w-4xl w-full bg-white rounded-2xl overflow-hidden surface-3d grid grid-cols-1 md:grid-cols-12 items-stretch">
          {/* Left 3D Executive Brand Panel */}
          <div className="md:col-span-5 relative overflow-hidden bg-gradient-to-br from-[#07172C] via-[#0E3158] to-[#0B5C61] text-white p-8 flex flex-col justify-between">
            <div className="hero-3d-grid absolute inset-0 pointer-events-none" aria-hidden="true" />
            <div
              className="absolute -right-12 -bottom-12 w-48 h-48 rounded-full bg-teal-400/15 blur-2xl pointer-events-none"
              aria-hidden="true"
            />
            <div className="relative z-10">
              <div className="inline-flex items-center bg-white rounded-xl px-4 py-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,1),inset_0_-2px_0_rgba(203,213,225,0.65),0_12px_24px_-6px_rgba(0,0,0,0.42)] mb-6">
                <img
                  src={KOMPAS_MPP_LOGO}
                  alt="Logo KOMPAS MPP BPJS Kesehatan"
                  referrerPolicy="no-referrer"
                  className="h-10 w-auto object-contain"
                />
              </div>
              <h1 className="text-2xl font-bold tracking-tight text-white text-balance">
                Portal Akses KOMPAS MPP
              </h1>
              <p className="text-xs font-medium text-teal-100/90 mt-2 leading-relaxed">
                Kendali Operasional Monitoring Pelayanan dan Analisis Mall Pelayanan Publik.
              </p>
            </div>

            <div className="relative z-10 mt-8 pt-6 border-t border-white/15 space-y-3 text-xs">
              <div className="flex items-center justify-between text-slate-200">
                <span className="text-slate-300">Autentikasi</span>
                <span className="font-semibold text-white">Single Login</span>
              </div>
              <div className="flex items-center justify-between text-slate-200">
                <span className="text-slate-300">Sumber Data</span>
                <span className="font-semibold text-white">MPP Semesta</span>
              </div>
              <div className="flex items-center justify-between text-slate-200">
                <span className="text-slate-300">Keamanan Sesi</span>
                <span className="font-semibold text-teal-200">Verifikasi Server</span>
              </div>
            </div>
          </div>

          {/* Right Login / First-Run Setup Form */}
          <div className="md:col-span-7 p-8 flex flex-col justify-center">
            <div className="flex items-center gap-2.5 mb-2">
              <span className="w-8 h-8 rounded-lg bg-gradient-to-br from-[#16365C] to-[#0B1F3A] text-teal-300 flex items-center justify-center shrink-0 icon-3d">
                {isSetupMode ? (
                  <KeyRound className="w-4 h-4" />
                ) : (
                  <ShieldCheck className="w-4 h-4" />
                )}
              </span>
              <h2 className="text-lg font-bold text-slate-900">
                {isSetupMode ? 'Aktivasi Password Akses' : 'Masuk ke Dashboard'}
              </h2>
            </div>

            <p className="text-sm text-slate-600 leading-relaxed">
              {isSetupMode
                ? 'Password akses belum diatur di environment server. Tetapkan password akses untuk akun tunggal sebelum menggunakan dashboard.'
                : 'Masukkan username dan password akun tunggal untuk membuka dashboard monitoring KOMPAS MPP.'}
            </p>

            {authMode === 'loading' ? (
              <div className="mt-6 space-y-4 animate-pulse">
                <div className="h-10 bg-slate-100 rounded-lg" />
                <div className="h-10 bg-slate-100 rounded-lg" />
                <div className="h-10 bg-slate-200 rounded-lg" />
              </div>
            ) : (
              <form onSubmit={(e) => void handleSubmit(e)} className="mt-6 space-y-4">
                <div>
                  <label
                    htmlFor="single-login-username"
                    className="block text-xs font-semibold text-slate-700 mb-1.5"
                  >
                    Username
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="single-login-username"
                      type="text"
                      autoComplete="username"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="KompasMPP"
                      required
                      className="w-full pl-9 pr-3 py-2.5 text-sm bg-slate-50 border border-slate-200/90 rounded-lg focus:outline-none focus:border-teal-600 focus:bg-white input-3d"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="single-login-password"
                    className="block text-xs font-semibold text-slate-700 mb-1.5"
                  >
                    {isSetupMode ? 'Password Baru' : 'Password'}
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="single-login-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete={isSetupMode ? 'new-password' : 'current-password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Masukkan password"
                      required
                      className="w-full pl-9 pr-10 py-2.5 text-sm bg-slate-50 border border-slate-200/90 rounded-lg focus:outline-none focus:border-teal-600 focus:bg-white input-3d"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Sembunyikan password' : 'Tampilkan password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      {showPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                {isSetupMode && (
                  <div>
                    <label
                      htmlFor="single-login-confirm"
                      className="block text-xs font-semibold text-slate-700 mb-1.5"
                    >
                      Konfirmasi Password
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="single-login-confirm"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Ulangi password"
                        required
                        className="w-full pl-9 pr-3 py-2.5 text-sm bg-slate-50 border border-slate-200/90 rounded-lg focus:outline-none focus:border-teal-600 focus:bg-white input-3d"
                      />
                    </div>
                  </div>
                )}

                {errorMsg && (
                  <div
                    role="alert"
                    className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700 font-medium"
                  >
                    {errorMsg}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-gradient-to-r from-teal-700 to-emerald-600 hover:from-teal-600 hover:to-emerald-500 disabled:opacity-60 rounded-lg cursor-pointer btn-3d-primary"
                >
                  {isSubmitting
                    ? 'Memverifikasi...'
                    : isSetupMode
                    ? 'Aktifkan & Masuk'
                    : 'Masuk ke Dashboard'}
                </button>
              </form>
            )}
          </div>
        </div>
      </main>

      <footer className="px-6 py-4 text-center text-xs text-slate-500 border-t border-slate-200 bg-white">
        KOMPAS MPP · Kendali Operasional Monitoring Pelayanan dan Analisis MPP
      </footer>
    </div>
  );
};
