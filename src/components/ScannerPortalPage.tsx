/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Building2,
  Calendar,
  Camera,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  Flashlight,
  ImagePlus,
  KeyRound,
  Loader2,
  LogIn,
  LogOut,
  QrCode,
  RefreshCw,
  ScanLine,
  ShieldCheck,
  Sparkles,
  SwitchCamera,
  XCircle,
} from 'lucide-react';
import { AttendanceRecord, Library, Shift, Student } from '../types/database';
import { dataService, DUPLICATE_ATTENDANCE_MESSAGE, isValidStudentPin } from '../lib/supabase';
import {
  INVALID_DESK_QR_MESSAGE,
  encodeSeatQrPayload,
  formatDurationMinutes,
  formatNumericDate,
  formatTimeDisplay,
  getLocalDateKey,
  normalizeSeatLabel,
  parseSeatQrPayload,
  validateStudentShiftTiming,
} from '../lib/qrAndPdf';
import {
  calculateDaysRemaining,
  fireDuolingoConfetti,
  formatFriendlyDate,
  isStudentExited,
  playSound,
} from '../lib/utils';
import { EkaSigmaIcon } from './EkaLogoMark';
import { DirectSponsorBanner } from './DirectSponsorBanner';

interface ScannerPortalPageProps {
  initialSeatParam?: string;
  initialLibraryIdParam?: string;
  migratedFromLegacyScan?: boolean;
  onNavigateHome: () => void;
}

type ScannerStep = 'camera' | 'pin' | 'action';

interface VerifiedStudentContext {
  student: Student;
  library: Library;
  shifts: Shift[];
  assignedSeat: string;
  activeSession: AttendanceRecord | null;
  shiftWindow: string;
  daysRemaining: number;
}

interface AttendanceSuccessModal {
  mode: 'check_in' | 'check_out';
  student: Student;
  library: Library;
  record: AttendanceRecord;
}

export const ScannerPortalPage: React.FC<ScannerPortalPageProps> = ({
  initialSeatParam = '',
  initialLibraryIdParam = '',
  migratedFromLegacyScan = false,
  onNavigateHome,
}) => {
  const initialSeat = initialSeatParam ? normalizeSeatLabel(initialSeatParam) : '';
  const initialLib = (initialLibraryIdParam || '').trim();
  const hasInitialDesk = Boolean(initialSeat && initialLib);

  const [step, setStep] = useState<ScannerStep>(hasInitialDesk ? 'pin' : 'camera');
  const [scannedSeat, setScannedSeat] = useState<string>(initialSeat);
  const [scannedLibId, setScannedLibId] = useState<string>(initialLib);

  // Library metadata for scanned desk
  const [library, setLibrary] = useState<Library | null>(null);
  const [loadingLibrary, setLoadingLibrary] = useState<boolean>(hasInitialDesk);

  // Live Camera QR Scanner state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const scanCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastRejectedQrRef = useRef<{ text: string; at: number }>({ text: '', at: 0 });
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [torchSupported, setTorchSupported] = useState<boolean>(false);
  const [torchEnabled, setTorchEnabled] = useState<boolean>(false);
  const [cameraRetryTick, setCameraRetryTick] = useState<number>(0);
  const [cameraStatus, setCameraStatus] = useState<'starting' | 'active' | 'error'>('starting');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [scanAlert, setScanAlert] = useState<string | null>(null);

  // 4-Digit Student PIN state
  const [pinDigits, setPinDigits] = useState<string[]>(['', '', '', '']);
  const [showPin, setShowPin] = useState(false);
  const pinInputRefs = useRef<(HTMLInputElement | null)[]>([]);
  const [verifyingPin, setVerifyingPin] = useState(false);
  const [errorState, setErrorState] = useState<{ title: string; detail: string } | null>(null);

  // Verified Check-In / Check-Out Action state
  const [verifiedContext, setVerifiedContext] = useState<VerifiedStudentContext | null>(null);
  const [submittingAttendance, setSubmittingAttendance] = useState(false);

  // Fast Attendance Confirmation Modal state (ad-free)
  const [confirmationModal, setConfirmationModal] = useState<AttendanceSuccessModal | null>(null);

  const [nowClock, setNowClock] = useState<Date>(() => new Date());
  const pinCode = pinDigits.join('');

  // Sync URL params if props change externally
  useEffect(() => {
    const nextSeat = initialSeatParam ? normalizeSeatLabel(initialSeatParam) : '';
    const nextLib = (initialLibraryIdParam || '').trim();
    if (nextSeat && nextLib) {
      setScannedSeat(nextSeat);
      setScannedLibId(nextLib);
      setStep('pin');
    }
  }, [initialSeatParam, initialLibraryIdParam]);

  // Keep clock fresh
  useEffect(() => {
    const timer = window.setInterval(() => setNowClock(new Date()), 15000);
    return () => window.clearInterval(timer);
  }, []);

  // Fetch library metadata whenever scannedLibId changes
  useEffect(() => {
    let cancelled = false;
    if (!scannedLibId) {
      setLibrary(null);
      setLoadingLibrary(false);
      return;
    }

    setLoadingLibrary(true);
    void dataService
      .getLibraryById(scannedLibId)
      .then((lib) => {
        if (!cancelled) setLibrary(lib);
      })
      .catch(() => {
        if (!cancelled) setLibrary(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingLibrary(false);
      });

    return () => {
      cancelled = true;
    };
  }, [scannedLibId]);

  const stopCameraStream = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          if (track.kind === 'video' && typeof track.applyConstraints === 'function') {
            void track.applyConstraints({
              advanced: [{ torch: false } as MediaTrackConstraintSet],
            }).catch(() => {});
          }
          track.stop();
        } catch {
          // ignore
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      try {
        videoRef.current.srcObject = null;
      } catch {
        // ignore
      }
    }
    setTorchEnabled(false);
    setTorchSupported(false);
  }, []);

  const handleToggleTorch = useCallback(async () => {
    const track = streamRef.current?.getVideoTracks?.()[0];
    if (!track || !torchSupported || typeof track.applyConstraints !== 'function') return;
    const nextTorch = !torchEnabled;
    try {
      await track.applyConstraints({
        advanced: [{ torch: nextTorch } as MediaTrackConstraintSet],
      });
      setTorchEnabled(nextTorch);
      playSound('pop');
    } catch {
      setTorchEnabled(false);
      setTorchSupported(false);
    }
  }, [torchEnabled, torchSupported]);

  const handleDecodedQrPayload = useCallback(
    (rawText: string): boolean => {
      const parsed = parseSeatQrPayload(rawText);
      if (!parsed.valid || !parsed.libraryId || !parsed.seatLabel) {
        const now = Date.now();
        if (
          lastRejectedQrRef.current.text !== rawText ||
          now - lastRejectedQrRef.current.at > 2500
        ) {
          lastRejectedQrRef.current = { text: rawText, at: now };
          playSound('pop');
          setScanAlert(parsed.error || INVALID_DESK_QR_MESSAGE);
        }
        return false;
      }

      playSound('pop');
      stopCameraStream();
      setScanAlert(null);
      setErrorState(null);
      setPinDigits(['', '', '', '']);
      setVerifiedContext(null);
      setScannedLibId(parsed.libraryId);
      setScannedSeat(parsed.seatLabel);
      setStep('pin');

      window.setTimeout(() => pinInputRefs.current[0]?.focus(), 80);
      return true;
    },
    [stopCameraStream]
  );

  // Manage Live Camera QR Scanner loop when step === 'camera'
  useEffect(() => {
    if (step !== 'camera' || confirmationModal) {
      stopCameraStream();
      return;
    }

    let cancelled = false;
    setCameraStatus('starting');
    setCameraError(null);

    const startScanner = async () => {
      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        setCameraStatus('error');
        setCameraError(
          'Camera access is unavailable in this browser. Upload a QR photo or scan the desk QR directly with your phone camera.'
        );
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        const video = videoRef.current;
        if (!video) return;

        video.srcObject = stream;
        video.setAttribute('playsinline', 'true');
        await video.play();
        if (cancelled) return;

        // Detect hardware Flashlight / Torch support on active video track
        const videoTrack = stream.getVideoTracks?.()[0];
        let canTorch = false;
        if (videoTrack && typeof videoTrack.getCapabilities === 'function') {
          try {
            const caps = videoTrack.getCapabilities() as Record<string, unknown>;
            canTorch = Boolean(caps?.torch);
          } catch {
            canTorch = false;
          }
        }
        setTorchSupported(canTorch);
        setTorchEnabled(false);

        setCameraStatus('active');

        const BarcodeDetectorCtor = (window as any).BarcodeDetector;
        const detector =
          typeof BarcodeDetectorCtor === 'function'
            ? new BarcodeDetectorCtor({ formats: ['qr_code'] })
            : null;

        let lastFrameCheck = 0;

        const scanLoop = async (timestamp: number) => {
          if (cancelled) return;
          const v = videoRef.current;
          if (!v || v.readyState < 2 || v.videoWidth === 0 || v.videoHeight === 0) {
            rafRef.current = window.requestAnimationFrame((ts) => {
              void scanLoop(ts);
            });
            return;
          }

          if (timestamp - lastFrameCheck >= 160) {
            lastFrameCheck = timestamp;

            if (detector) {
              try {
                const detected = await detector.detect(v);
                if (Array.isArray(detected) && detected.length > 0 && detected[0]?.rawValue) {
                  if (handleDecodedQrPayload(String(detected[0].rawValue))) {
                    return;
                  }
                }
              } catch {
                // fall back cleanly to jsQR canvas frame scan
              }
            }

            const canvas = scanCanvasRef.current || document.createElement('canvas');
            scanCanvasRef.current = canvas;
            const targetW = Math.min(640, v.videoWidth);
            const scale = targetW / v.videoWidth;
            const targetH = Math.max(1, Math.round(v.videoHeight * scale));
            canvas.width = targetW;
            canvas.height = targetH;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (ctx) {
              ctx.drawImage(v, 0, 0, targetW, targetH);
              const imageData = ctx.getImageData(0, 0, targetW, targetH);
              const qrCode = jsQR(imageData.data, imageData.width, imageData.height, {
                inversionAttempts: 'attemptBoth',
              });
              if (qrCode?.data) {
                if (handleDecodedQrPayload(qrCode.data)) {
                  return;
                }
              }
            }
          }

          if (!cancelled) {
            rafRef.current = window.requestAnimationFrame((ts) => {
              void scanLoop(ts);
            });
          }
        };

        rafRef.current = window.requestAnimationFrame((ts) => {
          void scanLoop(ts);
        });
      } catch (err: any) {
        if (cancelled) return;
        setCameraStatus('error');
        const msg = String(err?.message || '').toLowerCase();
        if (msg.includes('permission') || msg.includes('denied') || err?.name === 'NotAllowedError') {
          setCameraError(
            'Camera permission was denied. Please allow camera access or upload a photo of your desk QR sticker.'
          );
        } else {
          setCameraError(
            'Could not start camera scanner on this device. You can upload a photo of your desk QR sticker below.'
          );
        }
      }
    };

    void startScanner();

    return () => {
      cancelled = true;
      stopCameraStream();
    };
  }, [step, facingMode, cameraRetryTick, confirmationModal, handleDecodedQrPayload, stopCameraStream]);

  const handleUploadQrImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setScanAlert(null);

    try {
      const imgUrl = URL.createObjectURL(file);
      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('Could not read image'));
        img.src = imgUrl;
      });
      const canvas = document.createElement('canvas');
      const maxDim = 1024;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable');
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(imgUrl);

      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const decoded = jsQR(imageData.data, imageData.width, imageData.height, {
        inversionAttempts: 'attemptBoth',
      });
      if (!decoded?.data) {
        playSound('pop');
        setScanAlert('No valid QR code was detected in that photo. Please try a clearer image.');
        return;
      }
      handleDecodedQrPayload(decoded.data);
    } catch {
      playSound('pop');
      setScanAlert('Could not scan the uploaded QR image. Please try again.');
    }
  };

  // PIN digit handlers
  const handlePinDigitChange = (index: number, rawValue: string) => {
    const digitsOnly = rawValue.replace(/[^0-9]/g, '');
    setErrorState(null);

    if (!digitsOnly) {
      setPinDigits((prev) => {
        const next = [...prev];
        next[index] = '';
        return next;
      });
      return;
    }

    if (digitsOnly.length > 1) {
      const incoming = digitsOnly.slice(0, 4).split('');
      setPinDigits((prev) => {
        const next = [...prev];
        if (incoming.length === 4 && index === 0) return incoming;
        for (let offset = 0; offset < incoming.length && index + offset < 4; offset++) {
          next[index + offset] = incoming[offset];
        }
        return next;
      });
      const focusIdx = Math.min(3, index + incoming.length - 1);
      pinInputRefs.current[focusIdx]?.focus();
      return;
    }

    const singleDigit = digitsOnly.slice(-1);
    setPinDigits((prev) => {
      const next = [...prev];
      next[index] = singleDigit;
      return next;
    });
    if (index < 3) {
      pinInputRefs.current[index + 1]?.focus();
    }
  };

  const handlePinKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      if (pinDigits[index]) {
        e.preventDefault();
        setPinDigits((prev) => {
          const next = [...prev];
          next[index] = '';
          return next;
        });
        setErrorState(null);
      } else if (index > 0) {
        e.preventDefault();
        setPinDigits((prev) => {
          const next = [...prev];
          next[index - 1] = '';
          return next;
        });
        pinInputRefs.current[index - 1]?.focus();
        setErrorState(null);
      }
    } else if (e.key === 'ArrowLeft' && index > 0) {
      e.preventDefault();
      pinInputRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < 3) {
      e.preventDefault();
      pinInputRefs.current[index + 1]?.focus();
    }
  };

  const handlePinPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text').replace(/[^0-9]/g, '').slice(0, 4);
    if (!pasted) return;
    e.preventDefault();
    const chars = pasted.split('');
    const next = ['', '', '', ''];
    for (let i = 0; i < chars.length; i++) {
      next[i] = chars[i];
    }
    setPinDigits(next);
    setErrorState(null);
    pinInputRefs.current[Math.min(3, chars.length - 1)]?.focus();
  };

  // Step 2: Verify 4-digit PIN against Supabase & prepare Check-In / Check-Out action screen
  const handleVerifyPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (verifyingPin) return;

    const cleanCode = pinDigits.join('').trim();
    if (!isValidStudentPin(cleanCode)) {
      playSound('pop');
      setErrorState({
        title: '4-Digit Student PIN Required',
        detail: 'Please enter a valid 4-digit numeric Student PIN (1000–9999).',
      });
      return;
    }

    if (!scannedSeat || !scannedLibId) {
      setErrorState({
        title: 'Desk QR Required',
        detail: 'Please scan an official Ekā study desk QR sticker first.',
      });
      setStep('camera');
      return;
    }

    setVerifyingPin(true);
    setErrorState(null);

    try {
      const loginRecord = await dataService.verifyStudentPin(cleanCode);
      if (!loginRecord || !loginRecord.reference_id) {
        playSound('pop');
        setErrorState({
          title: 'Invalid or Inactive Student PIN',
          detail:
            'No active student matched that 4-digit PIN. Please double-check your PIN or ask the library desk.',
        });
        return;
      }

      const student = await dataService.getStudentById(loginRecord.reference_id);
      if (!student) {
        playSound('pop');
        setErrorState({
          title: 'Student Profile Not Found',
          detail: 'Your student profile could not be located. Please contact your library owner.',
        });
        return;
      }

      const parentLibrary =
        library && library.id === student.library_id
          ? library
          : await dataService.getLibraryById(student.library_id);

      if (!parentLibrary) {
        playSound('pop');
        setErrorState({
          title: 'Library Not Found',
          detail: 'The library linked to this desk QR could not be verified.',
        });
        return;
      }

      if ((parentLibrary.subscription_status || '').trim().toLowerCase() !== 'active') {
        playSound('pop');
        setErrorState({
          title: 'Library Subscription Paused',
          detail: `${parentLibrary.name} is currently paused. Please contact the library administrator.`,
        });
        return;
      }

      if (student.library_id !== scannedLibId) {
        playSound('pop');
        setErrorState({
          title: 'Wrong Library Branch QR',
          detail: `Your pass is registered at ${parentLibrary.name}, not this library branch.`,
        });
        return;
      }

      const assignedSeat = normalizeSeatLabel(student.seat_number);
      if (assignedSeat !== scannedSeat) {
        playSound('pop');
        setErrorState({
          title: `Seat Mismatch (Scanned ${scannedSeat})`,
          detail: `Your Student PIN is assigned to Seat #${assignedSeat}. Please scan the QR sticker on Seat #${assignedSeat}.`,
        });
        return;
      }

      const studentLogs = await dataService.getAttendanceByStudent(student.id);
      const activeSession = studentLogs.find((r) => r.status === 'checked_in') || null;
      const isCheckingOut = Boolean(activeSession);
      const now = new Date();
      const todayDateKey = getLocalDateKey(now);
      const normalizeShiftKey = (s: string) => s.trim().toLowerCase();

      if (!isCheckingOut) {
        const alreadyRecordedToday = studentLogs.some(
          (r) =>
            r.date === todayDateKey &&
            r.status !== 'absent' &&
            normalizeShiftKey(r.shift) === normalizeShiftKey(student.shift)
        );
        if (alreadyRecordedToday) {
          playSound('pop');
          setErrorState({
            title: 'Attendance Already Completed',
            detail: DUPLICATE_ATTENDANCE_MESSAGE,
          });
          return;
        }

        if (student.is_active === false || isStudentExited(student)) {
          playSound('pop');
          setErrorState({
            title: 'Membership Marked Exited',
            detail:
              'Your seat pass has been marked exited. Please contact your library owner to re-enroll.',
          });
          return;
        }

        const daysLeft = calculateDaysRemaining(student.subscription_end);
        if (daysLeft < 0) {
          playSound('pop');
          setErrorState({
            title: 'Subscription Expired',
            detail: `Your seat validity ended on ${formatFriendlyDate(
              student.subscription_end
            )}. Please renew at the library desk before checking in.`,
          });
          return;
        }
      }

      const libraryShifts = await dataService
        .getShiftsByLibrary(student.library_id)
        .catch(() => [] as Shift[]);

      const timingResult = validateStudentShiftTiming(
        student.shift,
        now,
        isCheckingOut,
        libraryShifts,
        activeSession?.date
      );
      if (!timingResult.valid) {
        playSound('pop');
        setErrorState({
          title:
            timingResult.errorTitle ||
            (isCheckingOut ? 'Shift Expired' : 'Outside Assigned Shift Timing'),
          detail: timingResult.reason,
        });
        return;
      }

      playSound('success');
      setVerifiedContext({
        student,
        library: parentLibrary,
        shifts: libraryShifts,
        assignedSeat,
        activeSession,
        shiftWindow: timingResult.shiftWindow,
        daysRemaining: calculateDaysRemaining(student.subscription_end),
      });
      setStep('action');
    } catch (err: any) {
      playSound('pop');
      setErrorState({
        title: 'Verification Failed',
        detail: err?.message || 'Unable to verify your PIN right now. Please try again.',
      });
    } finally {
      setVerifyingPin(false);
    }
  };

  // Step 3: Record Check-In or Check-Out & show instant confirmation
  const handleRecordAttendance = async () => {
    if (!verifiedContext || submittingAttendance) return;

    setSubmittingAttendance(true);
    setErrorState(null);

    try {
      const { student, library: parentLib, shifts: libraryShifts, assignedSeat, activeSession } =
        verifiedContext;
      const now = new Date();
      const timingCheck = validateStudentShiftTiming(
        student.shift,
        now,
        Boolean(activeSession),
        libraryShifts,
        activeSession?.date
      );
      if (!timingCheck.valid) {
        playSound('pop');
        setErrorState({
          title:
            timingCheck.errorTitle ||
            (activeSession ? 'Shift Expired' : 'Outside Assigned Shift Timing'),
          detail: timingCheck.reason,
        });
        return;
      }

      const qrPayload = encodeSeatQrPayload(student.library_id, assignedSeat);

      if (activeSession) {
        const checkInMs = new Date(activeSession.check_in_time || now.toISOString()).getTime();
        const durationMinutes = Math.max(1, Math.round((now.getTime() - checkInMs) / 60000));
        const updatedRecord: AttendanceRecord = {
          ...activeSession,
          check_out_time: now.toISOString(),
          duration_minutes: durationMinutes,
          status: 'checked_out',
        };
        await dataService.saveAttendanceRecord(updatedRecord, {
          isAdminOverride: false,
          shifts: libraryShifts,
          activeSessionDate: activeSession.date,
        });
        playSound('success');
        fireDuolingoConfetti();
        setConfirmationModal({
          mode: 'check_out',
          student,
          library: parentLib,
          record: updatedRecord,
        });
      } else {
        const dateKey = getLocalDateKey(now);
        const newRecord: AttendanceRecord = {
          id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          library_id: student.library_id,
          student_id: student.id,
          student_name: student.name,
          seat_number: assignedSeat,
          shift: student.shift,
          date: dateKey,
          check_in_time: now.toISOString(),
          check_out_time: null,
          duration_minutes: null,
          status: 'checked_in',
          qr_payload: qrPayload,
          created_at: now.toISOString(),
        };
        dataService.ensureLibraryActivationDate(student.library_id, dateKey);
        await dataService.saveAttendanceRecord(newRecord, {
          isAdminOverride: false,
          shifts: libraryShifts,
          activeSessionDate: dateKey,
        });
        playSound('success');
        fireDuolingoConfetti();
        setConfirmationModal({
          mode: 'check_in',
          student,
          library: parentLib,
          record: newRecord,
        });
      }
    } catch (err: any) {
      playSound('pop');
      const errMsg = err?.message || 'Could not record attendance. Please try again.';
      const isDuplicate =
        errMsg === DUPLICATE_ATTENDANCE_MESSAGE ||
        errMsg.toLowerCase().includes('already been recorded');
      const isShiftExpired =
        errMsg.startsWith('Shift Expired') || errMsg.toLowerCase().includes('shift ended');
      setErrorState({
        title: isShiftExpired
          ? 'Shift Expired'
          : isDuplicate
          ? 'Duplicate Scan Blocked'
          : 'Attendance Save Failed',
        detail: errMsg,
      });
    } finally {
      setSubmittingAttendance(false);
    }
  };

  const resetScannerForNextStudent = useCallback(() => {
    setConfirmationModal(null);
    setVerifiedContext(null);
    setPinDigits(['', '', '', '']);
    setErrorState(null);
    setScanAlert(null);
    // Reset to camera if user started on camera, or keep on PIN if opened directly via seat URL
    if (!hasInitialDesk) {
      setScannedSeat('');
      setScannedLibId('');
      setStep('camera');
      if (typeof window !== 'undefined') {
        window.history.replaceState({}, '', '/scanner');
      }
    } else {
      setStep('pin');
      window.setTimeout(() => pinInputRefs.current[0]?.focus(), 80);
    }
  }, [hasInitialDesk]);

  // Brief auto-reset after showing confirmation (2.5s)
  useEffect(() => {
    if (!confirmationModal) return;
    const timer = window.setTimeout(() => {
      resetScannerForNextStudent();
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [confirmationModal, resetScannerForNextStudent]);

  const handleOpenCameraScanner = () => {
    playSound('pop');
    setErrorState(null);
    setScanAlert(null);
    setVerifiedContext(null);
    setPinDigits(['', '', '', '']);
    setStep('camera');
  };

  return (
    <div className="min-h-dvh bg-[#f7f9fa] flex flex-col">
      {/* Top Official Web Scanner Header */}
      <header className="bg-white border-b-2 border-[#e5e5e5] px-4 py-3 shrink-0">
        <div className="max-w-md mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
              <EkaSigmaIcon className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h1 className="font-display text-sm sm:text-base font-black text-[#3c3c3c] truncate">
                  Ekā Official QR Scanner
                </h1>
              </div>
              <p className="text-[11px] font-bold text-slate-500 truncate">
                {step === 'camera'
                  ? 'Scan Desk QR Sticker'
                  : library?.name || 'PIN Verification & Attendance'}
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

      {/* Main Content (padded bottom >= 80px so bottom Direct Sponsorship banner never covers camera or PIN inputs) */}
      <main className="flex-1 flex flex-col items-center justify-start px-3.5 pt-4 pb-24 sm:py-8 sm:pb-28">
        <div className="w-full max-w-md space-y-4">
          {migratedFromLegacyScan && (
            <div className="px-3.5 py-2.5 rounded-2xl bg-sky-50 border border-sky-200 text-sky-900 text-[11px] font-bold flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#1899d6] shrink-0" />
              <span>
                You are using the official Ekā Web Scanner portal for verified check-in &amp; check-out.
              </span>
            </div>
          )}

          {/* STEP 1: BUILT-IN CAMERA QR SCANNER */}
          {step === 'camera' && (
            <div className="bg-white p-4 sm:p-6 duo-card space-y-3.5 sm:space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-sky-50 border border-sky-200 text-[#1899d6] text-[10px] font-black uppercase tracking-wide">
                    <ScanLine className="w-3 h-3" />
                    <span>Step 1 · Scan Desk QR</span>
                  </span>
                  <h2 className="font-display text-lg sm:text-xl font-black text-[#3c3c3c] mt-1">
                    Point Camera at Desk Sticker
                  </h2>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {torchSupported && cameraStatus === 'active' && (
                    <button
                      type="button"
                      onClick={() => void handleToggleTorch()}
                      aria-pressed={torchEnabled}
                      title={torchEnabled ? 'Turn flashlight off' : 'Turn flashlight on'}
                      aria-label={torchEnabled ? 'Turn flashlight off' : 'Turn flashlight on'}
                      className={`p-2.5 rounded-xl cursor-pointer shrink-0 transition-all ${
                        torchEnabled
                          ? 'bg-amber-400 hover:bg-amber-300 text-slate-950 border-2 border-amber-500 border-b-4 shadow-xs'
                          : 'duo-btn-white text-slate-700'
                      }`}
                    >
                      <Flashlight className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'))
                    }
                    className="p-2.5 rounded-xl duo-btn-white text-slate-700 cursor-pointer shrink-0"
                    title="Switch camera"
                    aria-label="Switch camera"
                  >
                    <SwitchCamera className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Camera Viewfinder */}
              <div className="relative aspect-square w-full max-w-[280px] sm:max-w-[320px] mx-auto rounded-3xl overflow-hidden bg-slate-900 border-3 border-slate-900 shadow-inner flex items-center justify-center">
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  autoPlay
                  className={`w-full h-full object-cover ${
                    cameraStatus === 'active' ? 'opacity-100' : 'opacity-0'
                  }`}
                />

                {cameraStatus === 'starting' && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-white p-4 text-center">
                    <Loader2 className="w-8 h-8 animate-spin text-[#1cb0f6]" />
                    <p className="text-xs font-bold text-slate-200">
                      Starting camera QR scanner...
                    </p>
                  </div>
                )}

                {cameraStatus === 'error' && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-white p-5 text-center bg-slate-900">
                    <div className="w-12 h-12 rounded-2xl bg-red-500/20 text-red-400 flex items-center justify-center">
                      <Camera className="w-6 h-6" />
                    </div>
                    <p className="text-xs font-bold text-slate-200 leading-relaxed">
                      {cameraError}
                    </p>
                    <button
                      type="button"
                      onClick={() => setCameraRetryTick((t) => t + 1)}
                      className="px-3.5 py-2 rounded-xl bg-white text-slate-900 text-xs font-black flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Retry Camera</span>
                    </button>
                  </div>
                )}

                {/* Scanning Reticle Corners */}
                {cameraStatus === 'active' && (
                  <div className="pointer-events-none absolute inset-6 border-2 border-white/25 rounded-2xl">
                    <div className="absolute -top-0.5 -left-0.5 w-7 h-7 border-t-4 border-l-4 border-[#58cc02] rounded-tl-xl" />
                    <div className="absolute -top-0.5 -right-0.5 w-7 h-7 border-t-4 border-r-4 border-[#58cc02] rounded-tr-xl" />
                    <div className="absolute -bottom-0.5 -left-0.5 w-7 h-7 border-b-4 border-l-4 border-[#58cc02] rounded-bl-xl" />
                    <div className="absolute -bottom-0.5 -right-0.5 w-7 h-7 border-b-4 border-r-4 border-[#58cc02] rounded-br-xl" />
                  </div>
                )}
              </div>

              {scanAlert && (
                <div className="p-3 rounded-2xl bg-red-50 border-2 border-red-200 text-xs font-bold text-[#b91c1c] flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{scanAlert}</span>
                </div>
              )}

              {/* Upload QR Photo fallback */}
              <div className="pt-1 space-y-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={(e) => void handleUploadQrImage(e)}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full py-3 px-4 rounded-2xl duo-btn-white text-xs font-black text-slate-700 flex items-center justify-center gap-2 cursor-pointer"
                >
                  <ImagePlus className="w-4 h-4 text-[#1899d6]" />
                  <span>Scan from Desk QR Photo / Gallery</span>
                </button>
                <p className="text-[11px] font-semibold text-center text-slate-400">
                  Only official Ekā library desk QR codes are accepted.
                </p>
              </div>
            </div>
          )}

          {/* STEP 2 & 3 SHARED SCANNED DESK CONTEXT CARD */}
          {step !== 'camera' && (
            <div className="bg-white p-4 duo-card flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-12 h-12 rounded-2xl bg-[#1cb0f6] text-white flex flex-col items-center justify-center border-b-4 border-[#1899d6] shrink-0 shadow-xs">
                  <span className="text-[9px] font-black uppercase tracking-wider opacity-90 leading-none">
                    Seat
                  </span>
                  <span className="font-display text-base font-black leading-tight tabular-nums mt-0.5">
                    {scannedSeat || '—'}
                  </span>
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-[#1899d6]">
                    <QrCode className="w-3 h-3 shrink-0" />
                    <span>Desk QR Verified</span>
                  </div>
                  <h2 className="font-display text-base font-black text-[#3c3c3c] truncate leading-tight mt-0.5">
                    {loadingLibrary
                      ? 'Loading Library...'
                      : library?.name || 'Study Hall Desk'}
                  </h2>
                  {library?.location && (
                    <p className="text-[11px] font-semibold text-slate-500 truncate flex items-center gap-1 mt-0.5">
                      <Building2 className="w-3 h-3 shrink-0 text-slate-400" />
                      <span className="truncate">{library.location}</span>
                    </p>
                  )}
                </div>
              </div>

              <div className="shrink-0 text-right">
                <span className="text-[10px] font-black uppercase text-slate-400 block">Time</span>
                <span className="font-mono text-xs font-black text-[#3c3c3c] tabular-nums">
                  {formatTimeDisplay(nowClock.toISOString())}
                </span>
              </div>
            </div>
          )}

          {/* LIBRARY NOT FOUND GUARD */}
          {step !== 'camera' && !loadingLibrary && !library && (
            <div className="bg-white p-6 duo-card text-center space-y-4">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-amber-50 text-amber-600 border-2 border-amber-200 flex items-center justify-center">
                <AlertCircle className="w-7 h-7" />
              </div>
              <div className="space-y-1">
                <h2 className="font-display text-lg font-black text-[#3c3c3c]">
                  Library Branch Not Found
                </h2>
                <p className="text-xs font-semibold text-slate-500 leading-relaxed">
                  This desk QR does not match an active library. Please scan another official Ekā desk QR sticker.
                </p>
              </div>
              <button
                type="button"
                onClick={handleOpenCameraScanner}
                className="w-full py-3 px-5 rounded-2xl text-xs font-black duo-btn-blue uppercase tracking-wide cursor-pointer flex items-center justify-center gap-2"
              >
                <Camera className="w-4 h-4" />
                <span>Scan Desk QR Again</span>
              </button>
            </div>
          )}

          {/* STEP 2: 4-DIGIT PIN VERIFICATION SCREEN */}
          {step === 'pin' && (loadingLibrary || library) && (
            <div className="bg-white p-5 sm:p-7 duo-card space-y-5">
              <div className="text-center space-y-1.5">
                <div className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-black uppercase tracking-wide">
                  <KeyRound className="w-3 h-3" />
                  <span>Step 2 · Student Verification</span>
                </div>
                <h2 className="font-display text-xl sm:text-2xl font-black text-[#3c3c3c]">
                  Seat #{scannedSeat} Passcode
                </h2>
                <p className="text-xs font-semibold text-slate-500 max-w-xs mx-auto leading-relaxed">
                  Enter your 4-digit Student PIN to verify your identity and unlock Check-In / Check-Out.
                </p>
              </div>

              <form onSubmit={(e) => void handleVerifyPin(e)} className="space-y-5">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <label
                      htmlFor="scannerPin0"
                      className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-[#777777]"
                    >
                      <KeyRound className="w-3.5 h-3.5 text-[#58cc02]" />
                      <span>4-Digit Student PIN</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowPin((prev) => !prev)}
                      className="inline-flex items-center gap-1 text-[11px] font-black text-[#1899d6] hover:underline cursor-pointer"
                    >
                      {showPin ? (
                        <>
                          <EyeOff className="w-3.5 h-3.5" />
                          <span>Hide</span>
                        </>
                      ) : (
                        <>
                          <Eye className="w-3.5 h-3.5" />
                          <span>Show</span>
                        </>
                      )}
                    </button>
                  </div>

                  <div className="flex items-center justify-center gap-3 sm:gap-3.5">
                    {[0, 1, 2, 3].map((idx) => {
                      const hasVal = Boolean(pinDigits[idx]);
                      return (
                        <input
                          key={idx}
                          id={`scannerPin${idx}`}
                          ref={(el) => {
                            pinInputRefs.current[idx] = el;
                          }}
                          type={showPin ? 'text' : 'password'}
                          inputMode="numeric"
                          pattern="[0-9]*"
                          maxLength={4}
                          autoComplete="one-time-code"
                          autoFocus={idx === 0}
                          aria-label={`Student PIN digit ${idx + 1}`}
                          value={pinDigits[idx]}
                          onChange={(e) => handlePinDigitChange(idx, e.target.value)}
                          onKeyDown={(e) => handlePinKeyDown(idx, e)}
                          onPaste={handlePinPaste}
                          onFocus={(e) => e.currentTarget.select()}
                          className={`w-14 h-16 sm:w-16 sm:h-[68px] rounded-2xl border-2 text-center font-display text-2xl sm:text-3xl font-black transition-all focus:outline-hidden ${
                            hasVal
                              ? 'border-[#58cc02] bg-emerald-50/40 text-[#3c3c3c] shadow-xs'
                              : 'border-[#e5e5e5] bg-slate-50/50 text-[#3c3c3c]'
                          } focus:border-[#1cb0f6] focus:bg-white focus:ring-4 focus:ring-[#1cb0f6]/15`}
                        />
                      );
                    })}
                  </div>

                  <div className="flex items-center justify-between mt-2.5 px-1">
                    <span className="text-[11px] font-semibold text-slate-400">
                      {pinCode.length}/4 digits entered
                    </span>
                    {pinCode.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setPinDigits(['', '', '', '']);
                          setErrorState(null);
                          pinInputRefs.current[0]?.focus();
                        }}
                        className="text-[11px] font-black text-slate-500 hover:text-slate-700 cursor-pointer"
                      >
                        Clear PIN
                      </button>
                    )}
                  </div>
                </div>

                {errorState && (
                  <div className="p-3.5 rounded-2xl bg-[#ff4b4b]/10 border-2 border-[#ff4b4b]/40 text-xs text-[#b91c1c] flex items-start gap-2.5">
                    <XCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#d33131]" />
                    <div className="min-w-0">
                      <div className="font-black text-[#b91c1c] leading-tight">
                        {errorState.title}
                      </div>
                      <p className="font-semibold text-[#991b1b] mt-0.5 leading-snug">
                        {errorState.detail}
                      </p>
                    </div>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={verifyingPin || pinCode.length !== 4 || loadingLibrary}
                  className="w-full py-3.5 px-6 rounded-2xl text-sm sm:text-base font-black bg-[#58cc02] hover:bg-[#4eb802] border-b-[4px] border-[#46a302] active:border-b-0 active:translate-y-[3px] text-white flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed uppercase tracking-wide transition-all"
                >
                  {verifyingPin ? (
                    <>
                      <Loader2 className="w-5 h-5 animate-spin" />
                      <span>Verifying PIN...</span>
                    </>
                  ) : (
                    <>
                      <span>Verify PIN</span>
                      <ArrowRight className="w-5 h-5 stroke-[3]" />
                    </>
                  )}
                </button>
              </form>

              <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px]">
                <button
                  type="button"
                  onClick={handleOpenCameraScanner}
                  className="inline-flex items-center gap-1 font-black text-[#1899d6] hover:underline cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>Scan Another Desk QR</span>
                </button>
                <span className="inline-flex items-center gap-1 font-semibold text-slate-400">
                  <ShieldCheck className="w-3.5 h-3.5 text-[#58cc02]" />
                  <span>Supabase Verified</span>
                </span>
              </div>
            </div>
          )}

          {/* STEP 3: VERIFIED CHECK-IN OR CHECK-OUT ACTION SCREEN */}
          {step === 'action' && verifiedContext && (
            <div className="bg-white p-5 sm:p-6 duo-card space-y-5 animate-in fade-in zoom-in-95 duration-150">
              <div className="text-center space-y-1.5">
                <div
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-black uppercase tracking-wide ${
                    verifiedContext.activeSession
                      ? 'bg-sky-100 text-[#1899d6] border border-sky-200'
                      : 'bg-emerald-100 text-[#46a302] border border-emerald-200'
                  }`}
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>
                    {verifiedContext.activeSession
                      ? 'Currently Checked In'
                      : 'PIN Verified · Ready to Check In'}
                  </span>
                </div>
                <h2 className="font-display text-2xl font-black text-[#3c3c3c]">
                  Hi, {verifiedContext.student.name.split(' ')[0]}!
                </h2>
                <p className="text-xs font-semibold text-slate-500">
                  {verifiedContext.activeSession
                    ? `Checked in since ${formatTimeDisplay(
                        verifiedContext.activeSession.check_in_time
                      )}. Tap Check-Out when leaving.`
                    : `Tap Check-In below to start your study session at Seat #${verifiedContext.assignedSeat}.`}
                </p>
              </div>

              <div className="p-4 rounded-2xl bg-slate-50 border-2 border-slate-200/80 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-500">Student Name</span>
                  <span className="font-black text-[#3c3c3c] truncate">
                    {verifiedContext.student.name}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-500">Seat &amp; Shift</span>
                  <span className="font-black text-[#1899d6] truncate">
                    Seat #{verifiedContext.assignedSeat} · {verifiedContext.student.shift}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-500">Valid Till</span>
                  <span className="font-bold text-slate-700">
                    {formatFriendlyDate(verifiedContext.student.subscription_end)}
                  </span>
                </div>
              </div>

              {errorState && (
                <div className="p-3.5 rounded-2xl bg-[#ff4b4b]/10 border-2 border-[#ff4b4b]/40 text-xs text-[#b91c1c] flex items-start gap-2.5">
                  <XCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#d33131]" />
                  <div className="min-w-0">
                    <div className="font-black text-[#b91c1c] leading-tight">
                      {errorState.title}
                    </div>
                    <p className="font-semibold text-[#991b1b] mt-0.5 leading-snug">
                      {errorState.detail}
                    </p>
                  </div>
                </div>
              )}

              {verifiedContext.activeSession ? (
                <button
                  type="button"
                  disabled={submittingAttendance}
                  onClick={() => void handleRecordAttendance()}
                  className="w-full py-4 px-6 rounded-2xl text-base sm:text-lg font-black duo-btn-blue flex items-center justify-center gap-2.5 cursor-pointer disabled:opacity-60 uppercase tracking-wide"
                >
                  {submittingAttendance ? (
                    <>
                      <Loader2 className="w-5 h-5 animate-spin" />
                      <span>Recording Check-Out...</span>
                    </>
                  ) : (
                    <>
                      <LogOut className="w-5 h-5 stroke-[2.75]" />
                      <span>Check-Out</span>
                    </>
                  )}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={submittingAttendance}
                  onClick={() => void handleRecordAttendance()}
                  className="w-full py-4 px-6 rounded-2xl text-base sm:text-lg font-black bg-[#58cc02] hover:bg-[#4eb802] border-b-[4px] border-[#46a302] active:border-b-0 active:translate-y-[3px] text-white flex items-center justify-center gap-2.5 cursor-pointer disabled:opacity-60 uppercase tracking-wide transition-all"
                >
                  {submittingAttendance ? (
                    <>
                      <Loader2 className="w-5 h-5 animate-spin" />
                      <span>Recording Check-In...</span>
                    </>
                  ) : (
                    <>
                      <LogIn className="w-5 h-5 stroke-[2.75]" />
                      <span>Check-In</span>
                    </>
                  )}
                </button>
              )}

              <div className="pt-1 flex items-center justify-between gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setVerifiedContext(null);
                    setPinDigits(['', '', '', '']);
                    setErrorState(null);
                    setStep('pin');
                    window.setTimeout(() => pinInputRefs.current[0]?.focus(), 60);
                  }}
                  className="font-black text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  Re-enter PIN
                </button>
                <button
                  type="button"
                  onClick={handleOpenCameraScanner}
                  className="font-black text-[#1899d6] hover:underline cursor-pointer flex items-center gap-1"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>Scan Another Desk</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </main>

      {/* Sleek Bottom Direct Sponsorship Banner (<= 60px height) */}
      <DirectSponsorBanner variant="sticky-bottom" />

      {/* Clean Fast Attendance Confirmation Modal */}
      {confirmationModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="scanner-confirmation-title"
          className="fixed inset-0 z-[90] bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white border-3 border-slate-200 rounded-3xl max-w-sm w-full p-5 sm:p-6 shadow-2xl space-y-4 text-center">
            <div className="w-14 h-14 rounded-2xl mx-auto flex items-center justify-center bg-emerald-50 border-2 border-emerald-200 text-[#46a302]">
              <CheckCircle2 className="w-8 h-8" />
            </div>

            <div className="space-y-1">
              <div
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase ${
                  confirmationModal.mode === 'check_in'
                    ? 'bg-emerald-50 border border-emerald-200 text-emerald-700'
                    : 'bg-sky-50 border border-sky-200 text-sky-700'
                }`}
              >
                <span>
                  {confirmationModal.mode === 'check_in'
                    ? 'Check-In Confirmed'
                    : 'Check-Out Confirmed'}
                </span>
              </div>
              <h3
                id="scanner-confirmation-title"
                className="font-display text-lg font-black text-[#3c3c3c]"
              >
                {confirmationModal.mode === 'check_in'
                  ? 'Have a great study session!'
                  : 'Session recorded successfully!'}
              </h3>
              <p className="text-xs font-semibold text-slate-500">
                {confirmationModal.student.name} · Seat #
                {normalizeSeatLabel(confirmationModal.student.seat_number)}
              </p>
            </div>

            <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2 text-xs tabular-nums">
              <span className="font-bold text-slate-600 flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 text-slate-400" />
                <span>{formatNumericDate(confirmationModal.record.date)}</span>
              </span>
              {confirmationModal.mode === 'check_out' &&
              confirmationModal.record.duration_minutes ? (
                <span className="font-black text-[#e08500] flex items-center gap-1">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>
                    {formatDurationMinutes(confirmationModal.record.duration_minutes)}
                  </span>
                </span>
              ) : (
                <span className="font-black text-[#46a302] flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5" />
                  <span>{formatTimeDisplay(confirmationModal.record.check_in_time)}</span>
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={resetScannerForNextStudent}
              className="w-full py-3 px-4 rounded-2xl bg-[#58cc02] hover:bg-[#4eb802] border-b-[4px] border-[#46a302] active:border-b-0 active:translate-y-[3px] text-white font-display text-sm font-black uppercase tracking-wide cursor-pointer transition-all"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
