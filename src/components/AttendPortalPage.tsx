/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState, useRef } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock,
  KeyRound,
  Loader2,
  ShieldCheck,
} from 'lucide-react';
import { AttendCheckResponse, PublicAttendLibraryInfo } from '../types/database';
import { getStoredSupabaseConfig } from '../lib/supabase';
import { playSound } from '../lib/utils';
import { EkaSigmaIcon, EkaWordmark } from './EkaLogoMark';

interface AttendPortalPageProps {
  libraryKey: string;
  onNavigateHome: () => void;
}

function getSupabaseHeaders(): Record<string, string> {
  const cfg = getStoredSupabaseConfig();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (cfg?.url && cfg?.anonKey) {
    headers['x-supabase-url'] = cfg.url;
    headers['x-supabase-key'] = cfg.anonKey;
  }
  return headers;
}

function formatDurationLabel(minutes: number | null): string {
  if (!minutes || minutes <= 0) return '—';
  const hrs = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (hrs === 0) return `${mins}m`;
  if (mins === 0) return `${hrs}h`;
  return `${hrs}h ${mins}m`;
}

export const AttendPortalPage: React.FC<AttendPortalPageProps> = ({
  libraryKey,
  onNavigateHome,
}) => {
  const [library, setLibrary] = useState<PublicAttendLibraryInfo | null>(null);
  const [loadingLib, setLoadingLib] = useState(true);
  const [libError, setLibError] = useState('');

  const [pin, setPin] = useState('');
  const [libraryPasscode, setLibraryPasscode] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [errorCode, setErrorCode] = useState('');
  const [errorShiftWindow, setErrorShiftWindow] = useState('');
  const [cooldownLeft, setCooldownLeft] = useState(0);

  const [confirmation, setConfirmation] = useState<AttendCheckResponse | null>(null);

  const pinRef = useRef<HTMLInputElement | null>(null);

  // Load library public metadata from /api/attend/library
  useEffect(() => {
    const cleanKey = libraryKey.trim();
    if (!cleanKey) {
      setLoadingLib(false);
      setLibError('Missing library code in this QR link. Please scan the Library QR at the entrance.');
      return;
    }
    let cancelled = false;
    setLoadingLib(true);
    setLibError('');

    fetch(`/api/attend/library?lib=${encodeURIComponent(cleanKey)}`, {
      headers: getSupabaseHeaders(),
    })
      .then(async (res) => {
        const payload = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(payload?.error || 'Library could not be found for this QR code.');
        }
        return payload;
      })
      .then((data) => {
        if (!cancelled && data?.library) {
          setLibrary(data.library as PublicAttendLibraryInfo);
        }
      })
      .catch((err: any) => {
        if (!cancelled) {
          setLibError(err?.message || 'Unable to load library details.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingLib(false);
      });

    return () => {
      cancelled = true;
    };
  }, [libraryKey]);

  // Countdown timer for 60s duplicate-tap cooldown or rate-limit wait
  useEffect(() => {
    if (cooldownLeft <= 0) return;
    const timer = window.setInterval(() => {
      setCooldownLeft((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownLeft]);

  // Auto-focus the 4-digit passcode input once the library metadata loads
  useEffect(() => {
    if (!loadingLib && !libError && !confirmation) {
      const timer = window.setTimeout(() => pinRef.current?.focus(), 80);
      return () => window.clearTimeout(timer);
    }
  }, [loadingLib, libError, confirmation]);

  /**
   * Automatic Check-In / Check-Out immediately after PIN verification:
   * - Open session today (IST) -> Check-Out (never restricted by shift end time)
   * - Otherwise -> validate shift window (IST) & expiry -> Check-In
   */
  const handleVerifyAndMark = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || cooldownLeft > 0) return;
    setErrorMsg('');
    setErrorCode('');
    setErrorShiftWindow('');

    const cleanPin = pin.trim();
    if (!/^\d{4}$/.test(cleanPin)) {
      setErrorMsg('Enter your valid 4-digit passcode (PIN).');
      return;
    }
    if (library?.hasLibraryPasscode && !libraryPasscode.trim()) {
      setErrorMsg('Enter the Library Entry Passcode posted at the entrance.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/attend/check', {
        method: 'POST',
        headers: getSupabaseHeaders(),
        body: JSON.stringify({
          lib: library?.id || libraryKey.trim(),
          pin: cleanPin,
          libraryPasscode: libraryPasscode.trim(),
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (payload?.retryAfterSeconds) {
          setCooldownLeft(Number(payload.retryAfterSeconds) || 0);
        }
        if (payload?.code) {
          setErrorCode(String(payload.code));
        }
        if (payload?.shiftWindow) {
          setErrorShiftWindow(String(payload.shiftWindow));
        }
        playSound('click');
        setErrorMsg(payload?.error || 'Could not verify your passcode. Please try again.');
        return;
      }

      const result = payload as AttendCheckResponse;
      setConfirmation(result);
      setCooldownLeft(result.cooldownSeconds || 60);
      playSound('success');
    } catch {
      playSound('click');
      setErrorMsg('Network issue. Please check your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReset = () => {
    setConfirmation(null);
    setPin('');
    setErrorMsg('');
    setErrorCode('');
    setErrorShiftWindow('');
    window.setTimeout(() => pinRef.current?.focus(), 60);
  };

  return (
    <div className="min-h-[100dvh] w-full bg-slate-50 text-slate-900 flex flex-col">
      {/* Minimal clean header with Sigma (Σ) mark */}
      <header className="w-full px-4 pt-4 pb-3 flex items-center justify-between max-w-md mx-auto">
        <button
          type="button"
          onClick={onNavigateHome}
          className="inline-flex items-center gap-2 text-sm font-bold text-slate-700 hover:text-slate-900 min-h-[44px] px-2 -ml-2 rounded-xl cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4 text-slate-500" />
          <span className="inline-flex items-center gap-1.5">
            <EkaSigmaIcon className="w-5 h-5" />
            <EkaWordmark className="text-lg" />
          </span>
        </button>
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-500">
          <ShieldCheck className="w-4 h-4 text-emerald-600" />
          <span>Self Check-In</span>
        </div>
      </header>

      <main className="flex-1 w-full max-w-md mx-auto px-4 pb-8 flex flex-col justify-center">
        {loadingLib ? (
          <div className="bg-white rounded-3xl border border-slate-200/80 shadow-sm p-8 text-center flex flex-col items-center gap-3">
            <Loader2 className="w-7 h-7 animate-spin text-emerald-600" />
            <p className="text-sm font-semibold text-slate-600">Loading library portal...</p>
          </div>
        ) : libError ? (
          <div className="bg-white rounded-3xl border border-slate-200/80 shadow-sm p-6 text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 mx-auto flex items-center justify-center">
              <AlertCircle className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <h1 className="font-display text-lg font-extrabold text-slate-900">
                Library QR Not Recognized
              </h1>
              <p className="text-sm text-slate-600 leading-relaxed">{libError}</p>
            </div>
            <button
              type="button"
              onClick={onNavigateHome}
              className="w-full min-h-[48px] rounded-2xl bg-slate-900 text-white text-sm font-bold hover:bg-slate-800 transition cursor-pointer"
            >
              Return Home
            </button>
          </div>
        ) : (
          <div className="bg-white rounded-3xl border border-slate-200/90 shadow-sm overflow-hidden">
            {/* Library identity band */}
            <div className="px-6 pt-6 pb-5 border-b border-slate-100">
              <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                Library Attendance
              </p>
              <h1 className="font-display text-2xl font-extrabold text-slate-900 leading-tight mt-0.5">
                {library?.name || 'Ekā Library'}
              </h1>
              {library?.location && (
                <p className="text-xs font-medium text-slate-500 mt-1">{library.location}</p>
              )}
            </div>

            {confirmation ? (
              /* Automatic Confirmation Receipt Screen */
              <div className="p-6 space-y-5">
                <div className="flex flex-col items-center text-center gap-3">
                  <div
                    className={`w-16 h-16 rounded-full flex items-center justify-center ${
                      confirmation.action === 'check_in'
                        ? 'bg-emerald-50 text-emerald-600'
                        : 'bg-indigo-50 text-indigo-600'
                    }`}
                  >
                    <CheckCircle2 className="w-9 h-9" />
                  </div>
                  <div>
                    <h2 className="font-display text-xl font-extrabold text-slate-900">
                      {confirmation.action === 'check_in'
                        ? 'Checked In Successfully'
                        : 'Checked Out Successfully'}
                    </h2>
                    <p className="text-sm font-medium text-slate-600 mt-1">
                      {confirmation.studentName} · Seat {confirmation.seatNumber || '—'} ·{' '}
                      {confirmation.shift}
                    </p>
                  </div>
                </div>

                <div className="rounded-2xl bg-slate-50 p-4 divide-y divide-slate-200/70">
                  <div className="flex items-center justify-between py-2 text-sm">
                    <span className="text-slate-500 font-medium">Check-In</span>
                    <span className="font-bold text-slate-900 tabular-nums">
                      {confirmation.checkInLabel || '—'}
                    </span>
                  </div>
                  {confirmation.action === 'check_out' && (
                    <>
                      <div className="flex items-center justify-between py-2 text-sm">
                        <span className="text-slate-500 font-medium">Check-Out</span>
                        <span className="font-bold text-slate-900 tabular-nums">
                          {confirmation.checkOutLabel || '—'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between py-2 text-sm">
                        <span className="text-slate-500 font-medium">Study Duration</span>
                        <span className="font-bold text-indigo-700 tabular-nums">
                          {formatDurationLabel(confirmation.durationMinutes)}
                        </span>
                      </div>
                    </>
                  )}
                </div>

                <button
                  type="button"
                  onClick={handleReset}
                  className="w-full min-h-[50px] rounded-2xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-bold transition cursor-pointer"
                >
                  Done / Next Student
                </button>
              </div>
            ) : (
              /* Single-Step Passcode-Only Auto Check-In / Check-Out Form */
              <form onSubmit={(e) => void handleVerifyAndMark(e)} className="p-6 space-y-4">
                <div>
                  <label
                    htmlFor="attend-pin"
                    className="block text-xs font-bold text-slate-700 mb-2 text-center"
                  >
                    4-Digit Passcode (PIN)
                  </label>
                  <div className="relative">
                    <KeyRound className="w-5 h-5 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
                    <input
                      ref={pinRef}
                      id="attend-pin"
                      type="password"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={4}
                      autoComplete="one-time-code"
                      placeholder="••••"
                      value={pin}
                      onChange={(e) => {
                        setPin(e.target.value.replace(/\D/g, '').slice(0, 4));
                        if (errorMsg) {
                          setErrorMsg('');
                          setErrorCode('');
                          setErrorShiftWindow('');
                        }
                      }}
                      className="w-full min-h-[58px] pl-12 pr-12 rounded-2xl border border-slate-300 focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100 focus:outline-hidden text-2xl text-center font-extrabold tracking-[0.45em] text-slate-900 bg-white tabular-nums placeholder:tracking-[0.28em] placeholder:text-slate-400"
                    />
                  </div>
                  <p className="text-[11px] text-center text-slate-500 mt-2 font-medium">
                    Automatically records your Check-In or Check-Out (IST).
                  </p>
                </div>

                {library?.hasLibraryPasscode && (
                  <div>
                    <label
                      htmlFor="attend-lib-code"
                      className="block text-xs font-bold text-slate-700 mb-1.5"
                    >
                      Library Entry Passcode
                    </label>
                    <input
                      id="attend-lib-code"
                      type="password"
                      autoComplete="off"
                      placeholder="Posted at Entrance / Hall"
                      value={libraryPasscode}
                      onChange={(e) => {
                        setLibraryPasscode(e.target.value);
                        if (errorMsg) {
                          setErrorMsg('');
                          setErrorCode('');
                          setErrorShiftWindow('');
                        }
                      }}
                      className="w-full min-h-[48px] px-4 rounded-2xl border border-slate-300 focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100 focus:outline-hidden text-sm font-bold text-slate-900 bg-white"
                    />
                  </div>
                )}

                {errorMsg && (
                  <div
                    role="alert"
                    className={`rounded-2xl px-4 py-3 text-xs font-semibold flex items-start gap-2.5 border ${
                      errorCode === 'OUTSIDE_SHIFT'
                        ? 'bg-amber-50 border-amber-200 text-amber-900'
                        : 'bg-rose-50 border-rose-200 text-rose-700'
                    }`}
                  >
                    {errorCode === 'OUTSIDE_SHIFT' ? (
                      <Clock className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                    ) : (
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    )}
                    <div className="space-y-0.5">
                      {errorCode === 'OUTSIDE_SHIFT' && (
                        <p className="font-extrabold">Outside Your Shift Window</p>
                      )}
                      <p className="leading-relaxed">{errorMsg}</p>
                      {errorCode === 'OUTSIDE_SHIFT' && errorShiftWindow && (
                        <p className="text-[11px] opacity-80">
                          Assigned window: {errorShiftWindow} IST
                        </p>
                      )}
                    </div>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting || cooldownLeft > 0}
                  className="w-full min-h-[52px] rounded-2xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-extrabold flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed mt-2"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Marking attendance...</span>
                    </>
                  ) : cooldownLeft > 0 ? (
                    <span className="tabular-nums">Try again in {cooldownLeft}s</span>
                  ) : (
                    <>
                      <span>Mark Attendance</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </form>
            )}
          </div>
        )}

        <p className="text-[11px] text-center text-slate-400 font-medium mt-5">
          Single Library QR · Auto Check-In &amp; Check-Out with your 4-digit passcode
        </p>
      </main>
    </div>
  );
};
