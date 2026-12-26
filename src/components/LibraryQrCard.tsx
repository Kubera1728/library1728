/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { jsPDF } from 'jspdf';
import { Download, Loader2 } from 'lucide-react';
import { Library, PublicAttendLibraryInfo } from '../types/database';
import {
  CANONICAL_QR_ORIGIN,
  buildSingleLibraryAttendUrl,
  slugifyLibraryName,
} from '../lib/attendanceHelpers';
import { getStoredSupabaseConfig } from '../lib/supabase';
import { playSound } from '../lib/utils';
import { EkaSigmaIcon, EkaWordmark } from './EkaLogoMark';

interface LibraryQrCardProps {
  library: Library;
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
  'Attendance automatically marks Check-In or Check-Out.',
];

/**
 * Read-only Single Library QR view for Library Owners.
 * Shows only the clean 1-up A4 preview card (Sigma logo, library name, QR, steps)
 * and a single primary action: Download PDF. All settings/editing controls are removed.
 */
export const LibraryQrCard: React.FC<LibraryQrCardProps> = ({ library }) => {
  const [info, setInfo] = useState<PublicAttendLibraryInfo | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  // Read-only fetch of canonical public attendance URL code (if configured by Admin)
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
          setInfo(data.library as PublicAttendLibraryInfo);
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

  // Printable Library QR encodes &src=qr so phone-camera scans open the 4-digit PIN screen directly
  const attendUrl = useMemo(
    () => buildSingleLibraryAttendUrl(CANONICAL_QR_ORIGIN, activeKey, { fromQr: true }),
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

  return (
    <div className="flex-1 min-h-0 overflow-y-auto pb-4 flex flex-col items-center">
      {/* Read-only 1-up A4 Preview Card */}
      <div className="w-full max-w-lg bg-white rounded-3xl border-2 border-slate-200 shadow-sm p-6 sm:p-8 flex flex-col items-center text-center">
        {/* Brand Logo (Sigma Σ) + Wordmark */}
        <div className="flex items-center gap-2">
          <div className="w-9 h-9 rounded-xl border border-slate-900/20 flex items-center justify-center bg-white">
            <EkaSigmaIcon className="w-5 h-5" />
          </div>
          <EkaWordmark className="text-2xl" />
        </div>

        <h3 className="font-display text-2xl sm:text-3xl font-black text-slate-900 mt-3 leading-tight">
          {library.name}
        </h3>
        {library.location && (
          <p className="text-xs sm:text-sm font-medium text-slate-500 mt-1">{library.location}</p>
        )}
        <p className="text-sm font-extrabold text-emerald-700 mt-2.5">{PRINT_NOTICE_LINE}</p>

        {/* ONE Centered Scannable QR Code */}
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

        {/* Passcode-Only Step-by-Step Instructions */}
        <div className="mt-5 w-full max-w-md text-left space-y-2.5">
          <p className="text-center text-[11px] font-black uppercase tracking-wider text-slate-500">
            How to Mark Attendance
          </p>
          <ol className="space-y-2">
            {PRINT_STEPS.map((step, idx) => (
              <li
                key={step}
                className="flex items-start gap-2.5 text-xs sm:text-[13px] text-slate-700 font-medium"
              >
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

        {/* Single Primary Action: Download PDF (1 QR per A4 sheet) */}
        <button
          type="button"
          onClick={handleDownloadPosterPdf}
          disabled={!qrDataUrl || downloadingPdf}
          className="mt-6 w-full max-w-xs min-h-[48px] px-5 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-extrabold flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
        >
          {downloadingPdf ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Preparing PDF...</span>
            </>
          ) : (
            <>
              <Download className="w-4 h-4" />
              <span>Download PDF</span>
            </>
          )}
        </button>

        <p className="mt-3 text-[11px] text-slate-500 font-medium">
          1 QR per A4 sheet · Print 2 copies from your printer dialog (Entrance Gate &amp; Study Hall).
        </p>
      </div>
    </div>
  );
};
