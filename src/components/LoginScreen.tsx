/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Building2,
  KeyRound,
  AlertCircle,
  QrCode,
  ShieldCheck,
  Loader2,
} from 'lucide-react';
import { dataService } from '../lib/supabase';
import { playSound, fireDuolingoConfetti } from '../lib/utils';
import { AuthSession, Library } from '../types/database';
import { EkaSigmaIcon, EkaWordmark } from './EkaLogoMark';

interface LoginScreenProps {
  onLoginSuccess: (session: AuthSession) => void;
  targetOwnerLibraryId?: string | null;
  onClearTargetLibrary?: () => void;
  onOpenScanner?: () => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  onLoginSuccess,
  targetOwnerLibraryId,
  onClearTargetLibrary,
  onOpenScanner,
}) => {
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [targetLibrary, setTargetLibrary] = useState<Library | null>(null);
  const [loadingTargetLibrary, setLoadingTargetLibrary] = useState(false);

  useEffect(() => {
    const libId = (targetOwnerLibraryId || '').trim();
    if (!libId) {
      setTargetLibrary(null);
      setLoadingTargetLibrary(false);
      return;
    }
    let cancelled = false;
    setLoadingTargetLibrary(true);
    setError(null);
    void dataService
      .getLibraryById(libId)
      .then((lib) => {
        if (cancelled) return;
        setTargetLibrary(lib);
        if (!lib) {
          setError('The library linked to this Master QR code could not be found.');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError('Unable to load library details. Check your connection and try again.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingTargetLibrary(false);
      });
    return () => {
      cancelled = true;
    };
  }, [targetOwnerLibraryId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = code.trim().toUpperCase();
    if (!cleanCode) {
      setError(
        targetOwnerLibraryId
          ? 'Please enter your Library Owner Access Code.'
          : 'Please enter your Admin or Library Owner Access Code.'
      );
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const record = await dataService.verifyAccessCode(cleanCode);
      if (!record) {
        playSound('pop');
        setError(
          targetOwnerLibraryId
            ? 'Invalid or inactive Owner Access Code. Please verify your library code.'
            : 'Invalid or inactive Admin / Owner Access Code. Please double-check and try again.'
        );
        setLoading(false);
        return;
      }

      if (targetOwnerLibraryId) {
        if (record.role !== 'owner' || record.reference_id !== targetOwnerLibraryId) {
          playSound('pop');
          setError(
            `This Master QR is dedicated to ${
              targetLibrary?.name || `Library ${targetOwnerLibraryId}`
            }. Please enter the matching Library Owner Code.`
          );
          setLoading(false);
          return;
        }
      }

      // 1. ADMIN LOGIN: Always allowed to log in successfully, regardless of library statuses
      if (record.role === 'admin') {
        playSound('success');
        fireDuolingoConfetti();
        onLoginSuccess({
          code: record.code,
          role: 'admin',
          reference_id: record.reference_id,
        });
        return;
      }

      // 2. LIBRARY OWNER LOGIN: Allowed only if their specific library's 'subscription_status' is 'active'
      if (record.role === 'owner') {
        if (!record.reference_id) {
          playSound('pop');
          setError('No library is linked to this owner account. Please contact the administrator.');
          setLoading(false);
          return;
        }

        // Query the 'libraries' table in Supabase for this specific library
        const library =
          targetLibrary && targetLibrary.id === record.reference_id
            ? targetLibrary
            : await dataService.getLibraryById(record.reference_id);

        if (!library) {
          playSound('pop');
          setError('Your library record could not be found. Please contact the administrator.');
          setLoading(false);
          return;
        }

        // Block if subscription_status is 'inactive' (or not 'active')
        const libraryStatus = (library.subscription_status || '').trim().toLowerCase();
        if (libraryStatus !== 'active') {
          playSound('pop');
          setError(
            'Your library subscription is inactive or expired. Please contact the administrator.'
          );
          setLoading(false);
          return;
        }

        playSound('success');
        fireDuolingoConfetti();
        onLoginSuccess({
          code: record.code,
          role: 'owner',
          reference_id: record.reference_id,
          library,
        });
        return;
      }

      // Student portal login has been retired in favor of desk QR check-in/out
      playSound('pop');
      setError(
        'Student portal login has been removed. Please scan your study desk QR sticker with your 4-digit PIN to check in or check out.'
      );
    } catch (err: any) {
      setError(`Verification error: ${err.message || 'Could not verify code'}`);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-dvh bg-[#f7f9fa] text-[#3c3c3c] flex flex-col">
      {/* Clean Minimal Top Bar */}
      <header className="bg-white border-b border-slate-200 shrink-0">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <a
            href="/"
            className="flex items-center gap-2.5 font-display text-xl font-black text-[#0f0f0f] whitespace-nowrap shrink-0"
          >
            <EkaSigmaIcon className="w-8 h-8 shrink-0" />
            <EkaWordmark />
          </a>

          {onOpenScanner && (
            <button
              type="button"
              onClick={() => {
                playSound('pop');
                onOpenScanner();
              }}
              className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-bold flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            >
              <QrCode className="w-4 h-4 shrink-0" />
              <span>QR Scanner</span>
            </button>
          )}
        </div>
      </header>

      {/* Centered Clean Admin / Owner Portal */}
      <main className="flex-1 flex flex-col items-center justify-center px-4 py-8 sm:py-12">
        <div id="portal-access" className="w-full max-w-md space-y-4">
          <div className="duo-card p-6 sm:p-8 bg-white space-y-5">
            <div className="space-y-1 text-center">
              <h1 className="font-display text-2xl font-black text-[#0f0f0f]">
                {targetOwnerLibraryId ? 'Branch Owner Sign-In' : 'Admin & Owner Portal'}
              </h1>
              <p className="text-xs sm:text-sm font-medium text-slate-500">
                {targetOwnerLibraryId
                  ? 'Enter your Library Owner Access Code to open your branch dashboard.'
                  : 'Sign in with your Master Admin or Library Owner access code.'}
              </p>
            </div>

            {targetOwnerLibraryId && (
              <div className="p-3.5 rounded-2xl bg-red-50 border border-[#E53935]/30 flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#E53935] text-white flex items-center justify-center shrink-0">
                  {loadingTargetLibrary ? (
                    <Loader2 className="w-5 h-5 animate-spin" />
                  ) : (
                    <Building2 className="w-5 h-5" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <span className="block text-[11px] font-bold text-[#E53935]">
                    Owner Master QR Mapped
                  </span>
                  <p className="font-display text-sm font-black text-[#0f0f0f] truncate">
                    {loadingTargetLibrary
                      ? 'Loading library...'
                      : targetLibrary?.name || 'Study Library'}
                  </p>
                  <p className="text-xs font-medium text-slate-500 truncate">
                    {targetLibrary?.location ? `${targetLibrary.location} · ` : ''}
                    <span className="font-mono tabular-nums">{targetOwnerLibraryId}</span>
                  </p>
                </div>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="accessCode"
                  className="block text-xs font-bold text-slate-600 mb-2"
                >
                  {targetOwnerLibraryId ? 'Owner Access Code' : 'Admin or Owner Access Code'}
                </label>
                <div className="relative">
                  <input
                    id="accessCode"
                    type="text"
                    placeholder={
                      targetOwnerLibraryId
                        ? 'Enter your Owner Access Code'
                        : 'Enter Admin or Library Owner Code'
                    }
                    value={code}
                    onChange={(e) => {
                      setCode(e.target.value.toUpperCase());
                      setError(null);
                    }}
                    autoComplete="off"
                    spellCheck={false}
                    className="w-full px-4 py-3.5 pl-11 rounded-2xl border-2 border-[#e5e5e5] focus:border-[#E53935] focus:ring-2 focus:ring-[#E53935]/20 focus:outline-hidden font-display text-base font-black text-[#0f0f0f] uppercase placeholder:normal-case placeholder:font-normal placeholder:text-slate-400 bg-white transition-colors"
                  />
                  <KeyRound className="w-5 h-5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                </div>
              </div>

              {error && (
                <div className="p-3.5 rounded-2xl bg-[#E53935]/10 border border-[#E53935]/40 text-xs font-bold text-[#C62828] flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={loading || !code.trim()}
                className="w-full py-3.5 px-6 rounded-2xl text-sm sm:text-base font-black bg-[#E53935] hover:bg-[#D32F2F] active:translate-y-[2px] border-b-4 border-[#B71C1C] active:border-b-0 text-white flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed transition-all whitespace-nowrap"
              >
                <span>
                  {loading
                    ? 'Verifying...'
                    : targetOwnerLibraryId
                      ? 'Open Owner Dashboard'
                      : 'Continue to Dashboard'}
                </span>
                <ArrowRight className="w-5 h-5 stroke-[2.75]" />
              </button>

              {targetOwnerLibraryId && onClearTargetLibrary && (
                <button
                  type="button"
                  onClick={onClearTargetLibrary}
                  className="w-full py-2 text-xs font-bold text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  Switch to standard Admin / Owner login
                </button>
              )}
            </form>

            <div className="pt-2 border-t border-slate-100 flex items-center justify-center gap-1.5 text-xs text-slate-500 font-medium">
              <ShieldCheck className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span>Role-Verified Cloud Portal</span>
            </div>
          </div>

          {onOpenScanner && !targetOwnerLibraryId && (
            <button
              type="button"
              onClick={() => {
                playSound('pop');
                onOpenScanner();
              }}
              className="w-full py-3 px-5 rounded-2xl duo-btn-white text-xs sm:text-sm font-black text-slate-700 flex items-center justify-center gap-2 cursor-pointer"
            >
              <QrCode className="w-4 h-4 text-[#1899d6]" />
              <span>Open Desk QR Attendance Scanner</span>
            </button>
          )}
        </div>
      </main>
    </div>
  );
};
