/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import confetti from 'canvas-confetti';
import { buildShortScannerUrl, CANONICAL_QR_ORIGIN } from './attendanceHelpers';
import { getIstDateTimeParts } from './shiftTiming';

/**
 * Fires celebratory Duolingo-style confetti
 */
export function fireDuolingoConfetti() {
  try {
    confetti({
      particleCount: 80,
      spread: 70,
      origin: { y: 0.6 },
      colors: ['#E53935', '#0f0f0f', '#1cb0f6', '#ff9600', '#ffc800'],
    });
  } catch (e) {
    // ignore
  }
}

/**
 * Plays a friendly synthesised audio chime using Web Audio API
 */
export function playSound(type: 'success' | 'click' | 'pop') {
  try {
    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioContextClass) return;
    const ctx = new AudioContextClass();

    if (type === 'success') {
      // Duolingo style cheerful major triad
      const notes = [523.25, 659.25, 783.99, 1046.5]; // C5, E5, G5, C6
      notes.forEach((freq, index) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.value = freq;

        const startTime = ctx.currentTime + index * 0.08;
        gain.gain.setValueAtTime(0, startTime);
        gain.gain.linearRampToValueAtTime(0.15, startTime + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.25);

        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(startTime);
        osc.stop(startTime + 0.28);
      });
    } else if (type === 'pop') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(400, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(800, ctx.currentTime + 0.06);

      gain.gain.setValueAtTime(0.12, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.07);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.08);
    }
  } catch (e) {
    // audio context might be blocked by autoplay policies
  }
}

/**
 * Calculates remaining days from today until target date
 */
export function calculateDaysRemaining(endDateStr: string): number {
  if (!endDateStr) return 0;
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const target = new Date(endDateStr);
  target.setHours(0, 0, 0, 0);

  const diffTime = target.getTime() - today.getTime();
  const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
  return diffDays;
}

export function isExpiringIn2DaysOrToday(endDateStr: string): boolean {
  const days = calculateDaysRemaining(endDateStr);
  return days >= 0 && days <= 2;
}

export function isExpired(endDateStr: string): boolean {
  const days = calculateDaysRemaining(endDateStr);
  return days < 0;
}

function parseDateKeyToUtcMidnightMs(dateKey: string): number | null {
  const match = (dateKey || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return Date.UTC(year, month - 1, day);
}

/**
 * Returns integer calendar days remaining relative to IST (Asia/Kolkata) midnight (12:00 AM).
 *  0  => expires today (starting 12:00 AM IST, ready for morning outreach before 7:00 AM)
 * < 0 => overdue / already past subscription_end date
 *  1  => expires tomorrow
 */
export function getIstCalendarDaysRemaining(endDateStr: string, now: Date = new Date()): number | null {
  const targetMs = parseDateKeyToUtcMidnightMs(endDateStr);
  if (targetMs === null) return null;
  const todayIstKey = getIstDateTimeParts(now).dateKey;
  const todayIstMs = parseDateKeyToUtcMidnightMs(todayIstKey);
  if (todayIstMs === null) return null;
  return Math.round((targetMs - todayIstMs) / (1000 * 60 * 60 * 24));
}

/**
 * True when an active subscription expires today (from 12:00 AM midnight IST) or is overdue.
 * Enables admins to manually process WhatsApp renewals before 7:00 AM library opening hours.
 */
export function isDueForMorningRenewalOutreach(endDateStr: string, now: Date = new Date()): boolean {
  const daysRemaining = getIstCalendarDaysRemaining(endDateStr, now);
  return daysRemaining !== null && daysRemaining <= 0;
}

export function formatFriendlyDate(dateStr: string): string {
  if (!dateStr) return 'N/A';
  try {
    const [year, month, day] = dateStr.split('-');
    if (year && month && day) {
      const date = new Date(parseInt(year, 10), parseInt(month, 10) - 1, parseInt(day, 10));
      return date.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });
    }
    return dateStr;
  } catch (e) {
    return dateStr;
  }
}

export function normalizeWhatsAppDigits(phone: string): string {
  let cleanPhone = (phone || '').replace(/[^0-9]/g, '');
  if (cleanPhone.startsWith('0091') && cleanPhone.length === 14) {
    cleanPhone = cleanPhone.slice(2);
  }
  if (cleanPhone.length === 11 && cleanPhone.startsWith('0')) {
    cleanPhone = cleanPhone.slice(1);
  }
  if (cleanPhone.length === 10) {
    cleanPhone = '91' + cleanPhone;
  }
  return cleanPhone;
}

export function isValidWhatsAppPhone(phone?: string | null): boolean {
  return normalizeWhatsAppDigits(phone || '').length >= 10;
}

export function isMobileDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua =
    navigator.userAgent ||
    (navigator as { vendor?: string }).vendor ||
    (typeof window !== 'undefined' ? (window as { opera?: string }).opera : '') ||
    '';
  const uaMobile = (navigator as { userAgentData?: { mobile?: boolean } }).userAgentData?.mobile;
  if (uaMobile === true) return true;
  const isIPadOS =
    /Macintosh/i.test(ua) &&
    typeof navigator.maxTouchPoints === 'number' &&
    navigator.maxTouchPoints > 1;
  return (
    /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile|Tablet/i.test(ua) ||
    isIPadOS
  );
}

/**
 * Generates a universal manual WhatsApp Direct API link (`https://wa.me/91XXXXXXXXXX?text=...`).
 * Never locks to a platform/business number; always opens the user's own WhatsApp account.
 * Note: If Android opens WhatsApp Business instead of standard WhatsApp, that is controlled
 * by the device's default link handler settings (not a bug in Ekā).
 */
export function generateDirectWhatsAppUrl(phone?: string, message?: string): string {
  const cleanPhone = phone ? normalizeWhatsAppDigits(phone) : '';
  const cleanMessage = (message || '').trim();
  const encodedText = cleanMessage ? encodeURIComponent(cleanMessage) : '';

  if (cleanPhone && encodedText) {
    return `https://wa.me/${cleanPhone}?text=${encodedText}`;
  }
  if (cleanPhone) {
    return `https://wa.me/${cleanPhone}`;
  }
  if (encodedText) {
    return `https://wa.me/?text=${encodedText}`;
  }
  return 'https://wa.me/';
}

export function getWhatsAppLinkProps(waUrl: string): {
  href: string;
  target: '_blank';
  rel: string;
} {
  return {
    href: waUrl,
    target: '_blank',
    rel: 'noopener noreferrer',
  };
}

export function openWhatsAppUrl(waUrl: string): void {
  if (typeof document === 'undefined') return;
  const anchor = document.createElement('a');
  const props = getWhatsAppLinkProps(waUrl);
  anchor.href = props.href;
  anchor.target = props.target;
  anchor.rel = props.rel;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
}

export function generateWhatsAppToPhoneUrl(phone: string, message: string): string {
  return generateDirectWhatsAppUrl(phone, message);
}

function cleanWaText(val: string | undefined | null, fallback: string): string {
  const cleaned = String(val || '').replace(/\*/g, '').replace(/\s+/g, ' ').trim();
  return cleaned || fallback;
}

function cleanWaSeatCode(seatNumber: string | undefined | null): string {
  const cleaned = String(seatNumber || '')
    .replace(/\*/g, '')
    .trim()
    .replace(/^SEAT\s*#?/i, '')
    .replace(/^#+/, '')
    .trim();
  return cleaned || 'Assigned';
}

function cleanWaPin(pin: string | undefined | null): string {
  const cleaned = String(pin || '').replace(/[*`]/g, '').trim();
  if (!cleaned || cleaned.toLowerCase() === 'not issued') return '';
  return cleaned;
}

/**
 * Shared exact compact WhatsApp layout for Library admission, renewal, and receipt outreach.
 * Order & spacing:
 *   Hello <StudentName>, your library seat (<SeatCode>) receipt is ready!
 *   <blank line>
 *   Receipt: <short_receipt_url>   (if provided)
 *   Passcode: <4_digit_pin>        (if provided)
 *   Scanner: <short_scanner_url>   (if provided)
 *   <blank line>
 *   <VenueName>
 */
export function formatCompactLibraryReceiptMessage(params: {
  studentName: string;
  seatNumber: string;
  venueName: string;
  receiptUrl?: string;
  studentPin?: string;
  libraryCode?: string;
  origin?: string;
}): string {
  const cleanName = cleanWaText(params.studentName, 'Student');
  const seatCode = cleanWaSeatCode(params.seatNumber);
  const cleanVenue = cleanWaText(params.venueName, 'Vidya Library');
  const cleanReceiptUrl = String(params.receiptUrl || '').trim();
  const cleanPin = cleanWaPin(params.studentPin);
  const cleanLibCode = String(params.libraryCode || '').trim();
  const scannerUrl = cleanLibCode
    ? buildShortScannerUrl(params.origin || CANONICAL_QR_ORIGIN, cleanLibCode)
    : `${CANONICAL_QR_ORIGIN}/attend`;

  const detailLines: string[] = [];
  if (cleanReceiptUrl) {
    detailLines.push(`Receipt: ${cleanReceiptUrl}`);
  }
  if (cleanPin) {
    detailLines.push(`Passcode: ${cleanPin}`);
  }
  if (scannerUrl) {
    detailLines.push(`Scanner: ${scannerUrl}`);
  }

  return [
    `Hello ${cleanName}, your library seat (${seatCode}) receipt is ready!`,
    '',
    ...detailLines,
    '',
    cleanVenue,
  ].join('\n');
}

export function buildStudentReminderMessage(
  studentName: string,
  libraryName: string,
  seatNumber: string,
  endDate: string,
  daysLeft: number,
  studentPin?: string,
  venueType: 'library' | 'gym' = 'library',
  libraryCode?: string
): string {
  let urgencyText = '';
  if (daysLeft === 0) {
    urgencyText = 'today';
  } else if (daysLeft === 1) {
    urgencyText = 'tomorrow';
  } else if (daysLeft === 2) {
    urgencyText = 'in 2 days';
  } else if (daysLeft < 0) {
    urgencyText = `${Math.abs(daysLeft)} day(s) ago`;
  } else {
    urgencyText = `in ${daysLeft} days`;
  }

  const expiryPhrase =
    daysLeft < 0
      ? `expired ${urgencyText} (${formatFriendlyDate(endDate)})`
      : `expires ${urgencyText} (${formatFriendlyDate(endDate)})`;

  const isGym = String(venueType || '').trim().toLowerCase() === 'gym';
  if (isGym) {
    const cleanName = cleanWaText(studentName, 'Member');
    const cleanGym = cleanWaText(libraryName, 'Ekā Gym');
    return [`Hello ${cleanName}, your gym membership ${expiryPhrase}.`, '', cleanGym].join('\n');
  }

  const cleanName = cleanWaText(studentName, 'Student');
  const seatCode = cleanWaSeatCode(seatNumber);
  const cleanVenue = cleanWaText(libraryName, 'Vidya Library');
  const cleanPin = cleanWaPin(studentPin);
  const cleanLibCode = String(libraryCode || '').trim();
  const detailLines: string[] = [];
  if (cleanPin) {
    detailLines.push(`Passcode: ${cleanPin}`);
  }
  if (cleanLibCode) {
    detailLines.push(`Scanner: ${buildShortScannerUrl(CANONICAL_QR_ORIGIN, cleanLibCode)}`);
  }

  const lines = [`Hello ${cleanName}, your library seat (${seatCode}) ${expiryPhrase}.`];
  if (detailLines.length > 0) {
    lines.push('', ...detailLines);
  }
  lines.push('', cleanVenue);
  return lines.join('\n');
}

/**
 * Builds WhatsApp Click-to-Chat URL
 */
export function generateWhatsAppReminderUrl(
  phone: string,
  studentName: string,
  libraryName: string,
  seatNumber: string,
  endDate: string,
  daysLeft: number,
  studentPin?: string,
  venueType: 'library' | 'gym' = 'library',
  libraryCode?: string
): string {
  return generateWhatsAppToPhoneUrl(
    phone,
    buildStudentReminderMessage(
      studentName,
      libraryName,
      seatNumber,
      endDate,
      daysLeft,
      studentPin,
      venueType,
      libraryCode
    )
  );
}

/**
 * Builds WhatsApp Welcome & Credentials URL for newly assigned / active library students
 */
export function generateWhatsAppWelcomeUrl(
  phone: string,
  studentName: string,
  libraryName: string,
  seatNumber: string,
  _shift: string,
  accessCode: string,
  loginUrl: string,
  libraryCode?: string,
  receiptUrl?: string
): string {
  const message = formatCompactLibraryReceiptMessage({
    studentName,
    seatNumber,
    venueName: libraryName,
    receiptUrl,
    studentPin: accessCode,
    libraryCode,
    origin: loginUrl || CANONICAL_QR_ORIGIN,
  });
  return generateWhatsAppToPhoneUrl(phone, message);
}

/**
 * Builds a direct manual WhatsApp URL (`https://wa.me/<phone>`) with NO pre-filled text.
 */
export function generateWhatsAppBlankChatUrl(phone: string): string {
  return generateDirectWhatsAppUrl(phone);
}

/**
 * Builds a direct phone call link (tel:...) for instant dialing
 */
export function generatePhoneCallUrl(phone: string): string {
  const trimmed = (phone || '').trim();
  const digits = trimmed.replace(/[^0-9]/g, '');
  if (!digits) return 'tel:';
  if (digits.length === 10) {
    return `tel:+91${digits}`;
  }
  return `tel:+${digits}`;
}

export function buildStudentThankYouMessage(studentName: string, libraryName: string): string {
  return `Hello ${studentName}! 👋✨\n\nThank you so much for joining and studying with *${libraryName}* on *Ekā*! 📚\n\nWe truly appreciate you utilizing our library services and being part of our study community. Wishing you the very best in your upcoming exams and future goals! 🎯🚀\n\nYou are always welcome back whenever you need a focused study desk. Warm regards! 🙏`;
}

/**
 * Builds WhatsApp Thank-You / Appreciation URL for an exited student
 */
export function generateWhatsAppThankYouUrl(
  phone: string,
  studentName: string,
  libraryName: string
): string {
  return generateWhatsAppToPhoneUrl(phone, buildStudentThankYouMessage(studentName, libraryName));
}

export function buildStudentJoiningMessage(
  studentName: string,
  libraryName: string,
  seatNumber: string,
  shift: string,
  endDate: string,
  accessCode?: string,
  venueType: 'library' | 'gym' = 'library',
  libraryId?: string,
  receiptUrl?: string
): string {
  const isGym = String(venueType || '').trim().toLowerCase() === 'gym';
  const cleanVenue = cleanWaText(libraryName, isGym ? 'Ekā Gym' : 'Vidya Library');

  if (isGym) {
    const cleanName = cleanWaText(studentName, 'Member');
    const cleanPlan = cleanWaText(shift, 'Membership Plan');
    const cleanReceiptUrl = String(receiptUrl || '').trim();
    const detailLines: string[] = [`Plan: ${cleanPlan}`];
    if (endDate) {
      detailLines.push(`Valid Until: ${formatFriendlyDate(endDate)}`);
    }
    if (cleanReceiptUrl) {
      detailLines.push(`Receipt: ${cleanReceiptUrl}`);
    }
    return [
      `Hello ${cleanName}, your gym membership is active!`,
      '',
      ...detailLines,
      '',
      cleanVenue,
    ].join('\n');
  }

  return formatCompactLibraryReceiptMessage({
    studentName,
    seatNumber,
    venueName: cleanVenue,
    receiptUrl,
    studentPin: accessCode,
    libraryCode: libraryId,
  });
}

/**
 * Builds WhatsApp New Joining greeting URL from Master Admin for a newly joined student
 */
export function generateWhatsAppJoiningAlertUrl(
  phone: string,
  studentName: string,
  libraryName: string,
  seatNumber: string,
  shift: string,
  endDate: string,
  accessCode?: string,
  venueType: 'library' | 'gym' = 'library',
  libraryId?: string,
  receiptUrl?: string
): string {
  return generateWhatsAppToPhoneUrl(
    phone,
    buildStudentJoiningMessage(
      studentName,
      libraryName,
      seatNumber,
      shift,
      endDate,
      accessCode,
      venueType,
      libraryId,
      receiptUrl
    )
  );
}

export function buildStudentRenewalMessage(
  studentName: string,
  libraryName: string,
  seatNumber: string,
  endDate: string,
  shift?: string,
  studentPin?: string,
  venueType: 'library' | 'gym' = 'library',
  libraryId?: string,
  receiptUrl?: string
): string {
  const isGym = String(venueType || '').trim().toLowerCase() === 'gym';
  const cleanVenue = cleanWaText(libraryName, isGym ? 'Ekā Gym' : 'Vidya Library');

  if (isGym) {
    const cleanName = cleanWaText(studentName, 'Member');
    const cleanPlan = cleanWaText(shift, '');
    const cleanReceiptUrl = String(receiptUrl || '').trim();
    const detailLines: string[] = [];
    if (cleanPlan) {
      detailLines.push(`Plan: ${cleanPlan}`);
    }
    if (endDate) {
      detailLines.push(`Valid Until: ${formatFriendlyDate(endDate)}`);
    }
    if (cleanReceiptUrl) {
      detailLines.push(`Receipt: ${cleanReceiptUrl}`);
    }
    const lines = [`Hello ${cleanName}, your gym membership is renewed!`];
    if (detailLines.length > 0) {
      lines.push('', ...detailLines);
    }
    lines.push('', cleanVenue);
    return lines.join('\n');
  }

  return formatCompactLibraryReceiptMessage({
    studentName,
    seatNumber,
    venueName: cleanVenue,
    receiptUrl,
    studentPin,
    libraryCode: libraryId,
  });
}

/**
 * Builds WhatsApp Subscription Renewal confirmation URL for a student
 */
export function generateWhatsAppRenewalUrl(
  phone: string,
  studentName: string,
  libraryName: string,
  seatNumber: string,
  endDate: string,
  shift?: string,
  studentPin?: string,
  venueType: 'library' | 'gym' = 'library',
  libraryId?: string,
  receiptUrl?: string
): string {
  return generateWhatsAppToPhoneUrl(
    phone,
    buildStudentRenewalMessage(
      studentName,
      libraryName,
      seatNumber,
      endDate,
      shift,
      studentPin,
      venueType,
      libraryId,
      receiptUrl
    )
  );
}

/**
 * Builds WhatsApp Monthly Fee Reminder URL for a student
 */
export function generateWhatsAppFeeReminderUrl(
  phone: string,
  studentName: string,
  libraryName: string,
  seatNumber: string,
  monthLabel: string,
  feeAmount: number,
  shift?: string
): string {
  const cleanName = cleanWaText(studentName, 'Student');
  const cleanVenue = cleanWaText(libraryName, 'Vidya Library');
  const seatCode = cleanWaSeatCode(seatNumber);
  const cleanShift = cleanWaText(shift, '');
  const details = [`Month: ${monthLabel}`, `Pending Fee: ₹${feeAmount}`];
  if (cleanShift) {
    details.push(`Shift: ${cleanShift}`);
  }
  const message = [
    `Hello ${cleanName}, your library seat (${seatCode}) fee is pending.`,
    '',
    ...details,
    '',
    cleanVenue,
  ].join('\n');
  return generateWhatsAppToPhoneUrl(phone, message);
}

/**
 * Builds WhatsApp License Expiry / Reminder URL for a Library Owner
 */
export function generateWhatsAppLibraryLicenseUrl(
  phone: string,
  ownerName: string,
  libraryName: string,
  expiryDate: string,
  daysLeft: number,
  isInactive: boolean
): string {
  let cleanPhone = (phone || '').replace(/[^0-9]/g, '');
  if (cleanPhone.length === 10) {
    cleanPhone = '91' + cleanPhone;
  }

  let message = '';
  if (isInactive) {
    message = `Hello ${ownerName}! 👋\n\nNotice regarding *${libraryName}*:\nYour *Ekā* library management license is currently *paused/inactive* (Expiry: *${formatFriendlyDate(expiryDate)}*).\n\nPlease reach out or complete your license renewal so your library dashboard and student access remain active seamlessly. 🙏`;
  } else if (daysLeft === 0) {
    message = `Hello ${ownerName}! ⚠️\n\n*Expiry Day Alert for ${libraryName}:*\nYour *Ekā* library subscription license expires *today (${formatFriendlyDate(expiryDate)})*.\n\nPlease renew your license today to avoid any interruption to your owner portal and student check-in services. Thank you! 🙏`;
  } else if (daysLeft === 2 || daysLeft === 1) {
    const timing = daysLeft === 1 ? 'tomorrow (1 day left)' : 'in 2 days';
    message = `Hello ${ownerName}! 🔔\n\nFriendly reminder for *${libraryName}*:\nYour *Ekā* library platform subscription is due to expire *${timing}* on *${formatFriendlyDate(expiryDate)}*.\n\nPlease renew ahead of schedule to ensure uninterrupted access for you and your students. 🚀`;
  } else if (daysLeft < 0) {
    message = `Hello ${ownerName}! ⚠️\n\nRenewal follow-up for *${libraryName}*:\nYour *Ekā* library subscription license expired ${Math.abs(daysLeft)} day(s) ago on *${formatFriendlyDate(expiryDate)}*.\n\nPlease complete your renewal at the earliest to keep your library account active. 🙏`;
  } else {
    message = `Hello ${ownerName}! 🔔\n\nUpcoming renewal reminder for *${libraryName}*:\nYour *Ekā* library subscription license expires in *${daysLeft} days* (*${formatFriendlyDate(expiryDate)}*).\n\nReach out anytime to extend your subscription! 🚀`;
  }

  return generateDirectWhatsAppUrl(cleanPhone, message);
}

/**
 * Builds a pre-filled WhatsApp share/intent URL with no fixed recipient
 * so the Admin can select the library's WhatsApp broadcast list directly.
 */
export function generateWhatsAppBroadcastUrl(message: string): string {
  return generateDirectWhatsAppUrl(undefined, message);
}

export function isStudentExited(student: { is_active?: boolean; notes?: string }): boolean {
  if (student.is_active === false) return true;
  return /\[EXITED(?::[^\]]*)?\]/i.test(student.notes || '');
}

export function getStudentExitDate(student: { notes?: string }): string | null {
  const match = (student.notes || '').match(/\[EXITED:([^\]]+)\]/i);
  return match ? match[1] : null;
}

export function getStudentJoinedDate(student: { notes?: string }): string | null {
  const match = (student.notes || '').match(/\[JOINED:([^\]]+)\]/i);
  return match ? match[1] : null;
}

export function getStudentRenewedDate(student: { notes?: string }): string | null {
  const match = (student.notes || '').match(/\[RENEWED:([^\]]+)\]/i);
  return match ? match[1] : null;
}

export function isStudentThanked(student: { notes?: string }): boolean {
  return /\[THANKED\]/i.test(student.notes || '');
}

export function isExitAlertDismissed(student: { notes?: string }): boolean {
  return /\[EXIT_ACK\]/i.test(student.notes || '');
}

export function isExitAlertSent(student: { notes?: string }): boolean {
  return /\[(?:EXIT_SENT|THANKED)\]/i.test(student.notes || '');
}

/**
 * Converts a YYYY-MM-DD date string or ISO timestamp to an IST (Asia/Kolkata) YYYY-MM-DD date key.
 */
export function toIstDateKey(value?: string | null): string | null {
  const raw = String(value || '').trim();
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return raw;
  }
  const parsed = new Date(raw);
  if (!Number.isFinite(parsed.getTime())) {
    const match = raw.match(/^(\d{4}-\d{2}-\d{2})/);
    return match ? match[1] : null;
  }
  return getIstDateTimeParts(parsed).dateKey;
}

/**
 * Returns how many IST calendar days ago `dateKey` was relative to IST today (0 = today, 1 = yesterday).
 */
export function getIstDateDaysAgo(
  dateKey?: string | null,
  referenceIstDateKey?: string
): number | null {
  const normalizedTarget = toIstDateKey(dateKey);
  if (!normalizedTarget) return null;
  const targetMs = parseDateKeyToUtcMidnightMs(normalizedTarget);
  const todayKey = referenceIstDateKey || getIstDateTimeParts().dateKey;
  const todayMs = parseDateKeyToUtcMidnightMs(todayKey);
  if (targetMs === null || todayMs === null) return null;
  return Math.round((todayMs - targetMs) / (1000 * 60 * 60 * 24));
}

/**
 * Returns the UTC ISO timestamp corresponding to 12:00:00 AM IST `daysBack` days ago.
 */
export function getIstStartIsoForDaysAgo(daysBack: number): string {
  const safeDays = Math.max(0, Math.floor(daysBack));
  const todayKey = getIstDateTimeParts().dateKey;
  const todayMs = parseDateKeyToUtcMidnightMs(todayKey) ?? Date.now();
  const istOffsetMs = 330 * 60 * 1000;
  return new Date(todayMs - safeDays * 86400000 - istOffsetMs).toISOString();
}

export function getStudentAdmissionIstDate(student: {
  notes?: string;
  created_at?: string | null;
  joined_at?: string | null;
  admission_date?: string | null;
  subscription_start?: string | null;
}): string | null {
  const joinedTag = getStudentJoinedDate(student);
  return (
    toIstDateKey(student.created_at) ||
    toIstDateKey(student.joined_at) ||
    toIstDateKey(student.admission_date) ||
    toIstDateKey(joinedTag) ||
    toIstDateKey(student.subscription_start)
  );
}

export function getStudentRenewalIstDate(student: {
  notes?: string;
  last_renewed_at?: string | null;
}): string | null {
  const colDate = toIstDateKey(student.last_renewed_at);
  const tagDate = toIstDateKey(getStudentRenewedDate(student));
  if (colDate && tagDate) {
    return colDate >= tagDate ? colDate : tagDate;
  }
  return colDate || tagDate || null;
}

export function isJoinAlertDismissed(student: { notes?: string }): boolean {
  return /\[JOIN_ACK\]/i.test(student.notes || '');
}

export function isJoinAlertSent(student: {
  notes?: string;
  admission_wa_sent_at?: string | null;
}): boolean {
  if (student.admission_wa_sent_at) return true;
  return /\[JOIN_SENT(?::[^\]]*)?\]/i.test(student.notes || '');
}

export function isRenewAlertDismissed(student: { notes?: string }): boolean {
  return /\[RENEW_ACK\]/i.test(student.notes || '');
}

export function isRenewAlertSent(student: {
  notes?: string;
  renewal_wa_sent_at?: string | null;
  last_renewed_at?: string | null;
}): boolean {
  const renewalDate = getStudentRenewalIstDate(student);
  if (student.renewal_wa_sent_at) {
    const sentIstDate = toIstDateKey(student.renewal_wa_sent_at);
    if (!renewalDate || (sentIstDate && sentIstDate >= renewalDate)) {
      return true;
    }
  }
  const datedMatch = (student.notes || '').match(/\[RENEW_SENT:([^\]]+)\]/i);
  if (datedMatch) {
    if (!renewalDate) return true;
    return toIstDateKey(datedMatch[1]) === renewalDate;
  }
  return /\[RENEW_SENT\]/i.test(student.notes || '');
}

export function isExpiringAlertDismissed(student: { notes?: string; subscription_end?: string }): boolean {
  const match = (student.notes || '').match(/\[EXPIRING_ACK:([^\]]+)\]/i);
  if (!match) return false;
  return match[1] === (student.subscription_end || '');
}

export function isExpiringAlertSent(student: { notes?: string; subscription_end?: string }): boolean {
  const match = (student.notes || '').match(/\[EXPIRING_SENT:([^\]]+)\]/i);
  if (!match) return false;
  return match[1] === (student.subscription_end || '');
}

export interface FeeBreakdownMeta {
  totalFee: number;
  discount: number;
  paidAmount: number;
  dueAmount: number;
  paymentMode: string;
  receiptType: 'Admission' | 'Renewal';
}

export function parseFeeBreakdownMeta(notes?: string): FeeBreakdownMeta | null {
  if (!notes) return null;
  const matches = Array.from(
    notes.matchAll(/\[FEE_META:(\d+):(\d+):(\d+):(\d+):([^:\]]*):([^:\]]*)\]/gi)
  );
  if (matches.length === 0) return null;
  const last = matches[matches.length - 1];
  const totalFee = Math.max(0, Number(last[1]) || 0);
  const discount = Math.max(0, Number(last[2]) || 0);
  const paidAmount = Math.max(0, Number(last[3]) || 0);
  const dueAmount = Math.max(0, Number(last[4]) || 0);
  const paymentMode = decodeURIComponent(last[5] || 'Cash') || 'Cash';
  const rawType = decodeURIComponent(last[6] || 'Admission');
  const receiptType: 'Admission' | 'Renewal' =
    rawType.toLowerCase().includes('renew') ? 'Renewal' : 'Admission';
  return { totalFee, discount, paidAmount, dueAmount, paymentMode, receiptType };
}

export function upsertFeeBreakdownMetaTag(
  notes: string | undefined,
  meta: FeeBreakdownMeta
): string {
  const cleaned = (notes || '')
    .replace(/\s*\[FEE_META:[^\]]*\]/gi, '')
    .trim();
  const safeMode = encodeURIComponent((meta.paymentMode || 'Cash').trim() || 'Cash');
  const safeType = meta.receiptType === 'Renewal' ? 'Renewal' : 'Admission';
  const tag = `[FEE_META:${Math.max(0, Math.round(meta.totalFee))}:${Math.max(
    0,
    Math.round(meta.discount)
  )}:${Math.max(0, Math.round(meta.paidAmount))}:${Math.max(
    0,
    Math.round(meta.dueAmount)
  )}:${safeMode}:${safeType}]`;
  return cleaned ? `${cleaned} ${tag}` : tag;
}

export interface GymFeeBreakdownMeta {
  registrationFee: number;
  planFee: number;
  addonFee: number;
  bonusDays: number;
  totalSessions?: number | null;
  planName?: string;
}

export function parseGymFeeMeta(notes?: string): GymFeeBreakdownMeta | null {
  if (!notes) return null;
  const matches = Array.from(
    notes.matchAll(
      /\[GYM_FEE_META:(\d+):(\d+):(\d+):(\d+):(\d*):([^\]]*)\]/gi
    )
  );
  if (matches.length === 0) return null;
  const last = matches[matches.length - 1];
  const registrationFee = Math.max(0, Number(last[1]) || 0);
  const planFee = Math.max(0, Number(last[2]) || 0);
  const addonFee = Math.max(0, Number(last[3]) || 0);
  const bonusDays = Math.max(0, Number(last[4]) || 0);
  const totalSessions = last[5] ? Math.max(0, Number(last[5]) || 0) : null;
  let planName = '';
  try {
    planName = decodeURIComponent(last[6] || '').trim();
  } catch {
    planName = (last[6] || '').trim();
  }
  return {
    registrationFee,
    planFee,
    addonFee,
    bonusDays,
    totalSessions,
    planName: planName || undefined,
  };
}

export function upsertGymFeeMetaTag(
  notes: string | undefined,
  meta: GymFeeBreakdownMeta
): string {
  const cleaned = (notes || '')
    .replace(/\s*\[GYM_FEE_META:[^\]]*\]/gi, '')
    .trim();
  const safePlanName = encodeURIComponent((meta.planName || '').trim().slice(0, 80));
  const sessionsStr =
    meta.totalSessions !== undefined && meta.totalSessions !== null && meta.totalSessions > 0
      ? String(Math.round(meta.totalSessions))
      : '';
  const tag = `[GYM_FEE_META:${Math.max(0, Math.round(meta.registrationFee))}:${Math.max(
    0,
    Math.round(meta.planFee)
  )}:${Math.max(0, Math.round(meta.addonFee))}:${Math.max(
    0,
    Math.round(meta.bonusDays)
  )}:${sessionsStr}:${safePlanName}]`;
  return cleaned ? `${cleaned} ${tag}` : tag;
}

export function stripSystemNoteTags(notes?: string): string {
  return (notes || '')
    .replace(/\s*\[EXITED(?::[^\]]*)?\]/gi, '')
    .replace(/\s*\[THANKED\]/gi, '')
    .replace(/\s*\[EXIT_ACK\]/gi, '')
    .replace(/\s*\[EXIT_SENT\]/gi, '')
    .replace(/\s*\[JOINED(?::[^\]]*)?\]/gi, '')
    .replace(/\s*\[JOIN_ACK\]/gi, '')
    .replace(/\s*\[JOIN_SENT(?::[^\]]*)?\]/gi, '')
    .replace(/\s*\[RENEWED(?::[^\]]*)?\]/gi, '')
    .replace(/\s*\[RENEW_ACK\]/gi, '')
    .replace(/\s*\[RENEW_SENT(?::[^\]]*)?\]/gi, '')
    .replace(/\s*\[EXPIRING_ACK(?::[^\]]*)?\]/gi, '')
    .replace(/\s*\[EXPIRING_SENT(?::[^\]]*)?\]/gi, '')
    .replace(/\s*\[FEE_PAID(?::[^\]]*)?\]/gi, '')
    .replace(/\s*\[FEE_META:[^\]]*\]/gi, '')
    .replace(/\s*\[GYM_FEE_META:[^\]]*\]/gi, '')
    .replace(/\s*\[RCPT:[^\]]*\]/gi, '')
    .replace(/\s*·?\s*Fee:\s*₹\d+/gi, '')
    .trim();
}

export function upsertReceiptIdTag(notes: string | undefined, receiptId: string): string {
  const cleanId = String(receiptId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  if (!cleanId) return (notes || '').trim();
  const tag = `[RCPT:${cleanId}]`;
  const raw = (notes || '').trim();
  if (raw.includes(tag)) return raw;
  // Keep up to the 2 most recent prior [RCPT:...] tags plus the new one to prevent unbounded note growth
  const existingTags = Array.from(raw.matchAll(/\[RCPT:[^\]]+\]/gi)).map((m) => m[0]);
  const keptTags = existingTags.slice(-2);
  const withoutRcpt = raw.replace(/\s*\[RCPT:[^\]]*\]/gi, '').trim();
  return [withoutRcpt, ...keptTags, tag].filter(Boolean).join(' ').trim();
}

export type ResolvedMonthlyFeeSource = 'shift' | 'payment' | 'student_note' | 'fallback';

export interface ResolvedMonthlyFeeResult {
  amount: number;
  source: ResolvedMonthlyFeeSource;
  priorNoteFee: number | null;
  matchedShiftName?: string;
}

/**
 * Deterministic monthly fee resolver shared by Dues & Renewals cards and the Renew modal:
 *   1. Active matching shift fee (if the shift still exists with fee > 0)
 *   2. Latest recorded payment/fee amount (skipping ₹0 prepaid follow-up rows)
 *   3. Student's stored fee from notes (Fee: ₹... / [FEE_META:...])
 *   4. Fallback default (default ₹800) only when none of the above exist
 */
export function resolveStudentMonthlyFee(params: {
  student: { id: string; shift?: string | null; notes?: string | null };
  shifts: Array<{ name: string; timing: string; fee?: number | string | null }>;
  feePayments?: Array<{
    student_id: string;
    month_key?: string | null;
    payment_date?: string | null;
    updated_at?: string | null;
    created_at?: string | null;
    total_fee?: number | null;
    paid_amount?: number | null;
    amount?: number | null;
    due_amount?: number | null;
  }>;
  fallbackAmount?: number;
}): ResolvedMonthlyFeeResult {
  const { student, shifts = [], feePayments = [], fallbackAmount = 800 } = params;
  const shiftString = String(student.shift || '').trim();
  const shiftLower = shiftString.toLowerCase();
  const rawNotes = String(student.notes || '');

  // Extract any stored fee from the student record notes (for Priority 3 and diff caption)
  const feeTagMatch = rawNotes.match(/Fee:\s*₹(\d+)/i);
  const parsedMeta = parseFeeBreakdownMeta(rawNotes);
  const noteCandidates = [
    feeTagMatch ? Math.round(Number(feeTagMatch[1]) || 0) : 0,
    parsedMeta?.totalFee ? Math.round(Number(parsedMeta.totalFee) || 0) : 0,
  ].filter((n) => n > 0);
  const priorNoteFee = noteCandidates.length > 0 ? noteCandidates[0] : null;

  // Priority 1: Active matching shift fee (exact full label -> exact shift name -> longest substring)
  if (shiftLower && shifts.length > 0) {
    let matchedShift = shifts.find(
      (sh) => `${sh.name} (${sh.timing})`.trim().toLowerCase() === shiftLower
    );
    if (!matchedShift) {
      matchedShift = shifts.find((sh) => sh.name.trim().toLowerCase() === shiftLower);
    }
    if (!matchedShift) {
      const candidates = shifts
        .filter((sh) => {
          const nm = sh.name.trim().toLowerCase();
          return nm.length > 0 && shiftLower.includes(nm);
        })
        .sort((a, b) => b.name.trim().length - a.name.trim().length);
      matchedShift = candidates[0];
    }
    const shiftFee = matchedShift ? Math.round(Number(matchedShift.fee) || 0) : 0;
    if (matchedShift && shiftFee > 0) {
      return {
        amount: shiftFee,
        source: 'shift',
        priorNoteFee,
        matchedShiftName: matchedShift.name,
      };
    }
  }

  // Priority 2: Latest recorded payment/fee amount (ignoring ₹0 prepaid follow-up rows)
  const studentPayments = feePayments
    .filter((fp) => fp.student_id === student.id)
    .filter((fp) => {
      const tot = Number(fp.total_fee ?? 0) || 0;
      const amt = Number(fp.amount ?? 0) || 0;
      const paid = Number(fp.paid_amount ?? 0) || 0;
      const due = Number(fp.due_amount ?? 0) || 0;
      if (tot === 0 && amt === 0 && paid === 0 && due === 0) return false;
      return tot > 0 || amt > 0 || paid > 0;
    })
    .sort((a, b) => {
      const keyA = String(a.payment_date || a.updated_at || a.created_at || a.month_key || '');
      const keyB = String(b.payment_date || b.updated_at || b.created_at || b.month_key || '');
      if (keyB !== keyA) return keyB.localeCompare(keyA);
      return String(b.month_key || '').localeCompare(String(a.month_key || ''));
    });

  if (studentPayments.length > 0) {
    const latest = studentPayments[0];
    const latestAmount = Math.round(
      Number(
        (latest.total_fee ?? 0) > 0
          ? latest.total_fee
          : (latest.amount ?? 0) > 0
          ? latest.amount
          : latest.paid_amount ?? 0
      ) || 0
    );
    if (latestAmount > 0) {
      return {
        amount: latestAmount,
        source: 'payment',
        priorNoteFee,
      };
    }
  }

  // Priority 3: Fallback to student's stored fee from notes
  if (priorNoteFee && priorNoteFee > 0) {
    return {
      amount: priorNoteFee,
      source: 'student_note',
      priorNoteFee,
    };
  }

  // Final safe fallback
  return {
    amount: Math.max(0, Math.round(fallbackAmount)),
    source: 'fallback',
    priorNoteFee: null,
  };
}
