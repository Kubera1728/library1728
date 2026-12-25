/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Download,
  FileDown,
  Image as ImageIcon,
  Loader2,
  MessageCircle,
  Phone,
  Printer,
  ReceiptIndianRupee,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { FeePayment, Library, Shift, Student, normalizeVenueType } from '../types/database';
import { dataService } from '../lib/supabase';
import {
  buildInstantReceiptShareUrl,
  buildReceiptDataFromStudent,
  downloadBulkReceiptsA4Pdf,
  downloadReceiptPng,
  formatReceiptDate,
  generateReceiptPngDataUrl,
  generateShortReceiptId,
  persistShortReceiptInBackground,
  ReceiptData,
  ReceiptKind,
  saveShortReceiptNow,
} from '../lib/receiptGenerator';
import {
  getWhatsAppLinkProps,
  isStudentExited,
  isValidWhatsAppPhone,
  playSound,
  upsertFeeBreakdownMetaTag,
  upsertReceiptIdTag,
} from '../lib/utils';

interface ReceiptCardProps {
  data: ReceiptData;
  compactForA4?: boolean;
}

/**
 * Compact HTML/CSS Receipt Card optimized for both screen preview and 4-in-1 A4 print grid.
 */
export const ReceiptHtmlTemplate: React.FC<ReceiptCardProps> = ({
  data,
  compactForA4 = false,
}) => {
  const isRenewal = data.receiptType === 'Renewal Receipt';
  const isGym = normalizeVenueType(data.venueType) === 'gym';

  return (
    <div
      className={`bg-white border-2 border-slate-900 rounded-xl flex flex-col justify-between overflow-hidden text-slate-900 ${
        compactForA4 ? 'h-full w-full p-2.5 text-[10px] leading-tight' : 'w-full p-4 text-xs'
      }`}
    >
      {/* Header */}
      <div className="space-y-1.5">
        <div
          className={`bg-slate-900 text-white rounded-lg border-t-4 border-[#E53935] text-center ${
            compactForA4 ? 'px-2 py-1.5' : 'px-3 py-2.5'
          }`}
        >
          <h4
            className={`font-display font-black tracking-tight leading-snug truncate ${
              compactForA4 ? 'text-[12px]' : 'text-base'
            }`}
          >
            {data.libraryName}
          </h4>
          {(data.libraryLocation || data.libraryPhone) && (
            <p
              className={`text-slate-300 font-medium truncate ${
                compactForA4 ? 'text-[8.5px]' : 'text-[11px]'
              }`}
            >
              {[data.libraryLocation, data.libraryPhone ? `Ph: ${data.libraryPhone}` : '']
                .filter(Boolean)
                .join(' • ')}
            </p>
          )}
          <div className="mt-1 flex items-center justify-center">
            <span
              className={`inline-block font-black uppercase tracking-wider rounded-md text-white ${
                isRenewal ? 'bg-sky-600' : 'bg-[#E53935]'
              } ${compactForA4 ? 'px-2 py-0.5 text-[8.5px]' : 'px-3 py-0.5 text-[10px]'}`}
            >
              {data.receiptType}
            </span>
          </div>
        </div>

        {/* Receipt No & Date Strip */}
        <div
          className={`flex items-center justify-between border-b border-slate-200 pb-1 ${
            compactForA4 ? 'text-[9px]' : 'text-[11px]'
          }`}
        >
          <div className="min-w-0">
            <span className="text-slate-400 font-bold uppercase mr-1">No:</span>
            <span className="font-mono font-bold text-slate-800">{data.receiptNo}</span>
          </div>
          <div className="shrink-0">
            <span className="text-slate-400 font-bold uppercase mr-1">Date:</span>
            <span className="font-bold text-slate-800">{formatReceiptDate(data.paymentDate)}</span>
          </div>
        </div>

        {/* Member/Student & optional Seat Details */}
        <div
          className={`bg-slate-50 border border-slate-200 rounded-lg ${
            compactForA4 ? 'p-1.5 space-y-1' : 'p-2.5 space-y-1.5'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="text-[8.5px] font-bold uppercase text-slate-400">
                {isGym ? 'Member Name' : 'Student Name'}
              </div>
              <div
                className={`font-display font-black text-slate-900 truncate ${
                  compactForA4 ? 'text-[11px]' : 'text-sm'
                }`}
              >
                {data.studentName}
              </div>
            </div>
            {!isGym && (
              <div className="bg-slate-900 text-white rounded-md px-2 py-0.5 text-center shrink-0">
                <div className="text-[7.5px] font-bold uppercase text-slate-300 leading-none">
                  Seat No.
                </div>
                <div
                  className={`font-mono font-black leading-tight ${
                    compactForA4 ? 'text-[10.5px]' : 'text-xs'
                  }`}
                >
                  #{data.seatNo}
                </div>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <div className="min-w-0">
              <div className="text-[8px] font-bold uppercase text-slate-400">WhatsApp No.</div>
              <div className="font-mono font-bold text-slate-800 truncate">
                {data.whatsappNo || 'N/A'}
              </div>
            </div>
            <div className="min-w-0 text-right">
              <div className="text-[8px] font-bold uppercase text-slate-400">Admission Date</div>
              <div className="font-bold text-slate-800 truncate">
                {formatReceiptDate(data.admissionDate)}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5 pt-0.5 border-t border-slate-200/70">
            <div className="min-w-0">
              <div className="text-[8px] font-bold uppercase text-slate-400">
                {isGym ? 'Plan' : 'Shift'}
              </div>
              <div className="font-bold text-slate-800 truncate">{data.shift}</div>
              {isGym && ((data.bonusDays || 0) > 0 || (data.totalSessions || 0) > 0) && (
                <div className="text-[8px] font-bold text-emerald-700 truncate mt-0.5">
                  {[
                    (data.bonusDays || 0) > 0 ? `+${data.bonusDays} Free Days` : '',
                    (data.totalSessions || 0) > 0 ? `${data.totalSessions} Sessions` : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
              )}
            </div>
            <div className="min-w-0 text-right">
              <div className="text-[8px] font-bold uppercase text-slate-400">Membership Period</div>
              <div className="font-bold text-slate-800 truncate">
                {formatReceiptDate(data.startDate)} – {formatReceiptDate(data.validTill)}
              </div>
            </div>
          </div>
        </div>

        {/* Fee Breakdown Table */}
        <div className="border border-slate-300 rounded-lg overflow-hidden">
          {isGym ? (
            (() => {
              const regFee = Math.max(0, Math.round(data.registrationFee || 0));
              const addonFee = Math.max(0, Math.round(data.addonFee || 0));
              const planFee = Math.max(
                0,
                Math.round(
                  data.planFee !== undefined
                    ? data.planFee
                    : Math.max(0, data.totalFees - regFee - addonFee)
                )
              );
              return (
                <>
                  <div className="flex items-center justify-between px-2 py-1 border-b border-slate-200 bg-white">
                    <span className="font-semibold text-slate-600">Registration Fee</span>
                    <span className="font-mono font-bold text-slate-900">
                      ₹{regFee.toLocaleString('en-IN')}
                    </span>
                  </div>
                  <div className="flex items-center justify-between px-2 py-1 border-b border-slate-200 bg-white">
                    <span className="font-semibold text-slate-600">Plan Fee</span>
                    <span className="font-mono font-bold text-slate-900">
                      ₹{planFee.toLocaleString('en-IN')}
                    </span>
                  </div>
                  <div className="flex items-center justify-between px-2 py-1 border-b border-slate-200 bg-white">
                    <span className="font-semibold text-slate-600">PT / Add-on</span>
                    <span className="font-mono font-bold text-slate-900">
                      ₹{addonFee.toLocaleString('en-IN')}
                    </span>
                  </div>
                  <div className="flex items-center justify-between px-2 py-1 border-b border-slate-200 bg-white">
                    <span className="font-semibold text-slate-600">Discount</span>
                    <span
                      className={`font-mono font-bold ${
                        data.discount > 0 ? 'text-sky-700' : 'text-slate-500'
                      }`}
                    >
                      {data.discount > 0 ? `- ₹${data.discount.toLocaleString('en-IN')}` : '₹0'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between px-2 py-1 border-b border-slate-200 bg-emerald-50">
                    <span className="font-extrabold text-emerald-900">Paid</span>
                    <span className="font-mono font-black text-emerald-700">
                      ₹{data.paidAmount.toLocaleString('en-IN')}
                    </span>
                  </div>
                  <div
                    className={`flex items-center justify-between px-2 py-1 ${
                      data.dueAmount > 0 ? 'bg-red-50' : 'bg-slate-50'
                    }`}
                  >
                    <span
                      className={`font-extrabold ${
                        data.dueAmount > 0 ? 'text-red-900' : 'text-slate-700'
                      }`}
                    >
                      Pending Due
                    </span>
                    <span
                      className={`font-mono font-black ${
                        data.dueAmount > 0 ? 'text-red-600' : 'text-slate-800'
                      }`}
                    >
                      ₹{data.dueAmount.toLocaleString('en-IN')}
                    </span>
                  </div>
                </>
              );
            })()
          ) : (
            <>
              <div className="flex items-center justify-between px-2 py-1 border-b border-slate-200 bg-white">
                <span className="font-semibold text-slate-600">Total Fees</span>
                <span className="font-mono font-bold text-slate-900">
                  ₹{data.totalFees.toLocaleString('en-IN')}
                </span>
              </div>
              <div className="flex items-center justify-between px-2 py-1 border-b border-slate-200 bg-white">
                <span className="font-semibold text-slate-600">Discount</span>
                <span
                  className={`font-mono font-bold ${
                    data.discount > 0 ? 'text-sky-700' : 'text-slate-500'
                  }`}
                >
                  {data.discount > 0 ? `- ₹${data.discount.toLocaleString('en-IN')}` : '₹0'}
                </span>
              </div>
              <div className="flex items-center justify-between px-2 py-1 border-b border-slate-200 bg-emerald-50">
                <span className="font-extrabold text-emerald-900">Advance / Paid Amount</span>
                <span className="font-mono font-black text-emerald-700">
                  ₹{data.paidAmount.toLocaleString('en-IN')}
                </span>
              </div>
              <div
                className={`flex items-center justify-between px-2 py-1 ${
                  data.dueAmount > 0 ? 'bg-red-50' : 'bg-slate-50'
                }`}
              >
                <span
                  className={`font-extrabold ${
                    data.dueAmount > 0 ? 'text-red-900' : 'text-slate-700'
                  }`}
                >
                  Due Amount
                </span>
                <span
                  className={`font-mono font-black ${
                    data.dueAmount > 0 ? 'text-red-600' : 'text-slate-800'
                  }`}
                >
                  ₹{data.dueAmount.toLocaleString('en-IN')}
                </span>
              </div>
            </>
          )}
        </div>

        {/* Payment Mode & Next Due Date */}
        <div className="grid grid-cols-2 gap-1.5">
          <div className="bg-slate-50 border border-slate-200 rounded-md px-2 py-1">
            <div className="text-[8px] font-bold uppercase text-slate-400">Payment Mode</div>
            <div className="font-extrabold text-slate-900 truncate">{data.paymentMode}</div>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded-md px-2 py-1 text-right">
            <div className="text-[8px] font-bold uppercase text-slate-400">Next Due Date</div>
            <div className="font-extrabold text-[#E53935] truncate">
              {formatReceiptDate(data.nextDueDate)}
            </div>
          </div>
        </div>
      </div>

      {/* Authorised Signature Footer */}
      <div
        className={`flex items-end justify-between border-t border-slate-200 ${
          compactForA4 ? 'pt-2 mt-1.5' : 'pt-3 mt-3'
        }`}
      >
        <div className="text-[8px] font-semibold text-slate-400">
          Computer-generated · Ekā
        </div>
        <div className="text-center min-w-0">
          {data.ownerName ? (
            <div
              className={`font-serif italic font-bold text-slate-900 truncate max-w-[140px] mx-auto ${
                compactForA4 ? 'text-[10px] leading-tight mb-0.5' : 'text-sm leading-tight mb-0.5'
              }`}
            >
              {data.ownerName}
            </div>
          ) : (
            <div className={compactForA4 ? 'h-3' : 'h-4'} />
          )}
          <div
            className={`border-b border-slate-500 mx-auto ${
              compactForA4 ? 'w-24 mb-0.5' : 'w-32 mb-1'
            }`}
          />
          <div
            className={`font-bold text-slate-700 ${
              compactForA4 ? 'text-[8.5px]' : 'text-[10px]'
            }`}
          >
            {data.authorisedSignLabel}
          </div>
        </div>
      </div>
    </div>
  );
};

function printReceiptsViaPortal(
  setPrintDocs: (docs: ReceiptData[]) => void,
  docs: ReceiptData[],
  onBeforePrint?: () => void
) {
  if (docs.length === 0) return;
  setPrintDocs(docs);
  document.body.classList.add('eka-printing-receipts');

  const cleanup = () => {
    document.body.classList.remove('eka-printing-receipts');
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);

  window.setTimeout(() => {
    onBeforePrint?.();
    window.print();
    // Safety cleanup for browsers where afterprint doesn't fire reliably
    window.setTimeout(cleanup, 1500);
  }, 120);
}

interface ReceiptPrintPortalProps {
  receipts: ReceiptData[];
}

export const ReceiptPrintSheetPortal: React.FC<ReceiptPrintPortalProps> = ({ receipts }) => {
  if (typeof document === 'undefined' || receipts.length === 0) return null;

  const pages: ReceiptData[][] = [];
  for (let i = 0; i < receipts.length; i += 4) {
    pages.push(receipts.slice(i, i + 4));
  }

  return createPortal(
    <div className="print-receipt-sheet" aria-hidden="true">
      {pages.map((pageItems, pageIndex) => (
        <div key={`print-page-${pageIndex}`} className="print-a4-page">
          {pageItems.map((item) => (
            <div key={item.receiptNo + item.studentId} className="print-receipt-card">
              <ReceiptHtmlTemplate data={item} compactForA4 />
            </div>
          ))}
        </div>
      ))}
    </div>,
    document.body
  );
};

interface SingleReceiptModalProps {
  isOpen: boolean;
  onClose: () => void;
  libraryId: string;
  library: Library | null;
  student: Student | null;
  studentPin?: string;
  feePayments: FeePayment[];
  shifts: Shift[];
  monthKey?: string;
  initialReceiptType?: ReceiptKind;
  onFeeDataUpdated?: () => void;
}

export const SingleReceiptModal: React.FC<SingleReceiptModalProps> = ({
  isOpen,
  onClose,
  libraryId,
  library,
  student,
  studentPin,
  feePayments,
  shifts,
  monthKey,
  initialReceiptType,
  onFeeDataUpdated,
}) => {
  const [freshLibrary, setFreshLibrary] = useState<Library | null>(library);
  const [freshStudent, setFreshStudent] = useState<Student | null>(student);
  const [freshPayments, setFreshPayments] = useState<FeePayment[]>(feePayments);
  const [resolvedStudentPin, setResolvedStudentPin] = useState<string>(
    (studentPin || student?.student_pin || '').trim()
  );
  const [syncingSupabase, setSyncingSupabase] = useState(false);

  const [receiptType, setReceiptType] = useState<ReceiptKind>(
    initialReceiptType || 'Admission Receipt'
  );
  const [totalFees, setTotalFees] = useState<number>(0);
  const [discount, setDiscount] = useState<number>(0);
  const [paidAmount, setPaidAmount] = useState<number>(0);
  const [paymentMode, setPaymentMode] = useState<string>('Cash');
  const [nextDueDate, setNextDueDate] = useState<string>('');
  const [showImagePreview, setShowImagePreview] = useState(false);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);
  const [shareError, setShareError] = useState<string | null>(null);
  const [missingPhoneDraft, setMissingPhoneDraft] = useState('');
  const [savingPhone, setSavingPhone] = useState(false);
  const [printDocs, setPrintDocs] = useState<ReceiptData[]>([]);
  const receiptCardRef = useRef<HTMLDivElement | null>(null);
  const phoneInputRef = useRef<HTMLInputElement | null>(null);

  // Fetch latest student & fee records directly from Supabase upon opening
  useEffect(() => {
    if (!isOpen || !student) return;
    setShareFeedback(null);
    setShareError(null);
    setMissingPhoneDraft(student.phone || '');
    setFreshLibrary(library);
    setFreshStudent(student);
    setFreshPayments(feePayments);
    const isGymModal = normalizeVenueType(library?.venue_type) === 'gym';
    const initialPin = isGymModal ? '' : (studentPin || student.student_pin || '').trim();
    setResolvedStudentPin(initialPin);

    const initialData = buildReceiptDataFromStudent({
      student,
      library,
      feePayments,
      shifts,
      monthKey,
      overrides: {
        ...(initialReceiptType ? { receiptType: initialReceiptType } : {}),
        ...(!isGymModal && initialPin ? { studentPin: initialPin } : {}),
      },
    });
    setReceiptType(initialData.receiptType);
    setTotalFees(initialData.totalFees);
    setDiscount(initialData.discount);
    setPaidAmount(initialData.paidAmount);
    setPaymentMode(initialData.paymentMode);
    setNextDueDate(initialData.nextDueDate);

    let cancelled = false;
    setSyncingSupabase(true);
    Promise.all([
      dataService.fetchReceiptSourceData(libraryId),
      isGymModal || initialPin
        ? Promise.resolve(initialPin || null)
        : dataService
            .resolveStudentPin({
              studentId: student.id,
              libraryId,
              seatNo: student.seat_number,
              studentName: student.name,
            })
            .catch(() => null),
    ])
      .then(([res, fetchedPin]) => {
        if (cancelled) return;
        if (res.library) setFreshLibrary(res.library);
        const latestStu = res.students.find((s) => s.id === student.id) || student;
        const resolvedIsGym = normalizeVenueType((res.library || library)?.venue_type) === 'gym';
        const effectivePin = resolvedIsGym
          ? ''
          : (initialPin || fetchedPin || latestStu.student_pin || '').trim();
        if (effectivePin) setResolvedStudentPin(effectivePin);
        setFreshStudent(latestStu);
        setFreshPayments(res.feePayments);

        const refreshed = buildReceiptDataFromStudent({
          student: latestStu,
          library: res.library || library,
          feePayments: res.feePayments,
          shifts: res.shifts.length > 0 ? res.shifts : shifts,
          monthKey,
          overrides: {
            ...(initialReceiptType ? { receiptType: initialReceiptType } : {}),
            ...(!resolvedIsGym && effectivePin ? { studentPin: effectivePin } : {}),
          },
        });
        setReceiptType(refreshed.receiptType);
        setTotalFees(refreshed.totalFees);
        setDiscount(refreshed.discount);
        setPaidAmount(refreshed.paidAmount);
        setPaymentMode(refreshed.paymentMode);
        setNextDueDate(refreshed.nextDueDate);
      })
      .finally(() => {
        if (!cancelled) setSyncingSupabase(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, student?.id, libraryId, studentPin]);

  const dueAmount = Math.max(0, Math.round(totalFees - discount - paidAmount));

  const receiptData: ReceiptData | null = useMemo(() => {
    if (!freshStudent) return null;
    const isGymModal = normalizeVenueType(freshLibrary?.venue_type) === 'gym';
    const effectivePin = isGymModal
      ? ''
      : (resolvedStudentPin || studentPin || freshStudent.student_pin || '').trim();
    return buildReceiptDataFromStudent({
      student: freshStudent,
      library: freshLibrary,
      feePayments: freshPayments,
      shifts,
      monthKey,
      overrides: {
        receiptType,
        totalFees,
        discount,
        paidAmount,
        dueAmount,
        paymentMode,
        nextDueDate: nextDueDate || freshStudent.subscription_end,
        ...(!isGymModal && effectivePin ? { studentPin: effectivePin } : {}),
      },
    });
  }, [
    freshStudent,
    freshLibrary,
    freshPayments,
    shifts,
    monthKey,
    receiptType,
    totalFees,
    discount,
    paidAmount,
    dueAmount,
    paymentMode,
    nextDueDate,
    resolvedStudentPin,
    studentPin,
  ]);

  const previewPngUrl = useMemo(() => {
    if (!showImagePreview || !receiptData) return '';
    return generateReceiptPngDataUrl(receiptData);
  }, [showImagePreview, receiptData]);

  const hasValidPhone = Boolean(receiptData && isValidWhatsAppPhone(receiptData.whatsappNo));

  const activeShortId = useMemo(() => {
    if (!receiptData) return null;
    return generateShortReceiptId(receiptData);
  }, [receiptData]);

  const instantShare = useMemo(() => {
    if (!receiptData || !hasValidPhone) return null;
    try {
      return buildInstantReceiptShareUrl(receiptData);
    } catch {
      return null;
    }
  }, [receiptData, hasValidPhone]);

  // Immediately upsert receipt record into Supabase whenever modal opens or receipt fields change
  useEffect(() => {
    if (!isOpen || !receiptData || !activeShortId) return;
    persistShortReceiptInBackground(receiptData, activeShortId);
  }, [isOpen, receiptData, activeShortId]);

  if (!isOpen || !student || !receiptData) return null;
  const isGymReceipt = normalizeVenueType(receiptData.venueType) === 'gym';

  const handleSaveMissingPhone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!freshStudent) return;
    if (!isValidWhatsAppPhone(missingPhoneDraft)) {
      setShareError('Please enter a valid 10-digit student WhatsApp phone number.');
      phoneInputRef.current?.focus();
      return;
    }
    setSavingPhone(true);
    setShareError(null);
    try {
      const cleaned = missingPhoneDraft.trim();
      await dataService.updateStudent({
        id: freshStudent.id,
        phone: cleaned,
      });
      const updated: Student = { ...freshStudent, phone: cleaned };
      setFreshStudent(updated);
      playSound('success');
      setShareFeedback(`Phone number saved for ${updated.name}. Ready to send on WhatsApp!`);
      onFeeDataUpdated?.();
    } catch (err: any) {
      setShareError(err?.message || 'Could not save phone number. Please try again.');
    } finally {
      setSavingPhone(false);
    }
  };

  const persistBreakdownToSupabase = async (preservedShortId?: string) => {
    if (!freshStudent) return;
    const targetMonth = monthKey || new Date().toISOString().slice(0, 7);
    const todayIso = new Date().toISOString().slice(0, 10);
    const targetReceiptId =
      preservedShortId ||
      activeShortId ||
      (receiptData ? generateShortReceiptId(receiptData) : '');
    let nextNotes = upsertFeeBreakdownMetaTag(freshStudent.notes, {
      totalFee: totalFees,
      discount,
      paidAmount,
      dueAmount,
      paymentMode,
      receiptType: receiptType === 'Renewal Receipt' ? 'Renewal' : 'Admission',
    });
    if (targetReceiptId) {
      nextNotes = upsertReceiptIdTag(nextNotes, targetReceiptId);
    }

    await dataService.markFeePaymentPaid({
      libraryId,
      student: { ...freshStudent, notes: nextNotes },
      monthKey: targetMonth,
      amount: paidAmount,
      paymentDate: receiptData.paymentDate || todayIso,
      totalFee: totalFees,
      discount,
      paidAmount,
      dueAmount,
      paymentMode,
      receiptType: receiptType === 'Renewal Receipt' ? 'Renewal' : 'Admission',
    });

    if (nextNotes !== freshStudent.notes) {
      await dataService
        .updateStudent({ id: freshStudent.id, notes: nextNotes })
        .catch(() => {});
      setFreshStudent((prev) => (prev ? { ...prev, notes: nextNotes } : prev));
    }
    if (receiptData) {
      await saveShortReceiptNow(receiptData, targetReceiptId || undefined).catch(() => {});
    }
    onFeeDataUpdated?.();
  };

  const handleMissingPhoneClick = () => {
    if (!receiptData) return;
    setShareFeedback(null);
    setShareError(
      `Phone number is missing for ${receiptData.studentName}. Please add the student's WhatsApp phone number first.`
    );
    phoneInputRef.current?.focus();
  };

  const handleDownloadImage = async () => {
    if (!receiptData) return;
    await persistBreakdownToSupabase().catch(() => {});
    await downloadReceiptPng(receiptData, receiptCardRef.current);
    playSound('pop');
    setShareFeedback('Receipt PNG image saved to your device.');
  };

  const handlePrintSingle = async () => {
    if (!receiptData) return;
    await persistBreakdownToSupabase().catch(() => {});
    playSound('pop');
    printReceiptsViaPortal(setPrintDocs, [receiptData]);
  };

  return (
    <>
      <ReceiptPrintSheetPortal receipts={printDocs} />
      <div
        className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-4 overflow-y-auto"
        onClick={onClose}
      >
        <div
          className="bg-white border-3 border-[#e5e5e5] rounded-3xl max-w-2xl w-full duo-card shadow-2xl overflow-hidden flex flex-col max-h-[94dvh]"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Modal Header */}
          <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
                <ReceiptIndianRupee className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h3 className="font-display text-base font-black text-[#3c3c3c] truncate">
                    Fee &amp; Admission Receipt
                  </h3>
                  {syncingSupabase && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold text-sky-600">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      Syncing
                    </span>
                  )}
                </div>
                <p className="text-[11px] font-bold text-slate-500 truncate">
                  {isGymReceipt
                    ? `${receiptData.studentName} · ${receiptData.shift}`
                    : `${receiptData.studentName} · Seat #${receiptData.seatNo}`}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
              aria-label="Close receipt modal"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Body: Editable Breakdown + Live Receipt Preview */}
          <div className="overflow-y-auto p-3.5 sm:p-4 space-y-3 flex-1">
            {/* Quick Breakdown Controls */}
            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  {(['Admission Receipt', 'Renewal Receipt'] as const).map((kind) => (
                    <button
                      key={kind}
                      type="button"
                      onClick={() => {
                        playSound('pop');
                        setReceiptType(kind);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-black transition-all cursor-pointer border ${
                        receiptType === kind
                          ? kind === 'Renewal Receipt'
                            ? 'bg-sky-600 text-white border-sky-700'
                            : 'bg-[#E53935] text-white border-[#B71C1C]'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {kind}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    playSound('pop');
                    setShowImagePreview((v) => !v);
                  }}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-black bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 flex items-center gap-1 cursor-pointer"
                >
                  <ImageIcon className="w-3.5 h-3.5 text-sky-600" />
                  <span>{showImagePreview ? 'Show Card View' : 'Preview PNG Image'}</span>
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                <div>
                  <label className="block text-[9.5px] font-black uppercase text-slate-500 mb-0.5">
                    Total Fee (₹)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={totalFees}
                    onChange={(e) => {
                      const nextTotal = Math.max(0, Number(e.target.value) || 0);
                      setTotalFees(nextTotal);
                      setPaidAmount(Math.max(0, nextTotal - discount));
                    }}
                    className="w-full px-2.5 py-1.5 rounded-xl border-2 border-[#e5e5e5] bg-white text-xs font-black tabular-nums focus:border-[#1cb0f6] focus:outline-hidden"
                  />
                </div>

                <div>
                  <label className="block text-[9.5px] font-black uppercase text-slate-500 mb-0.5">
                    Discount (₹)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={discount}
                    onChange={(e) => {
                      const nextDisc = Math.max(0, Number(e.target.value) || 0);
                      setDiscount(nextDisc);
                      setPaidAmount(Math.max(0, totalFees - nextDisc));
                    }}
                    className="w-full px-2.5 py-1.5 rounded-xl border-2 border-[#e5e5e5] bg-white text-xs font-black tabular-nums focus:border-[#1cb0f6] focus:outline-hidden"
                  />
                </div>

                <div>
                  <label className="block text-[9.5px] font-black uppercase text-slate-500 mb-0.5">
                    Paid Amt (₹)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={paidAmount}
                    onChange={(e) => setPaidAmount(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full px-2.5 py-1.5 rounded-xl border-2 border-[#e5e5e5] bg-white text-xs font-black tabular-nums text-emerald-700 focus:border-emerald-500 focus:outline-hidden"
                  />
                </div>

                <div>
                  <label className="block text-[9.5px] font-black uppercase text-slate-500 mb-0.5">
                    Mode
                  </label>
                  <select
                    value={paymentMode}
                    onChange={(e) => setPaymentMode(e.target.value)}
                    className="w-full px-2 py-1.5 rounded-xl border-2 border-[#e5e5e5] bg-white text-xs font-bold focus:border-[#1cb0f6] focus:outline-hidden"
                  >
                    <option value="Cash">Cash</option>
                    <option value="UPI">UPI</option>
                    <option value="Online">Online</option>
                    <option value="Card">Card</option>
                    <option value="Bank Transfer">Bank Transfer</option>
                  </select>
                </div>

                <div className="col-span-2 sm:col-span-1">
                  <label className="block text-[9.5px] font-black uppercase text-slate-500 mb-0.5">
                    Next Due Date
                  </label>
                  <input
                    type="date"
                    value={nextDueDate}
                    onChange={(e) => setNextDueDate(e.target.value)}
                    className="w-full px-2 py-1.5 rounded-xl border-2 border-[#e5e5e5] bg-white text-[11px] font-bold tabular-nums focus:border-[#1cb0f6] focus:outline-hidden"
                  />
                </div>
              </div>
            </div>

            {/* Live Receipt Preview */}
            <div className="max-w-md mx-auto">
              {showImagePreview && previewPngUrl ? (
                <img
                  src={previewPngUrl}
                  alt={`${receiptData.studentName} Receipt Preview`}
                  className="w-full rounded-2xl border-2 border-slate-200 shadow-sm"
                />
              ) : (
                <div ref={receiptCardRef} className="bg-white rounded-xl">
                  <ReceiptHtmlTemplate data={receiptData} />
                </div>
              )}
            </div>

            {!hasValidPhone && (
              <form
                onSubmit={(e) => void handleSaveMissingPhone(e)}
                className="px-3.5 py-2.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs space-y-2"
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div className="font-bold">
                    {isGymReceipt
                      ? 'Member phone number is missing. Please add a phone number first to send the receipt on WhatsApp.'
                      : 'Student phone number is missing. Please add a phone number first to send the receipt on WhatsApp.'}
                  </div>
                </div>
                <div className="flex items-center gap-2 pl-6">
                  <div className="relative flex-1">
                    <Phone className="w-3.5 h-3.5 text-amber-600 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      ref={phoneInputRef}
                      type="tel"
                      value={missingPhoneDraft}
                      onChange={(e) => setMissingPhoneDraft(e.target.value)}
                      placeholder="Enter 10-digit WhatsApp number"
                      className="w-full pl-8 pr-2.5 py-1.5 rounded-lg border border-amber-300 bg-white text-xs font-bold text-slate-900 focus:border-[#1cb0f6] focus:outline-hidden"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={savingPhone}
                    className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-black cursor-pointer disabled:opacity-60 shrink-0"
                  >
                    {savingPhone ? 'Saving...' : 'Save Phone'}
                  </button>
                </div>
              </form>
            )}

            {shareError && (
              <div className="px-3 py-2.5 rounded-xl bg-red-50 border border-red-200 text-[#E53935] text-xs font-bold flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{shareError}</span>
              </div>
            )}

            {shareFeedback && (
              <div className="px-3 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{shareFeedback}</span>
              </div>
            )}
          </div>

          {/* Modal Footer Actions */}
          <div className="px-4 py-3 border-t border-slate-100 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleDownloadImage()}
                className="px-3 py-2 rounded-xl duo-btn-white text-xs font-black flex items-center gap-1.5 cursor-pointer min-h-[38px]"
              >
                <Download className="w-3.5 h-3.5 text-slate-700" />
                <span>Download PNG</span>
              </button>

              <button
                type="button"
                onClick={() => void handlePrintSingle()}
                className="px-3 py-2 rounded-xl duo-btn-white text-xs font-black flex items-center gap-1.5 cursor-pointer min-h-[38px]"
              >
                <Printer className="w-3.5 h-3.5 text-slate-700" />
                <span>Print</span>
              </button>
            </div>

            {instantShare ? (
              <a
                {...getWhatsAppLinkProps(instantShare.waUrl)}
                onClick={() => {
                  setShareError(null);
                  setShareFeedback(null);
                  playSound('success');
                  persistShortReceiptInBackground(receiptData, instantShare.shortId, true);
                  void persistBreakdownToSupabase(instantShare.shortId).catch(() => {});
                }}
                className="flex-1 sm:flex-none px-4 py-2 rounded-xl bg-[#25d366] hover:bg-[#1ebe5d] border-b-[3px] border-[#169c49] active:border-b-0 active:translate-y-[3px] text-white text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer min-h-[40px]"
              >
                <MessageCircle className="w-4 h-4 fill-white" />
                <span>Send on WhatsApp</span>
              </a>
            ) : (
              <button
                type="button"
                onClick={handleMissingPhoneClick}
                className="flex-1 sm:flex-none px-4 py-2 rounded-xl bg-[#25d366] hover:bg-[#1ebe5d] border-b-[3px] border-[#169c49] active:border-b-0 active:translate-y-[3px] text-white text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer min-h-[40px]"
              >
                <MessageCircle className="w-4 h-4 fill-white" />
                <span>Send on WhatsApp</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </>
  );
};

interface BulkReceiptBatchModalProps {
  isOpen: boolean;
  onClose: () => void;
  libraryId: string;
  library: Library | null;
  students: Student[];
  feePayments: FeePayment[];
  shifts: Shift[];
  monthKey?: string;
}

export const BulkReceiptBatchModal: React.FC<BulkReceiptBatchModalProps> = ({
  isOpen,
  onClose,
  libraryId,
  library,
  students,
  feePayments,
  shifts,
  monthKey,
}) => {
  const [freshLibrary, setFreshLibrary] = useState<Library | null>(library);
  const [freshStudents, setFreshStudents] = useState<Student[]>(students);
  const [freshPayments, setFreshPayments] = useState<FeePayment[]>(feePayments);
  const [loadingSupabase, setLoadingSupabase] = useState(false);

  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<'active' | 'paid' | 'all'>('active');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [showGridPreview, setShowGridPreview] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [batchActionState, setBatchActionState] = useState<{
    mode: 'pdf' | 'print';
    totalPages: number;
    currentPage: number;
    totalReceipts: number;
    currentReceipt: number;
  } | null>(null);
  const [batchSuccessToast, setBatchSuccessToast] = useState<string | null>(null);
  const [batchError, setBatchError] = useState<string | null>(null);
  const [printDocs, setPrintDocs] = useState<ReceiptData[]>([]);

  const targetMonthKey = monthKey || new Date().toISOString().slice(0, 7);

  // Auto-dismiss batch export success toast
  useEffect(() => {
    if (!batchSuccessToast) return;
    const timer = window.setTimeout(() => setBatchSuccessToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [batchSuccessToast]);

  // Pull fresh Supabase student + fee records when batch dialog opens
  useEffect(() => {
    if (!isOpen) return;
    setFreshLibrary(library);
    setFreshStudents(students);
    setFreshPayments(feePayments);
    setShowGridPreview(false);
    setBatchActionState(null);
    setBatchSuccessToast(null);
    setBatchError(null);

    const activeDefault = students
      .filter((s) => !isStudentExited(s))
      .map((s) => s.id);
    setSelectedIds(new Set(activeDefault));

    let cancelled = false;
    setLoadingSupabase(true);
    dataService
      .fetchReceiptSourceData(libraryId)
      .then((res) => {
        if (cancelled) return;
        if (res.library) setFreshLibrary(res.library);
        if (res.students.length > 0) {
          setFreshStudents(res.students);
          setSelectedIds(
            new Set(res.students.filter((s) => !isStudentExited(s)).map((s) => s.id))
          );
        }
        setFreshPayments(res.feePayments);
      })
      .finally(() => {
        if (!cancelled) setLoadingSupabase(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, libraryId]);

  const paidStudentIds = useMemo(() => {
    const set = new Set<string>();
    for (const fp of freshPayments) {
      if (fp.month_key === targetMonthKey && fp.status === 'paid') {
        set.add(fp.student_id);
      }
    }
    return set;
  }, [freshPayments, targetMonthKey]);

  const filteredStudents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return freshStudents.filter((s) => {
      if (filterMode === 'active' && isStudentExited(s)) return false;
      if (filterMode === 'paid' && (isStudentExited(s) || !paidStudentIds.has(s.id))) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        (s.seat_number || '').toLowerCase().includes(q) ||
        (s.phone || '').includes(q)
      );
    });
  }, [freshStudents, filterMode, paidStudentIds, search]);

  const selectedReceipts = useMemo(() => {
    return freshStudents
      .filter((s) => selectedIds.has(s.id))
      .map((student) =>
        buildReceiptDataFromStudent({
          student,
          library: freshLibrary,
          feePayments: freshPayments,
          shifts,
          monthKey: targetMonthKey,
        })
      );
  }, [freshStudents, selectedIds, freshLibrary, freshPayments, shifts, targetMonthKey]);

  const previewPages = useMemo(() => {
    const pages: ReceiptData[][] = [];
    for (let i = 0; i < selectedReceipts.length; i += 4) {
      pages.push(selectedReceipts.slice(i, i + 4));
    }
    return pages;
  }, [selectedReceipts]);

  if (!isOpen) return null;

  const allFilteredSelected =
    filteredStudents.length > 0 && filteredStudents.every((s) => selectedIds.has(s.id));

  const toggleAllFiltered = () => {
    playSound('pop');
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) {
        filteredStudents.forEach((s) => next.delete(s.id));
      } else {
        filteredStudents.forEach((s) => next.add(s.id));
      }
      return next;
    });
  };

  const toggleOne = (id: string) => {
    playSound('pop');
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handlePrintA4Batch = async () => {
    if (selectedReceipts.length === 0 || exportingPdf || batchActionState) return;
    const totalPages = previewPages.length;
    const totalReceipts = selectedReceipts.length;
    setBatchError(null);
    setBatchSuccessToast(null);
    setBatchActionState({
      mode: 'print',
      totalPages,
      currentPage: 1,
      totalReceipts,
      currentReceipt: totalReceipts,
    });
    playSound('pop');

    // Let browser paint the loading modal before mounting the print portal
    await new Promise((resolve) => window.setTimeout(resolve, 60));

    printReceiptsViaPortal(setPrintDocs, selectedReceipts, () => {
      setBatchActionState(null);
      setBatchSuccessToast(
        `A4 Batch print sheet (${totalPages} page${totalPages === 1 ? '' : 's'}, ${totalReceipts} receipt${totalReceipts === 1 ? '' : 's'}) ready!`
      );
    });
  };

  const handleDownloadA4Pdf = async () => {
    if (selectedReceipts.length === 0 || exportingPdf || batchActionState) return;
    const totalPages = previewPages.length;
    const totalReceipts = selectedReceipts.length;
    setBatchError(null);
    setBatchSuccessToast(null);
    setExportingPdf(true);
    setBatchActionState({
      mode: 'pdf',
      totalPages,
      currentPage: 1,
      totalReceipts,
      currentReceipt: 0,
    });

    try {
      // Yield 50ms so the loading modal renders cleanly before heavy jsPDF/canvas work
      await new Promise((resolve) => window.setTimeout(resolve, 50));
      await downloadBulkReceiptsA4Pdf(selectedReceipts, freshLibrary?.name, (progress) => {
        setBatchActionState((prev) =>
          prev
            ? {
                ...prev,
                currentReceipt: progress.currentReceipt,
                totalReceipts: progress.totalReceipts,
                currentPage: progress.currentPage,
                totalPages: progress.totalPages,
              }
            : prev
        );
      });
      playSound('success');
      setBatchSuccessToast(
        `A4 Batch PDF (${totalPages} page${totalPages === 1 ? '' : 's'}, ${totalReceipts} receipt${totalReceipts === 1 ? '' : 's'}) downloaded!`
      );
    } catch (err: any) {
      setBatchError(err?.message || 'Could not generate A4 Batch PDF. Please try again.');
    } finally {
      setExportingPdf(false);
      setBatchActionState(null);
    }
  };

  return (
    <>
      <ReceiptPrintSheetPortal receipts={printDocs} />
      {batchActionState && (
        <div
          className="fixed inset-0 z-[95] bg-black/55 backdrop-blur-xs flex items-center justify-center p-4 print:hidden"
          role="dialog"
          aria-modal="true"
          aria-live="polite"
        >
          <div className="bg-white border-3 border-[#e5e5e5] rounded-3xl max-w-sm w-full p-6 duo-card shadow-2xl text-center space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-sky-50 border-2 border-sky-200 text-[#1899d6] flex items-center justify-center mx-auto">
              <Loader2 className="w-7 h-7 animate-spin" />
            </div>
            <div className="space-y-1">
              <h4 className="font-display text-base font-black text-[#3c3c3c]">
                {batchActionState.mode === 'pdf'
                  ? `Generating A4 Batch PDF (${batchActionState.totalPages} ${
                      batchActionState.totalPages === 1 ? 'page' : 'pages'
                    })...`
                  : `Preparing A4 Print Sheet (${batchActionState.totalPages} ${
                      batchActionState.totalPages === 1 ? 'page' : 'pages'
                    })...`}
              </h4>
              <p className="text-xs font-bold text-slate-500">
                Please wait while we format {batchActionState.totalReceipts} receipt
                {batchActionState.totalReceipts === 1 ? '' : 's'} (4 per A4 sheet).
              </p>
            </div>

            {batchActionState.mode === 'pdf' && batchActionState.totalReceipts > 0 && (
              <div className="space-y-1.5">
                <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden border border-slate-200">
                  <div
                    className="h-full bg-[#1cb0f6] transition-all duration-150"
                    style={{
                      width: `${Math.min(
                        100,
                        Math.round(
                          (batchActionState.currentReceipt / batchActionState.totalReceipts) * 100
                        )
                      )}%`,
                    }}
                  />
                </div>
                <p className="text-[11px] font-black text-slate-600 tabular-nums">
                  {batchActionState.currentReceipt} / {batchActionState.totalReceipts} receipts · Page{' '}
                  {batchActionState.currentPage} of {batchActionState.totalPages}
                </p>
              </div>
            )}
          </div>
        </div>
      )}
      <div
        className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-4 overflow-y-auto"
        onClick={() => {
          if (!batchActionState) onClose();
        }}
      >
        <div
          className="bg-white border-3 border-[#e5e5e5] rounded-3xl max-w-3xl w-full duo-card shadow-2xl overflow-hidden flex flex-col max-h-[94dvh]"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
                <Printer className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h3 className="font-display text-base font-black text-[#3c3c3c] truncate">
                    4-in-1 A4 Batch Receipts
                  </h3>
                  {loadingSupabase && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold text-sky-600">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      Syncing Supabase
                    </span>
                  )}
                </div>
                <p className="text-[11px] font-bold text-slate-500 truncate tabular-nums">
                  {selectedReceipts.length} selected · {previewPages.length} A4 page
                  {previewPages.length === 1 ? '' : 's'} (4 receipts per A4 sheet)
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
              aria-label="Close bulk receipt batch modal"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Controls */}
          <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              {(
                [
                  { id: 'active', label: 'Active' },
                  { id: 'paid', label: 'Paid This Month' },
                  { id: 'all', label: 'Include Exited' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    playSound('pop');
                    setFilterMode(tab.id);
                  }}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-black border cursor-pointer transition-all ${
                    filterMode === tab.id
                      ? 'bg-[#1cb0f6] text-white border-[#1899d6]'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={toggleAllFiltered}
                className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-black text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                {allFilteredSelected ? 'Deselect All' : 'Select All'}
              </button>

              <button
                type="button"
                onClick={() => {
                  playSound('pop');
                  setShowGridPreview((v) => !v);
                }}
                className="px-2.5 py-1 rounded-lg bg-slate-900 text-white text-[11px] font-black flex items-center gap-1 cursor-pointer"
              >
                <Sparkles className="w-3 h-3 text-amber-300" />
                <span>{showGridPreview ? 'Back to List' : 'Preview 2×2 A4 Sheet'}</span>
              </button>
            </div>
          </div>

          {/* Search bar when in list view */}
          {!showGridPreview && (
            <div className="px-4 py-2 border-b border-slate-100 shrink-0">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter students by name, seat, or WhatsApp..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-xl border-2 border-[#e5e5e5] text-xs font-bold focus:border-[#1cb0f6] focus:outline-hidden"
                />
              </div>
            </div>
          )}

          {/* Scrollable Body: Either Student Selector List OR 2x2 A4 Sheet Preview */}
          <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-4 bg-slate-50/40">
            {showGridPreview ? (
              selectedReceipts.length === 0 ? (
                <div className="py-12 text-center text-xs font-bold text-slate-500">
                  Select at least one student to preview the 4-in-1 A4 print sheet.
                </div>
              ) : (
                <div className="space-y-4">
                  {previewPages.map((pageItems, idx) => (
                    <div
                      key={`preview-page-${idx}`}
                      className="bg-white border-2 border-slate-300 rounded-2xl p-3 shadow-sm"
                    >
                      <div className="flex items-center justify-between mb-2 px-1">
                        <span className="text-[11px] font-black uppercase tracking-wider text-slate-500">
                          A4 Page {idx + 1} of {previewPages.length}
                        </span>
                        <span className="text-[11px] font-bold text-slate-400">
                          2×2 Grid · {pageItems.length}/4 slots
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {pageItems.map((item) => (
                          <ReceiptHtmlTemplate
                            key={item.receiptNo + item.studentId}
                            data={item}
                            compactForA4
                          />
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )
            ) : filteredStudents.length === 0 ? (
              <div className="py-12 text-center text-xs font-bold text-slate-500">
                No matching students found.
              </div>
            ) : (
              <div className="bg-white border-2 border-[#e5e5e5] rounded-2xl divide-y divide-slate-100 overflow-hidden">
                {filteredStudents.map((stu) => {
                  const checked = selectedIds.has(stu.id);
                  const preview = buildReceiptDataFromStudent({
                    student: stu,
                    library: freshLibrary,
                    feePayments: freshPayments,
                    shifts,
                    monthKey: targetMonthKey,
                  });
                  return (
                    <label
                      key={stu.id}
                      className={`px-3 py-2.5 flex items-center justify-between gap-2.5 cursor-pointer transition-colors ${
                        checked ? 'bg-sky-50/50' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={checked}
                          onClick={() => toggleOne(stu.id)}
                          className={`w-5 h-5 rounded-md border-2 flex items-center justify-center shrink-0 cursor-pointer ${
                            checked
                              ? 'bg-[#1cb0f6] border-[#1899d6] text-white'
                              : 'bg-white border-slate-300'
                          }`}
                        >
                          {checked && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                        </button>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-display text-xs sm:text-sm font-black text-[#3c3c3c] truncate">
                              {stu.name}
                            </span>
                            {preview.seatNo && (
                              <span className="px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-700 font-mono text-[10px] font-black">
                                #{preview.seatNo}
                              </span>
                            )}
                            <span
                              className={`px-1.5 py-0.5 rounded-full text-[9.5px] font-black ${
                                preview.receiptType === 'Renewal Receipt'
                                  ? 'bg-sky-100 text-sky-700'
                                  : 'bg-red-100 text-[#E53935]'
                              }`}
                            >
                              {preview.receiptType === 'Renewal Receipt' ? 'Renewal' : 'Admission'}
                            </span>
                          </div>
                          <div className="text-[10.5px] font-semibold text-slate-500 truncate mt-0.5">
                            {stu.shift} · Valid till {formatReceiptDate(stu.subscription_end)}
                          </div>
                        </div>
                      </div>

                      <div className="text-right shrink-0 tabular-nums">
                        <div className="font-mono text-xs font-black text-emerald-700">
                          Paid ₹{preview.paidAmount.toLocaleString('en-IN')}
                        </div>
                        {preview.dueAmount > 0 && (
                          <div className="font-mono text-[10px] font-bold text-red-600">
                            Due ₹{preview.dueAmount.toLocaleString('en-IN')}
                          </div>
                        )}
                      </div>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          {/* Notification Banner */}
          {(batchSuccessToast || batchError) && (
            <div className="px-4 pt-2.5 bg-white border-t border-slate-100 shrink-0">
              {batchSuccessToast && (
                <div className="px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span className="truncate">{batchSuccessToast}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setBatchSuccessToast(null)}
                    className="text-emerald-700 hover:text-emerald-900 cursor-pointer shrink-0"
                    aria-label="Dismiss notification"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
              {batchError && (
                <div className="px-3 py-2 rounded-xl bg-red-50 border border-red-200 text-[#E53935] text-xs font-bold flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span className="truncate">{batchError}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setBatchError(null)}
                    className="text-red-700 hover:text-red-900 cursor-pointer shrink-0"
                    aria-label="Dismiss error"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Footer Actions */}
          <div className="px-4 py-3 border-t border-slate-100 bg-white flex flex-wrap items-center justify-between gap-2 shrink-0">
            <button
              type="button"
              disabled={Boolean(batchActionState)}
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl duo-btn-white text-xs font-black cursor-pointer min-h-[38px] disabled:opacity-50"
            >
              Close
            </button>

            <div className="flex flex-wrap items-center gap-2 flex-1 sm:flex-initial justify-end">
              <button
                type="button"
                disabled={selectedReceipts.length === 0 || exportingPdf || Boolean(batchActionState)}
                onClick={() => void handleDownloadA4Pdf()}
                className="px-3.5 py-2 rounded-xl duo-btn-blue text-xs font-black flex items-center gap-1.5 cursor-pointer min-h-[40px] disabled:opacity-50"
              >
                {exportingPdf ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <FileDown className="w-4 h-4" />
                )}
                <span>{exportingPdf ? 'Building PDF...' : 'Download A4 Batch PDF'}</span>
              </button>

              <button
                type="button"
                disabled={selectedReceipts.length === 0 || Boolean(batchActionState)}
                onClick={() => void handlePrintA4Batch()}
                className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border-b-[3px] border-black active:border-b-0 active:translate-y-[3px] text-white text-xs font-black flex items-center gap-1.5 cursor-pointer min-h-[40px] disabled:opacity-50"
              >
                <Printer className="w-4 h-4" />
                <span>Print A4 Batch (4-in-1)</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </>
  );
};
