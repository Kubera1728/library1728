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
  Camera,
  CheckCircle2,
  Clock,
  Flashlight,
  FlashlightOff,
  ImageUp,
  KeyRound,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  SwitchCamera,
} from 'lucide-react';
import { AttendCheckResponse, PublicAttendLibraryInfo } from '../types/database';
import { getStoredSupabaseConfig } from '../lib/supabase';
import { playSound } from '../lib/utils';
import { EkaSigmaIcon, EkaWordmark } from './EkaLogoMark';

interface AttendPortalPageProps {
  libraryKey: string;
  entrySource?: 'qr' | 'link';
  onNavigateHome: () => void;
}

type AttendStep = 'scan' | 'pin';
type CameraStatus = 'idle' | 'starting' | 'active' | 'denied' | 'error';

function getSupabaseHeaders(): Record<string, string> {
  const cfg = getStoredSupabaseConfig();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (cfg?.url && cfg?.anonKey) {
    headers['x-supabase-url'] = cfg.url;
    headers['x-supabase-key'] = cfg.anonKey;
  }
  return headers;
}

function formatDurationLabel(minutes: number | null): string {
  if (!minutes || minutes <= 0) return '—';
  const hrs = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (hrs === 0) return `${mins}m`;
  if (mins === 0) return `${hrs}h`;
  return `${hrs}h ${mins}m`;
}

function formatCountdownMMSS(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export const AttendPortalPage: React.FC<AttendPortalPageProps> = ({
  libraryKey,
  entrySource = 'link',
  onNavigateHome,
}) => {
  const [library, setLibrary] = useState<PublicAttendLibraryInfo | null>(null);
  const [loadingLib, setLoadingLib] = useState(true);
  const [libError, setLibError] = useState('');
  const [isGymBlocked, setIsGymBlocked] = useState(false);

  // Printed Library QR (?lib=<CODE>&src=qr) bypasses camera scanner completely;
  // plain /attend?lib=<CODE> links (e.g., WhatsApp) always start at the camera scanner.
  const [qrDirectPending, setQrDirectPending] = useState(entrySource === 'qr');
  const qrDirectConsumedRef = useRef(false);
  const [step, setStep] = useState<AttendStep>('scan');
  const [scanToken, setScanToken] = useState('');
  const [scanExpiresAt, setScanExpiresAt] = useState(0);
  const [scanSecondsLeft, setScanSecondsLeft] = useState(0);

  // Camera scanner state
  const [cameraStatus, setCameraStatus] = useState<CameraStatus>('idle');
  const [cameraError, setCameraError] = useState('');
  const [scanError, setScanError] = useState('');
  const [verifyingQr, setVerifyingQr] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraRetryTick, setCameraRetryTick] = useState(0);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchEnabled, setTorchEnabled] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const scanCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const verifyingLockRef = useRef(false);
  const lastRejectedRef = useRef<{ payload: string; at: number }>({ payload: '', at: 0 });

  // PIN step state
  const [pin, setPin] = useState('');
  const [libraryPasscode, setLibraryPasscode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [errorCode, setErrorCode] = useState('');
  const [errorShiftWindow, setErrorShiftWindow] = useState('');
  const [cooldownLeft, setCooldownLeft] = useState(0);
  const [confirmation, setConfirmation] = useState<AttendCheckResponse | null>(null);
  const pinRef = useRef<HTMLInputElement | null>(null);

  const stopCameraStream = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    const stream = streamRef.current;
    if (stream) {
      stream.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setTorchSupported(false);
    setTorchEnabled(false);
  }, []);

  const returnToScanner = useCallback(
    (message?: string) => {
      qrDirectConsumedRef.current = true;
      setQrDirectPending(false);
      setScanToken('');
      setScanExpiresAt(0);
      setScanSecondsLeft(0);
      setConfirmation(null);
      setPin('');
      setErrorMsg('');
      setErrorCode('');
      setErrorShiftWindow('');
      setScanError(message || '');
      verifyingLockRef.current = false;
      setVerifyingQr(false);
      setStep('scan');
      setCameraRetryTick((n) => n + 1);
    },
    []
  );

  // Load library public metadata from /api/attend/library (Gyms immediately stop here with 403)
  useEffect(() => {
    const cleanKey = libraryKey.trim();
    if (!cleanKey) {
      setLoadingLib(false);
      setLibError(
        'Missing library code in this link. Please open the official attendance link from your library.'
      );
      return;
    }
    let cancelled = false;
    setLoadingLib(true);
    setLibError('');
    setIsGymBlocked(false);

    fetch(`/api/attend/library?lib=${encodeURIComponent(cleanKey)}`, {
      headers: getSupabaseHeaders(),
    })
      .then(async (res) => {
        const payload = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (payload?.code === 'ATTENDANCE_DISABLED_FOR_GYM') {
            if (!cancelled) setIsGymBlocked(true);
          }
          throw new Error(payload?.error || 'Library could not be found for this QR code.');
        }
        return payload;
      })
      .then((data) => {
        if (cancelled) return;
        const loaded = data?.library as PublicAttendLibraryInfo | undefined;
        if (loaded?.venueType === 'gym') {
          setIsGymBlocked(true);
          setLibError('Attendance QR check-in is disabled for gym venues.');
          return;
        }
        if (loaded) {
          setLibrary(loaded);
        }
      })
      .catch((err: any) => {
        if (!cancelled) {
          setLibError(err?.message || 'Unable to load library details.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingLib(false);
      });

    return () => {
      cancelled = true;
    };
  }, [libraryKey]);

  // Verify decoded QR payload with server & obtain short-lived scan token
  const verifyScannedPayload = useCallback(
    async (rawPayload: string) => {
      const cleaned = String(rawPayload || '').trim();
      if (!cleaned || !library || verifyingLockRef.current) return;

      // Avoid spamming verification API on the exact same mismatched sticker frame
      const now = Date.now();
      if (
        lastRejectedRef.current.payload === cleaned &&
        now - lastRejectedRef.current.at < 2500
      ) {
        return;
      }

      verifyingLockRef.current = true;
      setVerifyingQr(true);
      setScanError('');

      try {
        const res = await fetch('/api/attend/verify-scan', {
          method: 'POST',
          headers: getSupabaseHeaders(),
          body: JSON.stringify({
            lib: library.id || libraryKey.trim(),
            scannedPayload: cleaned,
          }),
        });
        const payload = await res.json().catch(() => ({}));
        if (!res.ok || !payload?.scanToken) {
          lastRejectedRef.current = { payload: cleaned, at: Date.now() };
          playSound('click');
          setScanError(
            payload?.error ||
              `This QR code does not match ${library.name}. Please scan the official Library QR.`
          );
          return;
        }

        stopCameraStream();
        const expiresAt =
          typeof payload.expiresAt === 'number'
            ? payload.expiresAt
            : Date.now() + (Number(payload.ttlSeconds) || 180) * 1000;
        setScanToken(String(payload.scanToken));
        setScanExpiresAt(expiresAt);
        setScanSecondsLeft(Math.max(1, Math.ceil((expiresAt - Date.now()) / 1000)));
        setPin('');
        setErrorMsg('');
        setErrorCode('');
        setErrorShiftWindow('');
        setStep('pin');
        playSound('success');
      } catch {
        lastRejectedRef.current = { payload: cleaned, at: Date.now() };
        playSound('click');
        setScanError('Network issue while verifying QR code. Please try again.');
      } finally {
        verifyingLockRef.current = false;
        setVerifyingQr(false);
      }
    },
    [library, libraryKey, stopCameraStream]
  );

  // Direct QR entry (?lib=<CODE>&src=qr): exchange QR param for short-lived scanToken
  // immediately without opening the camera scanner (single-scan UX).
  useEffect(() => {
    if (entrySource !== 'qr' || qrDirectConsumedRef.current) {
      setQrDirectPending(false);
      return;
    }
    if (loadingLib || libError || isGymBlocked || !library) {
      if (!loadingLib && (libError || isGymBlocked)) {
        qrDirectConsumedRef.current = true;
        setQrDirectPending(false);
      }
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    const currentUrl =
      typeof window !== 'undefined'
        ? window.location.href
        : `https://ekalibrary.xyz/attend?lib=${encodeURIComponent(libraryKey)}&src=qr`;

    fetch('/api/attend/verify-scan', {
      method: 'POST',
      headers: getSupabaseHeaders(),
      signal: controller.signal,
      body: JSON.stringify({
        lib: library.id || libraryKey.trim(),
        scannedPayload: currentUrl,
        source: 'qr_direct',
      }),
    })
      .then(async (res) => {
        const payload = await res.json().catch(() => ({}));
        if (!res.ok || !payload?.scanToken) {
          throw new Error(
            payload?.error || 'Could not verify this Library QR automatically. Please scan it below.'
          );
        }
        return payload;
      })
      .then((payload) => {
        if (cancelled) return;
        qrDirectConsumedRef.current = true;
        const expiresAt =
          typeof payload.expiresAt === 'number'
            ? payload.expiresAt
            : Date.now() + (Number(payload.ttlSeconds) || 180) * 1000;
        setScanToken(String(payload.scanToken));
        setScanExpiresAt(expiresAt);
        setScanSecondsLeft(Math.max(1, Math.ceil((expiresAt - Date.now()) / 1000)));
        setPin('');
        setErrorMsg('');
        setErrorCode('');
        setErrorShiftWindow('');
        setQrDirectPending(false);
        setStep('pin');
        playSound('success');

        // Clean src=qr from the address bar once unlocked so sharing/bookmarking the URL
        // won't accidentally bypass the scanner later.
        if (typeof window !== 'undefined') {
          const cleanCode = (library.qrCode || library.slug || libraryKey || library.id || '').trim();
          const cleanPath = cleanCode
            ? `/attend?lib=${encodeURIComponent(cleanCode)}`
            : '/attend';
          window.history.replaceState({}, '', cleanPath);
        }
      })
      .catch((err: any) => {
        if (cancelled || err?.name === 'AbortError') return;
        qrDirectConsumedRef.current = true;
        setQrDirectPending(false);
        setScanError(
          err?.message || 'Could not verify this Library QR automatically. Please scan it below.'
        );
        setStep('scan');
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [entrySource, loadingLib, libError, isGymBlocked, library, libraryKey]);

  // Live camera QR scanner loop — strictly active only when library loaded, NOT from direct QR, & step === 'scan'
  useEffect(() => {
    if (
      loadingLib ||
      libError ||
      isGymBlocked ||
      !library ||
      qrDirectPending ||
      step !== 'scan' ||
      confirmation
    ) {
      stopCameraStream();
      return;
    }

    let cancelled = false;
    setCameraStatus('starting');
    setCameraError('');

    const startCamera = async () => {
      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        setCameraStatus('error');
        setCameraError(
          'Live camera is unavailable in this browser. Open this link in Chrome/Safari or upload a photo of the Library QR below.'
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
        if (!video) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        video.srcObject = stream;
        video.setAttribute('playsinline', 'true');
        await video.play();
        if (cancelled) return;

        // Detect hardware torch support if available
        const track = stream.getVideoTracks?.()[0];
        let canTorch = false;
        if (track && typeof track.getCapabilities === 'function') {
          try {
            const caps = track.getCapabilities() as Record<string, unknown>;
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

        let lastScanTs = 0;

        const scanLoop = async (ts: number) => {
          if (cancelled) return;
          const v = videoRef.current;
          if (!v || v.readyState < 2 || v.videoWidth === 0 || v.videoHeight === 0) {
            rafRef.current = window.requestAnimationFrame((next) => {
              void scanLoop(next);
            });
            return;
          }

          if (!verifyingLockRef.current && ts - lastScanTs >= 180) {
            lastScanTs = ts;

            if (detector) {
              try {
                const hits = await detector.detect(v);
                if (Array.isArray(hits) && hits.length > 0 && hits[0]?.rawValue) {
                  await verifyScannedPayload(String(hits[0].rawValue));
                  if (cancelled) return;
                }
              } catch {
                // fallback to jsQR canvas decode
              }
            }

            if (!verifyingLockRef.current && !cancelled) {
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
                const img = ctx.getImageData(0, 0, targetW, targetH);
                const decoded = jsQR(img.data, img.width, img.height, {
                  inversionAttempts: 'attemptBoth',
                });
                if (decoded?.data) {
                  await verifyScannedPayload(decoded.data);
                  if (cancelled) return;
                }
              }
            }
          }

          if (!cancelled) {
            rafRef.current = window.requestAnimationFrame((next) => {
              void scanLoop(next);
            });
          }
        };

        rafRef.current = window.requestAnimationFrame((next) => {
          void scanLoop(next);
        });
      } catch (err: any) {
        if (cancelled) return;
        const name = String(err?.name || '');
        const msg = String(err?.message || '').toLowerCase();
        if (name === 'NotAllowedError' || msg.includes('permission') || msg.includes('denied')) {
          setCameraStatus('denied');
          setCameraError(
            'Camera permission was denied. Allow camera access in your browser settings and tap Retry, or upload a photo of the Library QR.'
          );
        } else {
          setCameraStatus('error');
          setCameraError(
            'Could not access the camera on this device. Tap Retry or upload a clear photo of the Library QR.'
          );
        }
      }
    };

    void startCamera();

    return () => {
      cancelled = true;
      stopCameraStream();
    };
  }, [
    loadingLib,
    libError,
    isGymBlocked,
    library,
    qrDirectPending,
    step,
    confirmation,
    facingMode,
    cameraRetryTick,
    stopCameraStream,
    verifyScannedPayload,
  ]);

  // Countdown for short-lived scan verification token (auto-locks back to scanner on expiry)
  useEffect(() => {
    if (step !== 'pin' || !scanExpiresAt || confirmation) return;
    const tick = () => {
      const remaining = Math.ceil((scanExpiresAt - Date.now()) / 1000);
      if (remaining <= 0) {
        returnToScanner('Scan verification expired. Please scan the Library QR code again.');
        return;
      }
      setScanSecondsLeft(remaining);
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [step, scanExpiresAt, confirmation, returnToScanner]);

  // Countdown for 60s duplicate-tap cooldown or rate-limit wait
  useEffect(() => {
    if (cooldownLeft <= 0) return;
    const timer = window.setInterval(() => {
      setCooldownLeft((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownLeft]);

  // Auto-focus PIN input strictly AFTER QR verification unlocks step === 'pin'
  useEffect(() => {
    if (step === 'pin' && scanToken && !confirmation) {
      const timer = window.setTimeout(() => pinRef.current?.focus(), 80);
      return () => window.clearTimeout(timer);
    }
  }, [step, scanToken, confirmation]);

  const handleToggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks?.()[0];
    if (!track || !torchSupported) return;
    const next = !torchEnabled;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchEnabled(next);
    } catch {
      setTorchSupported(false);
      setTorchEnabled(false);
    }
  };

  const handleQrPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !library) return;
    setScanError('');
    setVerifyingQr(true);

    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Could not read photo'));
        reader.readAsDataURL(file);
      });

      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error('Invalid image file'));
        image.src = dataUrl;
      });

      const canvas = document.createElement('canvas');
      const maxDim = 1280;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('Image decoding unavailable');
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const decoded = jsQR(imageData.data, imageData.width, imageData.height, {
        inversionAttempts: 'attemptBoth',
      });

      if (!decoded?.data) {
        setScanError('No readable QR code found in that photo. Please try a clearer image.');
        playSound('click');
        setVerifyingQr(false);
        return;
      }

      await verifyScannedPayload(decoded.data);
    } catch {
      setScanError('Could not scan QR from that photo. Please try again.');
      playSound('click');
      setVerifyingQr(false);
    }
  };

  /**
   * Automatic Check-In / Check-Out immediately after PIN verification:
   * - Requires active short-lived scanToken from scanning the Library QR
   * - Open session today (IST) -> Check-Out (never restricted by shift end time)
   * - Otherwise -> validate shift window (IST) & expiry -> Check-In
   */
  const handleVerifyAndMark = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || cooldownLeft > 0) return;

    if (!scanToken || (scanExpiresAt && Date.now() > scanExpiresAt)) {
      returnToScanner('Scan verification expired. Please scan the Library QR code again.');
      return;
    }

    setErrorMsg('');
    setErrorCode('');
    setErrorShiftWindow('');

    const cleanPin = pin.trim();
    if (!/^\d{4}$/.test(cleanPin)) {
      setErrorMsg('Enter your valid 4-digit passcode (PIN).');
      return;
    }
    if (library?.hasLibraryPasscode && !libraryPasscode.trim()) {
      setErrorMsg('Enter the Library Entry Passcode posted at the entrance.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/attend/check', {
        method: 'POST',
        cache: 'no-store',
        headers: getSupabaseHeaders(),
        body: JSON.stringify({
          lib: library?.id || libraryKey.trim(),
          pin: cleanPin,
          libraryPasscode: libraryPasscode.trim(),
          scanToken,
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (payload?.code === 'SCAN_REQUIRED' || payload?.code === 'SCAN_EXPIRED') {
          playSound('click');
          returnToScanner(
            payload?.error || 'Please scan the official Library QR code again.'
          );
          return;
        }
        if (payload?.retryAfterSeconds) {
          setCooldownLeft(Number(payload.retryAfterSeconds) || 0);
        }
        if (payload?.code) {
          setErrorCode(String(payload.code));
        }
        if (payload?.shiftWindow) {
          setErrorShiftWindow(String(payload.shiftWindow));
        }
        playSound('click');
        setErrorMsg(payload?.error || 'Could not verify your passcode. Please try again.');
        return;
      }

      const result = payload as AttendCheckResponse;
      setConfirmation(result);
      setCooldownLeft(result.cooldownSeconds || 60);
      playSound('success');
    } catch {
      playSound('click');
      setErrorMsg('Network issue. Please check your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const isPinUnlocked = step === 'pin' && Boolean(scanToken) && scanSecondsLeft > 0;

  return (
    <div className="min-h-[100dvh] w-full bg-slate-50 text-slate-900 flex flex-col">
      {/* Minimal clean header with Sigma (Σ) mark */}
      <header className="w-full px-4 pt-4 pb-3 flex items-center justify-between max-w-md mx-auto">
        <button
          type="button"
          onClick={() => {
            stopCameraStream();
            onNavigateHome();
          }}
          className="inline-flex items-center gap-2 text-sm font-bold text-slate-700 hover:text-slate-900 min-h-[44px] px-2 -ml-2 rounded-xl cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4 text-slate-500" />
          <span className="inline-flex items-center gap-1.5">
            <EkaSigmaIcon className="w-5 h-5" />
            <EkaWordmark className="text-lg" />
          </span>
        </button>
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-500">
          {isPinUnlocked ? (
            <>
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
              <span className="tabular-nums text-emerald-700 font-bold">
                QR Verified · {formatCountdownMMSS(scanSecondsLeft)}
              </span>
            </>
          ) : (
            <>
              <Camera className="w-4 h-4 text-slate-500" />
              <span>QR Scanner</span>
            </>
          )}
        </div>
      </header>

      <main className="flex-1 w-full max-w-md mx-auto px-4 pb-8 flex flex-col justify-center">
        {loadingLib || (qrDirectPending && !libError && !isGymBlocked) ? (
          <div className="bg-white rounded-3xl border border-slate-200/80 shadow-sm p-8 text-center flex flex-col items-center gap-3">
            <Loader2 className="w-7 h-7 animate-spin text-emerald-600" />
            <p className="text-sm font-semibold text-slate-600">
              {qrDirectPending ? 'Opening passcode check-in...' : 'Loading library scanner...'}
            </p>
          </div>
        ) : libError ? (
          <div className="bg-white rounded-3xl border border-slate-200/80 shadow-sm p-6 text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 mx-auto flex items-center justify-center">
              <AlertCircle className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <h1 className="font-display text-lg font-extrabold text-slate-900">
                {isGymBlocked ? 'Attendance Not Available' : 'Library QR Not Recognized'}
              </h1>
              <p className="text-sm text-slate-600 leading-relaxed">{libError}</p>
            </div>
            <button
              type="button"
              onClick={onNavigateHome}
              className="w-full min-h-[48px] rounded-2xl bg-slate-900 text-white text-sm font-bold hover:bg-slate-800 transition cursor-pointer"
            >
              Return Home
            </button>
          </div>
        ) : (
          <div className="bg-white rounded-3xl border border-slate-200/90 shadow-sm overflow-hidden">
            {/* Library identity band with Sigma (Σ) mark */}
            <div className="px-6 pt-5 pb-4 border-b border-slate-100 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                  {confirmation
                    ? 'Attendance Recorded'
                    : isPinUnlocked
                    ? 'Step 2 · Enter Passcode'
                    : 'Step 1 · Scan Library QR'}
                </p>
                <h1 className="font-display text-xl sm:text-2xl font-extrabold text-slate-900 leading-tight mt-0.5 truncate">
                  {library?.name || 'Ekā Library'}
                </h1>
                {library?.location && (
                  <p className="text-xs font-medium text-slate-500 mt-0.5 truncate">
                    {library.location}
                  </p>
                )}
              </div>
              <div className="w-11 h-11 rounded-2xl bg-slate-50 border border-slate-200/80 flex items-center justify-center shrink-0">
                <EkaSigmaIcon className="w-6 h-6" />
              </div>
            </div>

            {confirmation ? (
              /* Automatic Confirmation Receipt Screen */
              <div className="p-6 space-y-5">
                <div className="flex flex-col items-center text-center gap-3">
                  <div
                    className={`w-16 h-16 rounded-full flex items-center justify-center ${
                      confirmation.action === 'check_in'
                        ? 'bg-emerald-50 text-emerald-600'
                        : 'bg-indigo-50 text-indigo-600'
                    }`}
                  >
                    <CheckCircle2 className="w-9 h-9" />
                  </div>
                  <div>
                    <h2 className="font-display text-xl font-extrabold text-slate-900">
                      {confirmation.action === 'check_in'
                        ? 'Checked In Successfully'
                        : 'Checked Out Successfully'}
                    </h2>
                    <p className="text-sm font-medium text-slate-600 mt-1">
                      {confirmation.studentName} · Seat {confirmation.seatNumber || '—'} ·{' '}
                      {confirmation.shift}
                    </p>
                  </div>
                </div>

                <div className="rounded-2xl bg-slate-50 p-4 divide-y divide-slate-200/70">
                  <div className="flex items-center justify-between py-2 text-sm">
                    <span className="text-slate-500 font-medium">Check-In</span>
                    <span className="font-bold text-slate-900 tabular-nums">
                      {confirmation.checkInLabel || '—'}
                    </span>
                  </div>
                  {confirmation.action === 'check_out' && (
                    <>
                      <div className="flex items-center justify-between py-2 text-sm">
                        <span className="text-slate-500 font-medium">Check-Out</span>
                        <span className="font-bold text-slate-900 tabular-nums">
                          {confirmation.checkOutLabel || '—'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between py-2 text-sm">
                        <span className="text-slate-500 font-medium">Study Duration</span>
                        <span className="font-bold text-indigo-700 tabular-nums">
                          {formatDurationLabel(confirmation.durationMinutes)}
                        </span>
                      </div>
                    </>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => returnToScanner()}
                  className="w-full min-h-[50px] rounded-2xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-bold transition cursor-pointer"
                >
                  Done / Scan Again
                </button>
              </div>
            ) : !isPinUnlocked ? (
              /* STEP 1: In-Built Ekā Camera QR Scanner (Prevents Direct PIN Entry) */
              <div className="p-5 space-y-4">
                <div className="relative w-full aspect-square max-h-[340px] mx-auto rounded-2xl overflow-hidden bg-slate-950 flex items-center justify-center">
                  <video
                    ref={videoRef}
                    muted
                    playsInline
                    className={`w-full h-full object-cover ${
                      cameraStatus === 'active' ? 'opacity-100' : 'opacity-0'
                    }`}
                  />

                  {/* Crisp scanning reticle overlay */}
                  {cameraStatus === 'active' && (
                    <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                      <div className="relative w-52 h-52">
                        <span className="absolute top-0 left-0 w-7 h-7 border-t-4 border-l-4 border-emerald-400 rounded-tl-xl" />
                        <span className="absolute top-0 right-0 w-7 h-7 border-t-4 border-r-4 border-emerald-400 rounded-tr-xl" />
                        <span className="absolute bottom-0 left-0 w-7 h-7 border-b-4 border-l-4 border-emerald-400 rounded-bl-xl" />
                        <span className="absolute bottom-0 right-0 w-7 h-7 border-b-4 border-r-4 border-emerald-400 rounded-br-xl" />
                        <span className="absolute left-3 right-3 top-1/2 h-0.5 bg-emerald-400/80 animate-pulse" />
                      </div>
                    </div>
                  )}

                  {/* Starting / Verifying / Error states */}
                  {cameraStatus === 'starting' && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 text-white px-6 text-center">
                      <Loader2 className="w-7 h-7 animate-spin text-emerald-400" />
                      <p className="text-sm font-bold">Starting camera scanner...</p>
                      <p className="text-xs text-slate-300">
                        Allow camera permission when prompted.
                      </p>
                    </div>
                  )}

                  {verifyingQr && (
                    <div className="absolute inset-0 bg-slate-950/75 backdrop-blur-xs flex flex-col items-center justify-center gap-2.5 text-white">
                      <Loader2 className="w-7 h-7 animate-spin text-emerald-400" />
                      <p className="text-sm font-bold">Verifying Library QR...</p>
                    </div>
                  )}

                  {(cameraStatus === 'denied' || cameraStatus === 'error') && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-white px-6 text-center bg-slate-900">
                      <div className="w-12 h-12 rounded-2xl bg-white/10 flex items-center justify-center">
                        <Camera className="w-6 h-6 text-amber-300" />
                      </div>
                      <div className="space-y-1">
                        <p className="text-sm font-extrabold">
                          {cameraStatus === 'denied'
                            ? 'Camera Permission Required'
                            : 'Camera Unavailable'}
                        </p>
                        <p className="text-xs text-slate-300 leading-relaxed">{cameraError}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setCameraRetryTick((n) => n + 1)}
                        className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Retry Camera</span>
                      </button>
                    </div>
                  )}

                  {/* Active camera quick controls */}
                  {cameraStatus === 'active' && (
                    <div className="absolute bottom-3 inset-x-3 flex items-center justify-between">
                      <button
                        type="button"
                        onClick={() =>
                          setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))
                        }
                        className="px-3 py-2 rounded-xl bg-slate-900/75 hover:bg-slate-900 text-white text-xs font-bold inline-flex items-center gap-1.5 backdrop-blur-xs cursor-pointer"
                        aria-label="Switch camera"
                      >
                        <SwitchCamera className="w-4 h-4" />
                        <span>Flip</span>
                      </button>
                      {torchSupported && (
                        <button
                          type="button"
                          onClick={() => void handleToggleTorch()}
                          className="px-3 py-2 rounded-xl bg-slate-900/75 hover:bg-slate-900 text-white text-xs font-bold inline-flex items-center gap-1.5 backdrop-blur-xs cursor-pointer"
                          aria-label="Toggle flashlight"
                        >
                          {torchEnabled ? (
                            <FlashlightOff className="w-4 h-4 text-amber-300" />
                          ) : (
                            <Flashlight className="w-4 h-4" />
                          )}
                          <span>{torchEnabled ? 'Light Off' : 'Light'}</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <div className="text-center space-y-1">
                  <p className="text-sm font-extrabold text-slate-900">
                    Point at the {library?.name || 'Library'} QR Poster
                  </p>
                  <p className="text-xs text-slate-500 leading-relaxed">
                    Scanning the official QR code at the Entrance Gate or Study Hall unlocks your
                    4-digit passcode (PIN).
                  </p>
                </div>

                {scanError && (
                  <div
                    role="alert"
                    className="rounded-2xl px-4 py-3 text-xs font-semibold flex items-start gap-2.5 border bg-rose-50 border-rose-200 text-rose-700"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span className="leading-relaxed">{scanError}</span>
                  </div>
                )}

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={(e) => void handleQrPhotoUpload(e)}
                  className="hidden"
                />

                <div className="grid grid-cols-2 gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setScanError('');
                      setCameraRetryTick((n) => n + 1);
                    }}
                    className="min-h-[44px] rounded-2xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Retry Camera</span>
                  </button>
                  <button
                    type="button"
                    disabled={verifyingQr}
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-[44px] rounded-2xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    <ImageUp className="w-3.5 h-3.5" />
                    <span>Upload QR Photo</span>
                  </button>
                </div>
              </div>
            ) : (
              /* STEP 2: Passcode-Only Auto Check-In / Check-Out (Unlocked ONLY after valid QR scan) */
              <form onSubmit={(e) => void handleVerifyAndMark(e)} className="p-6 space-y-4">
                <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900">
                  <div className="flex items-center gap-2 min-w-0">
                    <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span className="text-xs font-extrabold truncate">
                      Library QR Verified
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => returnToScanner()}
                    className="text-[11px] font-bold text-emerald-800 hover:underline inline-flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Scan Again</span>
                  </button>
                </div>

                <div>
                  <label
                    htmlFor="attend-pin"
                    className="block text-xs font-bold text-slate-700 mb-2 text-center"
                  >
                    4-Digit Passcode (PIN)
                  </label>
                  <div className="relative">
                    <KeyRound className="w-5 h-5 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
                    <input
                      ref={pinRef}
                      id="attend-pin"
                      type="password"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={4}
                      autoComplete="one-time-code"
                      placeholder="••••"
                      value={pin}
                      onChange={(e) => {
                        setPin(e.target.value.replace(/\D/g, '').slice(0, 4));
                        if (errorMsg) {
                          setErrorMsg('');
                          setErrorCode('');
                          setErrorShiftWindow('');
                        }
                      }}
                      className="w-full min-h-[58px] pl-12 pr-12 rounded-2xl border border-slate-300 focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100 focus:outline-hidden text-2xl text-center font-extrabold tracking-[0.45em] text-slate-900 bg-white tabular-nums placeholder:tracking-[0.28em] placeholder:text-slate-400"
                    />
                  </div>
                  <p className="text-[11px] text-center text-slate-500 mt-2 font-medium">
                    Automatically records your Check-In or Check-Out (IST).
                  </p>
                </div>

                {library?.hasLibraryPasscode && (
                  <div>
                    <label
                      htmlFor="attend-lib-code"
                      className="block text-xs font-bold text-slate-700 mb-1.5"
                    >
                      Library Entry Passcode
                    </label>
                    <input
                      id="attend-lib-code"
                      type="password"
                      autoComplete="off"
                      placeholder="Posted at Entrance / Hall"
                      value={libraryPasscode}
                      onChange={(e) => {
                        setLibraryPasscode(e.target.value);
                        if (errorMsg) {
                          setErrorMsg('');
                          setErrorCode('');
                          setErrorShiftWindow('');
                        }
                      }}
                      className="w-full min-h-[48px] px-4 rounded-2xl border border-slate-300 focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100 focus:outline-hidden text-sm font-bold text-slate-900 bg-white"
                    />
                  </div>
                )}

                {errorMsg && (
                  <div
                    role="alert"
                    className={`rounded-2xl px-4 py-3 text-xs font-semibold flex items-start gap-2.5 border ${
                      errorCode === 'OUTSIDE_SHIFT'
                        ? 'bg-amber-50 border-amber-200 text-amber-900'
                        : 'bg-rose-50 border-rose-200 text-rose-700'
                    }`}
                  >
                    {errorCode === 'OUTSIDE_SHIFT' ? (
                      <Clock className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                    ) : (
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    )}
                    <div className="space-y-0.5">
                      {errorCode === 'OUTSIDE_SHIFT' && (
                        <p className="font-extrabold">Outside Your Shift Window</p>
                      )}
                      <p className="leading-relaxed">{errorMsg}</p>
                      {errorCode === 'OUTSIDE_SHIFT' && errorShiftWindow && (
                        <p className="text-[11px] opacity-80">
                          Assigned window: {errorShiftWindow} IST
                        </p>
                      )}
                    </div>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting || cooldownLeft > 0}
                  className="w-full min-h-[52px] rounded-2xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-extrabold flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed mt-2"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Marking attendance...</span>
                    </>
                  ) : cooldownLeft > 0 ? (
                    <span className="tabular-nums">Try again in {cooldownLeft}s</span>
                  ) : (
                    <>
                      <span>Mark Attendance</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </form>
            )}
          </div>
        )}

        <p className="text-[11px] text-center text-slate-400 font-medium mt-5">
          Ekā Verified Scanner · Scan Library QR first, then enter your 4-digit passcode
        </p>
      </main>
    </div>
  );
};
