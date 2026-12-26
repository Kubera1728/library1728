/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import confetti from 'canvas-confetti';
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

export function buildStudentReminderMessage(
  studentName: string,
  libraryName: string,
  seatNumber: string,
  endDate: string,
  daysLeft: number,
  studentPin?: string,
  venueType: 'library' | 'gym' = 'library'
): string {
  let urgencyText = '';
  if (daysLeft === 0) {
    urgencyText = 'today';
  } else if (daysLeft === 1) {
    urgencyText = 'tomorrow';
  } else if (daysLeft === 2) {
    urgencyText = 'in 2 days';
  } else if (daysLeft < 0) {
    urgencyText = `expired ${Math.abs(daysLeft)} day(s) ago`;
  } else {
    urgencyText = `in ${daysLeft} days`;
  }

  const isGym = String(venueType || '').trim().toLowerCase() === 'gym';
  if (isGym) {
    const cleanName = (studentName || 'Member').replace(/\*/g, '').trim();
    const cleanGym = (libraryName || 'Ekā Gym').replace(/\*/g, '').trim();
    return `Hi ${cleanName}! 👋\n\nGentle reminder from *${cleanGym}* (Ekā):\nYour gym membership is expiring *${urgencyText}* (${formatFriendlyDate(endDate)}).\n\nPlease renew your membership to continue your workouts smoothly. 💪`;
  }

  const cleanPin = (studentPin || '').trim();
  const pinLine =
    cleanPin && cleanPin !== 'Not Issued'
      ? `\n• *Student PIN:* \`${cleanPin}\``
      : '';

  return `Hi ${studentName}! 📚\n\nGentle reminder from *${libraryName}* (Ekā):\nYour study seat subscription (*Seat #${seatNumber}*) is expiring *${urgencyText}* (${formatFriendlyDate(endDate)}).${pinLine}\n\nPlease renew your seat reservation to ensure your spot is kept reserved.\n\nKeep up your focused study sessions! 🚀`;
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
  venueType: 'library' | 'gym' = 'library'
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
      venueType
    )
  );
}

/**
 * Builds WhatsApp Welcome & Login Credentials URL for newly assigned / active students
 */
export function generateWhatsAppWelcomeUrl(
  phone: string,
  studentName: string,
  libraryName: string,
  seatNumber: string,
  shift: string,
  accessCode: string,
  loginUrl: string
): string {
  const cleanName = (studentName || 'Student').replace(/\*/g, '').trim();
  const cleanLib = (libraryName || 'Vidya Library').replace(/\*/g, '').trim();
  const cleanSeat = (seatNumber || '').trim().replace(/^#+/, '');
  const cleanLoginUrl = (loginUrl || '').trim();
  const cleanOrigin = cleanLoginUrl.replace(/\/+$/, '');
  const attendUrl = cleanOrigin ? `${cleanOrigin}/attend` : '';

  const lines: string[] = [
    `Welcome to *${cleanLib}* on *Ekā*, *${cleanName}*! 📚`,
    '',
    'Your study desk is confirmed:',
    `• *Seat:* #${cleanSeat}`,
    `• *Shift:* ${shift}`,
    `• *Your Passcode (PIN):* *${accessCode}*`,
    '',
    '🌐 *Ekā Login Portal:*',
    cleanLoginUrl,
  ];

  if (attendUrl) {
    lines.push(
      '',
      '📱 *Attendance Check-In / Check-Out:*',
      attendUrl,
      '*(Scan the Library QR at the Entrance Gate or Study Hall with any phone camera)*'
    );
  }

  lines.push(
    '',
    '*Daily Check-In / Check-Out Instructions:*',
    '1. Scan the single Library QR at the Entrance Gate or Study Hall.',
    '2. Enter your 4-digit passcode (PIN).',
    '3. Tap Check In when arriving and Check Out when leaving.',
    '',
    `- *${cleanLib}*`
  );

  return generateWhatsAppToPhoneUrl(phone, lines.join('\n'));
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
  libraryId?: string
): string {
  const isGym = String(venueType || '').trim().toLowerCase() === 'gym';
  const cleanName = (studentName || (isGym ? 'Member' : 'Student')).replace(/\*/g, '').trim();
  const cleanVenue = (libraryName || (isGym ? 'Ekā Gym' : 'Vidya Library')).replace(/\*/g, '').trim();
  const cleanPlan = (shift || (isGym ? 'Membership Plan' : 'General Shift')).replace(/\*/g, '').trim();

  if (isGym) {
    return [
      `Welcome to *${cleanVenue}* on *Ekā*, *${cleanName}*! 🎉💪`,
      '',
      'Your gym membership is now active:',
      `• *Plan:* ${cleanPlan}`,
      `• *Valid Until:* ${formatFriendlyDate(endDate)}`,
      '',
      'Wishing you strong and consistent workouts!',
      '',
      `- *${cleanVenue}*`,
    ].join('\n');
  }

  const cleanSeat = (seatNumber || '').trim().replace(/^#+/, '');
  const cleanPin = (accessCode || '').trim();
  const cleanLibId = (libraryId || '').trim();
  const attendUrl = cleanLibId
    ? `https://ekalibrary.xyz/attend?lib=${encodeURIComponent(cleanLibId)}`
    : 'https://ekalibrary.xyz/attend';

  const lines: string[] = [
    `Welcome to *${cleanVenue}* on *Ekā*, *${cleanName}*! 🎉📚`,
    '',
    'We are excited to have you join our study community. Here are your seat details:',
    `• *Seat:* #${cleanSeat}`,
    `• *Shift:* ${cleanPlan}`,
    `• *Valid Until:* ${formatFriendlyDate(endDate)}`,
    ...(cleanPin && cleanPin !== 'Not Issued'
      ? [`🔑 *Your Passcode (PIN):* *${cleanPin}*`]
      : []),
    '',
    '📱 *Attendance Check-In / Check-Out:*',
    attendUrl,
    '*(Scan the Library QR at the Entrance Gate or Study Hall with any phone camera, then enter your 4-digit passcode (PIN))*',
    '',
    `- *${cleanVenue}*`,
  ];

  return lines.join('\n');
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
  libraryId?: string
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
      libraryId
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
  venueType: 'library' | 'gym' = 'library'
): string {
  const isGym = String(venueType || '').trim().toLowerCase() === 'gym';
  const cleanName = (studentName || (isGym ? 'Member' : 'Student')).replace(/\*/g, '').trim();
  const cleanVenue = (libraryName || (isGym ? 'Ekā Gym' : 'Vidya Library')).replace(/\*/g, '').trim();
  const cleanShift = (shift || '').replace(/\*/g, '').trim();

  if (isGym) {
    const planLine = cleanShift ? `\n• *Plan:* ${cleanShift}` : '';
    return `Hello *${cleanName}*! ✅🎉\n\nYour gym membership at *${cleanVenue}* has been *successfully renewed*!${planLine}\n• *New Validity Until:* ${formatFriendlyDate(endDate)}\n\nThank you for training with *${cleanVenue}* on *Ekā*. Keep up the great momentum! 💪`;
  }

  const shiftLine = cleanShift ? `\n• *Shift:* ${cleanShift}` : '';
  const cleanPin = (studentPin || '').trim();
  const pinLine =
    cleanPin && cleanPin !== 'Not Issued'
      ? `\n• *Student PIN:* \`${cleanPin}\``
      : '';
  return `Hello ${cleanName}! ✅🎉\n\nYour study seat subscription at *${cleanVenue}* (*Seat #${seatNumber}*) has been *successfully renewed*!${shiftLine}\n• *New Validity Until:* ${formatFriendlyDate(endDate)}${pinLine}\n\nThank you for continuing your preparation with *${cleanVenue}* on *Ekā*. Keep up the great momentum! 🚀`;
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
  venueType: 'library' | 'gym' = 'library'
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
      venueType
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
  const shiftLine = shift ? `\n• *Shift:* ${shift}` : '';
  const message = `Hello ${studentName}! 👋\n\nFriendly monthly fee reminder from *${libraryName}*:\n• *Month:* ${monthLabel}\n• *Seat:* #${seatNumber}${shiftLine}\n• *Pending Fee:* ₹${feeAmount}\n\nPlease complete your fee payment at the desk or share confirmation once paid. Thank you! 🙏`;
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
