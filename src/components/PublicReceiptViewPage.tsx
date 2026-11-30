/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  Printer,
  ReceiptIndianRupee,
} from 'lucide-react';
import { EkaSigmaIcon } from './EkaLogoMark';
import { ReceiptHtmlTemplate } from './ReceiptPrintModal';
import {
  downloadReceiptPng,
  generateReceiptPngDataUrl,
  ReceiptData,
  ReceiptKind,
} from '../lib/receiptGenerator';
import { dataService } from '../lib/supabase';
import { playSound } from '../lib/utils';

export interface ReceiptRouteParams {
  imgUrl: string;
  receiptId: string;
  studentName: string;
  seatNo: string;
  receiptType: string;
  receiptNo: string;
  libraryName: string;
  libraryLocation?: string;
  libraryPhone?: string;
  whatsappNo?: string;
  shift?: string;
  admissionDate?: string;
  startDate?: string;
  validTill?: string;
  paymentDate?: string;
  nextDueDate?: string;
  paymentMode?: string;
  ownerName?: string;
  totalFees?: number;
  discount?: number;
  paidAmount?: number;
  dueAmount?: number;
}

interface PublicReceiptViewPageProps {
  route: ReceiptRouteParams;
  onNavigateHome: () => void;
}

export const PublicReceiptViewPage: React.FC<PublicReceiptViewPageProps> = ({
  route,
  onNavigateHome,
}) => {
  const hasInlineParams = Boolean(
    !route.imgUrl &&
      !route.receiptId &&
      (route.studentName || route.seatNo || route.paidAmount !== undefined)
  );

  const inlineReceiptData: ReceiptData | null = useMemo(() => {
    if (!hasInlineParams) return null;
    const todayIso = new Date().toISOString().slice(0, 10);
    const totalFees = Number.isFinite(route.totalFees)
      ? Math.max(0, route.totalFees || 0)
      : Math.max(0, route.paidAmount || 0);
    const discount = Number.isFinite(route.discount) ? Math.max(0, route.discount || 0) : 0;
    const paidAmount = Number.isFinite(route.paidAmount)
      ? Math.max(0, route.paidAmount || 0)
      : Math.max(0, totalFees - discount);
    const dueAmount = Number.isFinite(route.dueAmount)
      ? Math.max(0, route.dueAmount || 0)
      : Math.max(0, totalFees - discount - paidAmount);
    const receiptType: ReceiptKind =
      route.receiptType === 'Renewal Receipt' ? 'Renewal Receipt' : 'Admission Receipt';

    return {
      receiptNo: route.receiptNo || 'EKA-RCP',
      receiptType,
      libraryName: route.libraryName || 'Ekā Study Library',
      libraryLocation: route.libraryLocation || undefined,
      libraryPhone: route.libraryPhone || undefined,
      studentId: 'public',
      studentName: route.studentName || 'Student',
      whatsappNo: route.whatsappNo || '',
      seatNo: route.seatNo || '-',
      shift: route.shift || 'Regular Shift',
      admissionDate: route.admissionDate || route.startDate || route.paymentDate || todayIso,
      startDate: route.startDate || route.admissionDate || route.paymentDate || todayIso,
      validTill: route.validTill || todayIso,
      totalFees,
      discount,
      paidAmount,
      dueAmount,
      paymentMode: route.paymentMode || 'Cash',
      paymentDate: route.paymentDate || todayIso,
      nextDueDate: route.nextDueDate || route.validTill || todayIso,
      ownerName: route.ownerName || undefined,
      authorisedSignLabel: 'Authorised Signatory',
    };
  }, [hasInlineParams, route]);

  const initialLocalShortReceipt = useMemo(() => {
    if (!route.receiptId || hasInlineParams || route.imgUrl) return null;
    const localData = dataService.getShortReceiptLocal(route.receiptId);
    return localData ? (localData as ReceiptData) : null;
  }, [route.receiptId, hasInlineParams, route.imgUrl]);

  const [resolvedShortReceipt, setResolvedShortReceipt] = useState<ReceiptData | null>(
    initialLocalShortReceipt
  );

  const activeReceiptData = inlineReceiptData || resolvedShortReceipt;

  const inlinePreviewDataUrl = useMemo(() => {
    if (!activeReceiptData) return '';
    try {
      return generateReceiptPngDataUrl(activeReceiptData);
    } catch {
      return '';
    }
  }, [activeReceiptData]);

  const inlineCardRef = useRef<HTMLDivElement | null>(null);

  const [resolvedImgUrl, setResolvedImgUrl] = useState<string>(route.imgUrl || '');
  const [meta, setMeta] = useState(() => ({
    studentName: initialLocalShortReceipt?.studentName || route.studentName,
    seatNo: initialLocalShortReceipt?.seatNo || route.seatNo,
    receiptType: initialLocalShortReceipt?.receiptType || route.receiptType,
    receiptNo: initialLocalShortReceipt?.receiptNo || route.receiptNo,
    libraryName: initialLocalShortReceipt?.libraryName || route.libraryName,
  }));
  const [loading, setLoading] = useState<boolean>(
    !hasInlineParams && !route.imgUrl && Boolean(route.receiptId) && !initialLocalShortReceipt
  );
  const [imgLoading, setImgLoading] = useState<boolean>(
    !hasInlineParams && !initialLocalShortReceipt
  );
  const [imgError, setImgError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<boolean>(false);
  const [downloadedFeedback, setDownloadedFeedback] = useState<boolean>(false);

  useEffect(() => {
    if (hasInlineParams) {
      setLoading(false);
      setImgLoading(false);
      setImgError(null);
      return;
    }
    if (route.imgUrl) {
      setResolvedImgUrl(route.imgUrl);
      setLoading(false);
      return;
    }
    if (!route.receiptId) {
      setImgError('Receipt link is incomplete or missing receipt details.');
      setLoading(false);
      return;
    }

    if (initialLocalShortReceipt) {
      setResolvedShortReceipt(initialLocalShortReceipt);
      setMeta({
        studentName: initialLocalShortReceipt.studentName || route.studentName,
        seatNo: initialLocalShortReceipt.seatNo || route.seatNo,
        receiptType: initialLocalShortReceipt.receiptType || route.receiptType,
        receiptNo: initialLocalShortReceipt.receiptNo || route.receiptNo,
        libraryName: initialLocalShortReceipt.libraryName || route.libraryName,
      });
      setLoading(false);
      setImgLoading(false);
      setImgError(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setImgError(null);

    const resolveById = async () => {
      try {
        const shortData = await dataService.getShortReceipt(route.receiptId);
        if (cancelled) return;
        if (shortData) {
          const parsed = shortData as ReceiptData;
          setResolvedShortReceipt(parsed);
          setMeta({
            studentName: parsed.studentName || route.studentName,
            seatNo: parsed.seatNo || route.seatNo,
            receiptType: parsed.receiptType || route.receiptType,
            receiptNo: parsed.receiptNo || route.receiptNo,
            libraryName: parsed.libraryName || route.libraryName,
          });
          setImgLoading(false);
          setLoading(false);
          return;
        }

        // Legacy server PNG receipt fallback for old /receipt?id=rcp_... links
        if (route.receiptId.startsWith('rcpt_')) {
          setImgLoading(false);
          setImgError(
            'Could not find this receipt. Please request a fresh receipt link from your library owner.'
          );
          setLoading(false);
          return;
        }

        setResolvedImgUrl(`/api/receipts/file/${encodeURIComponent(route.receiptId)}.png`);
        const metaRes = await fetch(`/api/receipts/meta/${encodeURIComponent(route.receiptId)}`);
        const data = metaRes.ok ? await metaRes.json() : null;
        if (!cancelled && data?.meta) {
          setMeta((prev) => ({
            studentName: data.meta.studentName || prev.studentName,
            seatNo: data.meta.seatNo || prev.seatNo,
            receiptType: data.meta.receiptType || prev.receiptType,
            receiptNo: data.meta.receiptNo || prev.receiptNo,
            libraryName: data.meta.libraryName || prev.libraryName,
          }));
        }
      } catch {
        if (!cancelled) {
          setImgError('Could not load this receipt. Please try again or contact your library owner.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void resolveById();

    return () => {
      cancelled = true;
    };
  }, [hasInlineParams, route.imgUrl, route.receiptId, initialLocalShortReceipt, route.studentName, route.seatNo, route.receiptType, route.receiptNo, route.libraryName]);

  const safeFileName = `${(meta.studentName || 'Student').replace(/[^a-zA-Z0-9_-]+/g, '_')}_${
    (meta.seatNo || 'Seat').replace(/[^a-zA-Z0-9_-]+/g, '') || 'Receipt'
  }_Receipt.png`;

  const handleDownload = async () => {
    if (activeReceiptData) {
      setDownloading(true);
      setDownloadedFeedback(false);
      try {
        await downloadReceiptPng(activeReceiptData, inlineCardRef.current);
        playSound('success');
        setDownloadedFeedback(true);
      } finally {
        setDownloading(false);
      }
      return;
    }

    if (!resolvedImgUrl) return;
    setDownloading(true);
    setDownloadedFeedback(false);
    try {
      const response = await fetch(resolvedImgUrl, { mode: 'cors' });
      if (!response.ok) throw new Error('Fetch failed');
      const blob = await response.blob();
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = safeFileName;
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 6000);
      playSound('success');
      setDownloadedFeedback(true);
    } catch {
      const link = document.createElement('a');
      link.href = resolvedImgUrl;
      link.download = safeFileName;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      playSound('pop');
    } finally {
      setDownloading(false);
    }
  };

  const handlePrint = () => {
    playSound('pop');
    window.print();
  };

  const canShowActions = Boolean(activeReceiptData || (resolvedImgUrl && !imgError));

  return (
    <div className="min-h-screen bg-[#f7f9fa] flex flex-col">
      {/* Top Bar (hidden on print) */}
      <header className="bg-white border-b-2 border-[#e5e5e5] px-4 py-3 print:hidden">
        <div className="max-w-xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
              <EkaSigmaIcon className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="font-display text-sm sm:text-base font-black text-[#3c3c3c] truncate">
                {meta.libraryName || 'Ekā Library Receipt'}
              </h1>
              <p className="text-[11px] font-bold text-slate-500 truncate">
                {meta.receiptType || 'Official Fee Receipt'}
                {meta.receiptNo ? ` · ${meta.receiptNo}` : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onNavigateHome}
            className="px-3 py-1.5 rounded-xl duo-btn-white text-xs font-black text-slate-700 flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Portal</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 px-3 py-4 sm:p-6 flex flex-col items-center justify-start">
        <div className="max-w-xl w-full space-y-3.5">
          {/* Student Summary Banner */}
          {(meta.studentName || meta.seatNo) && (
            <div className="bg-white duo-card px-4 py-3 flex items-center justify-between gap-2 print:hidden">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0">
                  <ReceiptIndianRupee className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="font-display text-sm font-black text-[#3c3c3c] truncate">
                    {meta.studentName || 'Student Receipt'}
                  </p>
                  <p className="text-[11px] font-bold text-slate-500 truncate">
                    {meta.seatNo ? `Seat #${meta.seatNo}` : 'Verified Digital Receipt'}
                  </p>
                </div>
              </div>
              <span className="px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-700 border border-emerald-200 text-[10px] font-black uppercase shrink-0">
                Verified Copy
              </span>
            </div>
          )}

          {/* Action Buttons */}
          {canShowActions && (
            <div className="grid grid-cols-2 sm:flex items-center gap-2 print:hidden">
              <button
                type="button"
                disabled={downloading}
                onClick={() => void handleDownload()}
                className="col-span-2 sm:flex-1 py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 border-b-[3px] border-emerald-800 active:border-b-0 active:translate-y-[2px] text-white text-xs sm:text-sm font-black flex items-center justify-center gap-2 cursor-pointer transition-all disabled:opacity-60"
              >
                {downloading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Downloading...</span>
                  </>
                ) : (
                  <>
                    <Download className="w-4 h-4" />
                    <span>Download Receipt PNG</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handlePrint}
                className="py-2.5 px-3.5 rounded-xl duo-btn-white text-xs font-black text-slate-800 flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print / PDF</span>
              </button>

              {(resolvedImgUrl || inlinePreviewDataUrl) && (
                <a
                  href={resolvedImgUrl || inlinePreviewDataUrl}
                  download={!resolvedImgUrl ? safeFileName : undefined}
                  target={resolvedImgUrl ? '_blank' : undefined}
                  rel={resolvedImgUrl ? 'noopener noreferrer' : undefined}
                  className="py-2.5 px-3.5 rounded-xl duo-btn-white text-xs font-black text-slate-700 flex items-center justify-center gap-1.5"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Save Image</span>
                </a>
              )}
            </div>
          )}

          {downloadedFeedback && (
            <div className="px-3.5 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold flex items-center gap-2 print:hidden">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>Receipt saved as {safeFileName}!</span>
            </div>
          )}

          {/* Receipt Card Display */}
          <div className="bg-white duo-card p-3 sm:p-4 flex flex-col items-center justify-center min-h-[260px] print:border-0 print:shadow-none print:p-0">
            {activeReceiptData ? (
              <div ref={inlineCardRef} className="w-full max-w-md mx-auto bg-white rounded-xl">
                <ReceiptHtmlTemplate data={activeReceiptData} />
              </div>
            ) : loading ? (
              <div className="py-12 flex flex-col items-center gap-2 text-slate-500">
                <Loader2 className="w-7 h-7 animate-spin text-emerald-600" />
                <p className="text-xs font-bold">Loading digital receipt...</p>
              </div>
            ) : imgError ? (
              <div className="py-10 text-center space-y-2.5 max-w-xs">
                <AlertCircle className="w-9 h-9 text-red-500 mx-auto" />
                <p className="font-display text-sm font-black text-slate-800">
                  Receipt Unavailable
                </p>
                <p className="text-xs font-semibold text-slate-500">{imgError}</p>
              </div>
            ) : (
              <div className="w-full relative">
                {imgLoading && (
                  <div className="py-12 flex flex-col items-center gap-2 text-slate-400">
                    <Loader2 className="w-6 h-6 animate-spin text-emerald-600" />
                    <span className="text-xs font-bold">Rendering receipt image...</span>
                  </div>
                )}
                <img
                  src={resolvedImgUrl}
                  alt={`${meta.studentName || 'Student'} Receipt`}
                  onLoad={() => setImgLoading(false)}
                  onError={() => {
                    setImgLoading(false);
                    setImgError(
                      'Could not load the receipt image. Please request a fresh receipt link from your library owner.'
                    );
                  }}
                  className={`w-full max-w-md mx-auto rounded-xl border border-slate-200 shadow-xs ${
                    imgLoading ? 'hidden' : 'block'
                  }`}
                />
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
};
