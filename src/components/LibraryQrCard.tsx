/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import QRCode from 'qrcode';
import { jsPDF } from 'jspdf';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  Lock,
  MapPin,
  Printer,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import { Library, PublicAttendLibraryInfo } from '../types/database';
import {
  CANONICAL_QR_ORIGIN,
  DEFAULT_GEOFENCE_RADIUS_M,
  MAX_GEOFENCE_RADIUS_M,
  MIN_GEOFENCE_RADIUS_M,
  buildSingleLibraryAttendUrl,
  slugifyLibraryName,
} from '../lib/attendanceHelpers';
import { getStoredSupabaseConfig } from '../lib/supabase';
import { playSound } from '../lib/utils';
import { EkaSigmaIcon, EkaWordmark } from './EkaLogoMark';

interface LibraryQrCardProps {
  library: Library;
  ownerCode: string;
  onLibrarySettingsUpdated?: (info: PublicAttendLibraryInfo) => void;
}

function getRequestHeaders(): Record<string, string> {
  const cfg = getStoredSupabaseConfig();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (cfg?.url && cfg?.anonKey) {
    headers['x-supabase-url'] = cfg.url;
    headers['x-supabase-key'] = cfg.anonKey;
  }
  return headers;
}

const PRINT_NOTICE_LINE = 'All students are requested to check in and check out.';

const PRINT_STEPS = [
  'Scan this QR code with any phone camera or Google Lens.',
  'Enter your 4-digit passcode (PIN).',
  'Tap Check In when you arrive and Check Out when you leave.',
];

export const LibraryQrCard: React.FC<LibraryQrCardProps> = ({
  library,
  ownerCode,
  onLibrarySettingsUpdated,
}) => {
  const [info, setInfo] = useState<PublicAttendLibraryInfo | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [showSettings, setShowSettings] = useState(false);

  // Settings form state
  const [slugInput, setSlugInput] = useState(library.qr_code || library.slug || '');
  const [passcodeInput, setPasscodeInput] = useState('');
  const [radiusInput, setRadiusInput] = useState(
    String(library.geofence_radius_m || DEFAULT_GEOFENCE_RADIUS_M)
  );
  const [capturingGps, setCapturingGps] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsMsg, setSettingsMsg] = useState<{ type: 'ok' | 'err' | 'warn'; text: string } | null>(
    null
  );

  // Load current public attendance settings from backend
  useEffect(() => {
    const initialLookup = (library.qr_code || library.slug || library.id || '').trim();
    if (!initialLookup) return;
    let cancelled = false;
    fetch(`/api/attend/library?lib=${encodeURIComponent(initialLookup)}`, {
      headers: getRequestHeaders(),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data?.library) {
          const loaded = data.library as PublicAttendLibraryInfo;
          setInfo(loaded);
          setSlugInput(loaded.qrCode || loaded.slug || '');
          if (loaded.geofenceRadiusM) {
            setRadiusInput(String(loaded.geofenceRadiusM));
          }
        }
      })
      .catch(() => null);
    return () => {
      cancelled = true;
    };
  }, [library.id, library.slug, library.qr_code]);

  const activeKey = useMemo(
    () =>
      (
        info?.qrCode ||
        info?.slug ||
        library.qr_code ||
        library.slug ||
        info?.id ||
        library.id ||
        ''
      ).trim(),
    [info?.qrCode, info?.slug, info?.id, library.qr_code, library.slug, library.id]
  );

  // Always use https://ekalibrary.xyz/attend?lib=<library_code> (never *.vercel.app)
  const attendUrl = useMemo(
    () => buildSingleLibraryAttendUrl(CANONICAL_QR_ORIGIN, activeKey),
    [activeKey]
  );

  // Render single high-contrast Level-H QR code client-side
  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(attendUrl, {
      errorCorrectionLevel: 'H',
      margin: 2,
      width: 640,
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [attendUrl]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(attendUrl);
      setCopied(true);
      playSound('success');
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      playSound('click');
    }
  };

  /**
   * Exports a clean 1-up A4 portrait PDF (1 centered QR per sheet).
   * Owners print 2 copies from their printer dialog (one for Gate, one for Hall).
   */
  const handleDownloadPosterPdf = async () => {
    if (!qrDataUrl || downloadingPdf) return;
    setDownloadingPdf(true);
    playSound('pop');
    try {
      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const pageW = 210;
      const pageH = 297;
      const cardX = 16;
      const cardY = 16;
      const cardW = pageW - 32;
      const cardH = pageH - 32;

      // Outer poster border
      doc.setDrawColor(15, 23, 42);
      doc.setLineWidth(0.9);
      doc.roundedRect(cardX, cardY, cardW, cardH, 8, 8);

      // Brand header: crisp black geometric Sigma (Σ) vector logo + Ekā wordmark
      const cx = pageW / 2;
      const boxSize = 20;
      const boxY = cardY + 14;
      const logoCy = boxY + boxSize / 2;
      doc.setFillColor(255, 255, 255);
      doc.setDrawColor(15, 15, 15);
      doc.setLineWidth(0.7);
      doc.roundedRect(cx - boxSize / 2, boxY, boxSize, boxSize, 4, 4, 'FD');

      // Exact polygon from EkaSigmaIcon (viewBox 0 0 64 64)
      const sigmaScale = 19 / 64;
      const sigmaSegments: Array<[number, number]> = [
        [36, 0],
        [0, 10],
        [-6.5, 0],
        [0, -3.5],
        [-19, 0],
        [12, 15.5],
        [-12, 15.5],
        [19, 0],
        [0, -3.5],
        [6.5, 0],
        [0, 10],
        [-36, 0],
        [0, -5.5],
        [13.5, -16.5],
        [-13.5, -16.5],
      ];
      doc.setFillColor(15, 15, 15);
      doc.lines(
        sigmaSegments,
        cx - 18 * sigmaScale,
        logoCy - 22 * sigmaScale,
        [sigmaScale, sigmaScale],
        'F',
        true
      );

      doc.setTextColor(15, 23, 42);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(22);
      doc.text('Eka', cx - 1, cardY + 46, { align: 'center' });
      doc.setFillColor(229, 57, 53);
      doc.rect(cx + 1.8, cardY + 40.3, 4.4, 0.9, 'F');

      // Subtle divider
      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.4);
      doc.line(cardX + 26, cardY + 52, cardX + cardW - 26, cardY + 52);

      // Library Name + Location
      doc.setTextColor(15, 23, 42);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(30);
      doc.text(String(library.name || 'Library'), cx, cardY + 67, {
        align: 'center',
        maxWidth: cardW - 24,
      });

      if (library.location) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(13);
        doc.setTextColor(71, 85, 105);
        doc.text(String(library.location), cx, cardY + 75, {
          align: 'center',
          maxWidth: cardW - 24,
        });
      }

      // Notice line
      const noticeY = library.location ? cardY + 90 : cardY + 84;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(14);
      doc.setTextColor(5, 150, 105);
      doc.text(PRINT_NOTICE_LINE, cx, noticeY, {
        align: 'center',
        maxWidth: cardW - 24,
      });

      // ONE centered, medium-sized scannable QR code
      const qrSize = 78;
      const qrX = cx - qrSize / 2;
      const qrY = noticeY + 11;
      doc.setFillColor(255, 255, 255);
      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.6);
      doc.roundedRect(qrX - 6, qrY - 6, qrSize + 12, qrSize + 12, 5, 5, 'FD');
      doc.addImage(qrDataUrl, 'PNG', qrX, qrY, qrSize, qrSize);

      // Step-by-Step Instructions
      const stepsTitleY = qrY + qrSize + 20;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(13);
      doc.setTextColor(15, 23, 42);
      doc.text('HOW TO MARK ATTENDANCE', cx, stepsTitleY, { align: 'center' });

      const listX = cardX + 22;
      let stepY = stepsTitleY + 10;
      doc.setFontSize(12);
      PRINT_STEPS.forEach((step, idx) => {
        doc.setFillColor(15, 23, 42);
        doc.circle(listX + 3.5, stepY - 1.2, 4.2, 'F');
        doc.setTextColor(255, 255, 255);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(10.5);
        doc.text(String(idx + 1), listX + 3.5, stepY + 0.1, { align: 'center' });

        doc.setTextColor(30, 41, 59);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(11.5);
        const wrapped = doc.splitTextToSize(step, cardW - 58);
        doc.text(wrapped, listX + 12, stepY);
        stepY += Math.max(11, wrapped.length * 6.5 + 3);
      });

      // Footer URL line (strictly https://ekalibrary.xyz/attend?lib=...)
      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.4);
      doc.line(cardX + 20, cardY + cardH - 22, cardX + cardW - 20, cardY + cardH - 22);

      doc.setFont('courier', 'normal');
      doc.setFontSize(9.5);
      doc.setTextColor(71, 85, 105);
      doc.text(attendUrl, cx, cardY + cardH - 13, {
        align: 'center',
        maxWidth: cardW - 24,
      });

      const safeFile = slugifyLibraryName(library.name || 'library') || 'library';
      doc.save(`${safeFile}-attendance-qr-a4.pdf`);
      playSound('success');
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handleDownloadPng = () => {
    if (!qrDataUrl) return;
    const link = document.createElement('a');
    const safeFile = slugifyLibraryName(library.name || 'library') || 'library';
    link.href = qrDataUrl;
    link.download = `${safeFile}-attendance-qr.png`;
    link.click();
    playSound('success');
  };

  const handlePrint = () => {
    if (typeof document === 'undefined') return;
    document.body.classList.add('eka-printing-library-qr');
    const cleanup = () => {
      document.body.classList.remove('eka-printing-library-qr');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.setTimeout(() => {
      window.print();
      window.setTimeout(cleanup, 1000);
    }, 60);
  };

  const handleSaveSettings = async (extraPatch: Record<string, unknown> = {}) => {
    setSavingSettings(true);
    setSettingsMsg(null);
    try {
      const payload: Record<string, unknown> = {
        authCode: ownerCode,
        slug: slugInput.trim(),
        qrCode: slugInput.trim(),
        geofenceRadiusM: Math.min(
          MAX_GEOFENCE_RADIUS_M,
          Math.max(MIN_GEOFENCE_RADIUS_M, Number(radiusInput) || DEFAULT_GEOFENCE_RADIUS_M)
        ),
        ...extraPatch,
      };
      if (passcodeInput.trim()) {
        payload.attendancePasscode = passcodeInput.trim();
      }
      const res = await fetch(`/api/library/${encodeURIComponent(library.id)}/attendance-settings`, {
        method: 'PATCH',
        headers: getRequestHeaders(),
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || 'Could not save attendance settings.');
      }
      if (data?.library) {
        const updated = data.library as PublicAttendLibraryInfo;
        setInfo(updated);
        setSlugInput(updated.qrCode || updated.slug || '');
        setPasscodeInput('');
        onLibrarySettingsUpdated?.(updated);
      }
      setSettingsMsg(
        data?.warning
          ? { type: 'warn', text: String(data.warning) }
          : { type: 'ok', text: 'Attendance QR settings saved.' }
      );
      playSound('success');
    } catch (err: any) {
      setSettingsMsg({ type: 'err', text: err?.message || 'Unable to save settings.' });
      playSound('click');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleCaptureGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setSettingsMsg({ type: 'err', text: 'Geolocation is not supported in this browser.' });
      return;
    }
    setCapturingGps(true);
    setSettingsMsg(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCapturingGps(false);
        void handleSaveSettings({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          geofenceRadiusM: Number(radiusInput) || DEFAULT_GEOFENCE_RADIUS_M,
        });
      },
      () => {
        setCapturingGps(false);
        setSettingsMsg({
          type: 'err',
          text: 'Location permission denied. Allow location access to set an optional library radius.',
        });
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  // Dedicated 1-up A4 Portrait Print Portal (hidden on screen, sole content during Print)
  const printSheetPortal =
    typeof document !== 'undefined'
      ? createPortal(
          <div className="print-library-qr-sheet" aria-hidden="true">
            <div className="w-[184mm] min-h-[268mm] mx-auto border-[3px] border-slate-900 rounded-[24px] px-12 py-12 flex flex-col items-center justify-between text-center bg-white">
              {/* Brand Logo + Brand Name */}
              <div className="flex flex-col items-center gap-3">
                <div className="w-16 h-16 rounded-2xl border-2 border-slate-900 flex items-center justify-center bg-white">
                  <EkaSigmaIcon className="w-10 h-10" />
                </div>
                <EkaWordmark className="text-4xl" />
                <div className="w-24 h-px bg-slate-200 mt-1" />
              </div>

              {/* Library Name + Notice Line */}
              <div className="space-y-2.5 my-4">
                <h1 className="font-display text-5xl font-black text-slate-900 leading-tight">
                  {library.name}
                </h1>
                {library.location && (
                  <p className="text-lg font-semibold text-slate-600">{library.location}</p>
                )}
                <p className="text-xl font-extrabold text-emerald-700 pt-2">
                  {PRINT_NOTICE_LINE}
                </p>
              </div>

              {/* ONE Centered Medium-Sized Scannable QR Code */}
              <div className="p-5 rounded-3xl border-2 border-slate-300 bg-white my-2">
                {qrDataUrl ? (
                  <img
                    src={qrDataUrl}
                    alt={`${library.name} Attendance QR Code`}
                    className="w-[74mm] h-[74mm] object-contain"
                  />
                ) : null}
              </div>

              {/* Step-by-Step Instructions */}
              <div className="w-full max-w-[140mm] text-left space-y-4 my-4">
                <p className="text-center text-sm font-black uppercase tracking-widest text-slate-900">
                  How to Mark Attendance
                </p>
                <ol className="space-y-3.5">
                  {PRINT_STEPS.map((step, idx) => (
                    <li key={step} className="flex items-start gap-3.5">
                      <span className="w-7 h-7 rounded-full bg-slate-900 text-white text-sm font-black flex items-center justify-center shrink-0 mt-0.5">
                        {idx + 1}
                      </span>
                      <span className="text-base font-semibold text-slate-800 leading-snug">
                        {step}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>

              {/* Canonical URL Footer */}
              <div className="w-full pt-4 border-t border-slate-200">
                <p className="font-mono text-xs font-semibold text-slate-600 break-all">
                  {attendUrl}
                </p>
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <>
      {printSheetPortal}
      <div className="flex-1 min-h-0 overflow-y-auto pb-4">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* 1-up A4 Poster Preview Card */}
          <div className="lg:col-span-7 bg-white rounded-3xl border-2 border-slate-200 shadow-sm p-6 sm:p-8 flex flex-col items-center text-center">
            {/* Brand Logo + Wordmark */}
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl border border-slate-200 flex items-center justify-center bg-slate-50">
                <EkaSigmaIcon className="w-5 h-5" />
              </div>
              <EkaWordmark className="text-xl" />
            </div>

            <h3 className="font-display text-2xl sm:text-3xl font-black text-slate-900 mt-3 leading-tight">
              {library.name}
            </h3>
            {library.location && (
              <p className="text-xs sm:text-sm font-medium text-slate-500 mt-1">{library.location}</p>
            )}
            <p className="text-sm font-extrabold text-emerald-700 mt-2.5">{PRINT_NOTICE_LINE}</p>

            {/* ONE Centered Medium-Sized QR Code */}
            <div className="mt-5 p-4 rounded-3xl bg-white border-2 border-slate-200">
              {qrDataUrl ? (
                <img
                  src={qrDataUrl}
                  alt={`${library.name} Attendance QR Code`}
                  className="w-52 h-52 sm:w-60 sm:h-60 object-contain"
                />
              ) : (
                <div className="w-52 h-52 sm:w-60 sm:h-60 flex items-center justify-center">
                  <Loader2 className="w-7 h-7 animate-spin text-slate-400" />
                </div>
              )}
            </div>

            {/* Clear Numbered Step-by-Step Instructions */}
            <div className="mt-5 w-full max-w-md text-left space-y-2.5">
              <p className="text-center text-[11px] font-black uppercase tracking-wider text-slate-500">
                How to Mark Attendance
              </p>
              <ol className="space-y-2">
                {PRINT_STEPS.map((step, idx) => (
                  <li key={step} className="flex items-start gap-2.5 text-xs sm:text-[13px] text-slate-700 font-medium">
                    <span className="w-5 h-5 rounded-full bg-slate-900 text-white text-[11px] font-black flex items-center justify-center shrink-0 mt-0.5 tabular-nums">
                      {idx + 1}
                    </span>
                    <span className="leading-snug">{step}</span>
                  </li>
                ))}
              </ol>
              <div className="pt-2 text-[11px] font-mono text-slate-500 break-all bg-slate-50 px-3 py-2 rounded-xl border border-slate-200/80 text-center">
                {attendUrl}
              </div>
            </div>

            {/* Primary Print / Download Actions */}
            <div className="mt-6 w-full grid grid-cols-2 sm:grid-cols-4 gap-2">
              <button
                type="button"
                onClick={handleDownloadPosterPdf}
                disabled={!qrDataUrl || downloadingPdf}
                className="min-h-[44px] px-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {downloadingPdf ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Download className="w-4 h-4" />
                )}
                <span>1-up A4 PDF</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadPng}
                disabled={!qrDataUrl}
                className="min-h-[44px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <Download className="w-4 h-4" />
                <span>QR PNG</span>
              </button>
              <button
                type="button"
                onClick={handlePrint}
                className="min-h-[44px] px-3 rounded-xl bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                <span>Print A4</span>
              </button>
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="min-h-[44px] px-3 rounded-xl bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {copied ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                <span>{copied ? 'Copied' : 'Copy Link'}</span>
              </button>
            </div>

            <a
              href={`/attend?lib=${encodeURIComponent(activeKey)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 inline-flex items-center gap-1.5 text-xs font-bold text-indigo-600 hover:text-indigo-800"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Open /attend portal preview</span>
            </a>
          </div>

          {/* Anti-Proxy Guardrails & Custom URL Settings */}
          <div className="lg:col-span-5 space-y-3">
            <div className="bg-white rounded-3xl border border-slate-200 shadow-sm p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-5 h-5 text-emerald-600" />
                  <h4 className="font-display text-sm font-extrabold text-slate-900">
                    Built-In Protections
                  </h4>
                </div>
                <button
                  type="button"
                  onClick={() => setShowSettings((v) => !v)}
                  className="text-xs font-bold text-indigo-600 hover:text-indigo-800 inline-flex items-center gap-1 min-h-[36px] px-2 cursor-pointer"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>{showSettings ? 'Hide Settings' : 'Configure'}</span>
                </button>
              </div>

              <div className="space-y-2.5 text-xs text-slate-600">
                <div className="flex items-start justify-between gap-3 py-1.5 border-b border-slate-100">
                  <span className="font-semibold text-slate-700">Student 4-Digit PIN</span>
                  <span className="font-bold text-emerald-700">Required</span>
                </div>
                <div className="flex items-start justify-between gap-3 py-1.5 border-b border-slate-100">
                  <span className="font-semibold text-slate-700">Duplicate-Tap Cooldown</span>
                  <span className="font-bold text-slate-900 tabular-nums">60s</span>
                </div>
                <div className="flex items-start justify-between gap-3 py-1.5 border-b border-slate-100">
                  <span className="font-semibold text-slate-700">Library Entry Passcode</span>
                  <span className="font-bold text-slate-700">
                    {info?.hasLibraryPasscode ? 'Enabled (hashed)' : 'Off'}
                  </span>
                </div>
                <div className="flex items-start justify-between gap-3 py-1.5">
                  <span className="font-semibold text-slate-700">Optional Radius Check</span>
                  <span className="font-bold text-slate-700 tabular-nums">
                    {info?.hasGeofence ? `${info.geofenceRadiusM}m` : 'Off'}
                  </span>
                </div>
              </div>

              {showSettings && (
                <div className="pt-3 border-t border-slate-100 space-y-3.5">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Custom Library URL Code / Slug
                    </label>
                    <input
                      type="text"
                      value={slugInput}
                      onChange={(e) => setSlugInput(e.target.value)}
                      placeholder={slugifyLibraryName(library.name) || 'vidya-library'}
                      className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 text-xs font-bold text-slate-900 focus:border-indigo-500 focus:outline-hidden"
                    />
                    <p className="text-[10px] text-slate-500 mt-1">
                      Uses{' '}
                      <span className="font-mono break-all">
                        {CANONICAL_QR_ORIGIN}/attend?lib={slugifyLibraryName(slugInput || library.id)}
                      </span>
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1 flex items-center gap-1">
                      <Lock className="w-3.5 h-3.5 text-slate-400" />
                      <span>Optional Entry Passcode (4–16 chars)</span>
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="password"
                        value={passcodeInput}
                        onChange={(e) => setPasscodeInput(e.target.value)}
                        placeholder={info?.hasLibraryPasscode ? 'Enter new to replace' : 'Leave blank if off'}
                        className="flex-1 min-h-[42px] px-3 rounded-xl border border-slate-300 text-xs font-bold text-slate-900 focus:border-indigo-500 focus:outline-hidden"
                      />
                      {info?.hasLibraryPasscode && (
                        <button
                          type="button"
                          disabled={savingSettings}
                          onClick={() => void handleSaveSettings({ clearPasscode: true })}
                          className="min-h-[42px] px-3 rounded-xl border border-rose-200 bg-rose-50 text-rose-700 text-[11px] font-bold cursor-pointer"
                        >
                          Disable
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <label className="block text-xs font-bold text-slate-700 flex items-center gap-1">
                      <MapPin className="w-3.5 h-3.5 text-slate-400" />
                      <span>Optional Library Radius (meters)</span>
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min={MIN_GEOFENCE_RADIUS_M}
                        max={MAX_GEOFENCE_RADIUS_M}
                        value={radiusInput}
                        onChange={(e) => setRadiusInput(e.target.value)}
                        className="w-24 min-h-[42px] px-3 rounded-xl border border-slate-300 text-xs font-bold text-slate-900 tabular-nums focus:border-indigo-500 focus:outline-hidden"
                      />
                      <button
                        type="button"
                        disabled={capturingGps || savingSettings}
                        onClick={handleCaptureGps}
                        className="flex-1 min-h-[42px] px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold cursor-pointer flex items-center justify-center gap-1.5"
                      >
                        {capturingGps ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <MapPin className="w-3.5 h-3.5" />
                        )}
                        <span>Use Current Location</span>
                      </button>
                    </div>
                    {info?.hasGeofence && (
                      <button
                        type="button"
                        disabled={savingSettings}
                        onClick={() => void handleSaveSettings({ clearLocation: true })}
                        className="text-[11px] font-bold text-rose-600 hover:text-rose-800 cursor-pointer"
                      >
                        Remove location check
                      </button>
                    )}
                    <p className="text-[10px] text-slate-500">
                      If a student denies browser location permission, check-in still succeeds gracefully.
                    </p>
                  </div>

                  {settingsMsg && (
                    <p
                      className={`text-xs font-semibold rounded-xl px-3 py-2 ${
                        settingsMsg.type === 'ok'
                          ? 'bg-emerald-50 text-emerald-700'
                          : settingsMsg.type === 'warn'
                          ? 'bg-amber-50 text-amber-800'
                          : 'bg-rose-50 text-rose-700'
                      }`}
                    >
                      {settingsMsg.text}
                    </p>
                  )}

                  <button
                    type="button"
                    disabled={savingSettings}
                    onClick={() => void handleSaveSettings()}
                    className="w-full min-h-[44px] rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60 flex items-center justify-center gap-1.5"
                  >
                    {savingSettings && <Loader2 className="w-4 h-4 animate-spin" />}
                    <span>Save QR Settings</span>
                  </button>
                </div>
              )}
            </div>

            <div className="bg-slate-50 rounded-2xl border border-slate-200/80 p-4 text-xs text-slate-600 space-y-1">
              <p className="font-bold text-slate-800">Printing Tip (1 QR per A4 Sheet)</p>
              <p className="leading-relaxed">
                This sheet formats one crisp poster per A4 portrait page. Set{' '}
                <strong>Copies = 2</strong> in your printer dialog — place one at the Entrance Gate
                and one inside the Study Hall.
              </p>
            </div>
          </div>
        </div>
      </div>
    </>
  );
};
