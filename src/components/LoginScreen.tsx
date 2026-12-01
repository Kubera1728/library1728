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
  Armchair,
  ReceiptIndianRupee,
  Clock,
  FileSpreadsheet,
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

  const scrollToLogin = () => {
    const input = document.getElementById('accessCode');
    if (input) {
      input.scrollIntoView({ behavior: 'smooth', block: 'center' });
      window.setTimeout(() => input.focus(), 250);
    }
  };

  return (
    <div className="min-h-screen bg-[#f7f9fa] text-[#3c3c3c] flex flex-col">
      {/* Clean Three-Zone Top Bar */}
      <header className="bg-white border-b border-slate-200">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          <a
            href="/"
            className="flex items-center gap-2.5 font-display text-xl font-black text-[#0f0f0f] whitespace-nowrap shrink-0"
          >
            <EkaSigmaIcon className="w-8 h-8 shrink-0" />
            <EkaWordmark />
          </a>

          <nav
            aria-label="Primary"
            className="hidden md:flex items-center gap-7 text-sm font-semibold text-slate-600"
          >
            <a
              href="#features"
              className="hover:text-[#0f0f0f] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Features
            </a>
            <a
              href="#qr-attendance"
              className="hover:text-[#0f0f0f] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              QR Attendance
            </a>
            <a
              href="#digital-receipts"
              className="hover:text-[#0f0f0f] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Fee Receipts
            </a>
            <a
              href="#workflow"
              className="hover:text-[#0f0f0f] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              How It Works
            </a>
          </nav>

          <div className="flex items-center shrink-0">
            {onOpenScanner ? (
              <button
                type="button"
                onClick={() => {
                  playSound('pop');
                  onOpenScanner();
                }}
                className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-bold flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
              >
                <QrCode className="w-4 h-4 shrink-0" />
                <span>Open QR Scanner</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={scrollToLogin}
                className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-bold cursor-pointer whitespace-nowrap shrink-0 transition-colors"
              >
                Portal Login
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Hero Split: Platform Overview + Direct Admin / Owner Access Portal */}
      <section className="bg-white border-b border-slate-200">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-14 lg:py-16 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          {/* Left Column: Clear Value Proposition & Overview */}
          <div className="lg:col-span-7 space-y-6">
            <p className="text-xs sm:text-sm font-bold text-[#E53935] tracking-wide">
              Study Hall &amp; Reading Room Operations Software
            </p>

            <h1
              className="font-display font-black text-[#0f0f0f] tracking-tight leading-[1.08] text-balance"
              style={{ fontSize: 'clamp(2.1rem, 3.8vw, 3.35rem)' }}
            >
              Seat Allocation, QR Desk Attendance &amp; Verified Fee Receipts.
            </h1>

            <p className="text-base sm:text-[17px] text-slate-600 leading-relaxed max-w-2xl">
              Ekā is a dedicated library management platform built for reading rooms, study halls,
              and coaching libraries. Assign shift-wise seats, collect fees with digital WhatsApp
              receipts, print 4-in-1 A4 fee batches, and track student check-ins using printable
              desk QR codes.
            </p>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs sm:text-sm font-semibold text-slate-500 pt-1">
              <span>Shift-Wise Seat Maps</span>
              <span aria-hidden="true">·</span>
              <span>WhatsApp &amp; PDF Receipts</span>
              <span aria-hidden="true">·</span>
              <span>4-Digit PIN Desk Check-In</span>
              <span aria-hidden="true">·</span>
              <span>Multi-Branch Oversight</span>
            </div>

            {onOpenScanner && !targetOwnerLibraryId && (
              <div className="pt-2 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    playSound('pop');
                    onOpenScanner();
                  }}
                  className="py-3 px-5 rounded-2xl duo-btn-white text-xs sm:text-sm font-black text-slate-800 inline-flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <QrCode className="w-4 h-4 text-[#1899d6]" />
                  <span>Student Desk Attendance · Open QR Scanner</span>
                </button>
              </div>
            )}
          </div>

          {/* Right Column: Immediate Admin / Owner Access Portal Card */}
          <div id="portal-access" className="lg:col-span-5 w-full max-w-md mx-auto lg:max-w-none">
            <div className="duo-card p-6 sm:p-8 bg-white space-y-5">
              <div className="space-y-1">
                <h2 className="font-display text-xl sm:text-2xl font-black text-[#0f0f0f]">
                  {targetOwnerLibraryId ? 'Branch Owner Sign-In' : 'Admin & Owner Portal'}
                </h2>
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
          </div>
        </div>
      </section>

      {/* Section 1: Core Library Management Capabilities (Asymmetric Bento Grid) */}
      <section id="features" className="py-14 sm:py-16">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
          <div className="max-w-2xl space-y-2.5">
            <p className="text-xs font-bold text-[#1899d6]">Built for Study Hall Administration</p>
            <h2 className="font-display text-2xl sm:text-3xl font-black text-[#0f0f0f] tracking-tight text-balance">
              Everything library owners need to run seats, fees, and daily attendance.
            </h2>
            <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
              Replace paper registers and manual spreadsheets with a structured workspace tailored
              to single-room study halls and multi-branch reading centers.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            <article className="md:col-span-2 bg-white border border-slate-200 rounded-2xl p-6 sm:p-7 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-bold text-slate-400 tabular-nums">01.</span>
                <Armchair className="w-5 h-5 text-[#E53935]" />
              </div>
              <h3 className="font-display text-lg sm:text-xl font-black text-[#0f0f0f]">
                Shift-Wise Seat Grid &amp; Membership Tracking
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Configure custom study shifts—Morning, Afternoon, Evening, Night, or Full-Day—and
                view live occupancy across every numbered desk. Spot expiring subscriptions, open
                seats, and balance dues immediately from the overview map without digging through
                notebooks.
              </p>
            </article>

            <article
              id="digital-receipts"
              className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-7 space-y-3"
            >
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-bold text-slate-400 tabular-nums">02.</span>
                <ReceiptIndianRupee className="w-5 h-5 text-[#1899d6]" />
              </div>
              <h3 className="font-display text-lg sm:text-xl font-black text-[#0f0f0f]">
                PIN-Protected Fee Receipts
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Generate admission and renewal receipts with itemized discounts, paid amounts, and
                due dates. Share short verification links on WhatsApp secured by each student&apos;s
                4-digit PIN, or print 4-in-1 A4 receipt sheets in one batch.
              </p>
            </article>

            <article
              id="qr-attendance"
              className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-7 space-y-3"
            >
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-bold text-slate-400 tabular-nums">03.</span>
                <Clock className="w-5 h-5 text-[#46a302]" />
              </div>
              <h3 className="font-display text-lg sm:text-xl font-black text-[#0f0f0f]">
                Desk QR Check-In &amp; Check-Out
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Print high-contrast QR stickers for every study desk. Students point their mobile
                browser at the desk QR code, enter their 4-digit PIN, and record accurate check-in
                and check-out durations in real time.
              </p>
            </article>

            <article className="md:col-span-2 bg-white border border-slate-200 rounded-2xl p-6 sm:p-7 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-bold text-slate-400 tabular-nums">04.</span>
                <FileSpreadsheet className="w-5 h-5 text-slate-700" />
              </div>
              <h3 className="font-display text-lg sm:text-xl font-black text-[#0f0f0f]">
                Multi-Branch Admin Control &amp; Cloud Sync
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Master administrators can provision new library branches, manage owner access
                codes, and control branch subscription status centrally. Owners get an isolated
                branch workspace with live attendance rosters, payment history, and renewal
                reminders synced in the cloud.
              </p>
            </article>
          </div>
        </div>
      </section>

      {/* Section 2: Three-Step Operational Workflow */}
      <section id="workflow" className="bg-white border-t border-slate-200 py-14 sm:py-16">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
          <div className="max-w-2xl space-y-2">
            <p className="text-xs font-bold text-[#46a302]">Daily Workflow</p>
            <h2 className="font-display text-2xl sm:text-3xl font-black text-[#0f0f0f] tracking-tight text-balance">
              From student admission to daily desk attendance in three steps.
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="border border-slate-200 rounded-2xl p-6 space-y-2.5 bg-[#f7f9fa]">
              <p className="text-xs font-bold text-slate-500 tabular-nums">Step 01</p>
              <h3 className="font-display text-base sm:text-lg font-black text-[#0f0f0f]">
                Assign a Seat &amp; Issue Receipt
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Select an available seat and shift in the Owner Dashboard, record the payment, and
                send the student their receipt link, 4-digit PIN, and scanner URL on WhatsApp.
              </p>
            </div>

            <div className="border border-slate-200 rounded-2xl p-6 space-y-2.5 bg-[#f7f9fa]">
              <p className="text-xs font-bold text-slate-500 tabular-nums">Step 02</p>
              <h3 className="font-display text-base sm:text-lg font-black text-[#0f0f0f]">
                Place Desk QR Stickers
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Download the Master Desk QR PDF from the branch dashboard and paste each numbered QR
                label onto its corresponding study desk.
              </p>
            </div>

            <div className="border border-slate-200 rounded-2xl p-6 space-y-2.5 bg-[#f7f9fa]">
              <p className="text-xs font-bold text-slate-500 tabular-nums">Step 03</p>
              <h3 className="font-display text-base sm:text-lg font-black text-[#0f0f0f]">
                Track Live Attendance &amp; Renewals
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Students check in and out on the mobile QR scanner using their 4-digit PIN while
                the dashboard updates seat occupancy, attendance hours, and upcoming fee renewals.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Quiet Semantic Footer */}
      <footer className="bg-white border-t border-slate-200 py-8 mt-auto">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-slate-500">
          <div className="space-y-1">
            <div className="flex items-center gap-2 font-display text-sm font-black text-[#0f0f0f]">
              <EkaSigmaIcon className="w-5 h-5" />
              <EkaWordmark />
            </div>
            <p className="font-medium text-slate-500">
              Smart seat allocation, QR attendance, and digital fee receipts for study libraries.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-5 font-semibold">
            <a href="#portal-access" className="hover:text-[#0f0f0f] transition-colors">
              Portal Login
            </a>
            {onOpenScanner && (
              <button
                type="button"
                onClick={() => {
                  playSound('pop');
                  onOpenScanner();
                }}
                className="hover:text-[#0f0f0f] transition-colors cursor-pointer"
              >
                Desk QR Scanner
              </button>
            )}
            <span className="text-slate-400">
              &copy; {new Date().getFullYear()} Ekā Study Library Management
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
};
