/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Download,
  FileDown,
  KeyRound,
  Loader2,
  Lock,
  Printer,
  ReceiptIndianRupee,
  ShieldCheck,
} from 'lucide-react';
import { EkaSigmaIcon } from './EkaLogoMark';
import { DirectSponsorBanner } from './DirectSponsorBanner';
import { ReceiptHtmlTemplate } from './ReceiptPrintModal';
import {
  downloadImageReceiptPdf,
  downloadReceiptPdf,
  downloadReceiptPng,
  generateReceiptPngDataUrl,
  ReceiptData,
  ReceiptKind,
} from '../lib/receiptGenerator';
import { dataService, isValidStudentPin } from '../lib/supabase';
import { playSound } from '../lib/utils';
import { VenueType, normalizeVenueType } from '../types/database';

export interface ReceiptRouteParams {
  imgUrl: string;
  receiptId: string;
  venueType?: VenueType;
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

    const inlineVenueType = route.venueType ? normalizeVenueType(route.venueType) : undefined;
    const isGymInline = inlineVenueType === 'gym';

    return {
      receiptNo: route.receiptNo || 'EKA-RCP',
      receiptType,
      venueType: inlineVenueType,
      libraryName: route.libraryName || (isGymInline ? 'Fitness Gym' : 'Ekā Study Library'),
      libraryLocation: route.libraryLocation || undefined,
      libraryPhone: route.libraryPhone || undefined,
      studentId: 'public',
      studentName: route.studentName || (isGymInline ? 'Member' : 'Student'),
      whatsappNo: route.whatsappNo || '',
      seatNo: isGymInline ? '' : route.seatNo || '-',
      shift: route.shift || (isGymInline ? 'Membership Plan' : 'Regular Shift'),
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
    if (!localData) return null;
    const isGymLocal = normalizeVenueType((localData as ReceiptData).venueType) === 'gym';
    if (!isGymLocal && !isValidStudentPin(localData.studentPin)) return null;
    return localData as ReceiptData;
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
  const pinInputRefs = useRef<Array<HTMLInputElement | null>>([null, null, null, null]);

  const [resolvedImgUrl, setResolvedImgUrl] = useState<string>(route.imgUrl || '');
  const [resolvedPin, setResolvedPin] = useState<string>(
    (initialLocalShortReceipt?.studentPin || '').trim()
  );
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

  const isGymReceipt =
    normalizeVenueType(activeReceiptData?.venueType ?? route.venueType) === 'gym' ||
    (!activeReceiptData && route.receiptId.toUpperCase().startsWith('RCPT_GYM_'));

  // Passcode Lock Screen State (Library receipts only; Gym receipts open directly)
  const [pinDigits, setPinDigits] = useState<string[]>(['', '', '', '']);
  const [pinError, setPinError] = useState<string | null>(null);
  const [isUnlocked, setIsUnlocked] = useState<boolean>(() => {
    if (inlineReceiptData && normalizeVenueType(inlineReceiptData.venueType) === 'gym') {
      return true;
    }
    if (
      initialLocalShortReceipt &&
      normalizeVenueType(initialLocalShortReceipt.venueType) === 'gym'
    ) {
      return true;
    }
    return false;
  });
  const [pendingUnlockCheck, setPendingUnlockCheck] = useState<boolean>(false);

  // Download State
  const [downloadingType, setDownloadingType] = useState<'pdf' | 'png' | null>(null);
  const [downloadedMessage, setDownloadedMessage] = useState<string | null>(null);

  const enteredPin = pinDigits.join('');
  const expectedPin = useMemo(() => {
    return (activeReceiptData?.studentPin || resolvedPin || '').trim();
  }, [activeReceiptData?.studentPin, resolvedPin]);

  // Background fetch of receipt record (+ student PIN for library receipts only) from Supabase
  useEffect(() => {
    const initialIsGym =
      (inlineReceiptData && normalizeVenueType(inlineReceiptData.venueType) === 'gym') ||
      (initialLocalShortReceipt &&
        normalizeVenueType(initialLocalShortReceipt.venueType) === 'gym');

    setIsUnlocked(Boolean(initialIsGym));
    setPinDigits(['', '', '', '']);
    setPinError(null);
    setPendingUnlockCheck(false);
    setDownloadedMessage(null);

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
      const localIsGym = normalizeVenueType(initialLocalShortReceipt.venueType) === 'gym';
      setResolvedShortReceipt(initialLocalShortReceipt);
      setResolvedPin(localIsGym ? '' : (initialLocalShortReceipt.studentPin || '').trim());
      setMeta({
        studentName: initialLocalShortReceipt.studentName || route.studentName,
        seatNo: localIsGym ? '' : initialLocalShortReceipt.seatNo || route.seatNo,
        receiptType: initialLocalShortReceipt.receiptType || route.receiptType,
        receiptNo: initialLocalShortReceipt.receiptNo || route.receiptNo,
        libraryName: initialLocalShortReceipt.libraryName || route.libraryName,
      });
      if (localIsGym) {
        setIsUnlocked(true);
      }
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
          const recordIsGym = normalizeVenueType(parsed.venueType) === 'gym';
          let pin = '';
          if (!recordIsGym) {
            pin = (parsed.studentPin || '').trim();
            if (!isValidStudentPin(pin)) {
              pin =
                (await dataService.resolveStudentPin({
                  studentId: parsed.studentId,
                  libraryId: parsed.libraryId,
                  seatNo: parsed.seatNo,
                  studentName: parsed.studentName,
                })) || '';
              if (cancelled) return;
              if (pin) {
                parsed.studentPin = pin;
              }
            }
          } else {
            parsed.studentPin = undefined;
            parsed.seatNo = '';
          }
          setResolvedShortReceipt(parsed);
          setResolvedPin(pin);
          setMeta({
            studentName: parsed.studentName || route.studentName,
            seatNo: recordIsGym ? '' : parsed.seatNo || route.seatNo,
            receiptType: parsed.receiptType || route.receiptType,
            receiptNo: parsed.receiptNo || route.receiptNo,
            libraryName: parsed.libraryName || route.libraryName,
          });
          if (recordIsGym) {
            setIsUnlocked(true);
          }
          setImgLoading(false);
          setLoading(false);
          return;
        }

        if (route.receiptId.startsWith('rcpt_')) {
          const hintGym = route.receiptId.toUpperCase().startsWith('RCPT_GYM_');
          setImgLoading(false);
          setImgError(
            hintGym
              ? 'Could not find this receipt. Please request a fresh receipt link from your gym.'
              : 'Could not find this receipt. Please request a fresh receipt link from your library owner.'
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
          const hintGym = route.receiptId.toUpperCase().startsWith('RCPT_GYM_');
          setImgError(
            hintGym
              ? 'Could not load this receipt. Please try again or contact your gym.'
              : 'Could not load this receipt. Please try again or contact your library owner.'
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void resolveById();

    return () => {
      cancelled = true;
    };
  }, [
    hasInlineParams,
    inlineReceiptData,
    route.imgUrl,
    route.receiptId,
    initialLocalShortReceipt,
    route.studentName,
    route.seatNo,
    route.receiptType,
    route.receiptNo,
    route.libraryName,
  ]);

  const verifyEnteredPin = useCallback(
    (candidatePin: string) => {
      if (candidatePin.length < 4) {
        setPinError('Please enter your 4-digit passcode.');
        playSound('pop');
        return;
      }
      if (loading) {
        setPinError(null);
        setPendingUnlockCheck(true);
        return;
      }
      if (imgError && !activeReceiptData && !resolvedImgUrl) {
        setPendingUnlockCheck(false);
        setPinError(imgError);
        return;
      }
      if (!isValidStudentPin(expectedPin)) {
        setPendingUnlockCheck(false);
        setPinError(
          'Passcode could not be verified for this receipt. Please request a fresh link from your library owner.'
        );
        playSound('pop');
        return;
      }
      if (candidatePin === expectedPin) {
        setPendingUnlockCheck(false);
        setPinError(null);
        setIsUnlocked(true);
        playSound('success');
      } else {
        setPendingUnlockCheck(false);
        setPinError('Incorrect 4-digit PIN. Please check your WhatsApp message and try again.');
        playSound('pop');
        setPinDigits(['', '', '', '']);
        window.setTimeout(() => pinInputRefs.current[0]?.focus(), 30);
      }
    },
    [loading, imgError, activeReceiptData, resolvedImgUrl, expectedPin]
  );

  // If user submitted PIN while background fetch was still resolving, complete check immediately when ready
  useEffect(() => {
    if (!pendingUnlockCheck || loading) return;
    verifyEnteredPin(enteredPin);
  }, [pendingUnlockCheck, loading, enteredPin, verifyEnteredPin]);

  const safeSeatSlug = isGymReceipt
    ? ''
    : (meta.seatNo || 'Seat').replace(/[^a-zA-Z0-9_-]+/g, '') || 'Receipt';
  const safeBaseName = (meta.studentName || (isGymReceipt ? 'Member' : 'Student')).replace(
    /[^a-zA-Z0-9_-]+/g,
    '_'
  );
  const safeFileName = safeSeatSlug
    ? `${safeBaseName}_${safeSeatSlug}_Receipt.png`
    : `${safeBaseName}_Receipt.png`;

  const safePdfName = safeFileName.replace(/\.png$/i, '.pdf');

  const triggerActualPdfDownload = useCallback(async () => {
    if (activeReceiptData) {
      setDownloadingType('pdf');
      setDownloadedMessage(null);
      try {
        const downloadedName = await downloadReceiptPdf(activeReceiptData, inlineCardRef.current);
        playSound('success');
        setDownloadedMessage(`Receipt PDF saved as ${downloadedName}!`);
      } finally {
        setDownloadingType(null);
      }
      return;
    }

    if (!resolvedImgUrl) return;
    setDownloadingType('pdf');
    setDownloadedMessage(null);
    try {
      await downloadImageReceiptPdf(resolvedImgUrl, safePdfName);
      playSound('success');
      setDownloadedMessage(`Receipt PDF saved as ${safePdfName}!`);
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
      setDownloadingType(null);
    }
  }, [activeReceiptData, resolvedImgUrl, safePdfName, safeFileName]);

  const handleDownloadPdf = () => {
    if (downloadingType) return;
    playSound('pop');
    void triggerActualPdfDownload();
  };

  const handleDownloadPng = async () => {
    if (activeReceiptData) {
      setDownloadingType('png');
      setDownloadedMessage(null);
      try {
        await downloadReceiptPng(activeReceiptData, inlineCardRef.current);
        playSound('success');
        setDownloadedMessage(`Receipt PNG saved as ${safeFileName}!`);
      } finally {
        setDownloadingType(null);
      }
      return;
    }

    if (!resolvedImgUrl) return;
    setDownloadingType('png');
    setDownloadedMessage(null);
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
      setDownloadedMessage(`Receipt PNG saved as ${safeFileName}!`);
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
      setDownloadingType(null);
    }
  };

  const handlePrint = () => {
    playSound('pop');
    window.print();
  };

  const handleDigitChange = (index: number, rawVal: string) => {
    const digitsOnly = rawVal.replace(/\D/g, '');
    if (!digitsOnly) {
      setPinError(null);
      setPinDigits((prev) => {
        const next = [...prev];
        next[index] = '';
        return next;
      });
      return;
    }

    if (digitsOnly.length > 1) {
      const pasted = digitsOnly.slice(0, 4).split('');
      const next = ['', '', '', ''];
      pasted.forEach((d, idx) => {
        next[idx] = d;
      });
      setPinDigits(next);
      setPinError(null);
      const focusIdx = Math.min(3, pasted.length);
      pinInputRefs.current[focusIdx]?.focus();
      return;
    }

    setPinError(null);
    setPinDigits((prev) => {
      const next = [...prev];
      next[index] = digitsOnly;
      return next;
    });
    if (index < 3) {
      pinInputRefs.current[index + 1]?.focus();
    }
  };

  const handleDigitKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !pinDigits[index] && index > 0) {
      pinInputRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowLeft' && index > 0) {
      pinInputRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < 3) {
      pinInputRefs.current[index + 1]?.focus();
    }
  };

  const handleUnlockSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    verifyEnteredPin(enteredPin);
  };

  const canShowActions = Boolean(activeReceiptData || (resolvedImgUrl && !imgError));
  const showUnavailableCard = Boolean(!loading && imgError && !activeReceiptData && !resolvedImgUrl);
  const showLoadingCard = Boolean(loading && !activeReceiptData && !resolvedImgUrl);
  const sponsorBannerProps = isGymReceipt ? { tagline: '' } : undefined;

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
                {isUnlocked
                  ? meta.libraryName || (isGymReceipt ? 'Ekā Digital Receipt' : 'Ekā Library Receipt')
                  : 'Ekā Digital Receipt'}
              </h1>
              <p className="text-[11px] font-bold text-slate-500 truncate">
                {isUnlocked
                  ? `${meta.receiptType || 'Official Fee Receipt'}${
                      meta.receiptNo ? ` · ${meta.receiptNo}` : ''
                    }`
                  : showLoadingCard || isGymReceipt
                  ? 'Official Fee Receipt'
                  : 'PIN-Protected Verification'}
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
      <main
        className={`flex-1 px-3 py-4 sm:p-6 flex flex-col items-center justify-start ${
          isUnlocked && !showUnavailableCard ? 'pb-28 sm:pb-32' : 'pb-10'
        }`}
      >
        <div className="max-w-xl w-full space-y-4">
          {showUnavailableCard ? (
            <div className="bg-white duo-card p-6 sm:p-8 text-center space-y-3">
              <AlertCircle className="w-10 h-10 text-red-500 mx-auto" />
              <p className="font-display text-base font-black text-slate-800">
                Receipt Unavailable
              </p>
              <p className="text-xs font-semibold text-slate-500 max-w-xs mx-auto">
                {imgError}
              </p>
            </div>
          ) : showLoadingCard ? (
            /* Neutral loading state so gym receipt links never flash PIN wording before venue_type loads */
            <div className="space-y-4">
              <div className="bg-white duo-card p-8 sm:p-10 text-center space-y-3">
                <Loader2 className="w-8 h-8 animate-spin text-emerald-600 mx-auto" />
                <p className="font-display text-base font-black text-[#3c3c3c]">
                  Loading Digital Receipt
                </p>
                <p className="text-xs font-semibold text-slate-500">
                  Please wait a moment while we fetch your fee receipt.
                </p>
              </div>
              <DirectSponsorBanner variant="inline" sponsor={{ tagline: '' }} />
            </div>
          ) : !isUnlocked && !isGymReceipt ? (
            /* Step 2: 4-Digit PIN Passcode Lock Screen */
            <div className="space-y-4">
              <form
                onSubmit={handleUnlockSubmit}
                className="bg-white duo-card p-5 sm:p-7 space-y-5 text-center"
              >
                <div className="w-14 h-14 rounded-2xl bg-slate-900 text-white flex items-center justify-center mx-auto shadow-sm">
                  <Lock className="w-7 h-7" />
                </div>

                <div className="space-y-1.5">
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-black uppercase tracking-wide">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>Protected Digital Receipt</span>
                  </div>
                  <h2 className="font-display text-xl sm:text-2xl font-black text-[#3c3c3c]">
                    Enter 4-Digit Passcode
                  </h2>
                  <p className="text-xs sm:text-sm font-semibold text-slate-500 max-w-sm mx-auto">
                    Enter the 4-digit Student PIN shared in your WhatsApp receipt message to unlock and download your fee receipt.
                  </p>
                </div>

                {/* 4-Digit PIN Inputs */}
                <div className="flex items-center justify-center gap-2.5 sm:gap-3.5 pt-1">
                  {pinDigits.map((digit, idx) => (
                    <input
                      key={`pin-slot-${idx}`}
                      ref={(el) => {
                        pinInputRefs.current[idx] = el;
                      }}
                      type="tel"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={4}
                      autoFocus={idx === 0}
                      autoComplete="one-time-code"
                      aria-label={`Passcode digit ${idx + 1}`}
                      value={digit}
                      onChange={(e) => handleDigitChange(idx, e.target.value)}
                      onKeyDown={(e) => handleDigitKeyDown(idx, e)}
                      className={`w-13 h-14 sm:w-14 sm:h-16 rounded-2xl border-2 text-center font-mono text-2xl font-black text-slate-900 bg-slate-50 focus:bg-white focus:outline-hidden transition-all ${
                        pinError
                          ? 'border-red-400 bg-red-50/40 focus:border-red-500'
                          : 'border-[#e5e5e5] focus:border-[#1cb0f6]'
                      }`}
                    />
                  ))}
                </div>

                {loading && (
                  <div className="flex items-center justify-center gap-1.5 text-[11px] font-bold text-slate-400">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600" />
                    <span>Syncing encrypted receipt record...</span>
                  </div>
                )}

                {pinError && (
                  <div className="px-3.5 py-2.5 rounded-xl bg-red-50 border border-red-200 text-[#E53935] text-xs font-bold flex items-center justify-center gap-2 text-left">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{pinError}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={enteredPin.length < 4 || pendingUnlockCheck}
                  className="w-full py-3.5 px-5 rounded-2xl bg-[#58cc02] hover:bg-[#4eb802] border-b-[4px] border-[#46a302] active:border-b-0 active:translate-y-[3px] text-white font-display text-sm sm:text-base font-black flex items-center justify-center gap-2 cursor-pointer transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {pendingUnlockCheck ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Verifying Passcode...</span>
                    </>
                  ) : (
                    <>
                      <KeyRound className="w-4 h-4" />
                      <span>Unlock Receipt</span>
                    </>
                  )}
                </button>
              </form>

              {/* Compact Direct Sponsorship Banner on 4-Digit PIN Lock Screen */}
              <DirectSponsorBanner variant="inline" />
            </div>
          ) : (
            /* Unlocked Fee & Admission Receipt View */
            <div className="space-y-3.5">
              {/* Member/Student Summary Banner */}
              {(meta.studentName || (!isGymReceipt && meta.seatNo)) && (
                <div className="bg-white duo-card px-4 py-3 flex items-center justify-between gap-2 print:hidden">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0">
                      <ReceiptIndianRupee className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="font-display text-sm font-black text-[#3c3c3c] truncate">
                        {meta.studentName || (isGymReceipt ? 'Member Receipt' : 'Student Receipt')}
                      </p>
                      <p className="text-[11px] font-bold text-slate-500 truncate">
                        {isGymReceipt
                          ? activeReceiptData?.shift || 'Membership Fee Receipt'
                          : meta.seatNo
                          ? `Seat #${meta.seatNo}`
                          : 'Verified Digital Receipt'}
                      </p>
                    </div>
                  </div>
                  <span className="px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-700 border border-emerald-200 text-[10px] font-black uppercase shrink-0">
                    {isGymReceipt ? 'Official Receipt' : 'Verified Copy'}
                  </span>
                </div>
              )}

              {/* Action Buttons */}
              {canShowActions && (
                <div className="grid grid-cols-2 sm:flex items-center gap-2 print:hidden">
                  <button
                    type="button"
                    disabled={Boolean(downloadingType)}
                    onClick={handleDownloadPdf}
                    className="col-span-2 sm:flex-1 py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 border-b-[3px] border-emerald-800 active:border-b-0 active:translate-y-[2px] text-white text-xs sm:text-sm font-black flex items-center justify-center gap-2 cursor-pointer transition-all disabled:opacity-60"
                  >
                    {downloadingType === 'pdf' ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Preparing PDF...</span>
                      </>
                    ) : (
                      <>
                        <FileDown className="w-4 h-4" />
                        <span>Download PDF</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    disabled={Boolean(downloadingType)}
                    onClick={() => void handleDownloadPng()}
                    className="py-2.5 px-3.5 rounded-xl duo-btn-white text-xs font-black text-slate-800 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    {downloadingType === 'png' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    <span>Save PNG</span>
                  </button>

                  <button
                    type="button"
                    onClick={handlePrint}
                    className="py-2.5 px-3.5 rounded-xl duo-btn-white text-xs font-black text-slate-800 flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Print</span>
                  </button>
                </div>
              )}

              {downloadedMessage && (
                <div className="px-3.5 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold flex items-center gap-2 print:hidden">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>{downloadedMessage}</span>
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
                      src={resolvedImgUrl || inlinePreviewDataUrl}
                      alt={`${meta.studentName || (isGymReceipt ? 'Member' : 'Student')} Receipt`}
                      onLoad={() => setImgLoading(false)}
                      onError={() => {
                        setImgLoading(false);
                        setImgError(
                          isGymReceipt
                            ? 'Could not load the receipt image. Please request a fresh receipt link from your gym.'
                            : 'Could not load the receipt image. Please request a fresh receipt link from your library owner.'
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
          )}
        </div>
      </main>

      {/* Sleek Bottom Footer Branding on Receipt View (neutral Ekā only for Gyms) */}
      {(isUnlocked || isGymReceipt) && !showUnavailableCard && (
        <DirectSponsorBanner variant="sticky-bottom" sponsor={sponsorBannerProps} />
      )}
    </div>
  );
};
