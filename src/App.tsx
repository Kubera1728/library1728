/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import { AuthSession } from './types/database';
import { Navbar } from './components/Navbar';
import { LoginScreen } from './components/LoginScreen';
import { AdminDashboard } from './components/AdminDashboard';
import { OwnerDashboard } from './components/OwnerDashboard';
import { ScannerPortalPage } from './components/ScannerPortalPage';
import { AttendPortalPage } from './components/AttendPortalPage';
import { PublicReceiptViewPage, ReceiptRouteParams } from './components/PublicReceiptViewPage';
import { LegalCompliancePage } from './components/LegalCompliancePage';
import { SupabaseModal } from './components/SupabaseModal';
import {
  LegalPageSlug,
  getLegalPagePath,
  parseLegalSlugFromPathname,
} from './lib/businessCompliance';
import { hydrateSupabaseConfigFromServer, isSupabaseConfigured } from './lib/supabase';
import { playSound } from './lib/utils';

interface ScanRouteParams {
  seat: string;
  lib: string;
  migratedFromLegacyScan?: boolean;
}

interface AttendRouteParams {
  lib: string;
  fromQr: boolean;
}

function parseLegalRouteFromLocation(): LegalPageSlug | null {
  if (typeof window === 'undefined') return null;
  return parseLegalSlugFromPathname(window.location.pathname);
}

function parseAttendRouteFromLocation(): AttendRouteParams | null {
  if (typeof window === 'undefined') return null;
  const pathname = (window.location.pathname.replace(/\/+$/, '') || '/').toLowerCase();
  const params = new URLSearchParams(window.location.search);
  const libParam = (
    params.get('lib') ||
    params.get('libraryId') ||
    params.get('library_id') ||
    params.get('code') ||
    ''
  ).trim();
  const seatParam = (
    params.get('seat') ||
    params.get('s') ||
    params.get('seatId') ||
    params.get('seat_id') ||
    ''
  ).trim();
  const srcParam = (params.get('src') || params.get('source') || '').trim().toLowerCase();
  const fromQr = Boolean(libParam) && srcParam === 'qr';

  if (pathname === '/attend' || pathname === '/check-in' || params.get('attend') === '1') {
    return { lib: libParam, fromQr };
  }

  // Compact first-party scanner short route (/s/<lib_code>): ALWAYS camera-first (fromQr: false)
  const shortScanMatch = (window.location.pathname.replace(/\/+$/, '') || '/').match(/^\/s\/([^/]+)$/i);
  if (shortScanMatch) {
    let decodedLib = shortScanMatch[1].trim();
    try {
      decodedLib = decodeURIComponent(decodedLib).trim();
    } catch {
      // keep raw segment
    }
    return { lib: decodedLib, fromQr: false };
  }

  // Forward legacy /scanner?lib=... (with no seat) directly to the single-QR /attend scanner flow
  if ((pathname === '/scanner' || pathname === '/scan') && libParam && !seatParam) {
    window.history.replaceState({}, '', `/attend?lib=${encodeURIComponent(libParam)}`);
    return { lib: libParam, fromQr: false };
  }

  return null;
}

function parseScanRouteFromLocation(): ScanRouteParams | null {
  if (typeof window === 'undefined') return null;
  const pathname = (window.location.pathname.replace(/\/+$/, '') || '/').toLowerCase();
  const params = new URLSearchParams(window.location.search);
  const isCanonicalScanner = pathname === '/scanner' || params.get('scanner') === '1';
  const isLegacyScan = pathname === '/scan' || params.get('scan') === '1';
  if (!isCanonicalScanner && !isLegacyScan) return null;

  if (isLegacyScan && !isCanonicalScanner) {
    const cleanParams = new URLSearchParams(window.location.search);
    cleanParams.delete('scan');
    const qs = cleanParams.toString();
    window.history.replaceState({}, '', `/scanner${qs ? `?${qs}` : ''}`);
  }

  return {
    seat: (
      params.get('seat') ||
      params.get('s') ||
      params.get('seatId') ||
      params.get('seat_id') ||
      ''
    ).trim(),
    lib: (
      params.get('lib') ||
      params.get('libraryId') ||
      params.get('library_id') ||
      ''
    ).trim(),
    migratedFromLegacyScan: isLegacyScan && !isCanonicalScanner,
  };
}

function parseOwnerRouteFromLocation(): string | null {
  if (typeof window === 'undefined') return null;
  const pathname = window.location.pathname.replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(window.location.search);
  if (pathname === '/owner' || pathname === '/owner-login') {
    const lib = (params.get('lib') || params.get('libraryId') || '').trim();
    return lib || null;
  }
  const ownerLib = (params.get('ownerLib') || '').trim();
  return ownerLib || null;
}

function parseReceiptRouteFromLocation(): ReceiptRouteParams | null {
  if (typeof window === 'undefined') return null;
  const rawPath = window.location.pathname.replace(/\/+$/, '') || '/';
  const pathname = rawPath.toLowerCase();
  const params = new URLSearchParams(window.location.search);
  const shortReceiptMatch = rawPath.match(/^\/r\/([^/]+)$/i);
  let shortPathReceiptId = '';
  if (shortReceiptMatch) {
    shortPathReceiptId = shortReceiptMatch[1].trim();
    try {
      shortPathReceiptId = decodeURIComponent(shortPathReceiptId).trim();
    } catch {
      // keep raw segment
    }
  }
  const isReceiptPath =
    Boolean(shortPathReceiptId) ||
    pathname === '/r' ||
    pathname === '/receipt' ||
    params.get('receipt') === '1';
  if (!isReceiptPath) return null;

  const parseOptNum = (key: string): number | undefined => {
    const raw = params.get(key);
    if (raw === null || raw.trim() === '') return undefined;
    const n = Number(raw);
    return Number.isFinite(n) ? n : undefined;
  };

  const rawVenue = (params.get('venue') || params.get('venueType') || '').trim().toLowerCase();
  const venueType = rawVenue === 'gym' ? 'gym' : rawVenue === 'library' ? 'library' : undefined;

  return {
    imgUrl: (params.get('img') || params.get('url') || '').trim(),
    receiptId: (shortPathReceiptId || params.get('id') || '').trim(),
    venueType,
    studentName: (params.get('name') || params.get('student') || '').trim(),
    seatNo: (params.get('seat') || '').trim(),
    receiptType: (params.get('type') || '').trim(),
    receiptNo: (params.get('no') || '').trim(),
    libraryName: (params.get('lib') || '').trim(),
    libraryLocation: (params.get('loc') || '').trim() || undefined,
    libraryPhone: (params.get('lph') || '').trim() || undefined,
    whatsappNo: (params.get('wa') || '').trim() || undefined,
    shift: (params.get('shift') || '').trim() || undefined,
    admissionDate: (params.get('adm') || '').trim() || undefined,
    startDate: (params.get('start') || '').trim() || undefined,
    validTill: (params.get('valid') || '').trim() || undefined,
    paymentDate: (params.get('dt') || '').trim() || undefined,
    nextDueDate: (params.get('next') || '').trim() || undefined,
    paymentMode: (params.get('mode') || '').trim() || undefined,
    ownerName: (params.get('auth') || '').trim() || undefined,
    totalFees: parseOptNum('total'),
    discount: parseOptNum('disc'),
    paidAmount: parseOptNum('paid'),
    dueAmount: parseOptNum('due'),
  };
}

export default function App() {
  const [session, setSession] = useState<AuthSession | null>(() => {
    try {
      const saved = sessionStorage.getItem('studylingo_session');
      if (!saved) return null;
      const parsed = JSON.parse(saved);
      if (parsed?.role !== 'admin' && parsed?.role !== 'owner') {
        sessionStorage.removeItem('studylingo_session');
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  });

  const [attendRouteLib, setAttendRouteLib] = useState<AttendRouteParams | null>(() =>
    parseAttendRouteFromLocation()
  );
  const [scanRoute, setScanRoute] = useState<ScanRouteParams | null>(() =>
    parseAttendRouteFromLocation() !== null ? null : parseScanRouteFromLocation()
  );
  const [receiptRoute, setReceiptRoute] = useState<ReceiptRouteParams | null>(() =>
    parseReceiptRouteFromLocation()
  );
  const [ownerRouteLibId, setOwnerRouteLibId] = useState<string | null>(() =>
    parseOwnerRouteFromLocation()
  );
  const [legalRoute, setLegalRoute] = useState<LegalPageSlug | null>(() =>
    parseLegalRouteFromLocation()
  );
  const [isSupabaseModalOpen, setIsSupabaseModalOpen] = useState(false);
  const [configVersion, setConfigVersion] = useState(0);
  const [configReady, setConfigReady] = useState(() => isSupabaseConfigured());
  const [, setUiTick] = useState(0);

  // Hydrate runtime Supabase env vars from server if not already present on window/Vite env
  useEffect(() => {
    if (isSupabaseConfigured()) {
      setConfigReady(true);
      return;
    }
    let cancelled = false;
    void hydrateSupabaseConfigFromServer()
      .then((hydrated) => {
        if (cancelled) return;
        if (hydrated) {
          setConfigVersion((v) => v + 1);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setConfigReady(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Listen to browser navigation (back/forward) for /attend, /scan, /receipt, /owner, and legal routes
  useEffect(() => {
    const handlePopState = () => {
      const nextLegal = parseLegalRouteFromLocation();
      setLegalRoute(nextLegal);
      const nextAttend = parseAttendRouteFromLocation();
      setAttendRouteLib(nextAttend);
      setScanRoute(nextAttend !== null ? null : parseScanRouteFromLocation());
      setReceiptRoute(parseReceiptRouteFromLocation());
      setOwnerRouteLibId(parseOwnerRouteFromLocation());
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Sync session with storage
  useEffect(() => {
    if (session) {
      sessionStorage.setItem('studylingo_session', JSON.stringify(session));
    } else {
      sessionStorage.removeItem('studylingo_session');
    }
  }, [session]);

  const navigateToHome = () => {
    if (typeof window !== 'undefined' && (window.location.pathname !== '/' || window.location.search)) {
      window.history.pushState({}, '', '/');
    }
    setLegalRoute(null);
    setAttendRouteLib(null);
    setScanRoute(null);
    setReceiptRoute(null);
    setOwnerRouteLibId(null);
  };

  const navigateToLegal = (slug: LegalPageSlug) => {
    const path = getLegalPagePath(slug);
    if (typeof window !== 'undefined' && window.location.pathname !== path) {
      window.history.pushState({}, '', path);
    }
    setLegalRoute(slug);
    setAttendRouteLib(null);
    setScanRoute(null);
    setReceiptRoute(null);
    setOwnerRouteLibId(null);
  };

  // If scanning Owner Master QR while already signed in as Owner for that exact library, land cleanly on OwnerDashboard
  const isOwnerQrAlreadySignedIn = Boolean(
    ownerRouteLibId &&
      session?.role === 'owner' &&
      (session.reference_id === ownerRouteLibId || session.library?.id === ownerRouteLibId)
  );

  useEffect(() => {
    if (isOwnerQrAlreadySignedIn) {
      navigateToHome();
    }
  }, [isOwnerQrAlreadySignedIn]);

  const handleLoginSuccess = (newSession: AuthSession) => {
    setSession(newSession);
    navigateToHome();
  };

  const handleLogout = () => {
    playSound('pop');
    setSession(null);
    navigateToHome();
  };

  const handleDataChanged = () => {
    setUiTick((v) => v + 1);
  };

  const handleSupabaseConfigChanged = () => {
    setConfigVersion((v) => v + 1);
  };

  const needsOwnerQrLogin = Boolean(ownerRouteLibId && !isOwnerQrAlreadySignedIn);
  const isDashboardMode = Boolean(
    session &&
      (session.role === 'admin' || session.role === 'owner') &&
      legalRoute === null &&
      attendRouteLib === null &&
      !scanRoute &&
      !receiptRoute &&
      !needsOwnerQrLogin
  );

  return (
    <div
      className={`${
        isDashboardMode
          ? 'h-[100dvh] max-h-[100dvh] overflow-hidden bg-[#f7f9fa]'
          : 'min-h-screen bg-white'
      } w-full flex flex-col text-[#3c3c3c] overflow-x-hidden`}
    >
      {/* Top Navbar (only shown inside authenticated dashboards) */}
      {isDashboardMode && (
        <Navbar
          session={session}
          onLogout={handleLogout}
          onOpenSupabaseModal={() => setIsSupabaseModalOpen(true)}
          onSelectTab={(tab) => {
            if (tab === 'home' && (scanRoute || receiptRoute || needsOwnerQrLogin)) {
              navigateToHome();
            }
          }}
        />
      )}

      {/* Main Content Area */}
      <main className={`flex-1 ${isDashboardMode ? 'min-h-0 overflow-hidden flex flex-col' : ''}`}>
        {legalRoute ? (
          <LegalCompliancePage
            slug={legalRoute}
            onNavigateLegal={navigateToLegal}
            onNavigateHome={navigateToHome}
          />
        ) : !configReady && (session || attendRouteLib !== null || scanRoute || receiptRoute || ownerRouteLibId) ? (
          <div className="flex-1 flex items-center justify-center p-6 text-xs font-bold text-slate-500">
            Connecting to database...
          </div>
        ) : receiptRoute ? (
          <PublicReceiptViewPage route={receiptRoute} onNavigateHome={navigateToHome} />
        ) : attendRouteLib !== null ? (
          <AttendPortalPage
            libraryKey={attendRouteLib.lib}
            entrySource={attendRouteLib.fromQr ? 'qr' : 'link'}
            onNavigateHome={navigateToHome}
          />
        ) : scanRoute ? (
          <ScannerPortalPage
            initialSeatParam={scanRoute.seat}
            initialLibraryIdParam={scanRoute.lib}
            migratedFromLegacyScan={scanRoute.migratedFromLegacyScan}
            onNavigateHome={navigateToHome}
          />
        ) : needsOwnerQrLogin || !session ? (
          <LoginScreen
            onLoginSuccess={handleLoginSuccess}
            targetOwnerLibraryId={needsOwnerQrLogin ? ownerRouteLibId : null}
            onClearTargetLibrary={navigateToHome}
            onNavigateLegal={navigateToLegal}
          />
        ) : session.role === 'admin' ? (
          <AdminDashboard
            key={`admin_${configVersion}`}
            adminCode={session.code}
            onRefresh={handleDataChanged}
            onOpenSupabaseModal={() => setIsSupabaseModalOpen(true)}
            onLogout={handleLogout}
          />
        ) : session.role === 'owner' ? (
          <OwnerDashboard
            key={`owner_${session.reference_id || session.library?.id || ''}_${configVersion}`}
            ownerCode={session.code}
            libraryId={session.reference_id || session.library?.id || ''}
            onLogout={handleLogout}
          />
        ) : (
          <div className="max-w-md mx-auto my-auto p-6 bg-white duo-card text-center space-y-4">
            <h2 className="text-xl font-black text-[#3c3c3c]">Profile Data Not Linked</h2>
            <p className="text-xs text-slate-500">
              The code <span className="font-mono font-bold text-slate-700">{session.code}</span> was recognized as a {session.role}, but its reference data was removed.
            </p>
            <button
              onClick={handleLogout}
              className="py-2.5 px-6 rounded-xl text-xs font-black duo-btn-red cursor-pointer"
            >
              Return to Login
            </button>
          </div>
        )}
      </main>

      {/* Supabase Dynamic Configuration Modal */}
      <SupabaseModal
        isOpen={isSupabaseModalOpen}
        onClose={() => setIsSupabaseModalOpen(false)}
        onDataChanged={handleSupabaseConfigChanged}
      />
    </div>
  );
}
