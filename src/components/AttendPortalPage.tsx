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
  LogIn,
  LogOut,
  MapPin,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import {
  AttendCheckResponse,
  AttendStudentPreview,
  PublicAttendLibraryInfo,
} from '../types/database';
import { getStoredSupabaseConfig } from '../lib/supabase';
import { playSound } from '../lib/utils';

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

async function getOptionalCoordinates(): Promise<{ lat: number; lng: number } | null> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return null;
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: { lat: number; lng: number } | null) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const timer = window.setTimeout(() => finish(null), 3500);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        window.clearTimeout(timer);
        if (
          Number.isFinite(pos.coords.latitude) &&
          Number.isFinite(pos.coords.longitude)
        ) {
          finish({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        } else {
          finish(null);
        }
      },
      () => {
        window.clearTimeout(timer);
        finish(null);
      },
      { enableHighAccuracy: true, timeout: 3000, maximumAge: 60000 }
    );
  });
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

  const [identifier, setIdentifier] = useState('');
  const [pin, setPin] = useState('');
  const [libraryPasscode, setLibraryPasscode] = useState('');

  const [lookingUp, setLookingUp] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [cooldownLeft, setCooldownLeft] = useState(0);

  const [preview, setPreview] = useState<AttendStudentPreview | null>(null);
  const [confirmation, setConfirmation] = useState<AttendCheckResponse | null>(null);

  const identifierRef = useRef<HTMLInputElement | null>(null);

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

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    const cleanId = identifier.trim();
    const cleanPin = pin.trim();
    if (!cleanId) {
      setErrorMsg('Enter your Student Code, Roll No., Seat No., or last 4 phone digits.');
      return;
    }
    if (!/^[1-9]\d{3}$/.test(cleanPin)) {
      setErrorMsg('Enter your valid 4-digit Passcode (PIN).');
      return;
    }
    if (library?.hasLibraryPasscode && !libraryPasscode.trim()) {
      setErrorMsg('Enter the Library Attendance Passcode posted at the entrance.');
      return;
    }

    setLookingUp(true);
    try {
      const res = await fetch('/api/attend/lookup', {
        method: 'POST',
        headers: getSupabaseHeaders(),
        body: JSON.stringify({
          lib: library?.id || libraryKey.trim(),
          identifier: cleanId,
          pin: cleanPin,
          libraryPasscode: libraryPasscode.trim(),
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (payload?.retryAfterSeconds) {
          setCooldownLeft(Number(payload.retryAfterSeconds) || 0);
        }
        playSound('click');
        setErrorMsg(payload?.error || 'Could not verify your details. Please try again.');
        return;
      }

      if (payload?.library) {
        setLibrary(payload.library as PublicAttendLibraryInfo);
      }
      const nextPreview = payload?.student as AttendStudentPreview;
      setPreview(nextPreview);
      if (nextPreview?.cooldownSeconds > 0) {
        setCooldownLeft(nextPreview.cooldownSeconds);
      } else {
        setCooldownLeft(0);
      }
      playSound('pop');
    } catch {
      playSound('click');
      setErrorMsg('Network issue. Please check your connection and try again.');
    } finally {
      setLookingUp(false);
    }
  };

  const handleConfirmCheck = async () => {
    if (!preview || submitting || cooldownLeft > 0 || preview.subscriptionExpired) return;
    setErrorMsg('');
    setSubmitting(true);

    try {
      // Optional library-radius check (gracefully falls back to null if permission denied)
      const coords = library?.hasGeofence ? await getOptionalCoordinates() : null;

      const res = await fetch('/api/attend/check', {
        method: 'POST',
        headers: getSupabaseHeaders(),
        body: JSON.stringify({
          lib: library?.id || libraryKey.trim(),
          identifier: identifier.trim(),
          pin: pin.trim(),
          libraryPasscode: libraryPasscode.trim(),
          ...(coords ? { lat: coords.lat, lng: coords.lng } : {}),
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (payload?.retryAfterSeconds) {
          setCooldownLeft(Number(payload.retryAfterSeconds) || 0);
        }
        playSound('click');
        setErrorMsg(payload?.error || 'Unable to mark attendance. Please try again.');
        return;
      }

      const result = payload as AttendCheckResponse;
      setConfirmation(result);
      setCooldownLeft(result.cooldownSeconds || 60);
      playSound('success');
    } catch {
      playSound('click');
      setErrorMsg('Network error while recording attendance. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReset = () => {
    setConfirmation(null);
    setPreview(null);
    setIdentifier('');
    setPin('');
    setErrorMsg('');
    window.setTimeout(() => identifierRef.current?.focus(), 60);
  };

  const handleEditDetails = () => {
    setPreview(null);
    setErrorMsg('');
  };

  return (
    <div className="min-h-[100dvh] w-full bg-slate-50 text-slate-900 flex flex-col">
      {/* Minimal clean header */}
      <header className="w-full px-4 pt-4 pb-3 flex items-center justify-between max-w-md mx-auto">
        <button
          type="button"
          onClick={onNavigateHome}
          className="inline-flex items-center gap-1.5 text-sm font-bold text-slate-600 hover:text-slate-900 min-h-[44px] px-2 -ml-2 rounded-xl cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Ekā</span>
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
              {(library?.location || library?.hasGeofence) && (
                <p className="text-xs font-medium text-slate-500 mt-1.5 flex items-center gap-1.5 flex-wrap">
                  {library?.location && <span>{library.location}</span>}
                  {library?.location && library?.hasGeofence && <span>·</span>}
                  {library?.hasGeofence && (
                    <span className="inline-flex items-center gap-1 text-slate-500">
                      <MapPin className="w-3.5 h-3.5 text-slate-400" />
                      Optional location check ({library.geofenceRadiusM}m)
                    </span>
                  )}
                </p>
              )}
            </div>

            {/* STEP 3: Confirmation Screen */}
            {confirmation ? (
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

                {confirmation.locationStatus === 'verified' && confirmation.distanceMeters !== null && (
                  <p className="text-xs text-center text-emerald-700 font-medium flex items-center justify-center gap-1">
                    <MapPin className="w-3.5 h-3.5" />
                    Verified inside library ({confirmation.distanceMeters}m away)
                  </p>
                )}
                {confirmation.locationStatus === 'skipped_unavailable' && (
                  <p className="text-xs text-center text-slate-500 font-medium">
                    Location permission unavailable · Attendance recorded safely.
                  </p>
                )}

                <button
                  type="button"
                  onClick={handleReset}
                  className="w-full min-h-[50px] rounded-2xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-bold transition cursor-pointer"
                >
                  Done / Next Student
                </button>
              </div>
            ) : preview ? (
              /* STEP 2: Preview Current State BEFORE Submitting */
              <div className="p-6 space-y-5">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-500 flex items-center gap-1">
                      <UserCheck className="w-3.5 h-3.5 text-emerald-600" />
                      Verified Student
                    </p>
                    <h2 className="font-display text-xl font-extrabold text-slate-900 truncate mt-0.5">
                      {preview.name}
                    </h2>
                    <p className="text-xs font-semibold text-slate-500 mt-0.5 tabular-nums">
                      Seat {preview.seatNumber || '—'} · {preview.shift}
                      {preview.phoneLast4 ? ` · ••••${preview.phoneLast4}` : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleEditDetails}
                    className="text-xs font-bold text-slate-500 hover:text-slate-900 min-h-[44px] px-2 cursor-pointer shrink-0"
                  >
                    Change
                  </button>
                </div>

                {/* Live status banner */}
                <div
                  className={`rounded-2xl p-4 border ${
                    preview.subscriptionExpired
                      ? 'bg-rose-50 border-rose-200 text-rose-800'
                      : preview.isCheckedInToday
                      ? 'bg-amber-50 border-amber-200 text-amber-900'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <Clock className="w-5 h-5 shrink-0" />
                    <div>
                      <p className="text-sm font-extrabold">
                        {preview.subscriptionExpired
                          ? 'Membership Expired'
                          : preview.isCheckedInToday
                          ? `Checked-In since ${preview.checkInLabel || 'today'}`
                          : 'Not checked in today'}
                      </p>
                      <p className="text-xs opacity-85 mt-0.5">
                        {preview.subscriptionExpired
                          ? `Expired on ${preview.subscriptionEnd}. Please renew at the desk.`
                          : preview.isCheckedInToday
                          ? 'Tap below to record your Check-Out time.'
                          : 'Tap below to start today’s study session.'}
                      </p>
                    </div>
                  </div>
                </div>

                {errorMsg && (
                  <div
                    role="alert"
                    className="rounded-2xl bg-rose-50 border border-rose-200 px-4 py-3 text-xs font-semibold text-rose-700 flex items-start gap-2"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                <button
                  type="button"
                  disabled={submitting || cooldownLeft > 0 || preview.subscriptionExpired}
                  onClick={() => void handleConfirmCheck()}
                  className={`w-full min-h-[54px] rounded-2xl text-white text-base font-extrabold flex items-center justify-center gap-2 shadow-sm transition cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
                    preview.nextAction === 'check_out'
                      ? 'bg-indigo-600 hover:bg-indigo-700'
                      : 'bg-emerald-600 hover:bg-emerald-700'
                  }`}
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-5 h-5 animate-spin" />
                      <span>Recording...</span>
                    </>
                  ) : cooldownLeft > 0 ? (
                    <span className="tabular-nums">Please wait {cooldownLeft}s</span>
                  ) : preview.nextAction === 'check_out' ? (
                    <>
                      <LogOut className="w-5 h-5" />
                      <span>Check Out Now</span>
                    </>
                  ) : (
                    <>
                      <LogIn className="w-5 h-5" />
                      <span>Check In Now</span>
                    </>
                  )}
                </button>

                {library?.hasGeofence && (
                  <p className="text-[11px] text-center text-slate-500">
                    Checks your approximate library distance if permission is granted.
                  </p>
                )}
              </div>
            ) : (
              /* STEP 1: Enter Identifier + 4-Digit Passcode (PIN) */
              <form onSubmit={(e) => void handleLookup(e)} className="p-6 space-y-4">
                <div>
                  <label
                    htmlFor="attend-identifier"
                    className="block text-xs font-bold text-slate-700 mb-1.5"
                  >
                    Student Code / Roll No. / Seat or Last 4 Phone Digits
                  </label>
                  <input
                    ref={identifierRef}
                    id="attend-identifier"
                    type="text"
                    autoComplete="off"
                    placeholder="e.g. A-12, 12, or 4821"
                    value={identifier}
                    onChange={(e) => {
                      setIdentifier(e.target.value);
                      if (errorMsg) setErrorMsg('');
                    }}
                    className="w-full min-h-[50px] px-4 rounded-2xl border border-slate-300 focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100 focus:outline-hidden text-base font-bold text-slate-900 bg-white placeholder:font-medium placeholder:text-slate-400"
                  />
                </div>

                <div>
                  <label
                    htmlFor="attend-pin"
                    className="block text-xs font-bold text-slate-700 mb-1.5"
                  >
                    4-Digit Passcode (PIN)
                  </label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
                    <input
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
                        if (errorMsg) setErrorMsg('');
                      }}
                      className="w-full min-h-[50px] pl-11 pr-4 rounded-2xl border border-slate-300 focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100 focus:outline-hidden text-xl font-extrabold tracking-[0.35em] text-slate-900 bg-white tabular-nums placeholder:tracking-[0.2em] placeholder:text-slate-400"
                    />
                  </div>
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
                        if (errorMsg) setErrorMsg('');
                      }}
                      className="w-full min-h-[48px] px-4 rounded-2xl border border-slate-300 focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100 focus:outline-hidden text-sm font-bold text-slate-900 bg-white"
                    />
                  </div>
                )}

                {errorMsg && (
                  <div
                    role="alert"
                    className="rounded-2xl bg-rose-50 border border-rose-200 px-4 py-3 text-xs font-semibold text-rose-700 flex items-start gap-2"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={lookingUp || cooldownLeft > 0}
                  className="w-full min-h-[52px] rounded-2xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-extrabold flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed mt-2"
                >
                  {lookingUp ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Checking status...</span>
                    </>
                  ) : cooldownLeft > 0 ? (
                    <span className="tabular-nums">Try again in {cooldownLeft}s</span>
                  ) : (
                    <>
                      <span>Check Status &amp; Continue</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </form>
            )}
          </div>
        )}

        <p className="text-[11px] text-center text-slate-400 font-medium mt-5">
          Single Library QR · Check-In &amp; Check-Out with your 4-digit PIN
        </p>
      </main>
    </div>
  );
};
