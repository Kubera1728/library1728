/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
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
  QrCode,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import { Library, PublicAttendLibraryInfo } from '../types/database';
import {
  DEFAULT_GEOFENCE_RADIUS_M,
  MAX_GEOFENCE_RADIUS_M,
  MIN_GEOFENCE_RADIUS_M,
  buildSingleLibraryAttendUrl,
  slugifyLibraryName,
} from '../lib/attendanceHelpers';
import { getQrScanBaseOrigin } from '../lib/seatQrGenerator';
import { getStoredSupabaseConfig } from '../lib/supabase';
import { playSound } from '../lib/utils';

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
  const [slugInput, setSlugInput] = useState(library.slug || '');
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
    let cancelled = false;
    fetch(`/api/attend/library?lib=${encodeURIComponent(library.slug || library.id)}`, {
      headers: getRequestHeaders(),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data?.library) {
          const loaded = data.library as PublicAttendLibraryInfo;
          setInfo(loaded);
          setSlugInput(loaded.slug || '');
          if (loaded.geofenceRadiusM) {
            setRadiusInput(String(loaded.geofenceRadiusM));
          }
        }
      })
      .catch(() => null);
    return () => {
      cancelled = true;
    };
  }, [library.id, library.slug]);

  const activeKey = useMemo(
    () => (info?.slug || library.slug || info?.id || library.id || '').trim(),
    [info?.slug, info?.id, library.slug, library.id]
  );

  const attendUrl = useMemo(() => {
    const origin = getQrScanBaseOrigin();
    return buildSingleLibraryAttendUrl(origin, activeKey);
  }, [activeKey]);

  // Render single high-contrast Level-H QR code client-side (zero server egress)
  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(attendUrl, {
      errorCorrectionLevel: 'H',
      margin: 2,
      width: 512,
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

  const handleDownloadPosterPdf = async () => {
    if (!qrDataUrl || downloadingPdf) return;
    setDownloadingPdf(true);
    playSound('pop');
    try {
      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const pageW = 210;
      const pageH = 297;

      const drawPosterCard = (x: number, y: number, w: number, h: number, label: string) => {
        doc.setDrawColor(15, 23, 42);
        doc.setLineWidth(0.7);
        doc.roundedRect(x, y, w, h, 6, 6);

        // Placement pill line
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9);
        doc.setTextColor(5, 150, 105);
        doc.text(label.toUpperCase(), x + w / 2, y + 12, { align: 'center' });

        // Library name
        doc.setFontSize(22);
        doc.setTextColor(15, 23, 42);
        doc.text(String(library.name || 'Ekā Library'), x + w / 2, y + 23, {
          align: 'center',
          maxWidth: w - 18,
        });

        if (library.location) {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(10.5);
          doc.setTextColor(71, 85, 105);
          doc.text(library.location, x + w / 2, y + 30, {
            align: 'center',
            maxWidth: w - 18,
          });
        }

        // High-contrast QR box
        const qrSize = Math.min(w - 42, 76);
        const qrX = x + (w - qrSize) / 2;
        const qrY = y + 35;
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.4);
        doc.roundedRect(qrX - 3, qrY - 3, qrSize + 6, qrSize + 6, 4, 4);
        doc.addImage(qrDataUrl, 'PNG', qrX, qrY, qrSize, qrSize);

        // Instructions
        const textY = qrY + qrSize + 10;
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(12);
        doc.setTextColor(15, 23, 42);
        doc.text('Scan to Check-In / Check-Out', x + w / 2, textY, { align: 'center' });

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9.5);
        doc.setTextColor(51, 65, 85);
        doc.text(
          '1. Scan with any phone camera or Google Lens   2. Enter Code/Seat or last 4 phone digits + 4-digit PIN   3. Tap Check In or Check Out',
          x + w / 2,
          textY + 7,
          { align: 'center', maxWidth: w - 20 }
        );

        doc.setFont('courier', 'normal');
        doc.setFontSize(8.5);
        doc.setTextColor(100, 116, 139);
        doc.text(attendUrl, x + w / 2, y + h - 7, { align: 'center', maxWidth: w - 16 });
      };

      // 2 identical posters stacked on ONE A4 page: Entrance Gate + Study Hall
      drawPosterCard(12, 10, pageW - 24, 132, 'Entrance Gate Attendance QR');
      doc.setDrawColor(148, 163, 184);
      doc.setLineDashPattern([2, 2], 0);
      doc.line(10, pageH / 2, pageW - 10, pageH / 2);
      doc.setLineDashPattern([], 0);
      drawPosterCard(12, pageH / 2 + 6, pageW - 24, 132, 'Study Hall Attendance QR');

      const safeFile = slugifyLibraryName(library.name || 'library') || 'library';
      doc.save(`${safeFile}-single-attendance-qr.pdf`);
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
    window.print();
  };

  const handleSaveSettings = async (extraPatch: Record<string, unknown> = {}) => {
    setSavingSettings(true);
    setSettingsMsg(null);
    try {
      const payload: Record<string, unknown> = {
        authCode: ownerCode,
        slug: slugInput.trim(),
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
        setSlugInput(updated.slug || '');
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

  return (
    <div className="flex-1 min-h-0 overflow-y-auto pb-4">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Printable Poster Preview Card */}
        <div className="lg:col-span-7 bg-white rounded-3xl border border-slate-200 shadow-sm p-6 sm:p-8 flex flex-col items-center text-center print:shadow-none print:border-2 print:border-slate-900">
          <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-emerald-700">
            <QrCode className="w-4 h-4" />
            <span>Single Library QR · Gate &amp; Study Hall</span>
          </div>

          <h3 className="font-display text-2xl sm:text-3xl font-black text-slate-900 mt-2 leading-tight">
            {library.name}
          </h3>
          {library.location && (
            <p className="text-xs sm:text-sm font-medium text-slate-500 mt-1">{library.location}</p>
          )}

          <div className="mt-6 p-4 rounded-3xl bg-white border-2 border-slate-200 shadow-inner">
            {qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt={`${library.name} Attendance QR Code`}
                className="w-56 h-56 sm:w-64 sm:h-64 object-contain"
              />
            ) : (
              <div className="w-56 h-56 sm:w-64 sm:h-64 flex items-center justify-center">
                <Loader2 className="w-7 h-7 animate-spin text-slate-400" />
              </div>
            )}
          </div>

          <div className="mt-5 max-w-sm space-y-2">
            <p className="text-sm font-extrabold text-slate-900">
              Scan to Check-In / Check-Out
            </p>
            <p className="text-xs font-medium text-slate-600 leading-relaxed">
              Print one copy for the <strong>Entrance Gate</strong> and one for the{' '}
              <strong>Study Hall</strong>. Students scan with any phone camera, enter their
              Code/Seat (or last 4 phone digits) + 4-digit PIN, and toggle Check-In or Check-Out.
            </p>
            <div className="pt-1 text-[11px] font-mono text-slate-500 break-all bg-slate-50 px-3 py-2 rounded-xl border border-slate-200/80">
              {attendUrl}
            </div>
          </div>

          {/* Primary Print / Download Actions */}
          <div className="mt-6 w-full grid grid-cols-2 sm:grid-cols-4 gap-2 print:hidden">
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
              <span>2-up A4 PDF</span>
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
              <span>Print</span>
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
            className="mt-3 inline-flex items-center gap-1.5 text-xs font-bold text-indigo-600 hover:text-indigo-800 print:hidden"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>Open /attend portal preview</span>
          </a>
        </div>

        {/* Anti-Proxy Guardrails & Custom URL Settings */}
        <div className="lg:col-span-5 space-y-3 print:hidden">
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
                    Custom Library URL Slug
                  </label>
                  <input
                    type="text"
                    value={slugInput}
                    onChange={(e) => setSlugInput(e.target.value)}
                    placeholder={slugifyLibraryName(library.name) || 'vidya-library'}
                    className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 text-xs font-bold text-slate-900 focus:border-indigo-500 focus:outline-hidden"
                  />
                  <p className="text-[10px] text-slate-500 mt-1">
                    Uses <span className="font-mono">/attend?lib={slugifyLibraryName(slugInput || library.id)}</span>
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
            <p className="font-bold text-slate-800">Why one QR poster?</p>
            <p className="leading-relaxed">
              No more printing or replacing 50+ desk stickers when students shift seats. Place one
              laminated sheet at the Entrance Gate and one inside the Study Hall — your 2-up A4 PDF
              includes both copies ready to cut.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
