/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { jsPDF } from 'jspdf';
import { toBlob, toPng } from 'html-to-image';
import { FeePayment, Library, Shift, Student, VenueType, normalizeVenueType } from '../types/database';
import { getQrScanBaseOrigin } from './seatQrGenerator';
import { dataService } from './supabase';
import {
  formatFriendlyDate,
  generateDirectWhatsAppUrl,
  getStudentJoinedDate,
  getStudentRenewedDate,
  isValidWhatsAppPhone,
  openWhatsAppUrl,
  parseFeeBreakdownMeta,
  parseGymFeeMeta,
} from './utils';

export type ReceiptKind = 'Admission Receipt' | 'Renewal Receipt';

export interface ReceiptData {
  receiptNo: string;
  receiptType: ReceiptKind;
  venueType?: VenueType;
  libraryId?: string;
  libraryName: string;
  libraryLocation?: string;
  libraryPhone?: string;
  studentId: string;
  studentName: string;
  studentPin?: string;
  whatsappNo: string;
  admissionDate: string; // YYYY-MM-DD
  startDate: string; // YYYY-MM-DD
  validTill: string; // YYYY-MM-DD
  shift: string;
  seatNo: string;
  totalFees: number;
  discount: number;
  paidAmount: number;
  dueAmount: number;
  registrationFee?: number;
  planFee?: number;
  addonFee?: number;
  bonusDays?: number;
  totalSessions?: number | null;
  planName?: string;
  paymentMode: string;
  paymentDate: string; // YYYY-MM-DD
  nextDueDate: string; // YYYY-MM-DD
  ownerName?: string;
  authorisedSignLabel: string;
}

export function formatReceiptDate(dateStr?: string | null): string {
  if (!dateStr) return 'N/A';
  const clean = dateStr.trim();
  const match = clean.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return formatFriendlyDate(clean);
  const d = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function getLocalTodayIso(): string {
  const d = new Date();
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-');
}

export function normalizeSeatDisplay(seat?: string): string {
  const s = String(seat || '').trim().toUpperCase();
  if (!s) return 'N/A';
  if (/^\d+$/.test(s)) return `A-${Number(s)}`;
  const match = s.match(/^([A-Z]+)[-\s]*0*(\d+)$/);
  if (match) return `${match[1]}-${Number(match[2])}`;
  return s;
}

function inferShiftFee(shiftStr: string, shifts: Shift[] = []): number {
  const lower = (shiftStr || '').toLowerCase();
  const exact = shifts.find(
    (sh) =>
      `${sh.name} (${sh.timing})`.toLowerCase() === lower ||
      lower.includes(sh.name.toLowerCase())
  );
  if (exact) return Number(exact.fee) || 0;
  return 800;
}

export function buildReceiptDataFromStudent(params: {
  student: Student;
  library: Library | null;
  feePayments?: FeePayment[];
  shifts?: Shift[];
  monthKey?: string;
  overrides?: Partial<ReceiptData>;
}): ReceiptData {
  const { student, library, feePayments = [], shifts = [], monthKey, overrides } = params;
  const todayIso = getLocalTodayIso();
  const targetMonthKey = monthKey || todayIso.slice(0, 7);

  const studentPayments = feePayments
    .filter((fp) => fp.student_id === student.id)
    .sort((a, b) => {
      if (a.month_key === targetMonthKey && b.month_key !== targetMonthKey) return -1;
      if (b.month_key === targetMonthKey && a.month_key !== targetMonthKey) return 1;
      return (b.payment_date || b.month_key).localeCompare(a.payment_date || a.month_key);
    });

  const exactMonthPayment = studentPayments.find((fp) => fp.month_key === targetMonthKey);
  const primaryBreakdownPayment =
    studentPayments.find(
      (fp) => (fp.total_fee ?? 0) > 0 || (fp.paid_amount ?? 0) > 0 || fp.amount > 0 || (fp.due_amount ?? 0) > 0
    ) || studentPayments[0];
  const activePayment =
    exactMonthPayment &&
    ((exactMonthPayment.total_fee ?? 0) > 0 ||
      (exactMonthPayment.paid_amount ?? 0) > 0 ||
      exactMonthPayment.amount > 0 ||
      (exactMonthPayment.due_amount ?? 0) > 0)
      ? exactMonthPayment
      : primaryBreakdownPayment || exactMonthPayment;

  const meta = parseFeeBreakdownMeta(student.notes);
  const feeTagMatch = (student.notes || '').match(/Fee:\s*₹(\d+)/i);
  const parsedNoteFee = feeTagMatch ? Number(feeTagMatch[1]) : 0;

  const totalFees = Math.max(
    0,
    Number(
      overrides?.totalFees ??
        activePayment?.total_fee ??
        meta?.totalFee ??
        (activePayment && activePayment.amount > 0 ? activePayment.amount : 0) ??
        0
    ) ||
      parsedNoteFee ||
      inferShiftFee(student.shift, shifts)
  );

  const discount = Math.max(
    0,
    Math.round(Number(overrides?.discount ?? activePayment?.discount ?? meta?.discount ?? 0) || 0)
  );

  const netPayable = Math.max(0, totalFees - discount);

  let paidAmount: number;
  if (overrides?.paidAmount !== undefined) {
    paidAmount = Math.max(0, Math.round(Number(overrides.paidAmount) || 0));
  } else if (activePayment?.paid_amount !== undefined && activePayment.paid_amount !== null) {
    paidAmount = Math.max(0, Math.round(Number(activePayment.paid_amount) || 0));
  } else if (meta) {
    paidAmount = Math.max(0, Math.round(meta.paidAmount));
  } else if (activePayment?.status === 'paid') {
    paidAmount = Math.max(0, Math.round(Number(activePayment.amount) || netPayable));
  } else {
    paidAmount = 0;
  }

  const dueAmount =
    overrides?.dueAmount !== undefined
      ? Math.max(0, Math.round(Number(overrides.dueAmount) || 0))
      : activePayment?.due_amount !== undefined && activePayment.due_amount !== null
      ? Math.max(0, Math.round(Number(activePayment.due_amount) || 0))
      : meta
      ? Math.max(0, Math.round(meta.dueAmount))
      : Math.max(0, netPayable - paidAmount);

  const joinedDate = getStudentJoinedDate(student) || student.subscription_start || todayIso;
  const resolvedStartOrAdmissionDate =
    student.subscription_start || joinedDate || todayIso;
  const renewedDate = getStudentRenewedDate(student);

  let receiptType: ReceiptKind = 'Admission Receipt';
  if (overrides?.receiptType) {
    receiptType = overrides.receiptType;
  } else if (activePayment?.receipt_type === 'Renewal' || meta?.receiptType === 'Renewal' || renewedDate) {
    receiptType = 'Renewal Receipt';
  }

  const paymentDate =
    overrides?.paymentDate ||
    activePayment?.payment_date ||
    renewedDate ||
    resolvedStartOrAdmissionDate ||
    todayIso;

  const paymentMode =
    overrides?.paymentMode ||
    activePayment?.payment_mode ||
    meta?.paymentMode ||
    'Cash';

  const venueType = normalizeVenueType(overrides?.venueType ?? library?.venue_type);
  const isGym = venueType === 'gym';
  const gymMeta = isGym ? parseGymFeeMeta(student.notes) : null;
  const resolvedRegFee = isGym
    ? Math.max(
        0,
        Math.round(
          overrides?.registrationFee ??
            activePayment?.registration_fee ??
            gymMeta?.registrationFee ??
            0
        )
      )
    : undefined;
  const resolvedAddonFee = isGym
    ? Math.max(
        0,
        Math.round(
          overrides?.addonFee ?? activePayment?.addon_fee ?? gymMeta?.addonFee ?? 0
        )
      )
    : undefined;
  const rawPlanFee = isGym
    ? overrides?.planFee ?? activePayment?.plan_fee ?? gymMeta?.planFee
    : undefined;
  const resolvedPlanFee = isGym
    ? Math.max(
        0,
        Math.round(
          rawPlanFee !== undefined
            ? Number(rawPlanFee) || 0
            : Math.max(0, totalFees - (resolvedRegFee || 0) - (resolvedAddonFee || 0))
        )
      )
    : undefined;
  const resolvedBonusDays = isGym
    ? Math.max(
        0,
        Math.round(
          overrides?.bonusDays ?? activePayment?.bonus_days ?? gymMeta?.bonusDays ?? 0
        )
      )
    : undefined;
  const resolvedTotalSessions = isGym
    ? overrides?.totalSessions ??
      activePayment?.total_sessions ??
      gymMeta?.totalSessions ??
      null
    : undefined;
  const resolvedPlanName = isGym
    ? (overrides?.planName ?? activePayment?.plan_name ?? gymMeta?.planName ?? '').trim() ||
      undefined
    : undefined;

  const rawSeat = isGym ? '' : overrides?.seatNo || student.seat_number;
  const seatDisplay = isGym ? '' : normalizeSeatDisplay(rawSeat);
  const receiptSeed = (student.id || '').replace(/[^a-zA-Z0-9]/g, '').slice(-4).toUpperCase() || '001';
  const datePart = paymentDate.replace(/-/g, '').slice(2);
  const receiptCodeSegment = isGym
    ? 'GYM'
    : seatDisplay.replace(/[^A-Z0-9]/g, '') || 'MEM';
  const receiptNo =
    overrides?.receiptNo || `EKA-${datePart}-${receiptCodeSegment}-${receiptSeed}`;
  const resolvedOwnerName = (overrides?.ownerName ?? library?.owner_name ?? '').trim();

  return {
    receiptNo,
    receiptType,
    venueType,
    libraryId: overrides?.libraryId || library?.id || student.library_id,
    libraryName:
      overrides?.libraryName ||
      library?.name ||
      (isGym ? 'Fitness Gym' : 'Study Library & Reading Hall'),
    libraryLocation: overrides?.libraryLocation ?? library?.location ?? '',
    libraryPhone: overrides?.libraryPhone ?? library?.contact_phone ?? '',
    studentId: student.id,
    studentName: overrides?.studentName || student.name,
    studentPin: isGym
      ? undefined
      : (overrides?.studentPin || student.student_pin || '').trim() || undefined,
    whatsappNo: overrides?.whatsappNo || student.phone || 'N/A',
    admissionDate: overrides?.admissionDate || resolvedStartOrAdmissionDate,
    startDate: overrides?.startDate || resolvedStartOrAdmissionDate,
    validTill: overrides?.validTill || student.subscription_end || todayIso,
    shift: overrides?.shift || student.shift || (isGym ? 'Standard Plan' : 'General Shift'),
    seatNo: seatDisplay,
    totalFees,
    discount,
    paidAmount,
    dueAmount,
    ...(isGym
      ? {
          registrationFee: resolvedRegFee,
          planFee: resolvedPlanFee,
          addonFee: resolvedAddonFee,
          bonusDays: resolvedBonusDays,
          totalSessions: resolvedTotalSessions,
          planName: resolvedPlanName,
        }
      : {}),
    paymentMode,
    paymentDate,
    nextDueDate: overrides?.nextDueDate || student.subscription_end || todayIso,
    ownerName: resolvedOwnerName,
    authorisedSignLabel: overrides?.authorisedSignLabel || 'Authorised Signature',
  };
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function truncateTextToFit(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let trimmed = text;
  while (trimmed.length > 1 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
    trimmed = trimmed.slice(0, -1);
  }
  return `${trimmed}…`;
}

/**
 * Renders a crisp high-DPI receipt card onto an HTML5 Canvas.
 * Natively supports Devanagari/Unicode scripts (e.g. शिक्षा लाइब्रेरी & स्टडी सेंटर) & ₹ symbol.
 */
export function renderReceiptCanvas(
  data: ReceiptData,
  options?: { width?: number; height?: number }
): HTMLCanvasElement {
  const width = options?.width ?? 950;
  const height = options?.height ?? 1320;
  const dpr = 2;

  const canvas = document.createElement('canvas');
  canvas.width = width * dpr;
  canvas.height = height * dpr;

  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.scale(dpr, dpr);

  const fontSans =
    '"Plus Jakarta Sans", "Noto Sans Devanagari", "Kohinoor Devanagari", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  const fontDisplay =
    '"Outfit", "Plus Jakarta Sans", "Noto Sans Devanagari", "Kohinoor Devanagari", system-ui, sans-serif';
  const fontMono = '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';

  // White base background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  // Outer receipt border box
  const pad = 22;
  const boxX = pad;
  const boxY = pad;
  const boxW = width - pad * 2;
  const boxH = height - pad * 2;

  ctx.fillStyle = '#ffffff';
  drawRoundedRect(ctx, boxX, boxY, boxW, boxH, 20);
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#0f172a';
  ctx.stroke();

  // Inner subtle border frame
  drawRoundedRect(ctx, boxX + 8, boxY + 8, boxW - 16, boxH - 16, 14);
  ctx.lineWidth = 1.25;
  ctx.strokeStyle = '#cbd5e1';
  ctx.stroke();

  // Top Header Band (Matte Dark Slate / Charcoal)
  const headerH = 212;
  ctx.save();
  drawRoundedRect(ctx, boxX + 8, boxY + 8, boxW - 16, headerH, 14);
  ctx.clip();
  ctx.fillStyle = '#111827';
  ctx.fillRect(boxX + 8, boxY + 8, boxW - 16, headerH);
  // Classic Red accent stripe at top edge of header
  ctx.fillStyle = '#E53935';
  ctx.fillRect(boxX + 8, boxY + 8, boxW - 16, 9);
  ctx.restore();

  // Library Name (Centered, supports Hindi/Devanagari + English)
  const contentX = boxX + 36;
  const contentW = boxW - 72;

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.font = `800 34px ${fontDisplay}`;
  const libTitle = truncateTextToFit(ctx, data.libraryName, contentW - 16);
  ctx.fillText(libTitle, width / 2, boxY + 62);

  const isGymReceipt = normalizeVenueType(data.venueType) === 'gym';

  // Venue Location / Contact
  const subParts = [data.libraryLocation, data.libraryPhone ? `Ph: ${data.libraryPhone}` : ''].filter(
    Boolean
  );
  ctx.fillStyle = '#cbd5e1';
  ctx.font = `600 18px ${fontSans}`;
  ctx.fillText(
    truncateTextToFit(
      ctx,
      subParts.join('  •  ') ||
        (isGymReceipt ? 'Official Membership Receipt' : 'Smart Study Library & Reading Center'),
      contentW
    ),
    width / 2,
    boxY + 105
  );

  // Receipt Type Badge (Admission Receipt / Renewal Receipt)
  const badgeW = 340;
  const badgeH = 44;
  const badgeX = (width - badgeW) / 2;
  const badgeY = boxY + 138;
  const isRenewal = data.receiptType === 'Renewal Receipt';
  ctx.fillStyle = isRenewal ? '#0284c7' : '#E53935';
  drawRoundedRect(ctx, badgeX, badgeY, badgeW, badgeH, 10);
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.font = `800 19px ${fontDisplay}`;
  ctx.fillText(data.receiptType.toUpperCase(), width / 2, badgeY + badgeH / 2 + 1);

  // Receipt Meta Strip (Receipt No & Payment Date)
  let curY = boxY + headerH + 34;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#64748b';
  ctx.font = `700 17px ${fontSans}`;
  ctx.fillText('RECEIPT NO.', contentX, curY);
  ctx.textAlign = 'right';
  ctx.fillText('DATE', boxX + boxW - 36, curY);

  curY += 28;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#0f172a';
  ctx.font = `700 21px ${fontMono}`;
  ctx.fillText(data.receiptNo, contentX, curY);

  ctx.textAlign = 'right';
  ctx.font = `700 21px ${fontSans}`;
  ctx.fillText(formatReceiptDate(data.paymentDate), boxX + boxW - 36, curY);

  curY += 26;
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(contentX, curY);
  ctx.lineTo(boxX + boxW - 36, curY);
  ctx.stroke();

  // Student & Seat Highlight Box
  curY += 20;
  const stuBoxH = 266;
  ctx.fillStyle = '#f8fafc';
  drawRoundedRect(ctx, contentX, curY, contentW, stuBoxH, 14);
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#e2e8f0';
  ctx.stroke();

  const innerPadX = contentX + 24;
  const colRightX = contentX + contentW - 24;
  const leftColW = contentW * 0.54;

  // Row 1: Student/Member Name + optional Seat Badge (hidden for Gyms)
  let rowY = curY + 34;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#64748b';
  ctx.font = `700 16px ${fontSans}`;
  ctx.fillText(isGymReceipt ? 'MEMBER NAME' : 'STUDENT NAME', innerPadX, rowY);

  if (!isGymReceipt) {
    // Seat pill top-right
    const seatBoxW = 175;
    const seatBoxH = 64;
    const seatBoxX = colRightX - seatBoxW;
    const seatBoxY = curY + 20;
    ctx.fillStyle = '#0f172a';
    drawRoundedRect(ctx, seatBoxX, seatBoxY, seatBoxW, seatBoxH, 12);
    ctx.fill();

    ctx.textAlign = 'center';
    ctx.fillStyle = '#94a3b8';
    ctx.font = `700 13px ${fontSans}`;
    ctx.fillText('SEAT NO.', seatBoxX + seatBoxW / 2, seatBoxY + 19);
    ctx.fillStyle = '#ffffff';
    ctx.font = `800 24px ${fontMono}`;
    ctx.fillText(truncateTextToFit(ctx, data.seatNo, seatBoxW - 16), seatBoxX + seatBoxW / 2, seatBoxY + 45);
  }

  rowY += 32;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#0f172a';
  ctx.font = `800 28px ${fontDisplay}`;
  ctx.fillText(
    truncateTextToFit(ctx, data.studentName, isGymReceipt ? contentW - 48 : leftColW),
    innerPadX,
    rowY
  );

  // Row 2: WhatsApp No. & Admission Date
  rowY += 54;
  ctx.fillStyle = '#64748b';
  ctx.font = `700 15px ${fontSans}`;
  ctx.fillText('WHATSAPP NO.', innerPadX, rowY);
  ctx.textAlign = 'right';
  ctx.fillText('ADMISSION DATE', colRightX, rowY);

  rowY += 28;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#0f172a';
  ctx.font = `700 21px ${fontMono}`;
  ctx.fillText(data.whatsappNo || 'N/A', innerPadX, rowY);

  ctx.textAlign = 'right';
  ctx.font = `700 21px ${fontSans}`;
  ctx.fillText(formatReceiptDate(data.admissionDate), colRightX, rowY);

  // Row 3: Shift/Plan & Membership Period
  rowY += 46;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#64748b';
  ctx.font = `700 15px ${fontSans}`;
  ctx.fillText(isGymReceipt ? 'MEMBERSHIP PLAN' : 'ASSIGNED SHIFT', innerPadX, rowY);
  ctx.textAlign = 'right';
  ctx.fillText('MEMBERSHIP PERIOD', colRightX, rowY);

  rowY += 28;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#0f172a';
  ctx.font = `700 19px ${fontSans}`;
  ctx.fillText(truncateTextToFit(ctx, data.shift, contentW * 0.48), innerPadX, rowY);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#0f172a';
  ctx.font = `700 19px ${fontSans}`;
  const periodStr = `${formatReceiptDate(data.startDate)} – ${formatReceiptDate(data.validTill)}`;
  ctx.fillText(truncateTextToFit(ctx, periodStr, contentW * 0.48), colRightX, rowY);

  // Fee Breakdown Section
  curY += stuBoxH + 28;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#0f172a';
  ctx.font = `800 19px ${fontDisplay}`;
  ctx.fillText('FEE & PAYMENT SUMMARY', contentX, curY);

  curY += 18;
  const tableH = isGymReceipt ? 318 : 264;
  ctx.fillStyle = '#ffffff';
  drawRoundedRect(ctx, contentX, curY, contentW, tableH, 14);
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#cbd5e1';
  ctx.stroke();

  const gymRegVal = Math.max(0, Math.round(data.registrationFee || 0));
  const gymAddonVal = Math.max(0, Math.round(data.addonFee || 0));
  const gymPlanVal = Math.max(
    0,
    Math.round(
      data.planFee !== undefined
        ? data.planFee
        : Math.max(0, data.totalFees - gymRegVal - gymAddonVal)
    )
  );

  const feeRows: Array<{
    label: string;
    value: string;
    bg?: string;
    labelColor?: string;
    valueColor?: string;
    bold?: boolean;
  }> = isGymReceipt
    ? [
        {
          label: 'Registration Fee',
          value: `₹${gymRegVal.toLocaleString('en-IN')}`,
          labelColor: '#334155',
          valueColor: '#0f172a',
        },
        {
          label: 'Plan Fee',
          value: `₹${gymPlanVal.toLocaleString('en-IN')}`,
          labelColor: '#334155',
          valueColor: '#0f172a',
        },
        {
          label: 'PT / Add-on',
          value: `₹${gymAddonVal.toLocaleString('en-IN')}`,
          labelColor: '#334155',
          valueColor: '#0f172a',
        },
        {
          label: 'Discount',
          value: data.discount > 0 ? `- ₹${data.discount.toLocaleString('en-IN')}` : '₹0',
          labelColor: '#475569',
          valueColor: data.discount > 0 ? '#0284c7' : '#64748b',
        },
        {
          label: 'Paid Amount',
          value: `₹${data.paidAmount.toLocaleString('en-IN')}`,
          bg: '#ecfdf5',
          labelColor: '#065f46',
          valueColor: '#047857',
          bold: true,
        },
        {
          label: 'Pending Due',
          value: `₹${data.dueAmount.toLocaleString('en-IN')}`,
          bg: data.dueAmount > 0 ? '#fef2f2' : '#f8fafc',
          labelColor: data.dueAmount > 0 ? '#991b1b' : '#475569',
          valueColor: data.dueAmount > 0 ? '#dc2626' : '#0f172a',
          bold: true,
        },
      ]
    : [
        {
          label: 'Total Fees',
          value: `₹${data.totalFees.toLocaleString('en-IN')}`,
          labelColor: '#334155',
          valueColor: '#0f172a',
        },
        {
          label: 'Discount',
          value: data.discount > 0 ? `- ₹${data.discount.toLocaleString('en-IN')}` : '₹0',
          labelColor: '#475569',
          valueColor: data.discount > 0 ? '#0284c7' : '#64748b',
        },
        {
          label: 'Advance / Paid Amount',
          value: `₹${data.paidAmount.toLocaleString('en-IN')}`,
          bg: '#ecfdf5',
          labelColor: '#065f46',
          valueColor: '#047857',
          bold: true,
        },
        {
          label: 'Due Amount',
          value: `₹${data.dueAmount.toLocaleString('en-IN')}`,
          bg: data.dueAmount > 0 ? '#fef2f2' : '#f8fafc',
          labelColor: data.dueAmount > 0 ? '#991b1b' : '#475569',
          valueColor: data.dueAmount > 0 ? '#dc2626' : '#0f172a',
          bold: true,
        },
      ];

  const rowH = tableH / feeRows.length;
  feeRows.forEach((row, idx) => {
    const ry = curY + idx * rowH;
    if (row.bg) {
      ctx.save();
      drawRoundedRect(
        ctx,
        contentX + 2,
        ry + 1,
        contentW - 4,
        rowH - 2,
        idx === feeRows.length - 1 ? 12 : 0
      );
      ctx.clip();
      ctx.fillStyle = row.bg;
      ctx.fillRect(contentX + 2, ry, contentW - 4, rowH);
      ctx.restore();
    }
    if (idx > 0) {
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(contentX, ry);
      ctx.lineTo(contentX + contentW, ry);
      ctx.stroke();
    }

    ctx.textAlign = 'left';
    ctx.fillStyle = row.labelColor || '#334155';
    ctx.font = `${row.bold ? '800' : '700'} 21px ${fontSans}`;
    ctx.fillText(row.label, contentX + 24, ry + rowH / 2);

    ctx.textAlign = 'right';
    ctx.fillStyle = row.valueColor || '#0f172a';
    ctx.font = `${row.bold ? '800' : '700'} 25px ${fontMono}`;
    ctx.fillText(row.value, contentX + contentW - 24, ry + rowH / 2);
  });

  // Payment Mode & Next Due Date Cards
  curY += tableH + 24;
  const metaCardW = (contentW - 18) / 2;
  const metaCardH = 88;

  // Payment Mode Box
  ctx.fillStyle = '#f8fafc';
  drawRoundedRect(ctx, contentX, curY, metaCardW, metaCardH, 12);
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#e2e8f0';
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.fillStyle = '#64748b';
  ctx.font = `700 15px ${fontSans}`;
  ctx.fillText('PAYMENT MODE', contentX + 20, curY + 28);
  ctx.fillStyle = '#0f172a';
  ctx.font = `800 22px ${fontDisplay}`;
  ctx.fillText(truncateTextToFit(ctx, data.paymentMode || 'Cash', metaCardW - 40), contentX + 20, curY + 60);

  // Next Due Date Box
  const nextBoxX = contentX + metaCardW + 18;
  ctx.fillStyle = '#f8fafc';
  drawRoundedRect(ctx, nextBoxX, curY, metaCardW, metaCardH, 12);
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#e2e8f0';
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.fillStyle = '#64748b';
  ctx.font = `700 15px ${fontSans}`;
  ctx.fillText('NEXT DUE DATE', nextBoxX + 20, curY + 28);
  ctx.fillStyle = '#E53935';
  ctx.font = `800 22px ${fontDisplay}`;
  ctx.fillText(formatReceiptDate(data.nextDueDate), nextBoxX + 20, curY + 60);

  // Bottom Authorised Signature & Brand Footer
  const sigY = boxY + boxH - 110;
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(contentX, sigY);
  ctx.lineTo(boxX + boxW - 36, sigY);
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.fillStyle = '#64748b';
  ctx.font = `700 16px ${fontSans}`;
  ctx.fillText(
    isGymReceipt ? 'Thank you for training with us!' : 'Thank you for studying with us!',
    contentX,
    sigY + 40
  );
  ctx.fillStyle = '#94a3b8';
  ctx.font = `600 14px ${fontSans}`;
  ctx.fillText('Computer-generated receipt · Ekā', contentX, sigY + 68);

  // Signature line on the right with Library Owner Name auto-filled
  const sigLineRight = boxX + boxW - 36;
  const sigLineLeft = sigLineRight - 270;
  const sigCenterX = (sigLineLeft + sigLineRight) / 2;

  if (data.ownerName && data.ownerName.trim()) {
    ctx.textAlign = 'center';
    ctx.fillStyle = '#0f172a';
    ctx.font = `italic 700 22px Georgia, "Times New Roman", serif`;
    ctx.fillText(truncateTextToFit(ctx, data.ownerName.trim(), 255), sigCenterX, sigY + 42);
  }

  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(sigLineLeft, sigY + 52);
  ctx.lineTo(sigLineRight, sigY + 52);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.fillStyle = '#0f172a';
  ctx.font = `700 16px ${fontSans}`;
  ctx.fillText(
    data.authorisedSignLabel || 'Authorised Signature',
    sigCenterX,
    sigY + 76
  );

  return canvas;
}

export function generateReceiptPngDataUrl(data: ReceiptData): string {
  const canvas = renderReceiptCanvas(data);
  return canvas.toDataURL('image/png');
}

export function generateReceiptBlob(data: ReceiptData): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const canvas = renderReceiptCanvas(data);
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Could not create receipt PNG image.'));
      },
      'image/png',
      1.0
    );
  });
}

export function triggerDownloadUrl(url: string, fileName: string) {
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export async function convertReceiptElementToBlob(
  element: HTMLElement | null | undefined,
  fallbackData: ReceiptData
): Promise<Blob> {
  if (element) {
    try {
      const htmlBlob = await toBlob(element, {
        pixelRatio: 2.5,
        backgroundColor: '#ffffff',
        cacheBust: true,
        skipFonts: true,
        fontEmbedCSS: '',
      });
      if (htmlBlob) return htmlBlob;
    } catch {
      // Fallback to high-DPI canvas renderer if DOM serialization hits browser constraints
    }
  }
  return generateReceiptBlob(fallbackData);
}

export async function convertReceiptElementToPngDataUrl(
  element: HTMLElement | null | undefined,
  fallbackData: ReceiptData
): Promise<string> {
  if (element) {
    try {
      const dataUrl = await toPng(element, {
        pixelRatio: 2.5,
        backgroundColor: '#ffffff',
        cacheBust: true,
        skipFonts: true,
        fontEmbedCSS: '',
      });
      if (dataUrl) return dataUrl;
    } catch {
      // Fallback to high-DPI canvas renderer
    }
  }
  return generateReceiptPngDataUrl(fallbackData);
}

export async function downloadReceiptPng(
  data: ReceiptData,
  element?: HTMLElement | null
): Promise<void> {
  const dataUrl = await convertReceiptElementToPngDataUrl(element, data);
  const isGym = normalizeVenueType(data.venueType) === 'gym';
  const safeStudent = (data.studentName || (isGym ? 'Member' : 'Student')).replace(/[^a-zA-Z0-9_-]+/g, '_');
  const safeSeat = isGym ? '' : (data.seatNo || 'Seat').replace(/[^a-zA-Z0-9_-]+/g, '');
  const fileName = safeSeat ? `${safeStudent}_${safeSeat}_Receipt.png` : `${safeStudent}_Receipt.png`;
  triggerDownloadUrl(dataUrl, fileName);
}

export async function downloadReceiptPdf(
  data: ReceiptData,
  element?: HTMLElement | null
): Promise<string> {
  const pngDataUrl = await convertReceiptElementToPngDataUrl(element, data);
  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const imgProps = pdf.getImageProperties(pngDataUrl);
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const margin = 12;
  const maxWidth = pageWidth - margin * 2;
  const maxHeight = pageHeight - margin * 2;
  const aspect = imgProps.width > 0 && imgProps.height > 0 ? imgProps.width / imgProps.height : 950 / 1320;

  let renderW = maxWidth;
  let renderH = renderW / aspect;
  if (renderH > maxHeight) {
    renderH = maxHeight;
    renderW = renderH * aspect;
  }
  const offsetX = (pageWidth - renderW) / 2;
  const offsetY = Math.max(margin, (pageHeight - renderH) / 2);

  pdf.addImage(pngDataUrl, 'PNG', offsetX, offsetY, renderW, renderH, undefined, 'FAST');

  const isGym = normalizeVenueType(data.venueType) === 'gym';
  const safeStudent = (data.studentName || (isGym ? 'Member' : 'Student')).replace(/[^a-zA-Z0-9_-]+/g, '_');
  const safeSeat = isGym ? '' : (data.seatNo || 'Seat').replace(/[^a-zA-Z0-9_-]+/g, '') || 'Receipt';
  const fileName = safeSeat ? `${safeStudent}_${safeSeat}_Receipt.pdf` : `${safeStudent}_Receipt.pdf`;
  pdf.save(fileName);
  return fileName;
}

export async function downloadImageReceiptPdf(imgUrl: string, fileName: string): Promise<void> {
  const response = await fetch(imgUrl, { mode: 'cors' });
  if (!response.ok) throw new Error('Failed to fetch receipt image for PDF');
  const blob = await response.blob();
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read receipt image'));
    reader.readAsDataURL(blob);
  });

  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });
  const imgProps = pdf.getImageProperties(dataUrl);
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const margin = 12;
  const maxWidth = pageWidth - margin * 2;
  const maxHeight = pageHeight - margin * 2;
  const aspect = imgProps.width > 0 && imgProps.height > 0 ? imgProps.width / imgProps.height : 950 / 1320;

  let renderW = maxWidth;
  let renderH = renderW / aspect;
  if (renderH > maxHeight) {
    renderH = maxHeight;
    renderW = renderH * aspect;
  }
  const offsetX = (pageWidth - renderW) / 2;
  const offsetY = Math.max(margin, (pageHeight - renderH) / 2);
  pdf.addImage(dataUrl, 'PNG', offsetX, offsetY, renderW, renderH, undefined, 'FAST');
  pdf.save(fileName.replace(/\.png$/i, '.pdf'));
}

export function buildReceiptWhatsAppText(data: ReceiptData): string {
  const isGym = normalizeVenueType(data.venueType) === 'gym';
  return [
    `*${data.libraryName}*`,
    `📄 *${data.receiptType}* (${data.receiptNo})`,
    ``,
    `• *${isGym ? 'Member' : 'Student'}:* ${data.studentName}`,
    ...(!isGym ? [`• *Seat No.:* #${data.seatNo}`] : []),
    `• *${isGym ? 'Plan' : 'Shift'}:* ${data.shift}`,
    `• *Admission / Start Date:* ${formatReceiptDate(data.admissionDate)}`,
    `• *Period:* ${formatReceiptDate(data.startDate)} to ${formatReceiptDate(data.validTill)}`,
    ``,
    `💰 *Fee Summary:*`,
    `• *Total Fees:* ₹${data.totalFees.toLocaleString('en-IN')}`,
    `• *Discount:* ₹${data.discount.toLocaleString('en-IN')}`,
    `• *Paid Amount:* ₹${data.paidAmount.toLocaleString('en-IN')}`,
    `• *Due Amount:* ₹${data.dueAmount.toLocaleString('en-IN')}`,
    `• *Payment Mode:* ${data.paymentMode}`,
    `• *Next Due Date:* ${formatReceiptDate(data.nextDueDate)}`,
    ...(data.ownerName ? [`• *Authorised By:* ${data.ownerName}`] : []),
    ``,
    `Thank you! 🙏`,
  ].join('\n');
}

export function getReceiptWhatsAppUrl(data: ReceiptData): string {
  return generateDirectWhatsAppUrl(data.whatsappNo, buildReceiptWhatsAppText(data));
}

export function getPublicAppOrigin(): string {
  const host = typeof window !== 'undefined' ? window.location?.hostname || '' : '';
  const useProductionOrigin =
    !host ||
    host.includes('run.app') ||
    host.includes('vercel.app') ||
    host === 'localhost' ||
    host === '127.0.0.1';
  return useProductionOrigin
    ? getQrScanBaseOrigin().replace(/\/+$/, '')
    : window.location.origin.replace(/\/+$/, '');
}

export function buildReceiptLinkWhatsAppMessage(
  data: ReceiptData,
  receiptPublicUrl: string
): string {
  const isGym = normalizeVenueType(data.venueType) === 'gym';
  const cleanName = (data.studentName || (isGym ? 'Member' : 'Student')).replace(/\*/g, '').trim();
  const venueName = (data.libraryName || (isGym ? 'Ekā Gym' : 'Vidya Library')).replace(/\*/g, '').trim();
  const cleanReceiptUrl = (receiptPublicUrl || '').trim();

  // Gym receipts: strictly Receipt Link + basic receipt/plan info ONLY (no PIN, no QR/scan URL)
  if (isGym) {
    const planLabel = (data.shift || 'Membership Plan').replace(/\*/g, '').trim();
    const validLabel = data.validTill ? formatReceiptDate(data.validTill) : '';
    const receiptLine = data.receiptNo ? `\n• *Receipt No.:* ${data.receiptNo}` : '';
    const validLine = validLabel ? `\n• *Valid Till:* ${validLabel}` : '';
    return [
      `Hello *${cleanName}*, your gym membership receipt is ready!`,
      `• *Plan:* ${planLabel}${receiptLine}${validLine}`,
      '',
      '📄 *View Receipt & Download PDF:*',
      cleanReceiptUrl,
      '',
      `- *${venueName}*`,
    ].join('\n');
  }

  // Library receipts: preserve existing Receipt Link + 4-digit Passcode (PIN) + Scan Link
  const seatRaw = (data.seatNo || '').replace(/\*/g, '').trim().replace(/^#+/, '');
  const seatDisplay = seatRaw ? `#${seatRaw}` : 'Assigned Seat';
  const pin = (data.studentPin || '').replace(/\*/g, '').trim();
  const cleanLibId = (data.libraryId || '').trim();
  const attendUrl = cleanLibId
    ? `${getPublicAppOrigin()}/attend?lib=${encodeURIComponent(cleanLibId)}`
    : `${getPublicAppOrigin()}/attend`;

  const lines: string[] = [
    `Hello *${cleanName}*, your library seat (*${seatDisplay}*) receipt is ready!`,
    '',
    '📄 *View Receipt & Download PDF:*',
    cleanReceiptUrl,
  ];

  if (pin) {
    lines.push('', `🔑 *Your Passcode (PIN):* *${pin}*`);
  }

  lines.push(
    '',
    '📱 *Daily Attendance Portal (Check-In / Check-Out):*',
    attendUrl,
    '*(Opens the in-built Ekā camera scanner — scan the Library QR at the Entrance Gate or Study Hall to unlock your 4-digit passcode (PIN))*',
    '',
    `- *${venueName}*`
  );

  return lines.join('\n');
}

export interface InstantReceiptWhatsAppShare {
  method: 'wa_instant_link';
  shortId: string;
  waUrl: string;
  viewerUrl: string;
  message: string;
}

const shortReceiptIdCache = new Map<string, string>();
const persistedShortReceiptSignatures = new Set<string>();

function getReceiptSnapshotSignature(data: ReceiptData): string {
  return [
    data.venueType || 'library',
    data.libraryId || '',
    data.studentId || '',
    data.studentPin || '',
    data.receiptNo || '',
    data.receiptType || '',
    data.seatNo || '',
    data.studentName || '',
    data.whatsappNo || '',
    data.shift || '',
    data.admissionDate || '',
    data.startDate || '',
    data.validTill || '',
    data.paymentDate || '',
    data.nextDueDate || '',
    data.paymentMode || '',
    String(data.totalFees ?? 0),
    String(data.discount ?? 0),
    String(data.paidAmount ?? 0),
    String(data.dueAmount ?? 0),
    String(data.registrationFee ?? 0),
    String(data.planFee ?? 0),
    String(data.addonFee ?? 0),
    String(data.bonusDays ?? 0),
    String(data.totalSessions ?? ''),
    data.libraryName || '',
  ].join('|');
}

const SHORT_RECEIPT_SIG_INDEX_KEY = 'eka_short_receipt_sig_index_v1';

export function generateShortReceiptId(data: ReceiptData): string {
  const sig = getReceiptSnapshotSignature(data);
  const cached = shortReceiptIdCache.get(sig);
  if (cached) return cached;

  if (typeof window !== 'undefined') {
    try {
      const raw = localStorage.getItem(SHORT_RECEIPT_SIG_INDEX_KEY);
      if (raw) {
        const storedMap = JSON.parse(raw) as Record<string, string>;
        if (storedMap?.[sig]) {
          shortReceiptIdCache.set(sig, storedMap[sig]);
          return storedMap[sig];
        }
      }
    } catch {
      // ignore storage errors
    }
  }

  const isGym = normalizeVenueType(data.venueType) === 'gym';
  const cleanSeat = isGym
    ? 'GYM'
    : (data.seatNo || 'SEAT')
        .replace(/[^a-zA-Z0-9]/g, '')
        .toUpperCase()
        .slice(0, 6) || 'SEAT';
  const randCode = Math.random().toString(36).slice(2, 5).padEnd(3, '7');
  const shortId = `rcpt_${cleanSeat}_${randCode}`;
  shortReceiptIdCache.set(sig, shortId);

  if (typeof window !== 'undefined') {
    try {
      const raw = localStorage.getItem(SHORT_RECEIPT_SIG_INDEX_KEY);
      const storedMap: Record<string, string> = raw ? JSON.parse(raw) : {};
      storedMap[sig] = shortId;
      const entries = Object.entries(storedMap);
      const nextMap =
        entries.length > 200 ? Object.fromEntries(entries.slice(-200)) : storedMap;
      localStorage.setItem(SHORT_RECEIPT_SIG_INDEX_KEY, JSON.stringify(nextMap));
    } catch {
      // ignore storage errors
    }
  }

  return shortId;
}

export function persistShortReceiptInBackground(
  data: ReceiptData,
  shortId?: string,
  force = false
): string {
  const id = shortId || generateShortReceiptId(data);
  const sig = getReceiptSnapshotSignature(data);
  const syncKey = `${id}::${sig}`;

  // Always update localStorage synchronously so immediate reloads work offline
  dataService.saveShortReceiptLocal(id, data);

  if (force || !persistedShortReceiptSignatures.has(syncKey)) {
    persistedShortReceiptSignatures.add(syncKey);
    void dataService.saveShortReceipt(id, data).catch(() => {
      persistedShortReceiptSignatures.delete(syncKey);
    });
  }
  return id;
}

export async function saveShortReceiptNow(
  data: ReceiptData,
  shortId?: string
): Promise<string> {
  const id = shortId || generateShortReceiptId(data);
  const sig = getReceiptSnapshotSignature(data);
  const syncKey = `${id}::${sig}`;
  dataService.saveShortReceiptLocal(id, data);
  persistedShortReceiptSignatures.add(syncKey);
  try {
    await dataService.saveShortReceipt(id, data);
  } catch (err) {
    persistedShortReceiptSignatures.delete(syncKey);
    throw err;
  }
  return id;
}

/**
 * Constructs a short, instant receipt URL (`https://.../r?id=rcpt_...`) with zero blocking delays.
 */
export function buildInstantReceiptViewerUrl(data: ReceiptData, shortId?: string): string {
  const origin = getPublicAppOrigin();
  const id = persistShortReceiptInBackground(data, shortId);
  return `${origin}/r?id=${encodeURIComponent(id)}`;
}

export function buildInstantReceiptShareUrl(
  data: ReceiptData
): InstantReceiptWhatsAppShare {
  if (!isValidWhatsAppPhone(data.whatsappNo)) {
    throw new Error('Student phone number is missing. Please add the student phone number first.');
  }

  const shortId = generateShortReceiptId(data);
  const viewerUrl = buildInstantReceiptViewerUrl(data, shortId);
  const message = buildReceiptLinkWhatsAppMessage(data, viewerUrl);
  const waUrl = generateDirectWhatsAppUrl(data.whatsappNo, message);

  return {
    method: 'wa_instant_link',
    shortId,
    waUrl,
    viewerUrl,
    message,
  };
}

export function shareInstantReceiptViaWhatsApp(
  data: ReceiptData
): InstantReceiptWhatsAppShare {
  const prepared = buildInstantReceiptShareUrl(data);
  openWhatsAppUrl(prepared.waUrl);
  return prepared;
}

export interface PreparedReceiptWhatsAppShare {
  method: 'wa_cloud_link';
  waUrl: string;
  publicUrl: string;
  viewerUrl: string;
  storageProvider: 'supabase' | 'server_fallback';
  fileName: string;
}

export async function prepareReceiptWhatsAppShare(
  data: ReceiptData,
  element?: HTMLElement | null
): Promise<PreparedReceiptWhatsAppShare> {
  if (!isValidWhatsAppPhone(data.whatsappNo)) {
    throw new Error('Student phone number is missing. Please add the student phone number first.');
  }

  // 1. Render HTML receipt card (or canvas fallback) into PNG Blob
  const blob = await convertReceiptElementToBlob(element, data);
  const safeStudent = (data.studentName || 'Student').replace(/[^a-zA-Z0-9_-]+/g, '_');
  const safeSeat = (data.seatNo || 'Seat').replace(/[^a-zA-Z0-9_-]+/g, '');
  const fileName = `${safeStudent}_${safeSeat}_Receipt.png`;

  // 2. Upload PNG to Supabase Storage ('receipts' bucket) and retrieve public URL
  const uploaded = await dataService.uploadReceiptToStorage({
    libraryId: data.libraryId || 'library',
    studentId: data.studentId,
    receiptNo: data.receiptNo,
    fileName,
    blob,
    meta: {
      studentName: data.studentName,
      seatNo: data.seatNo,
      receiptType: data.receiptType,
      receiptNo: data.receiptNo,
      libraryName: data.libraryName,
    },
  });

  // Prefer the cloud Supabase public URL directly so it opens on any device without preview login
  const shareableUrl =
    uploaded.storageProvider === 'supabase' ? uploaded.publicUrl : uploaded.viewerUrl;

  const message = buildReceiptLinkWhatsAppMessage(data, shareableUrl);
  const waUrl = generateDirectWhatsAppUrl(data.whatsappNo, message);

  return {
    method: 'wa_cloud_link',
    waUrl,
    publicUrl: uploaded.publicUrl,
    viewerUrl: uploaded.viewerUrl,
    storageProvider: uploaded.storageProvider,
    fileName,
  };
}

export async function shareReceiptViaWhatsApp(
  data: ReceiptData,
  element?: HTMLElement | null
): Promise<PreparedReceiptWhatsAppShare> {
  const prepared = await prepareReceiptWhatsAppShare(data, element);
  openWhatsAppUrl(prepared.waUrl);
  return prepared;
}

const yieldToUiThread = (ms = 16): Promise<void> =>
  new Promise((resolve) => {
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => {
        window.setTimeout(resolve, ms);
      });
    } else {
      setTimeout(resolve, ms);
    }
  });

export interface BulkPdfProgress {
  currentReceipt: number;
  totalReceipts: number;
  currentPage: number;
  totalPages: number;
}

/**
 * Generates an A4 Portrait multi-page PDF with exactly 4 compact rectangular receipts per page (2x2 grid).
 * Yields between receipts so the UI thread stays responsive and progress updates render smoothly.
 */
export async function downloadBulkReceiptsA4Pdf(
  receipts: ReceiptData[],
  libraryName?: string,
  onProgress?: (progress: BulkPdfProgress) => void
): Promise<void> {
  if (!receipts || receipts.length === 0) return;

  const chunkSize = 4;
  const totalReceipts = receipts.length;
  const totalPages = Math.ceil(totalReceipts / chunkSize);

  // Allow React to paint the loading overlay before any heavy jsPDF/canvas work begins
  onProgress?.({ currentReceipt: 0, totalReceipts, currentPage: 1, totalPages });
  await yieldToUiThread(50);

  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageWidth = 210;
  const pageHeight = 297;
  const marginX = 6;
  const marginY = 6;
  const gapX = 4;
  const gapY = 4;
  const cellW = (pageWidth - marginX * 2 - gapX) / 2; // 97mm
  const cellH = (pageHeight - marginY * 2 - gapY) / 2; // 140.5mm

  let processedCount = 0;

  for (let pageIdx = 0; pageIdx < totalPages; pageIdx++) {
    if (pageIdx > 0) pdf.addPage();
    const slice = receipts.slice(pageIdx * chunkSize, (pageIdx + 1) * chunkSize);

    // Subtle cut-guide crosshairs between the 2x2 quadrants
    pdf.setDrawColor(203, 213, 225);
    pdf.setLineWidth(0.25);
    const midX = pageWidth / 2;
    const midY = pageHeight / 2;
    pdf.line(midX, marginY, midX, pageHeight - marginY);
    pdf.line(marginX, midY, pageWidth - marginX, midY);

    for (let slotIdx = 0; slotIdx < slice.length; slotIdx++) {
      const receipt = slice[slotIdx];
      const col = slotIdx % 2;
      const row = Math.floor(slotIdx / 2);
      const x = marginX + col * (cellW + gapX);
      const y = marginY + row * (cellH + gapY);

      const canvas = renderReceiptCanvas(receipt, { width: 950, height: 1375 });
      const pngDataUrl = canvas.toDataURL('image/png');
      pdf.addImage(pngDataUrl, 'PNG', x, y, cellW, cellH, undefined, 'FAST');

      processedCount += 1;
      onProgress?.({
        currentReceipt: processedCount,
        totalReceipts,
        currentPage: pageIdx + 1,
        totalPages,
      });

      // Yield to browser UI thread after every receipt so spinner & progress bar stay responsive
      await yieldToUiThread(12);
    }
  }

  const safeLib = (libraryName || 'Library').replace(/[^a-zA-Z0-9_-]+/g, '_');
  pdf.save(`${safeLib}_Receipts_A4_Batch.pdf`);
}
