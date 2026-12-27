/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import {
  Building2,
  Plus,
  Search,
  KeyRound,
  Users,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Trash2,
  ChevronRight,
  ChevronLeft,
  Shield,
  Database,
  LayoutDashboard,
  Settings,
  LogOut,
  MessageCircle,
  Phone,
  Send,
  Bell,
  HeartHandshake,
  Check,
  X,
  Eye,
  QrCode,
  Download,
  Loader2,
  RotateCcw,
  Layers,
  Clock,
  UserX,
  Dumbbell,
  Pencil,
  Copy,
} from 'lucide-react';
import { Library, LoginRecord, Student, VenueType, normalizeVenueType } from '../types/database';
import {
  dataService,
  getSupabaseClient,
  getSupabaseDiagnostics,
  hydrateSupabaseConfigFromServer,
  isSupabaseConfigured,
  isValidStudentPin,
} from '../lib/supabase';
import {
  downloadMasterQrPdf,
  downloadMultiLibraryBulkQrPdf,
  formatSeatBadgeNumber,
  generateSeatQrDataUrl,
  getQrScanBaseOrigin,
} from '../lib/qrAndPdf';
import { buildCanonicalSeatLabels } from '../lib/masterQrPdfBuilder';
import { normalizeSeatLabel } from '../lib/seatQrGenerator';
import {
  buildReceiptDataFromStudent,
  generateShortReceiptId,
  getPublicAppOrigin,
  persistShortReceiptInBackground,
} from '../lib/receiptGenerator';
import { getIstDateTimeParts } from '../lib/shiftTiming';
import {
  buildStudentJoiningMessage,
  buildStudentReminderMessage,
  buildStudentRenewalMessage,
  calculateDaysRemaining,
  formatFriendlyDate,
  generatePhoneCallUrl,
  generateWhatsAppLibraryLicenseUrl,
  generateWhatsAppReminderUrl,
  generateWhatsAppThankYouUrl,
  generateWhatsAppToPhoneUrl,
  generateWhatsAppWelcomeUrl,
  getIstCalendarDaysRemaining,
  getIstDateDaysAgo,
  getStudentAdmissionIstDate,
  getStudentExitDate,
  getStudentJoinedDate,
  getStudentRenewalIstDate,
  getWhatsAppLinkProps,
  isDueForMorningRenewalOutreach,
  isExpiringAlertDismissed,
  isExpiringAlertSent,
  isJoinAlertSent,
  isRenewAlertSent,
  isStudentExited,
  playSound,
  fireDuolingoConfetti,
} from '../lib/utils';
import { EkaSigmaIcon } from './EkaLogoMark';

export type AdminTab = 'overview' | 'libraries' | 'alerts' | 'codes' | 'settings';

interface AdminDashboardProps {
  adminCode: string;
  onRefresh: () => void;
  onOpenSupabaseModal?: () => void;
  onLogout?: () => void;
}

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  adminCode,
  onRefresh,
  onOpenSupabaseModal,
  onLogout,
}) => {
  const [libraries, setLibraries] = useState<Library[]>([]);
  const [logins, setLogins] = useState<LoginRecord[]>([]);
  const [allStudents, setAllStudents] = useState<Student[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [alertView, setAlertView] = useState<'expiring' | 'admissions' | 'renewals' | 'licenses'>('expiring');
  const [admissionDaysWindow, setAdmissionDaysWindow] = useState<0 | 7 | 30 | 'unsent'>(30);
  const [renewalDaysWindow, setRenewalDaysWindow] = useState<0 | 3 | 7>(0);
  const [localAdmissionSentMap, setLocalAdmissionSentMap] = useState<Record<string, string>>(() => {
    try {
      const raw = typeof window !== 'undefined' ? window.localStorage.getItem('eka_admin_admission_sent_v1') : null;
      return raw ? (JSON.parse(raw) as Record<string, string>) : {};
    } catch {
      return {};
    }
  });
  const [dismissedOutreachMap, setDismissedOutreachMap] = useState<Record<string, string>>(() => {
    try {
      const raw =
        typeof window !== 'undefined'
          ? window.localStorage.getItem('eka_admin_dismissed_alerts_v1')
          : null;
      return raw ? (JSON.parse(raw) as Record<string, string>) : {};
    } catch {
      return {};
    }
  });
  const [showDismissedAlerts, setShowDismissedAlerts] = useState(false);

  // Filter & Search States
  const [searchQuery, setSearchQuery] = useState('');
  const [libraryFilterStatus, setLibraryFilterStatus] = useState<'all' | 'active' | 'attention'>('all');
  const [codeFilterRole, setCodeFilterRole] = useState<'all' | 'admin' | 'owner' | 'student'>('all');
  const [codeSearchQuery, setCodeSearchQuery] = useState('');

  // Pagination States (keeps lists strictly non-scrolling on single screen)
  const [libPage, setLibPage] = useState(0);
  const [codePage, setCodePage] = useState(0);
  const [alertPage, setAlertPage] = useState(0);
  const [renewalAlertPage, setRenewalAlertPage] = useState(0);
  const [admissionAlertPage, setAdmissionAlertPage] = useState(0);
  const [recentRenewalAlertPage, setRecentRenewalAlertPage] = useState(0);
  const [studentAlertSearch, setStudentAlertSearch] = useState('');
  const [sentLicenseIds, setSentLicenseIds] = useState<string[]>([]);
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : false
  );

  useEffect(() => {
    const onResize = () => setIsDesktop(window.innerWidth >= 768);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Feedback banner & Confirm modals (zero browser alert/confirm)
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmDeleteLib, setConfirmDeleteLib] = useState<{ id: string; name: string } | null>(null);
  const [confirmDeleteCode, setConfirmDeleteCode] = useState<string | null>(null);
  const [confirmExpireStudent, setConfirmExpireStudent] = useState<{
    student: Student;
    libraryName: string;
  } | null>(null);
  const [expiringStudent, setExpiringStudent] = useState(false);
  const [expireStudentError, setExpireStudentError] = useState<string | null>(null);
  const [selectedStudentAlertModal, setSelectedStudentAlertModal] = useState<{
    kind: 'expiring' | 'admission' | 'renewal';
    student: Student;
    libraryName: string;
    venueType: VenueType;
    renewalDateKey?: string | null;
    badgeText: string;
    badgeClass: string;
    defaultMessage: string;
  } | null>(null);
  const [editStudentAlertText, setEditStudentAlertText] = useState('');

  // Action Modals & Dedicated Library Page States
  const [showAddLibraryModal, setShowAddLibraryModal] = useState(false);
  const [creatingLibrary, setCreatingLibrary] = useState(false);
  const [addLibraryError, setAddLibraryError] = useState<string | null>(null);
  const [showAddCodeModal, setShowAddCodeModal] = useState(false);
  const [creatingCode, setCreatingCode] = useState(false);
  const [addCodeError, setAddCodeError] = useState<string | null>(null);
  const [deletingLibrary, setDeletingLibrary] = useState(false);
  const [deleteLibraryError, setDeleteLibraryError] = useState<string | null>(null);
  const [deletingCode, setDeletingCode] = useState(false);
  const [deleteCodeError, setDeleteCodeError] = useState<string | null>(null);
  const [updatingLibId, setUpdatingLibId] = useState<string | null>(null);
  const [editingVenue, setEditingVenue] = useState<Library | null>(null);
  const [editVenueForm, setEditVenueForm] = useState<{
    name: string;
    venue_type: VenueType;
    location: string;
    total_seats: string;
    owner_name: string;
    contact_phone: string;
    subscription_status: string;
    subscription_expiry: string;
  }>({
    name: '',
    venue_type: 'library',
    location: '',
    total_seats: '0',
    owner_name: '',
    contact_phone: '',
    subscription_status: 'active',
    subscription_expiry: '',
  });
  const [savingVenueEdit, setSavingVenueEdit] = useState(false);
  const [venueEditError, setVenueEditError] = useState<string | null>(null);
  const [venueEditSuccessToast, setVenueEditSuccessToast] = useState<string | null>(null);
  const [copiedOwnerPhone, setCopiedOwnerPhone] = useState(false);
  const [selectedLibrary, setSelectedLibrary] = useState<Library | null>(null);
  const [selectedLibStudents, setSelectedLibStudents] = useState<Student[]>([]);
  const [loadingStudents, setLoadingStudents] = useState(false);
  const [libStudentSearch, setLibStudentSearch] = useState('');
  const [libStudentFilter, setLibStudentFilter] = useState<'all' | 'expiring' | 'new'>('all');
  const [libStudentPage, setLibStudentPage] = useState(0);
  const [selectedLibStudentDetail, setSelectedLibStudentDetail] = useState<Student | null>(null);
  const [copiedStudentCode, setCopiedStudentCode] = useState(false);
  const [qrSheetLibrary, setQrSheetLibrary] = useState<Library | null>(null);
  const [qrSheetPreviewPage, setQrSheetPreviewPage] = useState(0);
  const [qrSheetPreviewUrls, setQrSheetPreviewUrls] = useState<Record<string, string>>({});
  const [downloadingMasterQrLibId, setDownloadingMasterQrLibId] = useState<string | null>(null);

  // Multi-Library Bulk QR PDF Generator state (Admin-only)
  const [showBulkQrModal, setShowBulkQrModal] = useState(false);
  const [bulkQrSelectedLibIds, setBulkQrSelectedLibIds] = useState<string[]>([]);
  const [bulkQrSearch, setBulkQrSearch] = useState('');
  const [bulkQrFilter, setBulkQrFilter] = useState<'all' | 'active'>('all');
  const [generatingBulkQr, setGeneratingBulkQr] = useState(false);
  const [bulkQrProgress, setBulkQrProgress] = useState<{ completed: number; total: number } | null>(null);
  const [bulkQrError, setBulkQrError] = useState<string | null>(null);
  const [bulkQrSuccess, setBulkQrSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (!qrSheetLibrary) return;
    let cancelled = false;
    const libStudents = allStudents.filter((s) => s.library_id === qrSheetLibrary.id);
    const allLabels = buildCanonicalSeatLabels(
      qrSheetLibrary.total_seats || 50,
      libStudents.map((s) => s.seat_number)
    );
    const perPage = 6;
    const maxPage = Math.max(0, Math.ceil(allLabels.length / perPage) - 1);
    const safePage = Math.min(qrSheetPreviewPage, maxPage);
    const start = safePage * perPage;
    const labels = allLabels.slice(start, start + perPage);

    void Promise.all(
      labels.map(async (label) => {
        const url = await generateSeatQrDataUrl(qrSheetLibrary.id, label, 260);
        return [`${qrSheetLibrary.id}:${label}`, url] as const;
      })
    ).then((entries) => {
      if (cancelled) return;
      setQrSheetPreviewUrls((prev) => {
        const next = { ...prev };
        for (const [k, v] of entries) next[k] = v;
        return next;
      });
    });

    return () => {
      cancelled = true;
    };
  }, [qrSheetLibrary, qrSheetPreviewPage, allStudents]);

  const handleDownloadLibraryMasterQrPdf = async (lib: Library) => {
    if (downloadingMasterQrLibId) return;
    setDownloadingMasterQrLibId(lib.id);
    playSound('pop');
    try {
      const libStudents = allStudents.filter((s) => s.library_id === lib.id);
      const seatLabels = buildCanonicalSeatLabels(
        lib.total_seats || 50,
        libStudents.map((s) => s.seat_number)
      );
      await downloadMasterQrPdf(lib, { seatLabels });
      playSound('success');
    } catch (err: any) {
      setActionError(`Failed to generate Master QR PDF: ${err?.message || 'Unknown error'}`);
    } finally {
      setDownloadingMasterQrLibId(null);
    }
  };

  const openBulkQrModal = () => {
    playSound('pop');
    setBulkQrError(null);
    setBulkQrSuccess(null);
    setBulkQrProgress(null);
    setBulkQrSearch('');
    setShowBulkQrModal(true);
  };

  const toggleBulkQrLibrary = (libId: string) => {
    if (generatingBulkQr) return;
    playSound('pop');
    setBulkQrError(null);
    setBulkQrSuccess(null);
    setBulkQrSelectedLibIds((prev) =>
      prev.includes(libId) ? prev.filter((id) => id !== libId) : [...prev, libId]
    );
  };

  const getLibrarySeatLabelsForBulk = (lib: Library): string[] => {
    const libStudents = allStudents.filter((s) => s.library_id === lib.id);
    return buildCanonicalSeatLabels(
      lib.total_seats || 50,
      libStudents.map((s) => s.seat_number)
    );
  };

  const handleGenerateMultiLibraryBulkQrPdf = async () => {
    if (generatingBulkQr) return;
    const selectedLibs = bulkQrSelectedLibIds
      .map((id) => libraries.find((l) => l.id === id))
      .filter((l): l is Library => l !== undefined && normalizeVenueType(l.venue_type) !== 'gym');

    if (selectedLibs.length === 0) {
      setBulkQrError('Please select at least one library (gyms do not use QR codes).');
      return;
    }

    setGeneratingBulkQr(true);
    setBulkQrError(null);
    setBulkQrSuccess(null);
    setBulkQrProgress({ completed: 0, total: 0 });
    playSound('pop');

    try {
      const seatLabelsByLibraryId: Record<string, string[]> = {};
      for (const lib of selectedLibs) {
        seatLabelsByLibraryId[lib.id] = getLibrarySeatLabelsForBulk(lib);
      }

      const summary = await downloadMultiLibraryBulkQrPdf(selectedLibs, {
        seatLabelsByLibraryId,
        onProgress: (completed, total) => setBulkQrProgress({ completed, total }),
      });

      playSound('success');
      setBulkQrSuccess(
        `Downloaded ${summary.filename} (${summary.totalSeats} QRs across ${summary.totalPages} A4 page${
          summary.totalPages === 1 ? '' : 's'
        }${
          summary.pagesSaved > 0
            ? ` · Saved ${summary.pagesSaved} A4 sheet${summary.pagesSaved === 1 ? '' : 's'}`
            : ''
        }).`
      );
    } catch (err: any) {
      setBulkQrError(`Failed to build Bulk QR PDF: ${err?.message || 'Unknown error'}`);
    } finally {
      setGeneratingBulkQr(false);
    }
  };

  const [libForm, setLibForm] = useState({
    id: '',
    venue_type: 'library' as VenueType,
    name: '',
    location: '',
    total_seats: 50,
    owner_name: '',
    contact_phone: '',
    subscription_expiry: new Date(Date.now() + 30 * 86400000).toISOString().split('T')[0],
    owner_code: '',
  });

  const [codeForm, setCodeForm] = useState({
    code: '',
    role: 'owner' as 'admin' | 'owner' | 'student',
    reference_id: '',
  });

  const loadData = async () => {
    setLoading(true);
    setActionError(null);
    try {
      if (!isSupabaseConfigured()) {
        await hydrateSupabaseConfigFromServer();
      }

      const diag = getSupabaseDiagnostics();
      const client = getSupabaseClient();
      console.info('[AdminDashboard] Loading metrics with Supabase config:', diag);

      if (!diag.configured || !client) {
        const missingMsg =
          'Supabase is not configured in this deployment. Set VITE_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in Vercel Environment Variables, or enter them in Database Settings.';
        console.error('[AdminDashboard] Supabase client initialization failed:', diag);
        setActionError(missingMsg);
        setLibraries([]);
        setLogins([]);
        setAllStudents([]);
        return;
      }

      const [libsRes, logsRes, studsRes] = await Promise.allSettled([
        dataService.getAllLibraries(),
        dataService.getAllLogins(),
        dataService.getStudentsForAdminAlerts(),
      ]);

      if (libsRes.status === 'fulfilled') setLibraries(libsRes.value);
      if (logsRes.status === 'fulfilled') setLogins(logsRes.value);
      if (studsRes.status === 'fulfilled') setAllStudents(studsRes.value);

      const loadErrors: string[] = [];
      if (libsRes.status === 'rejected') {
        console.error('[AdminDashboard] Failed to fetch libraries:', libsRes.reason);
        loadErrors.push(`Libraries: ${libsRes.reason?.message || 'Failed to load'}`);
      }
      if (logsRes.status === 'rejected') {
        console.error('[AdminDashboard] Failed to fetch all_logins:', logsRes.reason);
        loadErrors.push(`Pins/Logins: ${logsRes.reason?.message || 'Failed to load'}`);
      }
      if (studsRes.status === 'rejected') {
        console.error('[AdminDashboard] Failed to fetch students:', studsRes.reason);
        loadErrors.push(`Students: ${studsRes.reason?.message || 'Failed to load'}`);
      }

      if (loadErrors.length > 0) {
        setActionError(`Supabase query error: ${loadErrors.join(' · ')}`);
      } else {
        console.info('[AdminDashboard] Loaded live Supabase metrics:', {
          libraries: libsRes.status === 'fulfilled' ? libsRes.value.length : 0,
          logins: logsRes.status === 'fulfilled' ? logsRes.value.length : 0,
          students: studsRes.status === 'fulfilled' ? studsRes.value.length : 0,
        });
      }

      onRefresh();
    } catch (err: any) {
      console.error('[AdminDashboard] Failed to load admin data:', err);
      setActionError(err?.message || 'Failed to load database records.');
    } finally {
      setLoading(false);
    }
  };

  const syncAdminDataSilently = async () => {
    if (!isSupabaseConfigured() || !getSupabaseClient()) return;
    try {
      const [libsRes, studsRes, logsRes] = await Promise.allSettled([
        dataService.getAllLibraries(),
        dataService.getStudentsForAdminAlerts(),
        dataService.getAllLogins(),
      ]);
      if (libsRes.status === 'fulfilled') setLibraries(libsRes.value);
      if (studsRes.status === 'fulfilled') setAllStudents(studsRes.value);
      if (logsRes.status === 'fulfilled') setLogins(logsRes.value);
    } catch (err) {
      console.warn('[AdminDashboard] Background sync failed:', err);
    }
  };

  useEffect(() => {
    let active = true;
    let unsubscribeLibraries = () => {};
    let unsubscribeStudents = () => {};

    const initAdminDashboard = async () => {
      await loadData();
      if (!active) return;
      unsubscribeLibraries = dataService.subscribeToLibraryUpdates({
        onUpdate: () => {
          void syncAdminDataSilently();
        },
      });
      unsubscribeStudents = dataService.subscribeToStudentUpdates({
        onUpdate: () => {
          void syncAdminDataSilently();
        },
      });
    };

    void initAdminDashboard();

    return () => {
      active = false;
      unsubscribeLibraries();
      unsubscribeStudents();
    };
  }, []);

  // Keep renewal & license alerts synced on tab focus / storage changes
  useEffect(() => {
    const onSyncEvent = () => {
      void syncAdminDataSilently();
    };

    window.addEventListener('storage', onSyncEvent);
    window.addEventListener('focus', onSyncEvent);
    return () => {
      window.removeEventListener('storage', onSyncEvent);
      window.removeEventListener('focus', onSyncEvent);
    };
  }, []);

  // Reset pagination when filters change
  useEffect(() => {
    setLibPage(0);
  }, [searchQuery, libraryFilterStatus]);

  useEffect(() => {
    setCodePage(0);
  }, [codeSearchQuery, codeFilterRole]);

  useEffect(() => {
    setLibStudentPage(0);
  }, [libStudentSearch, libStudentFilter]);

  useEffect(() => {
    setRenewalAlertPage(0);
    setAdmissionAlertPage(0);
    setRecentRenewalAlertPage(0);
  }, [studentAlertSearch, admissionDaysWindow, renewalDaysWindow, showDismissedAlerts]);

  const handleSwitchTab = (tab: AdminTab) => {
    if (selectedLibrary) {
      playSound('pop');
      setSelectedLibrary(null);
      setSelectedLibStudentDetail(null);
    }
    if (tab !== activeTab) {
      playSound('pop');
      setActiveTab(tab);
    }
  };

  const openAddLibraryModal = (venueType: VenueType = 'library') => {
    setAddLibraryError(null);
    setActionError(null);
    setLibForm((prev) => ({ ...prev, venue_type: venueType }));
    setShowAddLibraryModal(true);
  };

  const openAddCodeModal = () => {
    setAddCodeError(null);
    setActionError(null);
    setShowAddCodeModal(true);
  };

  const handleOpenLibraryDetails = async (lib: Library) => {
    playSound('pop');
    setActiveTab('libraries');
    setSelectedLibrary(lib);
    setSelectedLibStudentDetail(null);
    setLibStudentSearch('');
    setLibStudentFilter('all');
    setLibStudentPage(0);
    setLoadingStudents(true);
    try {
      const [studs, freshLogs] = await Promise.all([
        dataService.getStudentsByLibrary(lib.id),
        dataService.getAllLogins(),
      ]);
      setSelectedLibStudents(studs.filter((s) => !isStudentExited(s)));
      setLogins(freshLogs);
    } catch (e: any) {
      console.error(e);
      setActionError(`Error loading library details: ${e?.message || 'Unknown error'}`);
      setSelectedLibStudents([]);
    } finally {
      setLoadingStudents(false);
    }
  };

  const handleCreateLibrary = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creatingLibrary) return;
    const isGym = libForm.venue_type === 'gym';
    const venueLabel = isGym ? 'Gym' : 'Library';
    if (!libForm.name.trim() || !libForm.location.trim()) {
      setAddLibraryError(`Please enter both ${venueLabel} Name and Location.`);
      return;
    }
    setAddLibraryError(null);
    setActionError(null);
    setCreatingLibrary(true);

    const slugId =
      (isGym ? 'gym_' : 'lib_') +
      (libForm.name
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '_')
        .replace(/_+/g, '_')
        .replace(/^_|_$/g, '')
        .slice(0, 20) || (isGym ? 'gym' : 'library')) +
      '_' +
      Math.floor(Math.random() * 1000);
    const codePrefix =
      libForm.name.replace(/[^a-zA-Z0-9]/g, '').slice(0, 4).toUpperCase() || (isGym ? 'GYM' : 'LIB');
    const generatedOwnerCode =
      libForm.owner_code.trim().toUpperCase() ||
      `${isGym ? 'GYM' : 'OWNER'}-${codePrefix}${Math.floor(Math.random() * 900 + 100)}`;

    const newLib: Library = {
      id: slugId,
      venue_type: libForm.venue_type,
      name: libForm.name.trim(),
      location: libForm.location.trim(),
      total_seats: Math.max(1, Number(libForm.total_seats) || 50),
      owner_name: libForm.owner_name.trim() || (isGym ? 'Gym Manager' : 'Library Manager'),
      contact_phone: libForm.contact_phone.trim() || '+919876543210',
      subscription_status: 'active',
      subscription_expiry: libForm.subscription_expiry,
    };

    try {
      await dataService.createLibrary(newLib, generatedOwnerCode);
      playSound('success');
      fireDuolingoConfetti();
      setShowAddLibraryModal(false);
      setLibForm({
        id: '',
        venue_type: 'library',
        name: '',
        location: '',
        total_seats: 50,
        owner_name: '',
        contact_phone: '',
        subscription_expiry: new Date(Date.now() + 30 * 86400000).toISOString().split('T')[0],
        owner_code: '',
      });
      await loadData();
    } catch (err: any) {
      setAddLibraryError(err?.message || `Error creating ${venueLabel.toLowerCase()}.`);
    } finally {
      setCreatingLibrary(false);
    }
  };

  const handleConfirmDeleteLibrary = async () => {
    if (!confirmDeleteLib || deletingLibrary) return;
    setDeletingLibrary(true);
    setDeleteLibraryError(null);
    try {
      await dataService.deleteLibrary(confirmDeleteLib.id);
      playSound('pop');
      if (selectedLibrary?.id === confirmDeleteLib.id) {
        setSelectedLibrary(null);
      }
      setConfirmDeleteLib(null);
      await loadData();
    } catch (err: any) {
      setDeleteLibraryError(err?.message || 'Error deleting library.');
    } finally {
      setDeletingLibrary(false);
    }
  };

  const handleExtendSubscription = async (libId: string, daysToAdd: number) => {
    if (updatingLibId) return;
    const lib = libraries.find((l) => l.id === libId);
    if (!lib) return;

    const currentExpiry = new Date(lib.subscription_expiry || Date.now());
    const baseDate = currentExpiry.getTime() > Date.now() ? currentExpiry : new Date();
    baseDate.setDate(baseDate.getDate() + daysToAdd);
    const newExpiry = baseDate.toISOString().split('T')[0];

    setUpdatingLibId(libId);
    setActionError(null);
    try {
      await dataService.updateLibrary({
        id: libId,
        subscription_expiry: newExpiry,
        subscription_status: 'active',
      });
      playSound('success');
      if (selectedLibrary?.id === libId) {
        setSelectedLibrary({ ...selectedLibrary, subscription_expiry: newExpiry, subscription_status: 'active' });
      }
      await loadData();
    } catch (err: any) {
      setActionError(`Error extending subscription: ${err?.message || 'Unknown error'}`);
    } finally {
      setUpdatingLibId(null);
    }
  };

  const handleToggleSubscriptionStatus = async (libId: string, currentStatus?: string) => {
    if (updatingLibId) return;
    const isCurrentlyActive = (currentStatus || '').toLowerCase() === 'active';
    const newStatus = isCurrentlyActive ? 'inactive' : 'active';

    setUpdatingLibId(libId);
    setActionError(null);
    try {
      await dataService.updateLibrary({
        id: libId,
        subscription_status: newStatus,
      });
      playSound('pop');
      if (selectedLibrary?.id === libId) {
        setSelectedLibrary({ ...selectedLibrary, subscription_status: newStatus });
      }
      await loadData();
    } catch (err: any) {
      setActionError(`Error updating subscription status: ${err?.message || 'Unknown error'}`);
    } finally {
      setUpdatingLibId(null);
    }
  };

  useEffect(() => {
    if (!venueEditSuccessToast) return;
    const timer = window.setTimeout(() => setVenueEditSuccessToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [venueEditSuccessToast]);

  const handleOpenEditVenue = (lib: Library) => {
    playSound('pop');
    setVenueEditError(null);
    setCopiedOwnerPhone(false);
    setEditingVenue(lib);
    setEditVenueForm({
      name: lib.name ?? '',
      venue_type: normalizeVenueType(lib.venue_type),
      location: lib.location ?? '',
      total_seats:
        typeof lib.total_seats === 'number' && Number.isFinite(lib.total_seats)
          ? String(lib.total_seats)
          : '',
      owner_name: lib.owner_name ?? '',
      contact_phone: lib.contact_phone ?? '',
      subscription_status: lib.subscription_status || 'active',
      subscription_expiry: lib.subscription_expiry ? String(lib.subscription_expiry).slice(0, 10) : '',
    });
  };

  const handleCopyOwnerPhone = async (phone: string) => {
    const clean = phone.trim();
    if (!clean) return;
    try {
      await navigator.clipboard.writeText(clean);
      setCopiedOwnerPhone(true);
      playSound('pop');
      window.setTimeout(() => setCopiedOwnerPhone(false), 2000);
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = clean;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        setCopiedOwnerPhone(true);
        playSound('pop');
        window.setTimeout(() => setCopiedOwnerPhone(false), 2000);
      } catch {
        setVenueEditError('Could not copy phone number to clipboard.');
      }
    }
  };

  const handleSaveVenueEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingVenue || savingVenueEdit) return;

    const cleanName = editVenueForm.name.trim();
    if (!cleanName) {
      setVenueEditError('Venue name is required.');
      return;
    }

    const rawSeats = editVenueForm.total_seats.trim();
    const parsedSeats = rawSeats === '' ? 0 : Number(rawSeats);
    if (!Number.isInteger(parsedSeats) || parsedSeats < 0) {
      setVenueEditError('Capacity / Total Seats must be a whole number (0 or greater).');
      return;
    }

    const cleanLocation = editVenueForm.location.trim();
    const cleanOwnerName = editVenueForm.owner_name.trim();
    const cleanOwnerPhone = editVenueForm.contact_phone.trim();
    const cleanStatus = (editVenueForm.subscription_status || 'active').trim();
    const cleanExpiry = editVenueForm.subscription_expiry.trim();
    const originalVenueType = normalizeVenueType(editingVenue.venue_type);

    const payload: Partial<Library> & { id: string } = {
      id: editingVenue.id,
      name: cleanName,
      location: cleanLocation,
      total_seats: parsedSeats,
      owner_name: cleanOwnerName,
      contact_phone: cleanOwnerPhone,
      subscription_status: cleanStatus,
      subscription_expiry: cleanExpiry,
    };

    // Include venue_type when already present on the record or explicitly changed,
    // so older schemas without the column remain editable for other fields.
    if (editingVenue.venue_type !== undefined || editVenueForm.venue_type !== originalVenueType) {
      payload.venue_type = editVenueForm.venue_type;
    }

    setSavingVenueEdit(true);
    setVenueEditError(null);
    setActionError(null);

    try {
      await dataService.updateLibrary(payload);
      const updatedRecord: Library = {
        ...editingVenue,
        ...payload,
      };
      setLibraries((prev) => prev.map((l) => (l.id === updatedRecord.id ? { ...l, ...updatedRecord } : l)));
      if (selectedLibrary?.id === updatedRecord.id) {
        setSelectedLibrary((prev) => (prev ? { ...prev, ...updatedRecord } : prev));
      }
      playSound('success');
      setEditingVenue(null);
      setVenueEditSuccessToast(`"${cleanName}" updated successfully.`);
    } catch (err: any) {
      setVenueEditError(err?.message || 'Failed to save venue changes. Please try again.');
    } finally {
      setSavingVenueEdit(false);
    }
  };

  const handleCreateCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creatingCode) return;
    const cleanCode = codeForm.code.trim().toUpperCase();
    if (!cleanCode) {
      setAddCodeError('Please enter a code or PIN.');
      return;
    }
    setAddCodeError(null);
    setActionError(null);

    if (codeForm.role === 'student' && !isValidStudentPin(cleanCode)) {
      setAddCodeError('Student Pin must be a 4-digit numeric PIN between 1000 and 9999 (e.g. 4821).');
      return;
    }

    setCreatingCode(true);
    try {
      await dataService.createLoginCode({
        code: cleanCode,
        student_pin: codeForm.role === 'student' ? cleanCode : undefined,
        role: codeForm.role,
        reference_id: codeForm.reference_id.trim() || null,
        is_active: true,
      });
      playSound('success');
      setShowAddCodeModal(false);
      setCodeForm({ code: '', role: 'owner', reference_id: '' });
      await loadData();
    } catch (err: any) {
      setAddCodeError(err?.message || 'Error creating code.');
    } finally {
      setCreatingCode(false);
    }
  };

  const handleToggleCode = async (code: string, currentActive: boolean) => {
    setActionError(null);
    try {
      await dataService.toggleLoginCodeStatus(code, !currentActive);
      playSound('pop');
      await loadData();
    } catch (err: any) {
      setActionError(`Error updating code: ${err?.message || 'Unknown error'}`);
    }
  };

  const handleConfirmDeleteCode = async () => {
    if (!confirmDeleteCode || deletingCode) return;
    setDeletingCode(true);
    setDeleteCodeError(null);
    try {
      await dataService.deleteLoginCode(confirmDeleteCode);
      playSound('pop');
      setConfirmDeleteCode(null);
      await loadData();
    } catch (err: any) {
      setDeleteCodeError(err?.message || 'Error deleting code.');
    } finally {
      setDeletingCode(false);
    }
  };

  const handleConfirmExpireStudent = async () => {
    if (!confirmExpireStudent || expiringStudent) return;
    setExpiringStudent(true);
    setExpireStudentError(null);
    try {
      const target = confirmExpireStudent.student;
      const exitedStudent = await dataService.exitStudent(target);
      setAllStudents((prev) => prev.map((s) => (s.id === target.id ? exitedStudent : s)));
      setSelectedLibStudents((prev) => prev.map((s) => (s.id === target.id ? exitedStudent : s)));
      playSound('pop');
      setConfirmExpireStudent(null);
      await loadData();
    } catch (err: any) {
      setExpireStudentError(
        err?.message || 'Could not expire subscription right now. Please try again.'
      );
    } finally {
      setExpiringStudent(false);
    }
  };

  // Computed Data — License Expiry Alerts (prioritize Expiry Day & 2 Days Left triggers)
  const attentionLibraries = libraries
    .filter((l) => {
      const isInactive = (l.subscription_status || '').toLowerCase() !== 'active';
      const daysLeft = calculateDaysRemaining(l.subscription_expiry);
      return isInactive || daysLeft <= 7;
    })
    .sort((a, b) => {
      const priority = (lib: Library) => {
        const isInactive = (lib.subscription_status || '').toLowerCase() !== 'active';
        const d = calculateDaysRemaining(lib.subscription_expiry);
        if (d === 0 && !isInactive) return 0; // Expiry Day
        if ((d === 1 || d === 2) && !isInactive) return 1; // 2 Days / 1 Day before expiry
        if (d < 0 && !isInactive) return 2; // Expired
        if (isInactive) return 3; // Paused
        return 4 + d;
      };
      return priority(a) - priority(b);
    });

  const filteredLibraries = libraries.filter((l) => {
    const q = searchQuery.toLowerCase();
    const matchesSearch =
      (l.name || '').toLowerCase().includes(q) ||
      (l.location || '').toLowerCase().includes(q) ||
      (l.owner_name || '').toLowerCase().includes(q);
    if (!matchesSearch) return false;

    if (libraryFilterStatus === 'active') {
      const isInactive = (l.subscription_status || '').toLowerCase() !== 'active';
      const daysLeft = calculateDaysRemaining(l.subscription_expiry);
      return !isInactive && daysLeft >= 0;
    }
    if (libraryFilterStatus === 'attention') {
      const isInactive = (l.subscription_status || '').toLowerCase() !== 'active';
      const daysLeft = calculateDaysRemaining(l.subscription_expiry);
      return isInactive || daysLeft <= 7;
    }
    return true;
  });

  const filteredLogins = logins.filter((item) => {
    const matchesRole = codeFilterRole === 'all' || item.role === codeFilterRole;
    const cq = codeSearchQuery.toLowerCase();
    const matchesSearch =
      !codeSearchQuery ||
      (item.code || '').toLowerCase().includes(cq) ||
      Boolean(item.reference_id && item.reference_id.toLowerCase().includes(cq));
    return matchesRole && matchesSearch;
  });

  const totalSeats = libraries.reduce((acc, l) => acc + (l.total_seats || 0), 0);
  const activeSubs = libraries.filter(
    (l) => calculateDaysRemaining(l.subscription_expiry) > 0 && (l.subscription_status || '').toLowerCase() === 'active'
  ).length;
  const activeCodesCount = logins.filter((l) => l.is_active).length;

  // Strict Single-Screen Pagination Config
  const LIBS_PER_PAGE = isDesktop ? 7 : 6;
  const totalLibPages = Math.max(1, Math.ceil(filteredLibraries.length / LIBS_PER_PAGE));
  const safeLibPage = Math.min(libPage, totalLibPages - 1);
  const visibleLibraries = filteredLibraries.slice(
    safeLibPage * LIBS_PER_PAGE,
    safeLibPage * LIBS_PER_PAGE + LIBS_PER_PAGE
  );

  const CODES_PER_PAGE = isDesktop ? 4 : 3;
  const totalCodePages = Math.max(1, Math.ceil(filteredLogins.length / CODES_PER_PAGE));
  const safeCodePage = Math.min(codePage, totalCodePages - 1);
  const visibleLogins = filteredLogins.slice(
    safeCodePage * CODES_PER_PAGE,
    safeCodePage * CODES_PER_PAGE + CODES_PER_PAGE
  );

  const ALERTS_PER_PAGE = isDesktop ? 4 : 3;
  const totalAlertPages = Math.max(1, Math.ceil(attentionLibraries.length / ALERTS_PER_PAGE));
  const safeAlertPage = Math.min(alertPage, totalAlertPages - 1);
  const visibleAlerts = attentionLibraries.slice(
    safeAlertPage * ALERTS_PER_PAGE,
    safeAlertPage * ALERTS_PER_PAGE + ALERTS_PER_PAGE
  );

  // Single Manual Queue: Subscription Renewals / Expiring Today
  // Uses 12:00 AM (midnight) IST day boundary so morning outreach can be sent before 7:00 AM.
  interface RenewalAlert {
    key: string;
    student: Student;
    libraryName: string;
    venueType: VenueType;
    daysLeft: number;
  }

  interface OutreachAlertItem {
    key: string;
    student: Student;
    libraryName: string;
    venueType: VenueType;
    eventDateKey: string;
    daysAgo: number;
  }

  const getStudentCodeForAlert = (student: Pick<Student, 'id' | 'student_pin'>) => {
    const loginPin = logins.find((l) => l.role === 'student' && l.reference_id === student.id)?.code;
    if (loginPin && /^\d{4}$/.test(loginPin.trim())) return loginPin.trim();
    if (student.student_pin && /^\d{4}$/.test(student.student_pin.trim())) {
      return student.student_pin.trim();
    }
    return loginPin;
  };

  const todayIstDateKey = getIstDateTimeParts().dateKey;
  const libraryById = new Map<string, Library>();
  for (const lib of libraries) {
    libraryById.set(lib.id, lib);
    libraryById.set(String(lib.id || '').trim().toLowerCase(), lib);
  }
  const isAdmissionAlreadySent = (st: Student): boolean =>
    Boolean(localAdmissionSentMap[st.id]) || isJoinAlertSent(st);

  const getDismissedOutreachKey = (
    tab: 'expiring' | 'admissions' | 'renewals',
    st: Student,
    dateKey: string
  ): string => {
    const venueId = String(st.library_id || (st as any).venue_id || 'unknown')
      .trim()
      .toLowerCase();
    return `${venueId}:${tab}:${st.id}:${dateKey || 'na'}`;
  };

  const persistDismissedMap = (next: Record<string, string>) => {
    try {
      window.localStorage.setItem('eka_admin_dismissed_alerts_v1', JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  };

  const handleDismissOutreachCard = (dismissKey: string) => {
    playSound('pop');
    setDismissedOutreachMap((prev) => {
      const next = { ...prev, [dismissKey]: new Date().toISOString() };
      persistDismissedMap(next);
      return next;
    });
  };

  const handleRestoreOutreachCard = (dismissKey: string) => {
    playSound('pop');
    setDismissedOutreachMap((prev) => {
      if (!(dismissKey in prev)) return prev;
      const next = { ...prev };
      delete next[dismissKey];
      persistDismissedMap(next);
      return next;
    });
  };

  const handleRestoreDismissedForTab = (keys: string[]) => {
    if (keys.length === 0) return;
    playSound('pop');
    setDismissedOutreachMap((prev) => {
      const next = { ...prev };
      for (const k of keys) {
        delete next[k];
      }
      persistDismissedMap(next);
      return next;
    });
    setShowDismissedAlerts(false);
  };

  const getAlertLibrary = (st: Student): Library | undefined => {
    const rawLibKey = String(st.library_id || (st as any).venue_id || '').trim();
    return libraryById.get(rawLibKey) || libraryById.get(rawLibKey.toLowerCase());
  };

  const prepareAlertReceiptLink = (
    st: Student,
    lib: Library | undefined,
    venueType: 'library' | 'gym',
    receiptType: 'Admission Receipt' | 'Renewal Receipt',
    studentPin?: string
  ) => {
    const isGymVenue = venueType === 'gym';
    const receiptData = buildReceiptDataFromStudent({
      student: st,
      library: lib || null,
      overrides: {
        venueType,
        receiptType,
        studentPin: isGymVenue ? undefined : studentPin || undefined,
      },
    });
    const shortId = generateShortReceiptId(receiptData);
    const receiptUrl = `${getPublicAppOrigin()}/r/${encodeURIComponent(shortId)}`;
    return { receiptData, shortId, receiptUrl };
  };

  const renewalAlerts: RenewalAlert[] = [];
  const admissionAlerts: OutreachAlertItem[] = [];
  const recentRenewalAlerts: OutreachAlertItem[] = [];

  for (const st of allStudents) {
    if (isStudentExited(st)) continue;
    const rawLibKey = String(st.library_id || (st as any).venue_id || '').trim();
    const lib = libraryById.get(rawLibKey) || libraryById.get(rawLibKey.toLowerCase());
    const venueType = normalizeVenueType(lib?.venue_type);
    const libraryName = lib?.name || (venueType === 'gym' ? 'Gym Venue' : 'Study Library');

    // 1. Existing Expiring Today / Overdue queue (IST midnight boundary)
    if (isDueForMorningRenewalOutreach(st.subscription_end) && !isExpiringAlertDismissed(st)) {
      const daysLeft = getIstCalendarDaysRemaining(st.subscription_end) ?? 0;
      renewalAlerts.push({
        key: `renewal_${st.id}`,
        student: st,
        libraryName,
        venueType,
        daysLeft,
      });
    }

    // 2. New Admissions queue (safe IST date fallback: created_at -> joined_at -> admission_date -> [JOINED] -> subscription_start)
    const admissionDateKey = getStudentAdmissionIstDate(st);
    const rawAdmDaysAgo = admissionDateKey
      ? getIstDateDaysAgo(admissionDateKey, todayIstDateKey)
      : null;
    // Clamp -1 (e.g. tomorrow subscription_start or UTC/IST boundary skew) to 0 so new entries are never dropped
    const admDaysAgo =
      rawAdmDaysAgo !== null
        ? rawAdmDaysAgo < 0
          ? 0
          : rawAdmDaysAgo
        : 0;
    const matchesAdmissionWindow =
      admissionDaysWindow === 'unsent'
        ? !isAdmissionAlreadySent(st)
        : rawAdmDaysAgo === null
        ? true
        : admDaysAgo <= admissionDaysWindow;

    if (matchesAdmissionWindow) {
      admissionAlerts.push({
        key: `admission_${st.id}`,
        student: st,
        libraryName,
        venueType,
        eventDateKey: admissionDateKey || todayIstDateKey,
        daysAgo: admDaysAgo,
      });
    }

    // 3. Recent Renewals queue (IST day window)
    const renewalDateKey = getStudentRenewalIstDate(st);
    if (renewalDateKey) {
      const renDaysAgo = getIstDateDaysAgo(renewalDateKey, todayIstDateKey);
      if (renDaysAgo !== null && renDaysAgo >= 0 && renDaysAgo <= renewalDaysWindow) {
        recentRenewalAlerts.push({
          key: `recent_renewal_${st.id}`,
          student: st,
          libraryName,
          venueType,
          eventDateKey: renewalDateKey,
          daysAgo: renDaysAgo,
        });
      }
    }
  }

  // Overdue first (most overdue at top), then Expiring Today, then venue / name
  renewalAlerts.sort((a, b) => {
    if (a.daysLeft !== b.daysLeft) return a.daysLeft - b.daysLeft;
    const libDiff = a.libraryName.localeCompare(b.libraryName);
    if (libDiff !== 0) return libDiff;
    return (a.student.name || '').localeCompare(b.student.name || '');
  });

  // Newest admissions & renewals first, then venue / name
  const sortByNewestEvent = (a: OutreachAlertItem, b: OutreachAlertItem) => {
    if (a.daysAgo !== b.daysAgo) return a.daysAgo - b.daysAgo;
    const createdA = a.student.created_at || '';
    const createdB = b.student.created_at || '';
    if (createdA && createdB && createdA !== createdB) return createdB.localeCompare(createdA);
    const libDiff = a.libraryName.localeCompare(b.libraryName);
    if (libDiff !== 0) return libDiff;
    return (a.student.name || '').localeCompare(b.student.name || '');
  };
  admissionAlerts.sort(sortByNewestEvent);
  recentRenewalAlerts.sort(sortByNewestEvent);

  const getRenewalDismissKey = (a: RenewalAlert) =>
    getDismissedOutreachKey('expiring', a.student, a.student.subscription_end || todayIstDateKey);
  const getAdmissionDismissKey = (item: OutreachAlertItem) =>
    getDismissedOutreachKey('admissions', item.student, item.eventDateKey);
  const getRecentRenewalDismissKey = (item: OutreachAlertItem) =>
    getDismissedOutreachKey('renewals', item.student, item.eventDateKey);

  const dismissedRenewalKeys = renewalAlerts
    .map(getRenewalDismissKey)
    .filter((k) => Boolean(dismissedOutreachMap[k]));
  const dismissedAdmissionKeys = admissionAlerts
    .map(getAdmissionDismissKey)
    .filter((k) => Boolean(dismissedOutreachMap[k]));
  const dismissedRecentRenewalKeys = recentRenewalAlerts
    .map(getRecentRenewalDismissKey)
    .filter((k) => Boolean(dismissedOutreachMap[k]));

  const activeRenewalAlerts = renewalAlerts.filter(
    (a) => !dismissedOutreachMap[getRenewalDismissKey(a)]
  );
  const activeAdmissionAlerts = admissionAlerts.filter(
    (item) => !dismissedOutreachMap[getAdmissionDismissKey(item)]
  );
  const activeRecentRenewalAlerts = recentRenewalAlerts.filter(
    (item) => !dismissedOutreachMap[getRecentRenewalDismissKey(item)]
  );

  const totalDismissedInAlerts =
    dismissedRenewalKeys.length +
    dismissedAdmissionKeys.length +
    dismissedRecentRenewalKeys.length;

  const currentTabDismissedKeys =
    alertView === 'expiring'
      ? dismissedRenewalKeys
      : alertView === 'admissions'
      ? dismissedAdmissionKeys
      : alertView === 'renewals'
      ? dismissedRecentRenewalKeys
      : [];

  const studentAlertQuery = studentAlertSearch.trim().toLowerCase();
  const matchesAlertSearch = (st: Student, venueName: string) => {
    if (!studentAlertQuery) return true;
    return (
      (st.name || '').toLowerCase().includes(studentAlertQuery) ||
      (venueName || '').toLowerCase().includes(studentAlertQuery) ||
      (st.seat_number || '').toLowerCase().includes(studentAlertQuery) ||
      (st.shift || '').toLowerCase().includes(studentAlertQuery) ||
      (st.phone || '').includes(studentAlertQuery)
    );
  };

  const filteredRenewalAlerts = (showDismissedAlerts ? renewalAlerts : activeRenewalAlerts).filter(
    (a) => matchesAlertSearch(a.student, a.libraryName)
  );
  const filteredAdmissionAlerts = (
    showDismissedAlerts ? admissionAlerts : activeAdmissionAlerts
  ).filter((a) => matchesAlertSearch(a.student, a.libraryName));
  const filteredRecentRenewalAlerts = (
    showDismissedAlerts ? recentRenewalAlerts : activeRecentRenewalAlerts
  ).filter((a) => matchesAlertSearch(a.student, a.libraryName));

  // Mark a renewal reminder as sent via manual WhatsApp (persists [EXPIRING_SENT:<date>] in Supabase)
  const handleMarkRenewalAlertSent = async (student: Student) => {
    const tag = `EXPIRING_SENT:${student.subscription_end}`;
    const token = `[${tag}]`;
    let nextNotes = (student.notes || '')
      .replace(/\s*\[EXPIRING_SENT(?::[^\]]*)?\]/gi, '')
      .trim();
    nextNotes = nextNotes ? `${nextNotes} ${token}` : token;

    setAllStudents((prev) =>
      prev.map((s) => (s.id === student.id ? { ...s, notes: nextNotes } : s))
    );
    playSound('success');

    try {
      await dataService.markStudentAlertTag(student, tag);
    } catch (err: any) {
      setActionError(`Error updating renewal alert status: ${err.message}`);
    }
  };

  const handleMarkAdmissionAlertSent = async (student: Student) => {
    const nowIso = new Date().toISOString();
    const cleanedNotes = (student.notes || '')
      .replace(/\s*\[JOIN_SENT(?::[^\]]*)?\]/gi, '')
      .trim();
    const nextNotes = cleanedNotes ? `${cleanedNotes} [JOIN_SENT]` : '[JOIN_SENT]';

    setLocalAdmissionSentMap((prev) => {
      const next = { ...prev, [student.id]: nowIso };
      try {
        window.localStorage.setItem('eka_admin_admission_sent_v1', JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });

    setAllStudents((prev) =>
      prev.map((s) =>
        s.id === student.id
          ? { ...s, notes: nextNotes, admission_wa_sent_at: nowIso }
          : s
      )
    );
    playSound('success');

    try {
      await dataService.markStudentOutreachSent(student, 'admission');
    } catch (err: any) {
      setActionError(`Error updating admission sent status: ${err.message}`);
    }
  };

  const handleMarkRecentRenewalSent = async (student: Student, renewalDateKey?: string | null) => {
    const nowIso = new Date().toISOString();
    const tag = renewalDateKey ? `[RENEW_SENT:${renewalDateKey}]` : '[RENEW_SENT]';
    const cleanedNotes = (student.notes || '')
      .replace(/\s*\[RENEW_SENT(?::[^\]]*)?\]/gi, '')
      .trim();
    const nextNotes = cleanedNotes ? `${cleanedNotes} ${tag}` : tag;

    setAllStudents((prev) =>
      prev.map((s) =>
        s.id === student.id
          ? {
              ...s,
              notes: nextNotes,
              renewal_wa_sent_at: nowIso,
              ...(renewalDateKey ? { last_renewed_at: renewalDateKey } : {}),
            }
          : s
      )
    );
    playSound('success');

    try {
      await dataService.markStudentOutreachSent(student, 'renewal', renewalDateKey);
    } catch (err: any) {
      setActionError(`Error updating renewal sent status: ${err.message}`);
    }
  };

  // Mark done / dismiss from the morning queue without deleting the student record
  const handleAcknowledgeRenewalAlert = async (alert: RenewalAlert) => {
    const tag = `EXPIRING_ACK:${alert.student.subscription_end}`;
    const token = `[${tag}]`;
    const optimisticNotes = (alert.student.notes || '').includes(token)
      ? alert.student.notes || ''
      : alert.student.notes
      ? `${alert.student.notes} ${token}`
      : token;

    setAllStudents((prev) =>
      prev.map((s) => (s.id === alert.student.id ? { ...s, notes: optimisticNotes } : s))
    );
    playSound('pop');

    try {
      await dataService.markStudentAlertTag(alert.student, tag);
    } catch (err: any) {
      setActionError(`Error updating renewal alert status: ${err.message}`);
    }
  };

  const RENEWAL_ALERTS_PER_PAGE = isDesktop ? 7 : 5;
  const totalRenewalAlertPages = Math.max(1, Math.ceil(filteredRenewalAlerts.length / RENEWAL_ALERTS_PER_PAGE));
  const safeRenewalAlertPage = Math.min(renewalAlertPage, totalRenewalAlertPages - 1);
  const visibleRenewalAlerts = filteredRenewalAlerts.slice(
    safeRenewalAlertPage * RENEWAL_ALERTS_PER_PAGE,
    safeRenewalAlertPage * RENEWAL_ALERTS_PER_PAGE + RENEWAL_ALERTS_PER_PAGE
  );

  const totalAdmissionAlertPages = Math.max(1, Math.ceil(filteredAdmissionAlerts.length / RENEWAL_ALERTS_PER_PAGE));
  const safeAdmissionAlertPage = Math.min(admissionAlertPage, totalAdmissionAlertPages - 1);
  const visibleAdmissionAlerts = filteredAdmissionAlerts.slice(
    safeAdmissionAlertPage * RENEWAL_ALERTS_PER_PAGE,
    safeAdmissionAlertPage * RENEWAL_ALERTS_PER_PAGE + RENEWAL_ALERTS_PER_PAGE
  );

  const totalRecentRenewalPages = Math.max(1, Math.ceil(filteredRecentRenewalAlerts.length / RENEWAL_ALERTS_PER_PAGE));
  const safeRecentRenewalPage = Math.min(recentRenewalAlertPage, totalRecentRenewalPages - 1);
  const visibleRecentRenewalAlerts = filteredRecentRenewalAlerts.slice(
    safeRecentRenewalPage * RENEWAL_ALERTS_PER_PAGE,
    safeRecentRenewalPage * RENEWAL_ALERTS_PER_PAGE + RENEWAL_ALERTS_PER_PAGE
  );

  const totalAlertsCount =
    activeRenewalAlerts.length +
    activeAdmissionAlerts.length +
    activeRecentRenewalAlerts.length +
    attentionLibraries.length;

  // Helpers & Pagination for Dedicated Library Management Page
  const getStudentAccessCode = (studentId: string) => {
    const loginPin = logins.find((l) => l.role === 'student' && l.reference_id === studentId)?.code;
    if (loginPin) return loginPin;
    const stu =
      selectedLibStudents.find((s) => s.id === studentId) ||
      allStudents.find((s) => s.id === studentId);
    if (stu?.student_pin && /^\d{4}$/.test(stu.student_pin.trim())) {
      return stu.student_pin.trim();
    }
    return 'Not Issued';
  };

  const isNewlyAddedStudent = (st: Student) => {
    if (isStudentExited(st)) return false;
    const refDate = getStudentJoinedDate(st) || st.created_at || st.subscription_start;
    if (!refDate) return false;
    const diffDays = (Date.now() - new Date(refDate).getTime()) / (1000 * 60 * 60 * 24);
    return diffDays >= -1 && diffDays <= 7;
  };

  const expiringLibStudentsCount = selectedLibStudents.filter(
    (st) => !isStudentExited(st) && calculateDaysRemaining(st.subscription_end) <= 2
  ).length;
  const newLibStudentsCount = selectedLibStudents.filter((st) => isNewlyAddedStudent(st)).length;

  const filteredLibStudents = selectedLibStudents.filter((st) => {
    const code = getStudentAccessCode(st.id);
    const q = libStudentSearch.trim().toLowerCase();
    const matchesSearch =
      !q ||
      (st.name || '').toLowerCase().includes(q) ||
      (st.seat_number || '').toLowerCase().includes(q) ||
      (st.phone || '').toLowerCase().includes(q) ||
      (st.shift || '').toLowerCase().includes(q) ||
      code.toLowerCase().includes(q);

    if (!matchesSearch) return false;
    if (libStudentFilter === 'expiring') {
      return !isStudentExited(st) && calculateDaysRemaining(st.subscription_end) <= 2;
    }
    if (libStudentFilter === 'new') {
      return isNewlyAddedStudent(st);
    }
    return true;
  });

  const LIB_STUDENTS_PER_PAGE = isDesktop ? 10 : 6;
  const totalLibStudentPages = Math.max(1, Math.ceil(filteredLibStudents.length / LIB_STUDENTS_PER_PAGE));
  const safeLibStudentPage = Math.min(libStudentPage, totalLibStudentPages - 1);
  const visibleLibStudents = filteredLibStudents.slice(
    safeLibStudentPage * LIB_STUDENTS_PER_PAGE,
    safeLibStudentPage * LIB_STUDENTS_PER_PAGE + LIB_STUDENTS_PER_PAGE
  );

  const portalUrl = getQrScanBaseOrigin();

  const isDbConnected = isSupabaseConfigured();

  const navTabs: { id: AdminTab; label: string; icon: React.ComponentType<any>; badge?: number }[] = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'libraries', label: 'Venues', icon: Building2 },
    { id: 'alerts', label: 'Alerts', icon: Bell, badge: totalAlertsCount },
    { id: 'codes', label: 'Pins', icon: KeyRound },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  return (
    <div className="h-full flex flex-col overflow-hidden">
      {/* SINGLE-SCREEN CONTENT STAGE */}
      <div className="flex-1 min-h-0 overflow-hidden max-w-6xl w-full mx-auto px-3 sm:px-6 py-2.5 sm:py-5 flex flex-col justify-between gap-2.5">
        
        {/* Optional Inline Error Banner */}
        {actionError && (
          <div className="p-2.5 sm:p-3 rounded-xl bg-red-100 border border-red-300 text-red-800 text-xs font-bold flex items-start justify-between gap-2 shrink-0">
            <span className="break-words leading-snug flex-1">{actionError}</span>
            <div className="flex items-center gap-1.5 shrink-0">
              {!isDbConnected && onOpenSupabaseModal && (
                <button
                  type="button"
                  onClick={onOpenSupabaseModal}
                  className="px-2.5 py-1 rounded-lg bg-red-600 text-white font-black cursor-pointer whitespace-nowrap"
                >
                  DB Settings
                </button>
              )}
              <button
                type="button"
                onClick={() => setActionError(null)}
                className="px-2 py-1 rounded-lg bg-red-200 text-red-900 font-black cursor-pointer"
                aria-label="Dismiss error"
              >
                ✕
              </button>
            </div>
          </div>
        )}

        {venueEditSuccessToast && (
          <div className="p-2.5 sm:p-3 rounded-xl bg-emerald-50 border-2 border-emerald-200 text-emerald-800 text-xs font-bold flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span className="truncate">{venueEditSuccessToast}</span>
            </div>
            <button
              type="button"
              onClick={() => setVenueEditSuccessToast(null)}
              className="px-2 py-0.5 rounded-lg bg-emerald-100 text-emerald-800 font-black cursor-pointer shrink-0"
              aria-label="Dismiss notification"
            >
              ✕
            </button>
          </div>
        )}

        {/* TAB 1: OVERVIEW */}
        {activeTab === 'overview' && (
          <div className="flex-1 min-h-0 flex flex-col justify-between gap-2.5 sm:gap-4">
            {/* Compact Command Header */}
            <div className="bg-white p-3.5 sm:p-5 duo-card flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-2xl bg-[#ff9600] text-white flex items-center justify-center border-b-3 border-[#e08500] shrink-0">
                  <Shield className="w-5 h-5 sm:w-6 sm:h-6" />
                </div>
                <div className="min-w-0">
                  <h1 className="font-display text-base sm:text-xl font-black text-[#3c3c3c] truncate">
                    Ekā Admin Dashboard
                  </h1>
                  <p className="text-[11px] sm:text-xs font-semibold text-slate-500 truncate">
                    Ekā Master Network · Code {adminCode}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    loadData();
                    playSound('pop');
                  }}
                  className="p-2.5 rounded-xl duo-btn-white text-slate-700 cursor-pointer min-h-[40px] min-w-[40px] flex items-center justify-center"
                  title="Sync Database"
                >
                  <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
                </button>
                <button
                  type="button"
                  onClick={() => openAddLibraryModal('gym')}
                  className="px-3 py-2 rounded-xl text-xs font-black duo-btn-orange flex items-center gap-1.5 cursor-pointer uppercase min-h-[40px] whitespace-nowrap"
                >
                  <Dumbbell className="w-3.5 h-3.5" />
                  <span>Gym</span>
                </button>
                <button
                  type="button"
                  onClick={() => openAddLibraryModal('library')}
                  className="px-3.5 py-2 rounded-xl text-xs font-black duo-btn-green flex items-center gap-1.5 cursor-pointer uppercase min-h-[40px] whitespace-nowrap"
                >
                  <Plus className="w-4 h-4 stroke-[3]" />
                  <span>Library</span>
                </button>
              </div>
            </div>

            {/* 2x2 Compact KPI Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-4 shrink-0">
              <button
                type="button"
                onClick={() => handleSwitchTab('libraries')}
                className="bg-white p-3.5 sm:p-4 duo-card text-left cursor-pointer hover:border-[#58cc02] transition-colors flex flex-col justify-between"
              >
                <div className="flex items-center justify-between w-full">
                  <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                    Libraries
                  </span>
                  <Building2 className="w-4 h-4 text-[#58cc02]" />
                </div>
                <div className="font-display text-2xl sm:text-3xl font-black text-[#3c3c3c] tabular-nums mt-1">
                  {libraries.length}
                </div>
                <span className="text-[11px] font-bold text-[#46a302] truncate">
                  {activeSubs} active
                </span>
              </button>

              <div className="bg-white p-3.5 sm:p-4 duo-card flex flex-col justify-between">
                <div className="flex items-center justify-between w-full">
                  <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                    Total Seats
                  </span>
                  <Users className="w-4 h-4 text-[#1cb0f6]" />
                </div>
                <div className="font-display text-2xl sm:text-3xl font-black text-[#3c3c3c] tabular-nums mt-1">
                  {totalSeats}
                </div>
                <span className="text-[11px] font-bold text-slate-500 truncate">
                  Network capacity
                </span>
              </div>

              <button
                type="button"
                onClick={() => handleSwitchTab('codes')}
                className="bg-white p-3.5 sm:p-4 duo-card text-left cursor-pointer hover:border-[#ff9600] transition-colors flex flex-col justify-between"
              >
                <div className="flex items-center justify-between w-full">
                  <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                    Active Pins
                  </span>
                  <KeyRound className="w-4 h-4 text-[#ff9600]" />
                </div>
                <div className="font-display text-2xl sm:text-3xl font-black text-[#3c3c3c] tabular-nums mt-1">
                  {activeCodesCount}
                </div>
                <span className="text-[11px] font-bold text-[#e08500] truncate">
                  {logins.length} issued total
                </span>
              </button>

                <button
                  type="button"
                  onClick={() => {
                    setAlertView(activeRenewalAlerts.length > 0 ? 'expiring' : 'licenses');
                    handleSwitchTab('alerts');
                  }}
                  className={`p-3.5 sm:p-4 duo-card text-left cursor-pointer transition-colors flex flex-col justify-between ${
                    totalAlertsCount > 0 ? 'bg-amber-50 border-amber-300' : 'bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between w-full">
                    <span className="text-[10px] font-black uppercase tracking-wider text-amber-700">
                      Alerts &amp; Renewals
                    </span>
                    <Bell className="w-4 h-4 text-amber-600" />
                  </div>
                  <div className="font-display text-2xl sm:text-3xl font-black text-amber-900 tabular-nums mt-1">
                    {totalAlertsCount}
                  </div>
                  <span className="text-[11px] font-bold text-amber-700 truncate">
                    {activeRenewalAlerts.length > 0
                      ? `${activeRenewalAlerts.length} renewal${activeRenewalAlerts.length === 1 ? '' : 's'} · ${attentionLibraries.length} license`
                      : attentionLibraries.length > 0
                      ? `${attentionLibraries.length} license alert${attentionLibraries.length === 1 ? '' : 's'}`
                      : 'All clear'}
                  </span>
                </button>
              </div>

              {/* Bottom Sync / Quick Actions Panel (Fills remaining height cleanly) */}
              <div className="flex-1 min-h-0 bg-white p-4 sm:p-6 duo-card flex flex-col justify-between gap-2.5">
                {activeRenewalAlerts.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setAlertView('expiring');
                      handleSwitchTab('alerts');
                    }}
                    className="p-2.5 sm:p-3 rounded-2xl bg-amber-50 border-2 border-amber-200 hover:border-amber-400 flex items-center justify-between gap-2 text-left cursor-pointer transition-colors shrink-0"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-xl bg-[#ff9600] text-white flex items-center justify-center shrink-0">
                        <Clock className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-black text-amber-950 truncate">
                          {activeRenewalAlerts.length} Renewal{activeRenewalAlerts.length > 1 ? 's' : ''} Due Today
                        </div>
                        <div className="text-[10px] font-bold text-amber-800 truncate">
                          Manual WhatsApp outreach queue (from 12:00 AM IST)
                        </div>
                      </div>
                    </div>
                    <span className="px-2.5 py-1 rounded-xl text-[10px] font-black duo-btn-orange shrink-0 uppercase">
                      View
                    </span>
                  </button>
                )}

              <div className="flex items-center gap-3.5">
                <div className="w-14 h-14 rounded-2xl bg-[#FAFAFA] border-2 border-[#e5e5e5] flex items-center justify-center shrink-0">
                  <EkaSigmaIcon className="w-8 h-8" />
                </div>
                <div className="min-w-0">
                  <h2 className="font-display text-sm sm:text-base font-black text-[#3c3c3c] truncate">
                    Quick Network Actions
                  </h2>
                  <p className="text-[11px] sm:text-xs font-medium text-slate-500 line-clamp-2">
                    Register study libraries or gyms, issue access codes, send exit thank-you notes, or monitor license renewals.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <button
                  type="button"
                  onClick={() => openAddLibraryModal('library')}
                  className="py-3 px-3 rounded-2xl text-xs font-black duo-btn-green flex items-center justify-center gap-1.5 cursor-pointer uppercase min-h-[44px]"
                >
                  <Plus className="w-4 h-4 stroke-[3]" />
                  <span>Add Library</span>
                </button>
                <button
                  type="button"
                  onClick={() => openAddLibraryModal('gym')}
                  className="py-3 px-3 rounded-2xl text-xs font-black duo-btn-orange flex items-center justify-center gap-1.5 cursor-pointer uppercase min-h-[44px]"
                >
                  <Dumbbell className="w-4 h-4" />
                  <span>Add Gym</span>
                </button>
                <button
                  type="button"
                  onClick={openAddCodeModal}
                  className="py-3 px-3 rounded-2xl text-xs font-black duo-btn-blue flex items-center justify-center gap-1.5 cursor-pointer uppercase min-h-[44px]"
                >
                  <KeyRound className="w-4 h-4" />
                  <span>Issue Code</span>
                </button>
                <button
                  type="button"
                  onClick={openBulkQrModal}
                  className="py-3 px-3 rounded-2xl text-xs font-black duo-btn-purple flex items-center justify-center gap-1.5 cursor-pointer uppercase min-h-[44px]"
                >
                  <Layers className="w-4 h-4" />
                  <span>Bulk QR PDF</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: LIBRARIES DIRECTORY OR DEDICATED LIBRARY MANAGEMENT PAGE */}
        {activeTab === 'libraries' && selectedLibrary && (
          <div className="flex-1 min-h-0 flex flex-col justify-between gap-2">
            {/* Dedicated Library Header + Quick License Controls */}
            <div className="bg-white p-2.5 sm:p-3.5 duo-card flex flex-col gap-2 shrink-0">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    type="button"
                    onClick={() => {
                      playSound('pop');
                      setSelectedLibStudentDetail(null);
                      setSelectedLibrary(null);
                    }}
                    className="px-2.5 py-1.5 rounded-xl text-xs font-black duo-btn-white flex items-center gap-1 cursor-pointer shrink-0 min-h-[36px]"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    <span>Back</span>
                  </button>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <h2 className="font-display text-sm sm:text-base font-black text-[#3c3c3c] truncate leading-tight">
                        {selectedLibrary.name}
                      </h2>
                      <span
                        className={`px-1.5 py-0.5 rounded-md text-[9px] font-black uppercase shrink-0 ${
                          normalizeVenueType(selectedLibrary.venue_type) === 'gym'
                            ? 'bg-orange-100 text-orange-700'
                            : 'bg-sky-100 text-[#1899d6]'
                        }`}
                      >
                        {normalizeVenueType(selectedLibrary.venue_type) === 'gym' ? 'Gym' : 'Library'}
                      </span>
                    </div>
                    <p className="text-[10px] sm:text-[11px] font-semibold text-slate-500 truncate leading-tight mt-0.5 tabular-nums">
                      {(() => {
                        const isGymVenue = normalizeVenueType(selectedLibrary.venue_type) === 'gym';
                        if (isGymVenue) {
                          return `${selectedLibrary.location} · ${selectedLibStudents.length}/${selectedLibrary.total_seats} members`;
                        }
                        const occupiedDeskCount = new Set(
                          selectedLibStudents
                            .filter((s) => !isStudentExited(s))
                            .map((s) => normalizeSeatLabel(s.seat_number))
                            .filter(Boolean)
                        ).size;
                        return `${selectedLibrary.location} · ${occupiedDeskCount}/${selectedLibrary.total_seats} desks · ${selectedLibStudents.length} students`;
                      })()}
                    </p>
                  </div>
                </div>

                <div className="shrink-0 text-right flex flex-col items-end">
                  <span
                    className={`text-[10px] font-black uppercase leading-tight ${
                      (selectedLibrary.subscription_status || '').toLowerCase() === 'active'
                        ? 'text-[#46a302]'
                        : 'text-red-600'
                    }`}
                  >
                    {(selectedLibrary.subscription_status || '').toLowerCase() === 'active' ? 'Active' : 'Paused'}
                  </span>
                  <span className="text-[10px] font-semibold text-slate-500 whitespace-nowrap tabular-nums leading-tight mt-0.5">
                    Exp: {formatFriendlyDate(selectedLibrary.subscription_expiry)} ({calculateDaysRemaining(selectedLibrary.subscription_expiry)}d)
                  </span>
                </div>
              </div>

              {/* Clean Two-Row Responsive Action Controls Bar (zero horizontal overflow on mobile) */}
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 pt-1.5 border-t border-slate-100">
                {normalizeVenueType(selectedLibrary.venue_type) !== 'gym' ? (
                  <div className="grid grid-cols-2 sm:flex sm:items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        playSound('pop');
                        setQrSheetPreviewPage(0);
                        setQrSheetLibrary(selectedLibrary);
                      }}
                      className="px-2.5 py-1.5 rounded-xl text-[10px] font-black duo-btn-white text-[#1899d6] flex items-center justify-center gap-1 cursor-pointer min-h-[32px] whitespace-nowrap"
                    >
                      <QrCode className="w-3 h-3 shrink-0" />
                      <span>View QRs</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDownloadLibraryMasterQrPdf(selectedLibrary)}
                      disabled={downloadingMasterQrLibId === selectedLibrary.id}
                      className="px-2.5 py-1.5 rounded-xl text-[10px] font-black duo-btn-blue flex items-center justify-center gap-1 cursor-pointer min-h-[32px] whitespace-nowrap disabled:opacity-60"
                    >
                      {downloadingMasterQrLibId === selectedLibrary.id ? (
                        <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                      ) : (
                        <Download className="w-3 h-3 shrink-0" />
                      )}
                      <span>Master QR PDF</span>
                    </button>
                  </div>
                ) : (
                  <div className="text-[10px] font-bold text-slate-400">
                    Attendance &amp; QR disabled for Gym venues
                  </div>
                )}

                <div className="grid grid-cols-3 sm:flex sm:items-center gap-1.5">
                  <button
                    type="button"
                    disabled={updatingLibId === selectedLibrary.id}
                    onClick={() =>
                      handleToggleSubscriptionStatus(selectedLibrary.id, selectedLibrary.subscription_status)
                    }
                    className={`px-2.5 py-1.5 rounded-xl text-[10px] font-black flex items-center justify-center cursor-pointer min-h-[32px] whitespace-nowrap disabled:opacity-60 ${
                      (selectedLibrary.subscription_status || '').toLowerCase() === 'active'
                        ? 'duo-btn-red'
                        : 'duo-btn-green'
                    }`}
                  >
                    {(selectedLibrary.subscription_status || '').toLowerCase() === 'active'
                      ? 'Pause'
                      : 'Activate'}
                  </button>
                  <button
                    type="button"
                    disabled={updatingLibId === selectedLibrary.id}
                    onClick={() => handleExtendSubscription(selectedLibrary.id, 30)}
                    className="px-2.5 py-1.5 rounded-xl text-[10px] font-black duo-btn-green flex items-center justify-center cursor-pointer min-h-[32px] whitespace-nowrap disabled:opacity-60"
                  >
                    +30d
                  </button>
                  <button
                    type="button"
                    disabled={updatingLibId === selectedLibrary.id}
                    onClick={() => handleExtendSubscription(selectedLibrary.id, 90)}
                    className="px-2.5 py-1.5 rounded-xl text-[10px] font-black duo-btn-blue flex items-center justify-center cursor-pointer min-h-[32px] whitespace-nowrap disabled:opacity-60"
                  >
                    +90d
                  </button>
                </div>
              </div>
            </div>

            {/* Student Search & Filter Strip */}
            <div className="bg-white p-2.5 duo-card flex flex-col gap-1.5 shrink-0">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Search student, seat, phone, pin..."
                  value={libStudentSearch}
                  onChange={(e) => setLibStudentSearch(e.target.value)}
                  className="w-full pl-8 pr-3 py-1.5 rounded-xl border-2 border-[#e5e5e5] focus:border-[#1cb0f6] focus:outline-hidden text-xs font-bold bg-white"
                />
              </div>

              <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-xl">
                <button
                  type="button"
                  onClick={() => setLibStudentFilter('all')}
                  className={`flex-1 py-1 rounded-lg text-[10px] font-black transition-all cursor-pointer ${
                    libStudentFilter === 'all'
                      ? 'bg-white text-[#3c3c3c] shadow-xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  All ({selectedLibStudents.length})
                </button>
                <button
                  type="button"
                  onClick={() => setLibStudentFilter('expiring')}
                  className={`flex-1 py-1 rounded-lg text-[10px] font-black transition-all cursor-pointer ${
                    libStudentFilter === 'expiring'
                      ? 'bg-white text-amber-700 shadow-xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Expiring ≤2d ({expiringLibStudentsCount})
                </button>
                <button
                  type="button"
                  onClick={() => setLibStudentFilter('new')}
                  className={`flex-1 py-1 rounded-lg text-[10px] font-black transition-all cursor-pointer ${
                    libStudentFilter === 'new'
                      ? 'bg-white text-[#46a302] shadow-xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  New ({newLibStudentsCount})
                </button>
              </div>
            </div>

            {/* Compact Single-Line Enrolled Students List Stage */}
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              {loadingStudents ? (
                <div className="flex-1 bg-white p-6 duo-card flex flex-col items-center justify-center text-xs font-bold text-slate-400">
                  Loading enrolled students...
                </div>
              ) : filteredLibStudents.length === 0 ? (
                <div className="flex-1 bg-white p-6 duo-card flex flex-col items-center justify-center text-center">
                  <Users className="w-10 h-10 text-slate-300 mb-2" />
                  <h3 className="font-display text-sm font-black text-[#3c3c3c]">
                    {normalizeVenueType(selectedLibrary.venue_type) === 'gym'
                      ? selectedLibStudents.length === 0 ? 'No Members Assigned Yet' : 'No Matching Members'
                      : selectedLibStudents.length === 0 ? 'No Students Assigned Yet' : 'No Matching Students'}
                  </h3>
                  <p className="text-xs font-medium text-slate-500 mt-1 max-w-xs">
                    {selectedLibStudents.length === 0
                      ? normalizeVenueType(selectedLibrary.venue_type) === 'gym'
                        ? 'Members enrolled in this gym will appear here with plan details and manual WhatsApp actions.'
                        : 'Students enrolled in this library will appear here with 4-digit Student Pins and WhatsApp actions.'
                      : 'Try clearing your search or switching the filter tab.'}
                  </p>
                </div>
              ) : (
                <div className="flex-1 min-h-0 bg-white duo-card flex flex-col overflow-hidden">
                  {/* Slim Table Column Header */}
                  <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-100 flex items-center justify-between text-[10px] font-black uppercase tracking-wider text-slate-400 shrink-0">
                    <span>
                      {normalizeVenueType(selectedLibrary.venue_type) === 'gym'
                        ? `Member · Plan (${filteredLibStudents.length})`
                        : `Student · Seat · Shift (${filteredLibStudents.length})`}
                    </span>
                    <span>Status</span>
                  </div>

                  {/* Compact Single-Line Interactive Student Rows */}
                  <div className="divide-y divide-slate-100 flex-1 min-h-0 overflow-y-auto">
                    {visibleLibStudents.map((st) => {
                      const exited = isStudentExited(st);
                      const daysLeft = calculateDaysRemaining(st.subscription_end);
                      const isExpired = !exited && daysLeft < 0;
                      const isExpiringUrgent = !exited && daysLeft >= 0 && daysLeft <= 2;
                      const isNew = isNewlyAddedStudent(st);
                      const shortShift = (st.shift || '').split('(')[0].trim();

                      return (
                        <button
                          key={st.id}
                          type="button"
                          onClick={() => {
                            playSound('pop');
                            setCopiedStudentCode(false);
                            setSelectedLibStudentDetail(st);
                          }}
                          className={`w-full px-3 py-2 flex items-center justify-between gap-2 text-left cursor-pointer transition-colors min-h-[44px] group ${
                            isExpired
                              ? 'bg-red-50/40 hover:bg-red-50/80'
                              : isExpiringUrgent
                              ? 'bg-amber-50/40 hover:bg-amber-50/80'
                              : 'hover:bg-slate-50/90 active:bg-slate-100/80'
                          }`}
                        >
                          <div className="min-w-0 flex-1 flex items-center gap-1.5 overflow-hidden">
                            <span className="font-display text-xs sm:text-sm font-black text-[#3c3c3c] group-hover:text-[#1899d6] truncate">
                              {st.name}
                            </span>
                            {normalizeVenueType(selectedLibrary.venue_type) !== 'gym' && st.seat_number && (
                              <span
                                className={`font-mono text-[10px] font-black px-1.5 py-0.5 rounded-md shrink-0 whitespace-nowrap ${
                                  exited
                                    ? 'bg-slate-100 text-slate-500'
                                    : 'bg-sky-50 text-[#1899d6]'
                                }`}
                              >
                                #{st.seat_number}
                              </span>
                            )}
                            <span className="text-[10px] sm:text-[11px] font-semibold text-slate-400 truncate max-w-[74px] sm:max-w-[140px] shrink-0">
                              {shortShift}
                            </span>
                          </div>

                          <div className="shrink-0 flex items-center gap-1.5">
                            {exited ? (
                              <span className="px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-800 text-[10px] font-black uppercase whitespace-nowrap">
                                Exited
                              </span>
                            ) : isExpired ? (
                              <span className="inline-flex items-center gap-0.5 text-[10px] font-black text-red-600 uppercase whitespace-nowrap tabular-nums">
                                <AlertTriangle className="w-3 h-3 shrink-0" />
                                <span>Exp {Math.abs(daysLeft)}d</span>
                              </span>
                            ) : isExpiringUrgent ? (
                              <span className="inline-flex items-center gap-0.5 text-[10px] font-black text-amber-700 uppercase whitespace-nowrap tabular-nums">
                                <AlertTriangle className="w-3 h-3 shrink-0" />
                                <span>{daysLeft === 0 ? 'Due Today' : `${daysLeft}d left`}</span>
                              </span>
                            ) : (
                              <span className="text-[10px] font-black text-[#46a302] whitespace-nowrap tabular-nums">
                                {isNew ? 'New · ' : ''}
                                {daysLeft}d
                              </span>
                            )}
                            <ChevronRight className="w-3.5 h-3.5 text-slate-300 group-hover:text-[#1899d6] shrink-0" />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Pagination Footer for Enrolled Students */}
            {filteredLibStudents.length > LIB_STUDENTS_PER_PAGE && (
              <div className="bg-white px-3 py-1.5 duo-card flex items-center justify-between shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    playSound('pop');
                    setLibStudentPage((p) => Math.max(0, p - 1));
                  }}
                  disabled={safeLibStudentPage === 0}
                  className="px-3 py-1 rounded-xl text-xs font-black duo-btn-dark-green cursor-pointer flex items-center gap-1 min-h-[34px]"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>Prev</span>
                </button>
                <span className="text-[11px] font-black text-slate-500 tabular-nums">
                  Page {safeLibStudentPage + 1} / {totalLibStudentPages}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    playSound('pop');
                    setLibStudentPage((p) => Math.min(totalLibStudentPages - 1, p + 1));
                  }}
                  disabled={safeLibStudentPage >= totalLibStudentPages - 1}
                  className="px-3 py-1 rounded-xl text-xs font-black duo-btn-dark-green cursor-pointer flex items-center gap-1 min-h-[34px]"
                >
                  <span>Next</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        )}

        {/* TAB 2: LIBRARIES DIRECTORY (Compact High-Density List/Table, Non-Scrolling) */}
        {activeTab === 'libraries' && !selectedLibrary && (
          <div className="flex-1 min-h-0 flex flex-col justify-between gap-2">
            {/* Compact Search & Filter Toolbar */}
            <div className="bg-white p-2.5 duo-card flex flex-col gap-1.5 shrink-0">
              <div className="flex items-center gap-2">
                <div className="relative flex-1 min-w-0">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder="Search library, city, owner..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full pl-8 pr-3 py-1.5 rounded-xl border-2 border-[#e5e5e5] focus:border-[#58cc02] focus:outline-hidden text-xs font-bold bg-white"
                  />
                </div>
                <button
                  type="button"
                  onClick={openBulkQrModal}
                  className="px-3 py-1.5 rounded-xl text-xs font-black duo-btn-white text-[#1899d6] flex items-center gap-1.5 cursor-pointer uppercase shrink-0 min-h-[36px]"
                  title="Combine multiple libraries into a single paper-saving A4 Bulk QR PDF"
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>Bulk QR</span>
                </button>
                <button
                  type="button"
                  onClick={() => openAddLibraryModal('gym')}
                  className="px-2.5 py-1.5 rounded-xl text-xs font-black duo-btn-orange flex items-center gap-1 cursor-pointer uppercase shrink-0 min-h-[36px]"
                  title="Add a new Gym venue"
                >
                  <Dumbbell className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Gym</span>
                </button>
                <button
                  type="button"
                  onClick={() => openAddLibraryModal('library')}
                  className="px-3 py-1.5 rounded-xl text-xs font-black duo-btn-green flex items-center gap-1 cursor-pointer uppercase shrink-0 min-h-[36px]"
                  title="Add a new Library venue"
                >
                  <Plus className="w-3.5 h-3.5 stroke-[3]" />
                  <span className="hidden sm:inline">Library</span>
                </button>
              </div>

              <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-xl">
                {(['all', 'active', 'attention'] as const).map((status) => (
                  <button
                    key={status}
                    type="button"
                    onClick={() => setLibraryFilterStatus(status)}
                    className={`flex-1 py-1 rounded-lg text-[11px] font-black capitalize transition-all cursor-pointer ${
                      libraryFilterStatus === status
                        ? 'bg-white text-[#3c3c3c] shadow-xs'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    {status === 'attention' ? `Alerts (${attentionLibraries.length})` : status}
                  </button>
                ))}
              </div>
            </div>

            {/* High-Density Venue Table/List (5-6+ rows fit comfortably on 1 screen) */}
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              {filteredLibraries.length === 0 ? (
                <div className="flex-1 bg-white p-6 duo-card flex flex-col items-center justify-center text-center">
                  <div className="w-16 h-16 rounded-2xl bg-[#FAFAFA] border-2 border-[#e5e5e5] flex items-center justify-center mb-2.5">
                    <EkaSigmaIcon className="w-9 h-9" />
                  </div>
                  <h3 className="font-display text-base font-black text-[#3c3c3c]">
                    {libraries.length === 0 ? 'No Venues Registered' : 'No Matching Venues'}
                  </h3>
                  <p className="text-xs font-medium text-slate-500 mt-1 mb-4 max-w-xs">
                    {libraries.length === 0
                      ? 'Add your first study library or gym to generate an owner code.'
                      : 'Try clearing your search or status filter.'}
                  </p>
                  {libraries.length === 0 && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openAddLibraryModal('library')}
                        className="px-4 py-2.5 rounded-xl text-xs font-black duo-btn-green cursor-pointer uppercase"
                      >
                        Add Library
                      </button>
                      <button
                        type="button"
                        onClick={() => openAddLibraryModal('gym')}
                        className="px-4 py-2.5 rounded-xl text-xs font-black duo-btn-orange cursor-pointer uppercase"
                      >
                        Add Gym
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex-1 min-h-0 bg-white duo-card flex flex-col overflow-hidden">
                  {/* Slim Table Column Header */}
                  <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-100 flex items-center justify-between text-[10px] font-black uppercase tracking-wider text-slate-400 shrink-0">
                    <span>Venues ({filteredLibraries.length})</span>
                    <span>Actions</span>
                  </div>

                  {/* Compact Streamlined Rows */}
                  <div className="divide-y divide-slate-100 flex-1 min-h-0 overflow-hidden">
                    {visibleLibraries.map((lib) => {
                      const isGymVenue = normalizeVenueType(lib.venue_type) === 'gym';
                      const isInactive = (lib.subscription_status || '').toLowerCase() !== 'active';
                      const daysLeft = calculateDaysRemaining(lib.subscription_expiry);
                      const isExpired = daysLeft < 0;
                      const isExpiringSoon = daysLeft >= 0 && daysLeft <= 5;

                      return (
                        <div
                          key={lib.id}
                          className="px-3.5 py-2 flex items-center justify-between gap-2.5 hover:bg-slate-50/70 transition-colors"
                        >
                          <button
                            type="button"
                            onClick={() => handleOpenLibraryDetails(lib)}
                            className="min-w-0 flex-1 text-left cursor-pointer group"
                          >
                            <div className="flex items-center gap-1.5 min-w-0">
                              {isGymVenue ? (
                                <Dumbbell className="w-3.5 h-3.5 text-orange-500 shrink-0" />
                              ) : (
                                <Building2 className="w-3.5 h-3.5 text-[#1899d6] shrink-0" />
                              )}
                              <span className="font-display text-xs sm:text-sm font-black text-[#3c3c3c] group-hover:text-[#1899d6] truncate leading-tight">
                                {lib.name}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded-md text-[9px] font-black uppercase shrink-0 ${
                                  isGymVenue
                                    ? 'bg-orange-100 text-orange-700'
                                    : 'bg-sky-100 text-[#1899d6]'
                                }`}
                              >
                                {isGymVenue ? 'Gym' : 'Library'}
                              </span>
                            </div>
                            <div className="text-[10px] font-semibold text-slate-400 truncate leading-tight mt-0.5 tabular-nums">
                              <span>{lib.location}</span>
                              <span aria-hidden="true"> · </span>
                              <span>
                                {lib.total_seats} {isGymVenue ? 'cap.' : 'seats'}
                              </span>
                              <span aria-hidden="true"> · </span>
                              <span
                                className={`font-black ${
                                  isInactive || isExpired
                                    ? 'text-red-600'
                                    : isExpiringSoon
                                    ? 'text-amber-600'
                                    : 'text-[#46a302]'
                                }`}
                              >
                                {isInactive ? 'Inactive' : isExpired ? 'Expired' : `${daysLeft}d left`}
                              </span>
                            </div>
                          </button>

                          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
                            {!isGymVenue && (
                              <button
                                type="button"
                                onClick={() => {
                                  playSound('pop');
                                  setQrSheetPreviewPage(0);
                                  setQrSheetLibrary(lib);
                                }}
                                className="px-2 py-1.5 rounded-xl text-[11px] font-black duo-btn-white text-[#1899d6] flex items-center gap-1 cursor-pointer min-h-[34px]"
                                title={`View & Download Master QR PDF for ${lib.name}`}
                              >
                                <QrCode className="w-3.5 h-3.5" />
                                <span className="hidden sm:inline">QR</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleOpenEditVenue(lib)}
                              className="px-2 py-1.5 rounded-xl text-[11px] font-black duo-btn-white text-slate-700 hover:text-[#1899d6] flex items-center gap-1 cursor-pointer min-h-[34px]"
                              title={`View / Edit ${lib.name}`}
                              aria-label={`Edit ${lib.name}`}
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              <span className="hidden sm:inline">Edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenLibraryDetails(lib)}
                              className="px-2 sm:px-2.5 py-1.5 rounded-xl text-[11px] font-black duo-btn-blue flex items-center gap-0.5 cursor-pointer min-h-[34px]"
                            >
                              <span>Manage</span>
                              <ChevronRight className="w-3.5 h-3.5 hidden sm:inline" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setDeleteLibraryError(null);
                                setConfirmDeleteLib({ id: lib.id, name: lib.name });
                              }}
                              className="p-1.5 rounded-xl duo-btn-white text-red-500 hover:text-red-700 cursor-pointer min-h-[34px] min-w-[32px] sm:min-w-[34px] flex items-center justify-center"
                              title={`Delete ${lib.name}`}
                              aria-label={`Delete ${lib.name}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Compact Pagination Footer (shown when more than 1 page) */}
            {filteredLibraries.length > LIBS_PER_PAGE && (
              <div className="bg-white px-3 py-1.5 duo-card flex items-center justify-between shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    playSound('pop');
                    setLibPage((p) => Math.max(0, p - 1));
                  }}
                  disabled={safeLibPage === 0}
                  className="px-3 py-1 rounded-xl text-xs font-black duo-btn-dark-green cursor-pointer flex items-center gap-1 min-h-[34px]"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>Prev</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    playSound('pop');
                    setLibPage((p) => Math.min(totalLibPages - 1, p + 1));
                  }}
                  disabled={safeLibPage >= totalLibPages - 1}
                  className="px-3 py-1 rounded-xl text-xs font-black duo-btn-dark-green cursor-pointer flex items-center gap-1 min-h-[34px]"
                >
                  <span>Next</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        )}

        {/* TAB 3: ACCESS CODES (Paginated, Non-Scrolling) */}
        {activeTab === 'codes' && (
          <div className="flex-1 min-h-0 flex flex-col justify-between gap-2.5">
            {/* Search & Role Filter Toolbar */}
            <div className="bg-white p-3 duo-card flex flex-col gap-2 shrink-0">
              <div className="flex items-center gap-2">
                <div className="relative flex-1 min-w-0">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder="Search pin..."
                    value={codeSearchQuery}
                    onChange={(e) => setCodeSearchQuery(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 rounded-xl border-2 border-[#e5e5e5] focus:border-[#58cc02] focus:outline-hidden text-xs font-bold bg-white"
                  />
                </div>
                <button
                  type="button"
                  onClick={openAddCodeModal}
                  className="px-3 py-2 rounded-xl text-xs font-black duo-btn-green flex items-center gap-1 cursor-pointer uppercase shrink-0 min-h-[40px]"
                >
                  <Plus className="w-4 h-4 stroke-[3]" />
                  <span>New</span>
                </button>
              </div>

              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl">
                {(['all', 'admin', 'owner', 'student'] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setCodeFilterRole(r)}
                    className={`flex-1 py-1.5 rounded-lg text-[11px] font-black uppercase transition-all cursor-pointer ${
                      codeFilterRole === r
                        ? 'bg-white text-[#3c3c3c] shadow-xs'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    {r === 'student' ? 'Student Pin' : r}
                  </button>
                ))}
              </div>
            </div>

            {/* Paginated Codes List (Fits 4 compact rows cleanly on 1 screen) */}
            <div className="flex-1 min-h-0 flex flex-col justify-start gap-2 overflow-hidden">
              {filteredLogins.length === 0 ? (
                <div className="flex-1 bg-white p-6 duo-card flex flex-col items-center justify-center text-center">
                  <KeyRound className="w-10 h-10 text-slate-300 mb-2" />
                  <p className="text-xs font-bold text-slate-500">No matching Student Pins or codes found.</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 flex-1 min-h-0 content-start">
                  {visibleLogins.map((item) => (
                    <div
                      key={item.code}
                      className="bg-white p-3 duo-card flex items-center justify-between gap-2.5"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="font-display font-black text-sm text-[#3c3c3c] tracking-wide truncate">
                            {item.role === 'student' ? (item.student_pin || item.code) : item.code}
                          </span>
                          <span
                            className={`text-[10px] font-black uppercase ${
                              item.role === 'admin'
                                ? 'text-[#e08500]'
                                : item.role === 'owner'
                                ? 'text-[#1899d6]'
                                : 'text-[#46a302]'
                            }`}
                          >
                            · {item.role === 'student' ? 'Student Pin' : item.role}
                          </span>
                        </div>
                        <p className="text-[11px] font-mono text-slate-500 truncate mt-0.5">
                          Ref: {item.reference_id || 'None'}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleToggleCode(item.code, item.is_active)}
                          className={`px-2.5 py-1.5 rounded-xl text-[11px] font-black cursor-pointer min-h-[36px] ${
                            item.is_active
                              ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
                              : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                          }`}
                        >
                          {item.is_active ? 'Active' : 'Off'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDeleteCodeError(null);
                            setConfirmDeleteCode(item.code);
                          }}
                          className="p-1.5 rounded-xl duo-btn-white text-red-500 hover:text-red-700 cursor-pointer min-h-[36px] min-w-[36px] flex items-center justify-center"
                          title="Delete Code"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Pagination Footer */}
            {filteredLogins.length > 0 && (
              <div className="bg-white px-3 py-2 duo-card flex items-center justify-between shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    playSound('pop');
                    setCodePage((p) => Math.max(0, p - 1));
                  }}
                  disabled={safeCodePage === 0}
                  className="px-3.5 py-1.5 rounded-xl text-xs font-black duo-btn-dark-green cursor-pointer flex items-center gap-1 min-h-[36px]"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span>Prev</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    playSound('pop');
                    setCodePage((p) => Math.min(totalCodePages - 1, p + 1));
                  }}
                  disabled={safeCodePage >= totalCodePages - 1}
                  className="px-3.5 py-1.5 rounded-xl text-xs font-black duo-btn-dark-green cursor-pointer flex items-center gap-1 min-h-[36px]"
                >
                  <span>Next</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        )}

        {/* TAB 3: ALERTS & RENEWALS PANEL (MANUAL WORKFLOW ONLY) */}
        {activeTab === 'alerts' && (
          <div className="flex-1 min-h-0 flex flex-col justify-between gap-2.5">
            <div className="bg-white p-3 duo-card flex flex-col gap-2 shrink-0">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-[#ff9600]/15 text-[#e08500] flex items-center justify-center shrink-0">
                    <Bell className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="font-display text-sm sm:text-base font-black text-[#3c3c3c] truncate">
                      Alerts &amp; Renewals ({totalAlertsCount})
                    </h2>
                    <p className="text-[10px] sm:text-[11px] font-semibold text-slate-500">
                      Manual <span className="font-mono">wa.me</span> outreach from 12:00 AM IST · If Android opens WhatsApp Business instead of WhatsApp, update your phone&apos;s default link handler (not Ekā).
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {totalDismissedInAlerts > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        playSound('pop');
                        setShowDismissedAlerts((prev) => !prev);
                      }}
                      className={`px-2.5 py-1.5 rounded-xl text-[10px] font-black border cursor-pointer shrink-0 min-h-[36px] inline-flex items-center gap-1 transition-colors whitespace-nowrap ${
                        showDismissedAlerts
                          ? 'bg-slate-800 text-white border-slate-800'
                          : 'bg-slate-50 hover:bg-slate-100 text-slate-600 border-slate-200'
                      }`}
                      title={
                        showDismissedAlerts
                          ? 'Hide dismissed cards from active lists'
                          : 'Show dismissed cards to restore them'
                      }
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>
                        {showDismissedAlerts
                          ? `Hide dismissed (${totalDismissedInAlerts})`
                          : `Show dismissed (${totalDismissedInAlerts})`}
                      </span>
                    </button>
                  )}
                  {showDismissedAlerts && currentTabDismissedKeys.length > 0 && (
                    <button
                      type="button"
                      onClick={() => handleRestoreDismissedForTab(currentTabDismissedKeys)}
                      className="px-2.5 py-1.5 rounded-xl text-[10px] font-black bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 cursor-pointer shrink-0 min-h-[36px] inline-flex items-center gap-1 transition-colors whitespace-nowrap"
                      title="Restore all dismissed cards in this tab"
                    >
                      <span>Restore all ({currentTabDismissedKeys.length})</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      loadData();
                      playSound('pop');
                    }}
                    className="p-2 rounded-xl duo-btn-white text-slate-700 cursor-pointer shrink-0 min-h-[36px] min-w-[36px] flex items-center justify-center"
                    title="Refresh Alerts"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 p-1 bg-slate-100 rounded-xl">
                <button
                  type="button"
                  onClick={() => setAlertView('expiring')}
                  className={`py-1.5 px-2 rounded-lg text-[11px] font-black transition-all cursor-pointer truncate ${
                    alertView === 'expiring'
                      ? 'bg-white text-[#e08500] shadow-xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Expiring ({activeRenewalAlerts.length})
                </button>
                <button
                  type="button"
                  onClick={() => setAlertView('admissions')}
                  className={`py-1.5 px-2 rounded-lg text-[11px] font-black transition-all cursor-pointer truncate ${
                    alertView === 'admissions'
                      ? 'bg-white text-[#1899d6] shadow-xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  New Admissions ({activeAdmissionAlerts.length})
                </button>
                <button
                  type="button"
                  onClick={() => setAlertView('renewals')}
                  className={`py-1.5 px-2 rounded-lg text-[11px] font-black transition-all cursor-pointer truncate ${
                    alertView === 'renewals'
                      ? 'bg-white text-[#46a302] shadow-xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Renewals ({activeRecentRenewalAlerts.length})
                </button>
                <button
                  type="button"
                  onClick={() => setAlertView('licenses')}
                  className={`py-1.5 px-2 rounded-lg text-[11px] font-black transition-all cursor-pointer truncate ${
                    alertView === 'licenses'
                      ? 'bg-white text-[#3c3c3c] shadow-xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Licenses ({attentionLibraries.length})
                </button>
              </div>
            </div>

            {/* Single Manual List: Subscription Renewals / Expiring Today (Midnight IST Day Boundary) */}
            {alertView === 'expiring' && (
              <>
                <div className="flex-1 min-h-0 flex flex-col justify-start overflow-hidden">
                  <div className="flex-1 min-h-0 bg-white duo-card flex flex-col overflow-hidden">
                    <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2 shrink-0">
                      <div className="min-w-0">
                        <div className="text-xs font-black text-[#3c3c3c] truncate">
                          Subscription Renewals / Expiring Today
                        </div>
                        <div className="text-[10px] font-bold text-slate-500 flex items-center gap-1.5 flex-wrap tabular-nums">
                          <span className="inline-flex items-center gap-1 text-amber-700">
                            <Clock className="w-3 h-3" />
                            <span>From 12:00 AM IST ({formatFriendlyDate(todayIstDateKey)})</span>
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{filteredRenewalAlerts.length} due</span>
                        </div>
                      </div>

                      {(activeRenewalAlerts.length > 0 || (showDismissedAlerts && renewalAlerts.length > 0)) && (
                        <div className="relative w-full sm:w-56 shrink-0">
                          <Search className="w-3 h-3 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            value={studentAlertSearch}
                            onChange={(e) => setStudentAlertSearch(e.target.value)}
                            placeholder="Search name, venue, plan..."
                            aria-label="Search expiring subscriptions"
                            className="w-full pl-7 pr-7 py-1.5 rounded-lg border border-slate-200 bg-white focus:border-[#1cb0f6] focus:outline-hidden text-[11px] font-bold text-slate-700"
                          />
                          {studentAlertSearch && (
                            <button
                              type="button"
                              onClick={() => setStudentAlertSearch('')}
                              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                              aria-label="Clear search"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {filteredRenewalAlerts.length === 0 ? (
                      <div className="flex-1 p-6 flex flex-col items-center justify-center text-center">
                        <CheckCircle2 className="w-10 h-10 text-[#58cc02] mb-2" />
                        <h3 className="font-display text-base font-black text-[#3c3c3c]">
                          {studentAlertQuery
                            ? 'No Matching Renewals'
                            : 'All Caught Up for Today'}
                        </h3>
                        <p className="text-xs font-medium text-slate-500 mt-1 max-w-xs">
                          {studentAlertQuery
                            ? 'Try another name, venue, seat/plan, or phone.'
                            : 'No active subscriptions are expiring today (from 12:00 AM IST) or overdue for manual follow-up.'}
                        </p>
                        {studentAlertQuery && (
                          <button
                            type="button"
                            onClick={() => setStudentAlertSearch('')}
                            className="mt-3 px-3.5 py-1.5 rounded-xl text-xs font-black duo-btn-white cursor-pointer"
                          >
                            Clear Search
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100 flex-1 min-h-0 overflow-y-auto">
                        {visibleRenewalAlerts.map((alert) => {
                          const st = alert.student;
                          const isGym = alert.venueType === 'gym';
                          const lib = getAlertLibrary(st);
                          const libraryCode = isGym
                            ? undefined
                            : (lib?.attendance_code || lib?.slug || st.library_id || '').trim() || undefined;
                          const studentPin = isGym ? undefined : getStudentCodeForAlert(st);
                          const isOverdue = alert.daysLeft < 0;
                          const badgeText = isOverdue
                            ? `OVERDUE ${Math.abs(alert.daysLeft)}D`
                            : 'EXPIRES TODAY';
                          const badgeClass = isOverdue
                            ? 'bg-rose-100 text-rose-700 border-rose-200'
                            : 'bg-amber-100 text-amber-800 border-amber-200';
                          const defaultMessage = buildStudentReminderMessage(
                            st.name,
                            alert.libraryName,
                            isGym ? '' : st.seat_number,
                            st.subscription_end,
                            alert.daysLeft,
                            studentPin,
                            alert.venueType,
                            libraryCode
                          );
                          const waUrl = generateWhatsAppToPhoneUrl(st.phone, defaultMessage);
                          const shiftShort = (st.shift || '').split('(')[0].trim();
                          const alreadySent = isExpiringAlertSent(st);
                          const dismissKey = getRenewalDismissKey(alert);
                          const isDismissed = Boolean(dismissedOutreachMap[dismissKey]);

                          return (
                            <div
                              key={alert.key}
                              className={`px-3.5 py-2.5 flex items-center justify-between gap-2.5 hover:bg-slate-50/80 transition-colors ${
                                isDismissed ? 'bg-slate-50/70 opacity-75' : ''
                              }`}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                                  <span className="font-display text-xs sm:text-sm font-black text-[#3c3c3c] truncate leading-tight">
                                    {st.name}
                                  </span>
                                  {isGym && (
                                    <span className="px-1.5 py-0.5 rounded-md border bg-slate-100 text-slate-700 border-slate-200 text-[9px] font-black uppercase tracking-tight shrink-0">
                                      GYM
                                    </span>
                                  )}
                                  <span
                                    className={`px-1.5 py-0.5 rounded-md border text-[9px] font-black uppercase tracking-tight shrink-0 ${badgeClass}`}
                                  >
                                    {badgeText}
                                  </span>
                                  {alreadySent && (
                                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md border bg-emerald-50 text-emerald-700 border-emerald-200 text-[9px] font-black uppercase tracking-tight shrink-0">
                                      <Check className="w-2.5 h-2.5 stroke-[3]" />
                                      SENT
                                    </span>
                                  )}
                                  {isDismissed && (
                                    <span className="px-1.5 py-0.5 rounded-md border bg-slate-100 text-slate-600 border-slate-300 text-[9px] font-black uppercase tracking-tight shrink-0">
                                      DISMISSED
                                    </span>
                                  )}
                                </div>

                                <div className="text-[10px] sm:text-[11px] font-semibold text-slate-500 truncate leading-tight mt-0.5 tabular-nums">
                                  <span className="font-bold text-slate-600">{alert.libraryName}</span>
                                  {!isGym && st.seat_number && (
                                    <>
                                      <span aria-hidden="true"> · </span>
                                      <span>Seat #{st.seat_number}</span>
                                    </>
                                  )}
                                  {shiftShort && (
                                    <>
                                      <span aria-hidden="true"> · </span>
                                      <span>{shiftShort}</span>
                                    </>
                                  )}
                                  <span aria-hidden="true"> · </span>
                                  <span>Ends {formatFriendlyDate(st.subscription_end)}</span>
                                </div>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    playSound('pop');
                                    setEditStudentAlertText(defaultMessage);
                                    setSelectedStudentAlertModal({
                                      kind: 'expiring',
                                      student: st,
                                      libraryName: alert.libraryName,
                                      venueType: alert.venueType,
                                      badgeText,
                                      badgeClass,
                                      defaultMessage,
                                    });
                                  }}
                                  className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 hover:text-slate-950 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                                  title="Preview & edit WhatsApp reminder"
                                  aria-label={`Preview or edit message for ${st.name}`}
                                >
                                  <Eye className="w-4 h-4" />
                                </button>

                                <a
                                  {...getWhatsAppLinkProps(waUrl)}
                                  onClick={() => void handleMarkRenewalAlertSent(st)}
                                  className={
                                    alreadySent
                                      ? 'h-8 px-2.5 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] sm:text-[11px] font-black shadow-xs inline-flex items-center justify-center gap-1 cursor-pointer transition-transform active:scale-95 shrink-0 whitespace-nowrap'
                                      : 'h-8 px-2.5 rounded-full bg-[#25D366] hover:bg-[#1ebe5a] text-white text-[10px] sm:text-[11px] font-black shadow-xs inline-flex items-center justify-center gap-1 cursor-pointer transition-transform active:scale-95 shrink-0 whitespace-nowrap'
                                  }
                                  title={
                                    alreadySent
                                      ? `Send reminder again via WhatsApp to ${st.name}`
                                      : `Send manual WhatsApp reminder to ${st.name}`
                                  }
                                  aria-label={
                                    alreadySent
                                      ? `Send again WhatsApp to ${st.name}`
                                      : `Send WhatsApp to ${st.name}`
                                  }
                                >
                                  {alreadySent ? (
                                    <>
                                      <RotateCcw className="w-3 h-3 stroke-[2.5]" />
                                      <span className="hidden sm:inline">Send Again</span>
                                    </>
                                  ) : (
                                    <>
                                      <MessageCircle className="w-3.5 h-3.5 stroke-[2.5]" />
                                      <span className="hidden sm:inline">WhatsApp</span>
                                    </>
                                  )}
                                </a>

                                <button
                                  type="button"
                                  onClick={() => void handleAcknowledgeRenewalAlert(alert)}
                                  className="w-8 h-8 rounded-full bg-white hover:bg-emerald-50 text-slate-500 hover:text-emerald-700 border border-slate-200 flex items-center justify-center cursor-pointer shrink-0 transition-colors"
                                  title="Mark done (keep active)"
                                  aria-label={`Mark done for ${st.name}`}
                                >
                                  <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                                </button>

                                <button
                                  type="button"
                                  onClick={() => {
                                    playSound('pop');
                                    setExpireStudentError(null);
                                    setConfirmExpireStudent({
                                      student: st,
                                      libraryName: alert.libraryName,
                                    });
                                  }}
                                  className="w-8 h-8 rounded-full bg-white hover:bg-rose-50 text-slate-500 hover:text-rose-600 border border-slate-200 flex items-center justify-center cursor-pointer shrink-0 transition-colors"
                                  title={isGym ? 'Expire membership' : 'Expire subscription & vacate seat'}
                                  aria-label={`Expire subscription for ${st.name}`}
                                >
                                  <UserX className="w-3.5 h-3.5" />
                                </button>

                                {isDismissed ? (
                                  <button
                                    type="button"
                                    onClick={() => handleRestoreOutreachCard(dismissKey)}
                                    className="w-8 h-8 rounded-full bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 flex items-center justify-center cursor-pointer shrink-0 transition-colors"
                                    title={`Restore ${st.name} to active queue`}
                                    aria-label={`Restore ${st.name} to active queue`}
                                  >
                                    <RotateCcw className="w-3.5 h-3.5" />
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => handleDismissOutreachCard(dismissKey)}
                                    className="w-8 h-8 rounded-full bg-white hover:bg-slate-100 text-slate-400 hover:text-slate-700 border border-slate-200 flex items-center justify-center cursor-pointer shrink-0 transition-colors"
                                    title={`Dismiss ${st.name} from queue (keeps record intact)`}
                                    aria-label={`Dismiss ${st.name} from queue`}
                                  >
                                    <X className="w-3.5 h-3.5 stroke-[2.5]" />
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                {filteredRenewalAlerts.length > RENEWAL_ALERTS_PER_PAGE && (
                  <div className="bg-white px-3 py-1.5 duo-card flex items-center justify-between gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        playSound('pop');
                        setRenewalAlertPage((p) => Math.max(0, p - 1));
                      }}
                      disabled={safeRenewalAlertPage === 0}
                      className="px-3 py-1 rounded-xl text-xs font-black duo-btn-dark-green cursor-pointer flex items-center gap-1 min-h-[34px]"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      <span>Prev</span>
                    </button>
                    <span className="text-[11px] font-black text-slate-500 tabular-nums">
                      Page {safeRenewalAlertPage + 1} of {totalRenewalAlertPages} · {filteredRenewalAlerts.length}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        playSound('pop');
                        setRenewalAlertPage((p) => Math.min(totalRenewalAlertPages - 1, p + 1));
                      }}
                      disabled={safeRenewalAlertPage >= totalRenewalAlertPages - 1}
                      className="px-3 py-1 rounded-xl text-xs font-black duo-btn-dark-green cursor-pointer flex items-center gap-1 min-h-[34px]"
                    >
                      <span>Next</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </>
            )}

            {/* New Admissions Outreach Queue (IST Date Window) */}
            {alertView === 'admissions' && (
              <>
                <div className="flex-1 min-h-0 flex flex-col justify-start overflow-hidden">
                  <div className="flex-1 min-h-0 bg-white duo-card flex flex-col overflow-hidden">
                    <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2 shrink-0">
                      <div className="min-w-0">
                        <div className="text-xs font-black text-[#3c3c3c] truncate">
                          New Admissions Outreach
                        </div>
                        <div className="text-[10px] font-bold text-slate-500 flex items-center gap-1.5 flex-wrap tabular-nums">
                          <span className="inline-flex items-center gap-1 text-sky-700">
                            <Clock className="w-3 h-3" />
                            <span>
                              {admissionDaysWindow === 'unsent'
                                ? 'All Unsent Welcome Messages'
                                : admissionDaysWindow === 0
                                ? `IST Today (${formatFriendlyDate(todayIstDateKey)})`
                                : `Last ${admissionDaysWindow} Days (IST)`}
                            </span>
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{filteredAdmissionAlerts.length} joined</span>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 flex-wrap sm:flex-nowrap shrink-0">
                        <div className="inline-flex items-center gap-0.5 p-0.5 bg-white border border-slate-200 rounded-lg">
                          {([0, 7, 30, 'unsent'] as const).map((win) => (
                            <button
                              key={String(win)}
                              type="button"
                              onClick={() => {
                                playSound('pop');
                                setAdmissionDaysWindow(win);
                              }}
                              className={`px-2 py-1 rounded-md text-[10px] font-black cursor-pointer whitespace-nowrap transition-colors ${
                                admissionDaysWindow === win
                                  ? 'bg-[#1cb0f6] text-white'
                                  : 'text-slate-500 hover:text-slate-800'
                              }`}
                            >
                              {win === 0 ? 'Today' : win === 'unsent' ? 'Unsent' : `${win}d`}
                            </button>
                          ))}
                        </div>

                        <div className="relative w-full sm:w-44 shrink-0">
                          <Search className="w-3 h-3 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            value={studentAlertSearch}
                            onChange={(e) => setStudentAlertSearch(e.target.value)}
                            placeholder="Search admissions..."
                            aria-label="Search new admissions"
                            className="w-full pl-7 pr-6 py-1 rounded-lg border border-slate-200 bg-white focus:border-[#1cb0f6] focus:outline-hidden text-[11px] font-bold text-slate-700"
                          />
                          {studentAlertSearch && (
                            <button
                              type="button"
                              onClick={() => setStudentAlertSearch('')}
                              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                              aria-label="Clear search"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>

                    {filteredAdmissionAlerts.length === 0 ? (
                      <div className="flex-1 p-6 flex flex-col items-center justify-center text-center">
                        <CheckCircle2 className="w-10 h-10 text-[#1cb0f6] mb-2" />
                        <h3 className="font-display text-base font-black text-[#3c3c3c]">
                          {studentAlertQuery
                            ? 'No Matching Admissions'
                            : admissionDaysWindow === 'unsent'
                            ? 'All Welcome Messages Sent'
                            : 'No New Admissions Yet'}
                        </h3>
                        <p className="text-xs font-medium text-slate-500 mt-1 max-w-xs">
                          {studentAlertQuery
                            ? 'Try another name, venue, plan, or phone.'
                            : admissionDaysWindow === 'unsent'
                            ? 'Every active student or member has already been marked Sent.'
                            : admissionDaysWindow === 0
                            ? 'No new members or students added today (IST). Switch to 7d, 30d, or Unsent to view recent admissions.'
                            : `No new admissions found in the last ${admissionDaysWindow} days (IST). Try 30d or Unsent.`}
                        </p>
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100 flex-1 min-h-0 overflow-y-auto">
                        {visibleAdmissionAlerts.map((item) => {
                          const st = item.student;
                          const isGym = item.venueType === 'gym';
                          const lib = getAlertLibrary(st);
                          const libraryCode = isGym
                            ? undefined
                            : (lib?.attendance_code || lib?.slug || st.library_id || '').trim() || undefined;
                          const studentPin = isGym ? undefined : getStudentCodeForAlert(st);
                          const preparedReceipt = prepareAlertReceiptLink(
                            st,
                            lib,
                            item.venueType,
                            'Admission Receipt',
                            studentPin
                          );
                          const badgeText =
                            item.daysAgo === 0 ? 'JOINED TODAY' : `JOINED ${item.daysAgo}D AGO`;
                          const badgeClass = 'bg-sky-100 text-sky-800 border-sky-200';
                          const defaultMessage = buildStudentJoiningMessage(
                            st.name,
                            item.libraryName,
                            isGym ? '' : st.seat_number,
                            st.shift || '',
                            st.subscription_end,
                            studentPin,
                            item.venueType,
                            libraryCode,
                            preparedReceipt.receiptUrl
                          );
                          const waUrl = generateWhatsAppToPhoneUrl(st.phone, defaultMessage);
                          const shiftShort = (st.shift || '').split('(')[0].trim();
                          const alreadySent = isAdmissionAlreadySent(st);
                          const dismissKey = getAdmissionDismissKey(item);
                          const isDismissed = Boolean(dismissedOutreachMap[dismissKey]);

                          return (
                            <div
                              key={item.key}
                              className={`px-3.5 py-2.5 flex items-center justify-between gap-2.5 hover:bg-slate-50/80 transition-colors ${
                                isDismissed ? 'bg-slate-50/70 opacity-75' : ''
                              }`}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                                  <span className="font-display text-xs sm:text-sm font-black text-[#3c3c3c] truncate leading-tight">
                                    {st.name}
                                  </span>
                                  {isGym && (
                                    <span className="px-1.5 py-0.5 rounded-md border bg-slate-100 text-slate-700 border-slate-200 text-[9px] font-black uppercase tracking-tight shrink-0">
                                      GYM
                                    </span>
                                  )}
                                  <span
                                    className={`px-1.5 py-0.5 rounded-md border text-[9px] font-black uppercase tracking-tight shrink-0 ${badgeClass}`}
                                  >
                                    {badgeText}
                                  </span>
                                  {alreadySent && (
                                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md border bg-emerald-50 text-emerald-700 border-emerald-200 text-[9px] font-black uppercase tracking-tight shrink-0">
                                      <Check className="w-2.5 h-2.5 stroke-[3]" />
                                      SENT
                                    </span>
                                  )}
                                  {isDismissed && (
                                    <span className="px-1.5 py-0.5 rounded-md border bg-slate-100 text-slate-600 border-slate-300 text-[9px] font-black uppercase tracking-tight shrink-0">
                                      DISMISSED
                                    </span>
                                  )}
                                </div>

                                <div className="text-[10px] sm:text-[11px] font-semibold text-slate-500 truncate leading-tight mt-0.5 tabular-nums">
                                  <span className="font-bold text-slate-600">{item.libraryName}</span>
                                  {!isGym && st.seat_number && (
                                    <>
                                      <span aria-hidden="true"> · </span>
                                      <span>Seat #{st.seat_number}</span>
                                    </>
                                  )}
                                  {shiftShort && (
                                    <>
                                      <span aria-hidden="true"> · </span>
                                      <span>{shiftShort}</span>
                                    </>
                                  )}
                                  <span aria-hidden="true"> · </span>
                                  <span>Valid Till {formatFriendlyDate(st.subscription_end)}</span>
                                </div>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    playSound('pop');
                                    persistShortReceiptInBackground(
                                      preparedReceipt.receiptData,
                                      preparedReceipt.shortId
                                    );
                                    setEditStudentAlertText(defaultMessage);
                                    setSelectedStudentAlertModal({
                                      kind: 'admission',
                                      student: st,
                                      libraryName: item.libraryName,
                                      venueType: item.venueType,
                                      badgeText,
                                      badgeClass,
                                      defaultMessage,
                                    });
                                  }}
                                  className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 hover:text-slate-950 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                                  title="Preview & edit admission WhatsApp message"
                                  aria-label={`Preview admission message for ${st.name}`}
                                >
                                  <Eye className="w-4 h-4" />
                                </button>

                                <a
                                  {...getWhatsAppLinkProps(waUrl)}
                                  onClick={() => {
                                    persistShortReceiptInBackground(
                                      preparedReceipt.receiptData,
                                      preparedReceipt.shortId
                                    );
                                    void handleMarkAdmissionAlertSent(st);
                                  }}
                                  className={
                                    alreadySent
                                      ? 'h-8 px-2.5 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] sm:text-[11px] font-black shadow-xs inline-flex items-center justify-center gap-1 cursor-pointer transition-transform active:scale-95 shrink-0 whitespace-nowrap'
                                      : 'h-8 px-2.5 rounded-full bg-[#25D366] hover:bg-[#1ebe5a] text-white text-[10px] sm:text-[11px] font-black shadow-xs inline-flex items-center justify-center gap-1 cursor-pointer transition-transform active:scale-95 shrink-0 whitespace-nowrap'
                                  }
                                  title={
                                    alreadySent
                                      ? `Send welcome message again to ${st.name}`
                                      : `Send welcome message via WhatsApp to ${st.name}`
                                  }
                                >
                                  {alreadySent ? (
                                    <>
                                      <RotateCcw className="w-3 h-3 stroke-[2.5]" />
                                      <span className="hidden sm:inline">Send Again</span>
                                    </>
                                  ) : (
                                    <>
                                      <MessageCircle className="w-3.5 h-3.5 stroke-[2.5]" />
                                      <span className="hidden sm:inline">WhatsApp</span>
                                    </>
                                  )}
                                </a>

                                {isDismissed ? (
                                  <button
                                    type="button"
                                    onClick={() => handleRestoreOutreachCard(dismissKey)}
                                    className="w-8 h-8 rounded-full bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 flex items-center justify-center cursor-pointer shrink-0 transition-colors"
                                    title={`Restore ${st.name} to active queue`}
                                    aria-label={`Restore ${st.name} to active queue`}
                                  >
                                    <RotateCcw className="w-3.5 h-3.5" />
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => handleDismissOutreachCard(dismissKey)}
                                    className="w-8 h-8 rounded-full bg-white hover:bg-slate-100 text-slate-400 hover:text-slate-700 border border-slate-200 flex items-center justify-center cursor-pointer shrink-0 transition-colors"
                                    title={`Dismiss ${st.name} from queue (keeps record intact)`}
                                    aria-label={`Dismiss ${st.name} from queue`}
                                  >
                                    <X className="w-3.5 h-3.5 stroke-[2.5]" />
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                {filteredAdmissionAlerts.length > RENEWAL_ALERTS_PER_PAGE && (
                  <div className="bg-white px-3 py-1.5 duo-card flex items-center justify-between gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        playSound('pop');
                        setAdmissionAlertPage((p) => Math.max(0, p - 1));
                      }}
                      disabled={safeAdmissionAlertPage === 0}
                      className="px-3 py-1 rounded-xl text-xs font-black duo-btn-dark-green cursor-pointer flex items-center gap-1 min-h-[34px]"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      <span>Prev</span>
                    </button>
                    <span className="text-[11px] font-black text-slate-500 tabular-nums">
                      Page {safeAdmissionAlertPage + 1} of {totalAdmissionAlertPages} · {filteredAdmissionAlerts.length}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        playSound('pop');
                        setAdmissionAlertPage((p) => Math.min(totalAdmissionAlertPages - 1, p + 1));
                      }}
                      disabled={safeAdmissionAlertPage >= totalAdmissionAlertPages - 1}
                      className="px-3 py-1 rounded-xl text-xs font-black duo-btn-dark-green cursor-pointer flex items-center gap-1 min-h-[34px]"
                    >
                      <span>Next</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </>
            )}

            {/* Recent Renewals Confirmation Queue (IST Date Window) */}
            {alertView === 'renewals' && (
              <>
                <div className="flex-1 min-h-0 flex flex-col justify-start overflow-hidden">
                  <div className="flex-1 min-h-0 bg-white duo-card flex flex-col overflow-hidden">
                    <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2 shrink-0">
                      <div className="min-w-0">
                        <div className="text-xs font-black text-[#3c3c3c] truncate">
                          Recent Renewals Outreach
                        </div>
                        <div className="text-[10px] font-bold text-slate-500 flex items-center gap-1.5 flex-wrap tabular-nums">
                          <span className="inline-flex items-center gap-1 text-emerald-700">
                            <Clock className="w-3 h-3" />
                            <span>
                              {renewalDaysWindow === 0
                                ? `IST Today (${formatFriendlyDate(todayIstDateKey)})`
                                : `Last ${renewalDaysWindow} Days (IST)`}
                            </span>
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{filteredRecentRenewalAlerts.length} renewed</span>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 flex-wrap sm:flex-nowrap shrink-0">
                        <div className="inline-flex items-center gap-0.5 p-0.5 bg-white border border-slate-200 rounded-lg">
                          {([0, 3, 7] as const).map((days) => (
                            <button
                              key={days}
                              type="button"
                              onClick={() => {
                                playSound('pop');
                                setRenewalDaysWindow(days);
                              }}
                              className={`px-2 py-1 rounded-md text-[10px] font-black cursor-pointer whitespace-nowrap transition-colors ${
                                renewalDaysWindow === days
                                  ? 'bg-[#58cc02] text-white'
                                  : 'text-slate-500 hover:text-slate-800'
                              }`}
                            >
                              {days === 0 ? 'Today' : `${days}d`}
                            </button>
                          ))}
                        </div>

                        <div className="relative w-full sm:w-44 shrink-0">
                          <Search className="w-3 h-3 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            value={studentAlertSearch}
                            onChange={(e) => setStudentAlertSearch(e.target.value)}
                            placeholder="Search renewals..."
                            aria-label="Search recent renewals"
                            className="w-full pl-7 pr-6 py-1 rounded-lg border border-slate-200 bg-white focus:border-[#58cc02] focus:outline-hidden text-[11px] font-bold text-slate-700"
                          />
                          {studentAlertSearch && (
                            <button
                              type="button"
                              onClick={() => setStudentAlertSearch('')}
                              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                              aria-label="Clear search"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>

                    {filteredRecentRenewalAlerts.length === 0 ? (
                      <div className="flex-1 p-6 flex flex-col items-center justify-center text-center">
                        <CheckCircle2 className="w-10 h-10 text-[#58cc02] mb-2" />
                        <h3 className="font-display text-base font-black text-[#3c3c3c]">
                          {studentAlertQuery ? 'No Matching Renewals' : 'No Recent Renewals'}
                        </h3>
                        <p className="text-xs font-medium text-slate-500 mt-1 max-w-xs">
                          {studentAlertQuery
                            ? 'Try another name, venue, plan, or phone.'
                            : renewalDaysWindow === 0
                            ? 'No subscriptions renewed today (IST). Switch to 3d or 7d to view recent renewals.'
                            : `No renewals found in the last ${renewalDaysWindow} days (IST).`}
                        </p>
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100 flex-1 min-h-0 overflow-y-auto">
                        {visibleRecentRenewalAlerts.map((item) => {
                          const st = item.student;
                          const isGym = item.venueType === 'gym';
                          const lib = getAlertLibrary(st);
                          const libraryCode = isGym
                            ? undefined
                            : (lib?.attendance_code || lib?.slug || st.library_id || '').trim() || undefined;
                          const studentPin = isGym ? undefined : getStudentCodeForAlert(st);
                          const preparedReceipt = prepareAlertReceiptLink(
                            st,
                            lib,
                            item.venueType,
                            'Renewal Receipt',
                            studentPin
                          );
                          const badgeText =
                            item.daysAgo === 0 ? 'RENEWED TODAY' : `RENEWED ${item.daysAgo}D AGO`;
                          const badgeClass = 'bg-emerald-100 text-emerald-800 border-emerald-200';
                          const defaultMessage = buildStudentRenewalMessage(
                            st.name,
                            item.libraryName,
                            isGym ? '' : st.seat_number,
                            st.subscription_end,
                            st.shift || '',
                            studentPin,
                            item.venueType,
                            libraryCode,
                            preparedReceipt.receiptUrl
                          );
                          const waUrl = generateWhatsAppToPhoneUrl(st.phone, defaultMessage);
                          const shiftShort = (st.shift || '').split('(')[0].trim();
                          const alreadySent = isRenewAlertSent(st);
                          const dismissKey = getRecentRenewalDismissKey(item);
                          const isDismissed = Boolean(dismissedOutreachMap[dismissKey]);

                          return (
                            <div
                              key={item.key}
                              className={`px-3.5 py-2.5 flex items-center justify-between gap-2.5 hover:bg-slate-50/80 transition-colors ${
                                isDismissed ? 'bg-slate-50/70 opacity-75' : ''
                              }`}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                                  <span className="font-display text-xs sm:text-sm font-black text-[#3c3c3c] truncate leading-tight">
                                    {st.name}
                                  </span>
                                  {isGym && (
                                    <span className="px-1.5 py-0.5 rounded-md border bg-slate-100 text-slate-700 border-slate-200 text-[9px] font-black uppercase tracking-tight shrink-0">
                                      GYM
                                    </span>
                                  )}
                                  <span
                                    className={`px-1.5 py-0.5 rounded-md border text-[9px] font-black uppercase tracking-tight shrink-0 ${badgeClass}`}
                                  >
                                    {badgeText}
                                  </span>
                                  {alreadySent && (
                                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md border bg-emerald-50 text-emerald-700 border-emerald-200 text-[9px] font-black uppercase tracking-tight shrink-0">
                                      <Check className="w-2.5 h-2.5 stroke-[3]" />
                                      SENT
                                    </span>
                                  )}
                                  {isDismissed && (
                                    <span className="px-1.5 py-0.5 rounded-md border bg-slate-100 text-slate-600 border-slate-300 text-[9px] font-black uppercase tracking-tight shrink-0">
                                      DISMISSED
                                    </span>
                                  )}
                                </div>

                                <div className="text-[10px] sm:text-[11px] font-semibold text-slate-500 truncate leading-tight mt-0.5 tabular-nums">
                                  <span className="font-bold text-slate-600">{item.libraryName}</span>
                                  {!isGym && st.seat_number && (
                                    <>
                                      <span aria-hidden="true"> · </span>
                                      <span>Seat #{st.seat_number}</span>
                                    </>
                                  )}
                                  {shiftShort && (
                                    <>
                                      <span aria-hidden="true"> · </span>
                                      <span>{shiftShort}</span>
                                    </>
                                  )}
                                  <span aria-hidden="true"> · </span>
                                  <span>New Validity {formatFriendlyDate(st.subscription_end)}</span>
                                </div>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    playSound('pop');
                                    persistShortReceiptInBackground(
                                      preparedReceipt.receiptData,
                                      preparedReceipt.shortId
                                    );
                                    setEditStudentAlertText(defaultMessage);
                                    setSelectedStudentAlertModal({
                                      kind: 'renewal',
                                      student: st,
                                      libraryName: item.libraryName,
                                      venueType: item.venueType,
                                      renewalDateKey: item.eventDateKey,
                                      badgeText,
                                      badgeClass,
                                      defaultMessage,
                                    });
                                  }}
                                  className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 hover:text-slate-950 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                                  title="Preview & edit renewal WhatsApp message"
                                  aria-label={`Preview renewal message for ${st.name}`}
                                >
                                  <Eye className="w-4 h-4" />
                                </button>

                                <a
                                  {...getWhatsAppLinkProps(waUrl)}
                                  onClick={() => {
                                    persistShortReceiptInBackground(
                                      preparedReceipt.receiptData,
                                      preparedReceipt.shortId
                                    );
                                    void handleMarkRecentRenewalSent(st, item.eventDateKey);
                                  }}
                                  className={
                                    alreadySent
                                      ? 'h-8 px-2.5 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] sm:text-[11px] font-black shadow-xs inline-flex items-center justify-center gap-1 cursor-pointer transition-transform active:scale-95 shrink-0 whitespace-nowrap'
                                      : 'h-8 px-2.5 rounded-full bg-[#25D366] hover:bg-[#1ebe5a] text-white text-[10px] sm:text-[11px] font-black shadow-xs inline-flex items-center justify-center gap-1 cursor-pointer transition-transform active:scale-95 shrink-0 whitespace-nowrap'
                                  }
                                  title={
                                    alreadySent
                                      ? `Send renewal confirmation again to ${st.name}`
                                      : `Send renewal confirmation via WhatsApp to ${st.name}`
                                  }
                                >
                                  {alreadySent ? (
                                    <>
                                      <RotateCcw className="w-3 h-3 stroke-[2.5]" />
                                      <span className="hidden sm:inline">Send Again</span>
                                    </>
                                  ) : (
                                    <>
                                      <MessageCircle className="w-3.5 h-3.5 stroke-[2.5]" />
                                      <span className="hidden sm:inline">WhatsApp</span>
                                    </>
                                  )}
                                </a>

                                {isDismissed ? (
                                  <button
                                    type="button"
                                    onClick={() => handleRestoreOutreachCard(dismissKey)}
                                    className="w-8 h-8 rounded-full bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 flex items-center justify-center cursor-pointer shrink-0 transition-colors"
                                    title={`Restore ${st.name} to active queue`}
                                    aria-label={`Restore ${st.name} to active queue`}
                                  >
                                    <RotateCcw className="w-3.5 h-3.5" />
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => handleDismissOutreachCard(dismissKey)}
                                    className="w-8 h-8 rounded-full bg-white hover:bg-slate-100 text-slate-400 hover:text-slate-700 border border-slate-200 flex items-center justify-center cursor-pointer shrink-0 transition-colors"
                                    title={`Dismiss ${st.name} from queue (keeps record intact)`}
                                    aria-label={`Dismiss ${st.name} from queue`}
                                  >
                                    <X className="w-3.5 h-3.5 stroke-[2.5]" />
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                {filteredRecentRenewalAlerts.length > RENEWAL_ALERTS_PER_PAGE && (
                  <div className="bg-white px-3 py-1.5 duo-card flex items-center justify-between gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        playSound('pop');
                        setRecentRenewalAlertPage((p) => Math.max(0, p - 1));
                      }}
                      disabled={safeRecentRenewalPage === 0}
                      className="px-3 py-1 rounded-xl text-xs font-black duo-btn-dark-green cursor-pointer flex items-center gap-1 min-h-[34px]"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      <span>Prev</span>
                    </button>
                    <span className="text-[11px] font-black text-slate-500 tabular-nums">
                      Page {safeRecentRenewalPage + 1} of {totalRecentRenewalPages} · {filteredRecentRenewalAlerts.length}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        playSound('pop');
                        setRecentRenewalAlertPage((p) => Math.min(totalRecentRenewalPages - 1, p + 1));
                      }}
                      disabled={safeRecentRenewalPage >= totalRecentRenewalPages - 1}
                      className="px-3 py-1 rounded-xl text-xs font-black duo-btn-dark-green cursor-pointer flex items-center gap-1 min-h-[34px]"
                    >
                      <span>Next</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </>
            )}

            {/* Library License Expiry Alerts (2 Days Before Expiry & Expiry Day WhatsApp Triggers) */}
            {alertView === 'licenses' && (
              <>
                <div className="flex-1 min-h-0 flex flex-col justify-start overflow-hidden">
                  {attentionLibraries.length === 0 ? (
                    <div className="flex-1 bg-white p-6 duo-card flex flex-col items-center justify-center text-center">
                      <CheckCircle2 className="w-10 h-10 text-[#58cc02] mb-2" />
                      <h3 className="font-display text-base font-black text-[#3c3c3c]">
                        All Libraries Active
                      </h3>
                      <p className="text-xs font-medium text-slate-500 mt-1 max-w-xs">
                        No library licenses expiring within 7 days, on expiry day, or paused.
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 flex-1 min-h-0 content-start">
                      {visibleAlerts.map((lib) => {
                        const daysLeft = calculateDaysRemaining(lib.subscription_expiry);
                        const isInactive = (lib.subscription_status || '').toLowerCase() !== 'active';
                        const isExpiryDay = !isInactive && daysLeft === 0;
                        const isTwoDaysTrigger = !isInactive && (daysLeft === 2 || daysLeft === 1);
                        const isSent = sentLicenseIds.includes(lib.id);

                        let badgeText = `${daysLeft}d Left`;
                        let badgeClass = 'bg-amber-100 text-amber-800 border-amber-200';
                        let cardTheme = 'bg-amber-50/70 border-amber-200';
                        let waBtnLabel = 'Send Renewal WA';

                        if (isInactive) {
                          badgeText = 'Paused';
                          badgeClass = 'bg-slate-200 text-slate-700 border-slate-300';
                          cardTheme = 'bg-slate-50 border-slate-300';
                          waBtnLabel = 'Send Follow-Up WA';
                        } else if (isExpiryDay) {
                          badgeText = 'Expiry Day';
                          badgeClass = 'bg-rose-100 text-rose-800 border-rose-300';
                          cardTheme = 'bg-rose-50/80 border-rose-300';
                          waBtnLabel = 'Send Expiry Alert WA';
                        } else if (isTwoDaysTrigger) {
                          badgeText = daysLeft === 2 ? '2 Days Left' : '1 Day Left';
                          badgeClass = 'bg-amber-100 text-amber-900 border-amber-300';
                          cardTheme = 'bg-amber-50/80 border-amber-300';
                          waBtnLabel = daysLeft === 2 ? 'Send 2d Reminder WA' : 'Send Reminder WA';
                        } else if (daysLeft < 0) {
                          badgeText = `Expired ${Math.abs(daysLeft)}d ago`;
                          badgeClass = 'bg-rose-100 text-rose-800 border-rose-200';
                          cardTheme = 'bg-rose-50/60 border-rose-200';
                          waBtnLabel = 'Send Renewal WA';
                        }

                        const licenseWaUrl = generateWhatsAppLibraryLicenseUrl(
                          lib.contact_phone,
                          lib.owner_name,
                          lib.name,
                          lib.subscription_expiry,
                          daysLeft,
                          isInactive
                        );
                        const ownerCallUrl = generatePhoneCallUrl(lib.contact_phone);

                        return (
                          <div
                            key={lib.id}
                            className={`p-3.5 rounded-2xl border-2 flex flex-col justify-between gap-2.5 ${cardTheme}`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <h4 className="font-display font-black text-xs sm:text-sm text-[#3c3c3c] truncate">
                                    {lib.name}
                                  </h4>
                                  <span
                                    className={`px-1.5 py-0.5 rounded-md border text-[9px] font-black uppercase shrink-0 ${badgeClass}`}
                                  >
                                    {badgeText}
                                  </span>
                                </div>
                                <p className="text-[11px] font-bold text-slate-700 truncate mt-0.5">
                                  Owner: {lib.owner_name} · Exp {formatFriendlyDate(lib.subscription_expiry)}
                                </p>
                              </div>

                              <a
                                href={ownerCallUrl}
                                className="w-8 h-8 rounded-xl duo-btn-blue flex items-center justify-center cursor-pointer shrink-0"
                                title={`Call ${lib.owner_name}`}
                                aria-label={`Call ${lib.owner_name}`}
                              >
                                <Phone className="w-3.5 h-3.5" />
                              </a>
                            </div>

                            <div className="flex items-center gap-1.5 flex-wrap">
                              <a
                                {...getWhatsAppLinkProps(licenseWaUrl)}
                                onClick={() => {
                                  playSound('success');
                                  setSentLicenseIds((prev) =>
                                    prev.includes(lib.id) ? prev : [...prev, lib.id]
                                  );
                                }}
                                className={`flex-1 py-1.5 px-3 rounded-xl text-[11px] font-black flex items-center justify-center gap-1.5 cursor-pointer min-h-[34px] transition-colors ${
                                  isExpiryDay
                                    ? 'duo-btn-red'
                                    : isSent
                                    ? 'bg-emerald-600 text-white'
                                    : 'duo-btn-green'
                                }`}
                              >
                                <MessageCircle className="w-3.5 h-3.5" />
                                <span className="truncate">
                                  {isSent ? 'WA Sent ✓ (Resend)' : waBtnLabel}
                                </span>
                              </a>
                              <button
                                type="button"
                                onClick={() => handleExtendSubscription(lib.id, 30)}
                                className="px-2.5 py-1.5 rounded-xl text-[10px] font-black duo-btn-white text-emerald-700 cursor-pointer min-h-[34px] shrink-0"
                                title="Extend license by 30 days"
                              >
                                +30d
                              </button>
                              <button
                                type="button"
                                onClick={() => handleToggleSubscriptionStatus(lib.id, lib.subscription_status)}
                                className="px-2.5 py-1.5 rounded-xl text-[10px] font-black duo-btn-white text-slate-700 cursor-pointer min-h-[34px] shrink-0"
                              >
                                {isInactive ? 'Activate' : 'Pause'}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {attentionLibraries.length > ALERTS_PER_PAGE && (
                  <div className="bg-white px-3 py-1.5 duo-card flex items-center justify-between shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        playSound('pop');
                        setAlertPage((p) => Math.max(0, p - 1));
                      }}
                      disabled={safeAlertPage === 0}
                      className="px-3 py-1 rounded-xl text-xs font-black duo-btn-dark-green cursor-pointer flex items-center gap-1 min-h-[34px]"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      <span>Prev</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        playSound('pop');
                        setAlertPage((p) => Math.min(totalAlertPages - 1, p + 1));
                      }}
                      disabled={safeAlertPage >= totalAlertPages - 1}
                      className="px-3 py-1 rounded-xl text-xs font-black duo-btn-dark-green cursor-pointer flex items-center gap-1 min-h-[34px]"
                    >
                      <span>Next</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* TAB 4: SETTINGS & LICENSE ALERTS */}
        {activeTab === 'settings' && (
          <div className="flex-1 min-h-0 flex flex-col justify-between gap-2.5">
            {/* Supabase Connection Card */}
            <div className="bg-white p-4 duo-card flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-[#58cc02]/15 text-[#46a302] flex items-center justify-center shrink-0">
                  <Database className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h2 className="font-display text-sm font-black text-[#3c3c3c] truncate">
                    Supabase Database
                  </h2>
                  <p className="text-[11px] font-semibold text-slate-500 truncate">
                    {isDbConnected ? 'Connected & syncing live' : 'Not configured'}
                  </p>
                </div>
              </div>
              {onOpenSupabaseModal && (
                <button
                  type="button"
                  onClick={onOpenSupabaseModal}
                  className="px-3.5 py-2 rounded-xl text-xs font-black duo-btn-green cursor-pointer shrink-0 min-h-[40px]"
                >
                  Configure
                </button>
              )}
            </div>

            {/* Alerts Summary Shortcut Panel */}
            <div className="flex-1 min-h-0 bg-white p-4 duo-card flex flex-col justify-between gap-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Bell className="w-4 h-4 text-amber-600" />
                  <h3 className="font-display text-sm font-black text-[#3c3c3c]">
                    Network Alerts Summary
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => handleSwitchTab('alerts')}
                  className="px-3 py-1.5 rounded-xl text-xs font-black duo-btn-orange cursor-pointer"
                >
                  Open Alerts ({totalAlertsCount})
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2 flex-1">
                <button
                  type="button"
                  onClick={() => {
                    setAlertView('expiring');
                    handleSwitchTab('alerts');
                  }}
                  className="p-3 rounded-2xl bg-amber-50/70 border-2 border-amber-200 text-left flex flex-col justify-between cursor-pointer hover:border-amber-400"
                >
                  <span className="text-[10px] font-black uppercase text-amber-800 truncate">Renewals</span>
                  <span className="font-display text-2xl font-black text-amber-950 tabular-nums">
                    {activeRenewalAlerts.length}
                  </span>
                  <span className="text-[10px] font-bold text-amber-700 truncate">
                    {activeRenewalAlerts.length > 0 ? 'Due today (IST)' : 'All clear'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setAlertView('licenses');
                    handleSwitchTab('alerts');
                  }}
                  className="p-3 rounded-2xl bg-slate-50 border-2 border-slate-200 text-left flex flex-col justify-between cursor-pointer hover:border-slate-400"
                >
                  <span className="text-[10px] font-black uppercase text-slate-600 truncate">Licenses</span>
                  <span className="font-display text-2xl font-black text-[#3c3c3c] tabular-nums">
                    {attentionLibraries.length}
                  </span>
                  <span className="text-[10px] font-bold text-slate-500 truncate">
                    Expiring/paused
                  </span>
                </button>
              </div>
            </div>

            {/* Session & Exit Strip */}
            <div className="bg-white p-3.5 duo-card flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <span className="text-[10px] font-black uppercase text-slate-400 block">
                  Admin Session
                </span>
                <span className="text-xs font-mono font-bold text-slate-700 truncate block">
                  {adminCode}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    loadData();
                    playSound('pop');
                  }}
                  className="px-3 py-2 rounded-xl text-xs font-black duo-btn-white cursor-pointer flex items-center gap-1.5 min-h-[40px]"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                  <span>Sync</span>
                </button>
                {onLogout && (
                  <button
                    type="button"
                    onClick={onLogout}
                    className="px-3.5 py-2 rounded-xl text-xs font-black duo-btn-red cursor-pointer flex items-center gap-1.5 min-h-[40px]"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Exit</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

      </div>

      {/* FIXED BOTTOM NAVIGATION TAB BAR */}
      <nav
        aria-label="Admin Navigation Tabs"
        className="shrink-0 bg-white/95 backdrop-blur-md border-t-2 border-[#e5e5e5] px-1.5 pt-1 pb-[max(0.375rem,env(safe-area-inset-bottom))] z-30"
      >
        <div className="max-w-xl mx-auto grid grid-cols-5 gap-1">
          {navTabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleSwitchTab(tab.id)}
                className={`relative min-h-[44px] py-1 px-0.5 rounded-xl flex flex-col items-center justify-center gap-0.5 transition-all cursor-pointer ${
                  isActive
                    ? 'bg-[#ff9600]/12 text-[#e08500]'
                    : 'text-slate-500 hover:text-slate-800 hover:bg-slate-100/70'
                }`}
              >
                <Icon className={`w-5 h-5 ${isActive ? 'stroke-[2.6]' : 'stroke-[2]'}`} />
                <span className="text-[10px] font-black tracking-tight whitespace-nowrap">
                  {tab.label}
                </span>
                {tab.badge !== undefined && tab.badge > 0 && !isActive && (
                  <span className="absolute top-1 right-1/5 min-w-[16px] h-4 px-1 rounded-full bg-red-500 text-white text-[9px] font-black flex items-center justify-center leading-none">
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </nav>

      {/* MODAL 1: Add New Library */}
      {showAddLibraryModal && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border-3 border-[#e5e5e5] rounded-3xl max-w-lg w-full p-6 duo-card shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b-2 border-slate-100">
              <h3 className="font-display text-lg font-black text-[#3c3c3c]">
                {libForm.venue_type === 'gym' ? 'Register New Gym' : 'Register New Library'}
              </h3>
              <button
                type="button"
                disabled={creatingLibrary}
                onClick={() => {
                  setAddLibraryError(null);
                  setShowAddLibraryModal(false);
                }}
                className="w-8 h-8 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 cursor-pointer disabled:opacity-50"
              >
                ✕
              </button>
            </div>

            {addLibraryError && (
              <div className="mt-3 p-3 rounded-2xl bg-red-50 border-2 border-red-200 text-xs font-bold text-red-700 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{addLibraryError}</span>
              </div>
            )}

            <form onSubmit={handleCreateLibrary} className="mt-4 space-y-3">
              {/* Venue Type Toggle: Library vs Gym */}
              <div>
                <label className="block text-xs font-black uppercase text-slate-600 mb-1.5">
                  Venue Type *
                </label>
                <div className="grid grid-cols-2 gap-2 p-1 rounded-2xl bg-slate-100 border border-slate-200">
                  <button
                    type="button"
                    disabled={creatingLibrary}
                    onClick={() => setLibForm({ ...libForm, venue_type: 'library' })}
                    className={`py-2 px-3 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                      libForm.venue_type === 'library'
                        ? 'bg-white text-[#1899d6] shadow-xs border border-sky-200'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <Building2 className="w-3.5 h-3.5" />
                    <span>Library</span>
                  </button>
                  <button
                    type="button"
                    disabled={creatingLibrary}
                    onClick={() => setLibForm({ ...libForm, venue_type: 'gym' })}
                    className={`py-2 px-3 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                      libForm.venue_type === 'gym'
                        ? 'bg-white text-orange-600 shadow-xs border border-orange-200'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <Dumbbell className="w-3.5 h-3.5" />
                    <span>Gym</span>
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-black uppercase text-slate-600 mb-1">
                  {libForm.venue_type === 'gym' ? 'Gym Name *' : 'Library Name *'}
                </label>
                <input
                  type="text"
                  required
                  disabled={creatingLibrary}
                  placeholder={libForm.venue_type === 'gym' ? 'e.g. IronCore Fitness Gym' : 'e.g. Vidya Study Hub'}
                  value={libForm.name}
                  onChange={(e) => setLibForm({ ...libForm, name: e.target.value })}
                  className="w-full px-3.5 py-2 rounded-xl border-2 border-[#e5e5e5] focus:border-[#58cc02] focus:outline-hidden text-xs font-bold"
                />
              </div>

              <div>
                <label className="block text-xs font-black uppercase text-slate-600 mb-1">
                  Location / Address *
                </label>
                <input
                  type="text"
                  required
                  disabled={creatingLibrary}
                  placeholder="e.g. Sector 14, Near Metro Station"
                  value={libForm.location}
                  onChange={(e) => setLibForm({ ...libForm, location: e.target.value })}
                  className="w-full px-3.5 py-2 rounded-xl border-2 border-[#e5e5e5] focus:border-[#58cc02] focus:outline-hidden text-xs font-bold"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-black uppercase text-slate-600 mb-1">
                    {libForm.venue_type === 'gym' ? 'Member Capacity' : 'Total Seats'}
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="2000"
                    disabled={creatingLibrary}
                    value={libForm.total_seats}
                    onChange={(e) => setLibForm({ ...libForm, total_seats: parseInt(e.target.value, 10) || 1 })}
                    className="w-full px-3.5 py-2 rounded-xl border-2 border-[#e5e5e5] focus:border-[#58cc02] focus:outline-hidden text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-black uppercase text-slate-600 mb-1">
                    License Expiry
                  </label>
                  <input
                    type="date"
                    disabled={creatingLibrary}
                    value={libForm.subscription_expiry}
                    onChange={(e) => setLibForm({ ...libForm, subscription_expiry: e.target.value })}
                    className="w-full px-3.5 py-2 rounded-xl border-2 border-[#e5e5e5] focus:border-[#58cc02] focus:outline-hidden text-xs font-bold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-black uppercase text-slate-600 mb-1">
                    Owner Name
                  </label>
                  <input
                    type="text"
                    disabled={creatingLibrary}
                    placeholder="e.g. Rajesh Kumar"
                    value={libForm.owner_name}
                    onChange={(e) => setLibForm({ ...libForm, owner_name: e.target.value })}
                    className="w-full px-3.5 py-2 rounded-xl border-2 border-[#e5e5e5] focus:border-[#58cc02] focus:outline-hidden text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-black uppercase text-slate-600 mb-1">
                    WhatsApp Phone
                  </label>
                  <input
                    type="tel"
                    disabled={creatingLibrary}
                    placeholder="e.g. 919876543210"
                    value={libForm.contact_phone}
                    onChange={(e) => setLibForm({ ...libForm, contact_phone: e.target.value })}
                    className="w-full px-3.5 py-2 rounded-xl border-2 border-[#e5e5e5] focus:border-[#58cc02] focus:outline-hidden text-xs font-bold font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-black uppercase text-slate-600 mb-1">
                  Owner Code (Auto-generated if blank)
                </label>
                <input
                  type="text"
                  disabled={creatingLibrary}
                  placeholder={libForm.venue_type === 'gym' ? 'e.g. GYM-IRON' : 'e.g. OWNER-VIDYA'}
                  value={libForm.owner_code}
                  onChange={(e) => setLibForm({ ...libForm, owner_code: e.target.value.toUpperCase() })}
                  className="w-full px-3.5 py-2 rounded-xl border-2 border-[#e5e5e5] focus:border-[#58cc02] focus:outline-hidden text-xs font-bold uppercase font-mono"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={creatingLibrary}
                  onClick={() => {
                    setAddLibraryError(null);
                    setShowAddLibraryModal(false);
                  }}
                  className="px-4 py-2 rounded-xl text-xs font-black duo-btn-white cursor-pointer disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingLibrary}
                  className="px-5 py-2 rounded-xl text-xs font-black duo-btn-green cursor-pointer uppercase flex items-center gap-1.5 disabled:opacity-60"
                >
                  {creatingLibrary && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{creatingLibrary ? 'Saving...' : 'Save & Issue Code'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 3: Generate Custom Code */}
      {showAddCodeModal && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border-3 border-[#e5e5e5] rounded-3xl max-w-md w-full p-6 duo-card shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b-2 border-slate-100">
              <h3 className="font-display text-lg font-black text-[#3c3c3c]">
                {codeForm.role === 'student' ? 'Generate Student Pin' : 'Generate Login Code'}
              </h3>
              <button
                type="button"
                disabled={creatingCode}
                onClick={() => {
                  setAddCodeError(null);
                  setShowAddCodeModal(false);
                }}
                className="w-8 h-8 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 cursor-pointer disabled:opacity-50"
              >
                ✕
              </button>
            </div>

            {addCodeError && (
              <div className="mt-3 p-3 rounded-2xl bg-red-50 border-2 border-red-200 text-xs font-bold text-red-700 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{addCodeError}</span>
              </div>
            )}

            <form onSubmit={handleCreateCode} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-black uppercase text-slate-600 mb-1">
                  {codeForm.role === 'student' ? '4-Digit Student Pin (1000–9999) *' : 'Unique Code *'}
                </label>
                <input
                  type="text"
                  required
                  disabled={creatingCode}
                  inputMode={codeForm.role === 'student' ? 'numeric' : 'text'}
                  maxLength={codeForm.role === 'student' ? 4 : undefined}
                  placeholder={codeForm.role === 'student' ? 'e.g. 4821 (1000–9999)' : 'e.g. OWNER-VIDYA, ADMIN-02'}
                  value={codeForm.code}
                  onChange={(e) =>
                    setCodeForm({
                      ...codeForm,
                      code:
                        codeForm.role === 'student'
                          ? e.target.value.replace(/[^0-9]/g, '').slice(0, 4)
                          : e.target.value.toUpperCase(),
                    })
                  }
                  className="w-full px-3.5 py-2 rounded-xl border-2 border-[#e5e5e5] focus:border-[#58cc02] focus:outline-hidden text-xs font-bold uppercase font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-black uppercase text-slate-600 mb-1">
                  Target Role *
                </label>
                <select
                  disabled={creatingCode}
                  value={codeForm.role}
                  onChange={(e) => {
                    const nextRole = e.target.value as 'owner' | 'admin' | 'student';
                    setCodeForm({
                      ...codeForm,
                      role: nextRole,
                      code:
                        nextRole === 'student'
                          ? codeForm.code.replace(/[^0-9]/g, '').slice(0, 4)
                          : codeForm.code,
                    });
                  }}
                  className="w-full px-3.5 py-2 rounded-xl border-2 border-[#e5e5e5] focus:border-[#58cc02] focus:outline-hidden text-xs font-bold bg-white"
                >
                  <option value="owner">Venue Owner (Library / Gym)</option>
                  <option value="admin">Administrator</option>
                  <option value="student">Student</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-black uppercase text-slate-600 mb-1">
                  Reference ID (Optional)
                </label>
                <input
                  type="text"
                  disabled={creatingCode}
                  placeholder="e.g. lib_vidya"
                  value={codeForm.reference_id}
                  onChange={(e) => setCodeForm({ ...codeForm, reference_id: e.target.value })}
                  className="w-full px-3.5 py-2 rounded-xl border-2 border-[#e5e5e5] focus:border-[#58cc02] focus:outline-hidden text-xs font-bold font-mono"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={creatingCode}
                  onClick={() => {
                    setAddCodeError(null);
                    setShowAddCodeModal(false);
                  }}
                  className="px-4 py-2 rounded-xl text-xs font-black duo-btn-white cursor-pointer disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingCode}
                  className="px-5 py-2 rounded-xl text-xs font-black duo-btn-green cursor-pointer uppercase flex items-center gap-1.5 disabled:opacity-60"
                >
                  {creatingCode && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{creatingCode ? 'Saving...' : 'Save Code'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 4: Confirm Delete Library */}
      {confirmDeleteLib && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border-3 border-red-200 rounded-3xl max-w-sm w-full p-6 duo-card shadow-2xl space-y-4">
            <h3 className="font-display text-lg font-black text-[#3c3c3c]">
              Remove Library?
            </h3>
            <p className="text-xs font-semibold text-slate-600">
              Are you sure you want to remove <strong>{confirmDeleteLib.name}</strong> and all of its students? This cannot be undone.
            </p>
            {deleteLibraryError && (
              <div className="p-3 rounded-2xl bg-red-50 border-2 border-red-200 text-xs font-bold text-red-700 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{deleteLibraryError}</span>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={deletingLibrary}
                onClick={() => {
                  setDeleteLibraryError(null);
                  setConfirmDeleteLib(null);
                }}
                className="px-4 py-2 rounded-xl text-xs font-black duo-btn-white cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingLibrary}
                onClick={handleConfirmDeleteLibrary}
                className="px-4 py-2 rounded-xl text-xs font-black duo-btn-red cursor-pointer flex items-center gap-1.5 disabled:opacity-60"
              >
                {deletingLibrary && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{deletingLibrary ? 'Deleting...' : 'Delete'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 5: Confirm Delete Student Pin / Code */}
      {confirmDeleteCode && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border-3 border-red-200 rounded-3xl max-w-sm w-full p-6 duo-card shadow-2xl space-y-4">
            <h3 className="font-display text-lg font-black text-[#3c3c3c]">
              Delete PIN / Code?
            </h3>
            <p className="text-xs font-semibold text-slate-600">
              Delete credential <span className="font-mono font-bold">{confirmDeleteCode}</span>? Users holding this PIN or code will no longer be able to log in.
            </p>
            {deleteCodeError && (
              <div className="p-3 rounded-2xl bg-red-50 border-2 border-red-200 text-xs font-bold text-red-700 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{deleteCodeError}</span>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={deletingCode}
                onClick={() => {
                  setDeleteCodeError(null);
                  setConfirmDeleteCode(null);
                }}
                className="px-4 py-2 rounded-xl text-xs font-black duo-btn-white cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingCode}
                onClick={handleConfirmDeleteCode}
                className="px-4 py-2 rounded-xl text-xs font-black duo-btn-red cursor-pointer flex items-center gap-1.5 disabled:opacity-60"
              >
                {deletingCode && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{deletingCode ? 'Deleting...' : 'Delete'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
      {/* MODAL 6: Outreach WhatsApp Message Preview & Edit Popup (Expiring / Admission / Renewal) */}
      {selectedStudentAlertModal && (() => {
        const isGymModal = selectedStudentAlertModal.venueType === 'gym';
        const modalSent =
          selectedStudentAlertModal.kind === 'admission'
            ? isAdmissionAlreadySent(selectedStudentAlertModal.student)
            : selectedStudentAlertModal.kind === 'renewal'
            ? isRenewAlertSent(selectedStudentAlertModal.student)
            : isExpiringAlertSent(selectedStudentAlertModal.student);
        const modalShiftShort = (selectedStudentAlertModal.student.shift || '').split('(')[0].trim();

        return (
          <div
            className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
            onClick={() => setSelectedStudentAlertModal(null)}
          >
            <div
              className="bg-white border-3 border-[#e5e5e5] rounded-3xl max-w-md w-full p-5 sm:p-6 duo-card shadow-2xl space-y-4"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3 pb-3 border-b-2 border-slate-100">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <h3 className="font-display text-base sm:text-lg font-black text-[#3c3c3c] truncate">
                      {selectedStudentAlertModal.student.name}
                    </h3>
                    {isGymModal && (
                      <span className="px-1.5 py-0.5 rounded-md border bg-slate-100 text-slate-700 border-slate-200 text-[9px] font-black uppercase shrink-0">
                        GYM
                      </span>
                    )}
                    <span
                      className={`px-1.5 py-0.5 rounded-md border text-[9px] font-black uppercase shrink-0 ${selectedStudentAlertModal.badgeClass}`}
                    >
                      {selectedStudentAlertModal.badgeText}
                    </span>
                  </div>
                  <p className="text-[11px] font-bold text-slate-500 truncate mt-0.5 tabular-nums">
                    {selectedStudentAlertModal.libraryName}
                    {!isGymModal && selectedStudentAlertModal.student.seat_number
                      ? ` · Seat #${selectedStudentAlertModal.student.seat_number}`
                      : ''}
                    {modalShiftShort ? ` · ${modalShiftShort}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedStudentAlertModal(null)}
                  className="w-8 h-8 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
                  aria-label="Close message preview"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="admin-student-alert-editor"
                    className="block text-[10px] font-black uppercase tracking-wider text-slate-500"
                  >
                    Edit WhatsApp Message Before Sending
                  </label>
                  {editStudentAlertText !== selectedStudentAlertModal.defaultMessage && (
                    <button
                      type="button"
                      onClick={() => {
                        playSound('pop');
                        setEditStudentAlertText(selectedStudentAlertModal.defaultMessage);
                      }}
                      className="text-[10px] font-black text-[#1899d6] hover:underline cursor-pointer"
                    >
                      Reset template
                    </button>
                  )}
                </div>
                <textarea
                  id="admin-student-alert-editor"
                  rows={6}
                  value={editStudentAlertText}
                  onChange={(e) => setEditStudentAlertText(e.target.value)}
                  placeholder="Edit manual WhatsApp message..."
                  className="w-full p-3.5 rounded-2xl bg-[#efeae2]/50 border-2 border-[#e5e5e5] focus:border-[#58cc02] focus:bg-white focus:outline-hidden text-xs sm:text-sm font-semibold text-slate-800 leading-relaxed resize-none"
                />
                <p className="text-[10px] font-semibold text-slate-500 leading-snug">
                  Opens via <span className="font-mono">wa.me</span> using your own WhatsApp. If Android opens WhatsApp Business instead of normal WhatsApp, that is controlled by your device&apos;s default link handler.
                </p>
              </div>

              <div className="flex items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setSelectedStudentAlertModal(null)}
                  className="px-3.5 py-2 rounded-xl text-xs font-black duo-btn-white cursor-pointer min-h-[40px]"
                >
                  Close
                </button>

                <a
                  {...getWhatsAppLinkProps(
                    generateWhatsAppToPhoneUrl(
                      selectedStudentAlertModal.student.phone,
                      editStudentAlertText.trim() || selectedStudentAlertModal.defaultMessage
                    )
                  )}
                  onClick={() => {
                    const current = selectedStudentAlertModal;
                    setSelectedStudentAlertModal(null);
                    if (current.kind === 'admission') {
                      void handleMarkAdmissionAlertSent(current.student);
                    } else if (current.kind === 'renewal') {
                      void handleMarkRecentRenewalSent(current.student, current.renewalDateKey);
                    } else {
                      void handleMarkRenewalAlertSent(current.student);
                    }
                  }}
                  className={`px-4 py-2 rounded-full text-xs font-black text-white flex items-center gap-1.5 cursor-pointer min-h-[40px] shadow-xs transition-transform active:scale-95 ${
                    modalSent
                      ? 'bg-emerald-600 hover:bg-emerald-700'
                      : 'bg-[#25D366] hover:bg-[#1ebe5a]'
                  }`}
                >
                  {modalSent ? (
                    <>
                      <RotateCcw className="w-3.5 h-3.5 stroke-[2.5] shrink-0" />
                      <span>Send Again</span>
                    </>
                  ) : (
                    <>
                      <MessageCircle className="w-3.5 h-3.5 stroke-[2.5] shrink-0" />
                      <span>Send WhatsApp</span>
                    </>
                  )}
                </a>
              </div>
            </div>
          </div>
        );
      })()}

      {/* MODAL 7: In-App Confirmation to Expire Subscription & Vacate Seat */}
      {confirmExpireStudent && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !expiringStudent && setConfirmExpireStudent(null)}
        >
          <div
            className="bg-white border-3 border-[#e5e5e5] rounded-3xl max-w-sm w-full p-5 sm:p-6 duo-card shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-2xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                <UserX className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="font-display text-base font-black text-[#3c3c3c]">
                  Expire &amp; Vacate Seat?
                </h3>
                <p className="text-xs font-medium text-slate-600 mt-1 leading-relaxed">
                  This will mark <strong className="text-[#3c3c3c]">{confirmExpireStudent.student.name}</strong> (Seat #{confirmExpireStudent.student.seat_number} · {confirmExpireStudent.libraryName}) as expired/inactive and free their desk. Student history and receipts remain preserved.
                </p>
              </div>
            </div>

            {expireStudentError && (
              <div className="px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold">
                {expireStudentError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={expiringStudent}
                onClick={() => setConfirmExpireStudent(null)}
                className="px-4 py-2 rounded-xl text-xs font-black duo-btn-white cursor-pointer min-h-[40px] disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={expiringStudent}
                onClick={() => void handleConfirmExpireStudent()}
                className="px-4 py-2 rounded-xl text-xs font-black bg-rose-600 hover:bg-rose-700 text-white border-b-4 border-rose-800 cursor-pointer min-h-[40px] flex items-center gap-1.5 disabled:opacity-60"
              >
                {expiringStudent ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Expiring...</span>
                  </>
                ) : (
                  <span>Mark Expired</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* MODAL: Master QR Sheet Preview & PDF Download */}
      {qrSheetLibrary && (() => {
        const libStudents = allStudents.filter((s) => s.library_id === qrSheetLibrary.id);
        const allLabels = buildCanonicalSeatLabels(
          qrSheetLibrary.total_seats || 50,
          libStudents.map((s) => s.seat_number)
        );
        const total = allLabels.length;
        const perPage = 6;
        const totalPages = Math.max(1, Math.ceil(total / perPage));
        const safePage = Math.min(qrSheetPreviewPage, totalPages - 1);
        const start = safePage * perPage;
        const labels = allLabels.slice(start, start + perPage);
        const isBusy = downloadingMasterQrLibId === qrSheetLibrary.id;

        return (
          <div className="fixed inset-0 z-50 overflow-y-auto bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white border-3 border-[#e5e5e5] rounded-3xl max-w-lg w-full p-5 sm:p-6 duo-card shadow-2xl animate-in fade-in zoom-in-95 duration-150 space-y-4">
              <div className="flex items-start justify-between gap-3 pb-3 border-b-2 border-slate-100">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <div className="w-9 h-9 rounded-xl bg-[#1cb0f6] text-white flex items-center justify-center border-b-3 border-[#1899d6] shrink-0">
                      <QrCode className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="font-display text-base sm:text-lg font-black text-[#3c3c3c] truncate">
                        {qrSheetLibrary.name} · Master QR Sheet
                      </h3>
                      <p className="text-[11px] font-semibold text-slate-500 truncate tabular-nums">
                        {qrSheetLibrary.location} · {total} Desks (Level-H Center Badge QRs)
                      </p>
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setQrSheetLibrary(null)}
                  className="w-8 h-8 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
                  aria-label="Close QR sheet preview"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                {labels.map((label) => {
                  const url = qrSheetPreviewUrls[`${qrSheetLibrary.id}:${label}`];
                  return (
                    <div
                      key={label}
                      className="p-2.5 rounded-2xl border-2 border-slate-200 bg-slate-50/70 flex flex-col items-center text-center gap-1"
                    >
                      <span className="font-display text-xs font-black text-[#3c3c3c]">
                        Seat {label} · #{formatSeatBadgeNumber(label)}
                      </span>
                      <div className="w-20 h-20 rounded-xl bg-white border border-slate-200 flex items-center justify-center p-1">
                        {url ? (
                          <img src={url} alt={`${label} QR`} className="w-full h-full object-contain" />
                        ) : (
                          <Loader2 className="w-4 h-4 animate-spin text-slate-300" />
                        )}
                      </div>
                      <span className="text-[9px] font-extrabold text-slate-600 truncate max-w-full">
                        {qrSheetLibrary.name}
                      </span>
                      <span className="text-[8px] font-bold text-[#1899d6]">
                        Scan to Check-In / Out
                      </span>
                    </div>
                  );
                })}
              </div>

              {totalPages > 1 && (
                <div className="flex items-center justify-between text-xs">
                  <button
                    type="button"
                    onClick={() => setQrSheetPreviewPage((p) => Math.max(0, p - 1))}
                    disabled={safePage === 0}
                    className="px-3 py-1.5 rounded-xl font-black duo-btn-white disabled:opacity-40 cursor-pointer flex items-center gap-1"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Prev</span>
                  </button>
                  <span className="font-black text-slate-500 tabular-nums">
                    Preview {safePage + 1} / {totalPages}
                  </span>
                  <button
                    type="button"
                    onClick={() => setQrSheetPreviewPage((p) => Math.min(totalPages - 1, p + 1))}
                    disabled={safePage >= totalPages - 1}
                    className="px-3 py-1.5 rounded-xl font-black duo-btn-white disabled:opacity-40 cursor-pointer flex items-center gap-1"
                  >
                    <span>Next</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              <div className="flex items-center justify-between gap-2 pt-2 border-t-2 border-slate-100">
                <button
                  type="button"
                  onClick={() => setQrSheetLibrary(null)}
                  className="px-4 py-2 rounded-xl text-xs font-black duo-btn-white cursor-pointer min-h-[42px]"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={() => void handleDownloadLibraryMasterQrPdf(qrSheetLibrary)}
                  disabled={isBusy}
                  className="px-5 py-2 rounded-xl text-xs font-black duo-btn-blue flex items-center gap-2 cursor-pointer min-h-[42px] disabled:opacity-60"
                >
                  {isBusy ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Download className="w-4 h-4" />
                  )}
                  <span>
                    {isBusy
                      ? `Generating ${total} QRs...`
                      : `Download Master QR PDF (${total} Seats)`}
                  </span>
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* MODAL: Enrolled Student Detail & Management Actions */}
      {selectedLibrary && selectedLibStudentDetail && (() => {
        const st = selectedLibStudentDetail;
        const exited = isStudentExited(st);
        const daysLeft = calculateDaysRemaining(st.subscription_end);
        const isExpired = !exited && daysLeft < 0;
        const isExpiringUrgent = !exited && daysLeft >= 0 && daysLeft <= 2;
        const needsRenewalAlert = !exited && (isExpired || isExpiringUrgent);
        const isNew = isNewlyAddedStudent(st);
        const studentCode = getStudentAccessCode(st.id);

        const selectedLibVenueType = normalizeVenueType(selectedLibrary.venue_type);
        const selectedLibCode =
          selectedLibVenueType === 'gym'
            ? undefined
            : (selectedLibrary.attendance_code || selectedLibrary.slug || selectedLibrary.id || '').trim() || undefined;
        const preparedModalReceipt =
          selectedLibVenueType === 'gym'
            ? undefined
            : prepareAlertReceiptLink(
                st,
                selectedLibrary,
                selectedLibVenueType,
                'Admission Receipt',
                studentCode !== 'Not Issued' ? studentCode : undefined
              );

        const waWelcomeUrl =
          selectedLibVenueType === 'gym'
            ? generateWhatsAppToPhoneUrl(
                st.phone,
                buildStudentJoiningMessage(
                  st.name,
                  selectedLibrary.name,
                  '',
                  st.shift,
                  st.subscription_end,
                  undefined,
                  'gym'
                )
              )
            : generateWhatsAppWelcomeUrl(
                st.phone,
                st.name,
                selectedLibrary.name,
                st.seat_number,
                st.shift,
                studentCode,
                portalUrl,
                selectedLibCode,
                preparedModalReceipt?.receiptUrl
              );

        const waReminderUrl = generateWhatsAppReminderUrl(
          st.phone,
          st.name,
          selectedLibrary.name,
          st.seat_number,
          st.subscription_end,
          daysLeft,
          studentCode !== 'Not Issued' ? studentCode : undefined,
          selectedLibVenueType,
          selectedLibCode
        );

        const waThankYouUrl = generateWhatsAppThankYouUrl(
          st.phone,
          st.name,
          selectedLibrary.name
        );

        return (
          <div className="fixed inset-0 z-50 overflow-y-auto bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white border-3 border-[#e5e5e5] rounded-3xl max-w-md w-full p-5 sm:p-6 duo-card shadow-2xl animate-in fade-in zoom-in-95 duration-150 space-y-4">
              {/* Header */}
              <div className="flex items-start justify-between gap-3 pb-3 border-b-2 border-slate-100">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="font-display text-base sm:text-lg font-black text-[#3c3c3c] truncate">
                      {st.name}
                    </h3>
                    <span
                      className={`font-mono text-[11px] font-black px-2 py-0.5 rounded-lg ${
                        exited
                          ? 'bg-slate-100 text-slate-500'
                          : 'bg-sky-50 text-[#1899d6] border border-sky-200'
                      }`}
                    >
                      Seat #{st.seat_number}{exited ? ' (Freed)' : ''}
                    </span>
                  </div>
                  <p className="text-[11px] font-semibold text-slate-500 truncate mt-0.5">
                    {selectedLibrary.name} · {st.shift}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedLibStudentDetail(null)}
                  className="w-8 h-8 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
                  aria-label="Close student details"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Status & Details Grid */}
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200/80">
                  <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 block">
                    Student Pin
                  </span>
                  <div className="flex items-center justify-between gap-2 mt-1">
                    <span className="font-mono text-sm font-black text-[#3c3c3c] truncate">
                      {studentCode}
                    </span>
                    {studentCode !== 'Not Issued' && (
                      <button
                        type="button"
                        onClick={() => {
                          if (typeof navigator !== 'undefined' && navigator.clipboard) {
                            void navigator.clipboard.writeText(studentCode);
                            playSound('pop');
                            setCopiedStudentCode(true);
                            setTimeout(() => setCopiedStudentCode(false), 1500);
                          }
                        }}
                        className="text-[10px] font-black text-[#1899d6] hover:underline cursor-pointer shrink-0"
                      >
                        {copiedStudentCode ? 'Copied' : 'Copy'}
                      </button>
                    )}
                  </div>
                </div>

                <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200/80">
                  <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 block">
                    Phone Number
                  </span>
                  <a
                    href={`tel:${st.phone}`}
                    className="inline-flex items-center gap-1 mt-1 font-mono text-xs sm:text-sm font-black text-[#1899d6] hover:underline truncate"
                  >
                    <Phone className="w-3 h-3 shrink-0" />
                    <span className="truncate">{st.phone}</span>
                  </a>
                </div>

                <div
                  className={`col-span-2 p-3 rounded-2xl border flex items-center justify-between gap-2 ${
                    exited
                      ? 'bg-slate-50 border-slate-200'
                      : isExpired
                      ? 'bg-red-50/70 border-red-200'
                      : isExpiringUrgent
                      ? 'bg-amber-50/70 border-amber-200'
                      : 'bg-emerald-50/50 border-emerald-200'
                  }`}
                >
                  <div>
                    <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 block">
                      Subscription Validity
                    </span>
                    <span className="text-xs sm:text-sm font-black text-[#3c3c3c] tabular-nums mt-0.5 block">
                      {exited
                        ? `Exited ${formatFriendlyDate(getStudentExitDate(st) || st.subscription_end)}`
                        : `Valid till ${formatFriendlyDate(st.subscription_end)}`}
                    </span>
                  </div>
                  <div className="shrink-0 text-right">
                    {exited ? (
                      <span className="px-2.5 py-1 rounded-lg bg-amber-100 text-amber-800 border border-amber-200 text-[10px] font-black uppercase">
                        Exited
                      </span>
                    ) : isExpired ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-red-100 text-red-700 border border-red-200 text-[10px] font-black uppercase tabular-nums">
                        <AlertTriangle className="w-3 h-3" />
                        Expired {Math.abs(daysLeft)}d
                      </span>
                    ) : isExpiringUrgent ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-100 text-amber-800 border border-amber-200 text-[10px] font-black uppercase tabular-nums">
                        <AlertTriangle className="w-3 h-3" />
                        {daysLeft === 0 ? 'Due Today' : `${daysLeft}d left`}
                      </span>
                    ) : (
                      <span className="px-2.5 py-1 rounded-lg bg-emerald-100 text-[#46a302] border border-emerald-200 text-[10px] font-black uppercase tabular-nums">
                        {isNew ? 'New · ' : 'Active · '}
                        {daysLeft}d left
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Management Actions */}
              <div className="space-y-2 pt-1">
                {exited ? (
                  <a
                    {...getWhatsAppLinkProps(waThankYouUrl)}
                    onClick={() => {
                      void dataService
                        .markStudentAlertTag(st, 'EXIT_SENT')
                        .then((updated) => {
                          setAllStudents((prev) =>
                            prev.map((item) => (item.id === st.id ? updated : item))
                          );
                        })
                        .catch(() => null);
                      setSelectedLibStudentDetail(null);
                    }}
                    className="w-full py-2.5 px-4 rounded-2xl text-xs font-black duo-btn-green flex items-center justify-center gap-1.5 cursor-pointer min-h-[42px]"
                  >
                    <HeartHandshake className="w-4 h-4" />
                    <span>Send Thank You WA</span>
                  </a>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <a
                      {...getWhatsAppLinkProps(waWelcomeUrl)}
                      onClick={() => {
                        if (preparedModalReceipt) {
                          persistShortReceiptInBackground(
                            preparedModalReceipt.receiptData,
                            preparedModalReceipt.shortId
                          );
                        }
                      }}
                      className={`py-2.5 px-3 rounded-2xl text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer min-h-[42px] ${
                        !needsRenewalAlert ? 'duo-btn-green' : 'duo-btn-white text-[#46a302]'
                      }`}
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>Send Login WA</span>
                    </a>

                    <a
                      {...getWhatsAppLinkProps(waReminderUrl)}
                      className={`py-2.5 px-3 rounded-2xl text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer min-h-[42px] ${
                        isExpired
                          ? 'duo-btn-red'
                          : isExpiringUrgent
                          ? 'duo-btn-orange'
                          : 'duo-btn-white text-slate-700'
                      }`}
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      <span>{needsRenewalAlert ? 'Renew Alert WA' : 'Remind WA'}</span>
                    </a>
                  </div>
                )}
              </div>

              {/* Footer */}
              <div className="flex justify-end pt-2 border-t-2 border-slate-100">
                <button
                  type="button"
                  onClick={() => setSelectedLibStudentDetail(null)}
                  className="px-4 py-2 rounded-xl text-xs font-black duo-btn-white cursor-pointer min-h-[40px]"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* MODAL: Multi-Library Bulk QR PDF Generator (Super Admin Exclusive) */}
      {showBulkQrModal && (() => {
        const qrEligibleLibs = libraries.filter(
          (l) => normalizeVenueType(l.venue_type) !== 'gym'
        );
        const activeLibs = qrEligibleLibs.filter(
          (l) => (l.subscription_status || '').toLowerCase() === 'active'
        );
        const q = bulkQrSearch.trim().toLowerCase();
        const visibleBulkLibs = qrEligibleLibs.filter((lib) => {
          if (bulkQrFilter === 'active' && (lib.subscription_status || '').toLowerCase() !== 'active') {
            return false;
          }
          if (!q) return true;
          return (
            lib.name.toLowerCase().includes(q) ||
            (lib.location || '').toLowerCase().includes(q) ||
            (lib.owner_name || '').toLowerCase().includes(q)
          );
        });

        const selectedLibsOrdered = bulkQrSelectedLibIds
          .map((id) => qrEligibleLibs.find((l) => l.id === id))
          .filter((l): l is Library => Boolean(l));

        let totalSelectedSeats = 0;
        let separatePages = 0;
        for (const lib of selectedLibsOrdered) {
          const count = getLibrarySeatLabelsForBulk(lib).length;
          totalSelectedSeats += count;
          separatePages += Math.ceil(count / 12);
        }
        const mergedPages = totalSelectedSeats > 0 ? Math.ceil(totalSelectedSeats / 12) : 0;
        const pagesSaved = Math.max(0, separatePages - mergedPages);

        return (
          <div className="fixed inset-0 z-50 overflow-y-auto bg-black/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
            <div className="bg-white border-3 border-[#e5e5e5] rounded-3xl max-w-xl w-full max-h-[92dvh] flex flex-col p-4 sm:p-6 duo-card shadow-2xl animate-in fade-in zoom-in-95 duration-150 gap-3.5">
              {/* Modal Header */}
              <div className="flex items-start justify-between gap-3 pb-3 border-b-2 border-slate-100 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-10 h-10 rounded-2xl bg-[#a855f7] text-white flex items-center justify-center border-b-3 border-[#7e22ce] shrink-0">
                    <Layers className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-display text-base sm:text-lg font-black text-[#3c3c3c] truncate">
                      Multi-Library Bulk QR PDF
                    </h3>
                    <p className="text-[11px] font-semibold text-slate-500 leading-tight">
                      Pack multiple libraries sequentially on continuous A4 sheets (12/page) to save paper
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={generatingBulkQr}
                  onClick={() => setShowBulkQrModal(false)}
                  className="w-8 h-8 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0 disabled:opacity-40"
                  aria-label="Close bulk QR modal"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Search & Batch Selection Bar */}
              <div className="space-y-2 shrink-0">
                <div className="flex flex-col sm:flex-row gap-2">
                  <div className="relative flex-1 min-w-0">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={bulkQrSearch}
                      onChange={(e) => setBulkQrSearch(e.target.value)}
                      placeholder="Filter libraries by name, city, or owner..."
                      className="w-full pl-8 pr-3 py-2 rounded-xl border-2 border-[#e5e5e5] focus:border-[#a855f7] focus:outline-hidden text-xs font-bold bg-white"
                    />
                  </div>
                  <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl shrink-0">
                    {(['all', 'active'] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setBulkQrFilter(mode)}
                        className={`px-3 py-1 rounded-lg text-[11px] font-black capitalize cursor-pointer transition-all ${
                          bulkQrFilter === mode
                            ? 'bg-white text-[#3c3c3c] shadow-xs'
                            : 'text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        {mode === 'active' ? `Active (${activeLibs.length})` : `All (${libraries.length})`}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      type="button"
                      disabled={generatingBulkQr || activeLibs.length === 0}
                      onClick={() => {
                        playSound('pop');
                        setBulkQrError(null);
                        setBulkQrSuccess(null);
                        setBulkQrSelectedLibIds(activeLibs.map((l) => l.id));
                      }}
                      className="px-2.5 py-1 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-[#46a302] text-[11px] font-black cursor-pointer disabled:opacity-40"
                    >
                      Select All Active ({activeLibs.length})
                    </button>
                    <button
                      type="button"
                      disabled={generatingBulkQr || visibleBulkLibs.length === 0}
                      onClick={() => {
                        playSound('pop');
                        setBulkQrError(null);
                        setBulkQrSuccess(null);
                        const merged = new Set(bulkQrSelectedLibIds);
                        visibleBulkLibs.forEach((l) => merged.add(l.id));
                        setBulkQrSelectedLibIds(Array.from(merged));
                      }}
                      className="px-2.5 py-1 rounded-xl bg-sky-50 hover:bg-sky-100 border border-sky-200 text-[#1899d6] text-[11px] font-black cursor-pointer disabled:opacity-40"
                    >
                      Select Visible ({visibleBulkLibs.length})
                    </button>
                    {bulkQrSelectedLibIds.length > 0 && (
                      <button
                        type="button"
                        disabled={generatingBulkQr}
                        onClick={() => {
                          playSound('pop');
                          setBulkQrError(null);
                          setBulkQrSuccess(null);
                          setBulkQrSelectedLibIds([]);
                        }}
                        className="px-2.5 py-1 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 text-[11px] font-black cursor-pointer disabled:opacity-40"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  <span className="text-[11px] font-black text-slate-500 tabular-nums">
                    {selectedLibsOrdered.length} selected
                  </span>
                </div>
              </div>

              {/* Paper-Saving Summary Banner */}
              <div className="p-3 rounded-2xl bg-slate-50 border-2 border-slate-200/80 flex items-center justify-between gap-2 flex-wrap shrink-0">
                <div className="flex items-center gap-3 text-xs tabular-nums flex-wrap">
                  <div>
                    <span className="text-[10px] font-black uppercase text-slate-400 block">
                      Total QRs
                    </span>
                    <span className="font-display text-sm font-black text-[#3c3c3c]">
                      {totalSelectedSeats} Stickers
                    </span>
                  </div>
                  <div className="h-6 w-px bg-slate-200" />
                  <div>
                    <span className="text-[10px] font-black uppercase text-slate-400 block">
                      Separate vs Merged
                    </span>
                    <span className="font-display text-sm font-black text-[#1899d6]">
                      {separatePages} pgs → {mergedPages} A4 {mergedPages === 1 ? 'page' : 'pages'}
                    </span>
                  </div>
                </div>
                {pagesSaved > 0 ? (
                  <span className="px-2.5 py-1 rounded-xl bg-emerald-100 border border-emerald-300 text-[#46a302] text-[11px] font-black tabular-nums">
                    Saves {pagesSaved} A4 Sheet{pagesSaved > 1 ? 's' : ''}!
                  </span>
                ) : (
                  <span className="px-2.5 py-1 rounded-xl bg-white border border-slate-200 text-slate-500 text-[10px] font-bold">
                    12 QRs / A4 Page
                  </span>
                )}
              </div>

              {/* Scrollable Multi-Select Library List */}
              <div className="flex-1 min-h-0 overflow-y-auto border-2 border-slate-100 rounded-2xl divide-y divide-slate-100 bg-white">
                {visibleBulkLibs.length === 0 ? (
                  <div className="p-6 text-center text-xs font-bold text-slate-400">
                    No matching libraries found.
                  </div>
                ) : (
                  visibleBulkLibs.map((lib) => {
                    const orderIdx = bulkQrSelectedLibIds.indexOf(lib.id);
                    const isSelected = orderIdx !== -1;
                    const isActive = (lib.subscription_status || '').toLowerCase() === 'active';
                    const seatCount = getLibrarySeatLabelsForBulk(lib).length;

                    return (
                      <button
                        key={lib.id}
                        type="button"
                        disabled={generatingBulkQr}
                        onClick={() => toggleBulkQrLibrary(lib.id)}
                        className={`w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left cursor-pointer transition-colors ${
                          isSelected ? 'bg-purple-50/70 hover:bg-purple-50' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className={`w-5 h-5 rounded-md border-2 flex items-center justify-center shrink-0 transition-colors ${
                              isSelected
                                ? 'bg-[#a855f7] border-[#9333ea] text-white'
                                : 'bg-white border-slate-300'
                            }`}
                          >
                            {isSelected && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="font-display text-xs sm:text-sm font-black text-[#3c3c3c] truncate">
                                {lib.name}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded-md text-[9px] font-black uppercase shrink-0 ${
                                  isActive
                                    ? 'bg-emerald-100 text-emerald-700'
                                    : 'bg-slate-100 text-slate-500'
                                }`}
                              >
                                {isActive ? 'Active' : 'Paused'}
                              </span>
                            </div>
                            <p className="text-[10px] font-semibold text-slate-500 truncate mt-0.5 tabular-nums">
                              {lib.location || 'Study Hall'} · {seatCount} desk QR stickers
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {isSelected && (
                            <span className="px-2 py-0.5 rounded-lg bg-[#a855f7] text-white text-[10px] font-black tabular-nums">
                              #{orderIdx + 1}
                            </span>
                          )}
                          <span className="text-[11px] font-black text-slate-500 tabular-nums">
                            {seatCount} seats
                          </span>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>

              <p className="text-[10px] font-semibold text-slate-500 leading-snug shrink-0">
                Each library begins with a clear <strong className="text-slate-700">--- Library Name (Seats) ---</strong> section divider, and every card prints <strong className="text-slate-700">Library • Seat</strong> with a universal <code className="font-mono text-[9.5px] bg-slate-100 px-1 rounded">/scanner?lib=...&amp;seat=...</code> URL scannable by any phone camera, Google Lens, or the Ekā scanner.
              </p>

              {bulkQrError && (
                <div className="px-3 py-2 rounded-xl bg-red-50 border border-red-200 text-xs font-bold text-red-700 flex items-center gap-2 shrink-0">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{bulkQrError}</span>
                </div>
              )}

              {bulkQrSuccess && (
                <div className="px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800 flex items-center gap-2 shrink-0">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>{bulkQrSuccess}</span>
                </div>
              )}

              {/* Modal Footer */}
              <div className="flex items-center justify-between gap-2 pt-2 border-t-2 border-slate-100 shrink-0">
                <button
                  type="button"
                  disabled={generatingBulkQr}
                  onClick={() => setShowBulkQrModal(false)}
                  className="px-4 py-2.5 rounded-xl text-xs font-black duo-btn-white cursor-pointer min-h-[42px] disabled:opacity-40"
                >
                  Close
                </button>
                <button
                  type="button"
                  disabled={generatingBulkQr || selectedLibsOrdered.length === 0}
                  onClick={() => void handleGenerateMultiLibraryBulkQrPdf()}
                  className="flex-1 sm:flex-none px-5 py-2.5 rounded-xl text-xs font-black duo-btn-purple flex items-center justify-center gap-2 cursor-pointer min-h-[42px] disabled:opacity-50"
                >
                  {generatingBulkQr ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>
                        {bulkQrProgress && bulkQrProgress.total > 0
                          ? `Generating ${bulkQrProgress.completed}/${bulkQrProgress.total} QRs...`
                          : 'Preparing QRs...'}
                      </span>
                    </>
                  ) : (
                    <>
                      <Download className="w-4 h-4" />
                      <span>
                        Download Combined PDF ({totalSelectedSeats} QRs · {mergedPages}p)
                      </span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* MODAL: View / Edit Venue Details */}
      {editingVenue && (() => {
        const isGymEdit = editVenueForm.venue_type === 'gym';
        const hasPhone = editVenueForm.contact_phone.replace(/\D/g, '').length >= 7;
        const telHref = hasPhone ? generatePhoneCallUrl(editVenueForm.contact_phone) : '';
        const standardStatuses = ['active', 'inactive', 'expiring_soon', 'expired'];
        const currentStatusVal = editVenueForm.subscription_status || 'active';
        const hasCustomStatus = !standardStatuses.includes(currentStatusVal.toLowerCase());

        return (
          <div className="fixed inset-0 z-50 overflow-y-auto bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white border-3 border-[#e5e5e5] rounded-3xl max-w-lg w-full p-5 sm:p-6 duo-card shadow-2xl my-auto">
              <div className="flex items-start justify-between gap-3 pb-3 border-b-2 border-slate-100">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${
                      isGymEdit ? 'bg-orange-100 text-orange-600' : 'bg-sky-100 text-[#1899d6]'
                    }`}
                  >
                    {isGymEdit ? <Dumbbell className="w-5 h-5" /> : <Building2 className="w-5 h-5" />}
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-display text-base sm:text-lg font-black text-[#3c3c3c] truncate">
                      View / Edit Venue
                    </h3>
                    <p className="text-[11px] font-semibold text-slate-500 truncate">
                      {editingVenue.name || 'N/A'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={savingVenueEdit}
                  onClick={() => {
                    setVenueEditError(null);
                    setEditingVenue(null);
                  }}
                  className="w-8 h-8 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 cursor-pointer disabled:opacity-50 shrink-0"
                  aria-label="Close modal"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Read-only record summary */}
              <div className="mt-3 p-2.5 rounded-2xl bg-slate-50 border border-slate-200/80 grid grid-cols-2 sm:grid-cols-3 gap-2 text-[10px]">
                <div className="min-w-0">
                  <span className="block font-black uppercase text-slate-400">Venue ID</span>
                  <span className="block font-mono font-bold text-slate-700 truncate" title={editingVenue.id || 'N/A'}>
                    {editingVenue.id || 'N/A'}
                  </span>
                </div>
                <div className="min-w-0">
                  <span className="block font-black uppercase text-slate-400">Created</span>
                  <span className="block font-bold text-slate-700 truncate">
                    {editingVenue.created_at ? formatFriendlyDate(editingVenue.created_at) : 'N/A'}
                  </span>
                </div>
                <div className="min-w-0 col-span-2 sm:col-span-1">
                  <span className="block font-black uppercase text-slate-400">Venue Code</span>
                  <span className="block font-mono font-bold text-slate-700 truncate">
                    {editingVenue.attendance_code || editingVenue.slug || 'N/A'}
                  </span>
                </div>
              </div>

              {venueEditError && (
                <div className="mt-3 p-3 rounded-2xl bg-red-50 border-2 border-red-200 text-xs font-bold text-red-700 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{venueEditError}</span>
                </div>
              )}

              <form onSubmit={handleSaveVenueEdit} className="mt-4 space-y-3">
                {/* Venue Type */}
                <div>
                  <label className="block text-xs font-black uppercase text-slate-600 mb-1.5">
                    Venue Type
                  </label>
                  <div className="grid grid-cols-2 gap-2 p-1 rounded-2xl bg-slate-100 border border-slate-200">
                    <button
                      type="button"
                      disabled={savingVenueEdit}
                      onClick={() => setEditVenueForm({ ...editVenueForm, venue_type: 'library' })}
                      className={`py-2 px-3 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer transition-all disabled:opacity-50 ${
                        editVenueForm.venue_type === 'library'
                          ? 'bg-white text-[#1899d6] shadow-xs border border-sky-200'
                          : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      <Building2 className="w-3.5 h-3.5" />
                      <span>Library</span>
                    </button>
                    <button
                      type="button"
                      disabled={savingVenueEdit}
                      onClick={() => setEditVenueForm({ ...editVenueForm, venue_type: 'gym' })}
                      className={`py-2 px-3 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer transition-all disabled:opacity-50 ${
                        editVenueForm.venue_type === 'gym'
                          ? 'bg-white text-orange-600 shadow-xs border border-orange-200'
                          : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      <Dumbbell className="w-3.5 h-3.5" />
                      <span>Gym</span>
                    </button>
                  </div>
                </div>

                {/* Venue Name */}
                <div>
                  <label className="block text-xs font-black uppercase text-slate-600 mb-1">
                    Venue Name *
                  </label>
                  <input
                    type="text"
                    required
                    disabled={savingVenueEdit}
                    placeholder={isGymEdit ? 'e.g. IronCore Fitness Gym' : 'e.g. Vidya Study Hub'}
                    value={editVenueForm.name}
                    onChange={(e) => setEditVenueForm({ ...editVenueForm, name: e.target.value })}
                    className="w-full px-3.5 py-2 rounded-xl border-2 border-[#e5e5e5] focus:border-[#58cc02] focus:outline-hidden text-xs font-bold text-[#3c3c3c]"
                  />
                </div>

                {/* City / Area / Address */}
                <div>
                  <label className="block text-xs font-black uppercase text-slate-600 mb-1">
                    City / Area / Address
                  </label>
                  <input
                    type="text"
                    disabled={savingVenueEdit}
                    placeholder="N/A"
                    value={editVenueForm.location}
                    onChange={(e) => setEditVenueForm({ ...editVenueForm, location: e.target.value })}
                    className="w-full px-3.5 py-2 rounded-xl border-2 border-[#e5e5e5] focus:border-[#58cc02] focus:outline-hidden text-xs font-bold text-[#3c3c3c]"
                  />
                </div>

                {/* Capacity & Owner Name */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-black uppercase text-slate-600 mb-1">
                      {isGymEdit ? 'Capacity' : 'Total Seats / Capacity'}
                    </label>
                    <input
                      type="number"
                      min="0"
                      max="5000"
                      step="1"
                      disabled={savingVenueEdit}
                      placeholder="0"
                      value={editVenueForm.total_seats}
                      onChange={(e) => setEditVenueForm({ ...editVenueForm, total_seats: e.target.value })}
                      className="w-full px-3.5 py-2 rounded-xl border-2 border-[#e5e5e5] focus:border-[#58cc02] focus:outline-hidden text-xs font-bold text-[#3c3c3c] tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-black uppercase text-slate-600 mb-1">
                      Owner Name
                    </label>
                    <input
                      type="text"
                      disabled={savingVenueEdit}
                      placeholder="N/A"
                      value={editVenueForm.owner_name}
                      onChange={(e) => setEditVenueForm({ ...editVenueForm, owner_name: e.target.value })}
                      className="w-full px-3.5 py-2 rounded-xl border-2 border-[#e5e5e5] focus:border-[#58cc02] focus:outline-hidden text-xs font-bold text-[#3c3c3c]"
                    />
                  </div>
                </div>

                {/* Owner Phone Number with Copy & Call */}
                <div>
                  <label className="block text-xs font-black uppercase text-slate-600 mb-1">
                    Owner Phone Number
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="tel"
                      disabled={savingVenueEdit}
                      placeholder="N/A"
                      value={editVenueForm.contact_phone}
                      onChange={(e) => {
                        setCopiedOwnerPhone(false);
                        setEditVenueForm({ ...editVenueForm, contact_phone: e.target.value });
                      }}
                      className="flex-1 min-w-0 px-3.5 py-2 rounded-xl border-2 border-[#e5e5e5] focus:border-[#58cc02] focus:outline-hidden text-xs font-bold font-mono text-[#3c3c3c]"
                    />
                    <button
                      type="button"
                      disabled={!editVenueForm.contact_phone.trim()}
                      onClick={() => void handleCopyOwnerPhone(editVenueForm.contact_phone)}
                      className="px-2.5 py-2 rounded-xl duo-btn-white text-slate-700 flex items-center gap-1 text-[11px] font-black cursor-pointer shrink-0 disabled:opacity-40 min-h-[38px]"
                      title="Copy owner phone number"
                      aria-label="Copy owner phone number"
                    >
                      {copiedOwnerPhone ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-[#46a302]" />
                          <span className="hidden sm:inline text-[#46a302]">Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">Copy</span>
                        </>
                      )}
                    </button>
                    {telHref && (
                      <a
                        href={telHref}
                        className="px-2.5 py-2 rounded-xl duo-btn-green flex items-center gap-1 text-[11px] font-black shrink-0 min-h-[38px]"
                        title={`Call ${editVenueForm.contact_phone}`}
                        aria-label={`Call ${editVenueForm.contact_phone}`}
                      >
                        <Phone className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Call</span>
                      </a>
                    )}
                  </div>
                </div>

                {/* Subscription Status & Validity */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-black uppercase text-slate-600 mb-1">
                      Subscription Status
                    </label>
                    <select
                      disabled={savingVenueEdit}
                      value={currentStatusVal}
                      onChange={(e) => setEditVenueForm({ ...editVenueForm, subscription_status: e.target.value })}
                      className="w-full px-3.5 py-2 rounded-xl border-2 border-[#e5e5e5] focus:border-[#58cc02] focus:outline-hidden text-xs font-bold text-[#3c3c3c] bg-white"
                    >
                      <option value="active">Active</option>
                      <option value="inactive">Inactive</option>
                      <option value="expiring_soon">Expiring Soon</option>
                      <option value="expired">Expired</option>
                      {hasCustomStatus && <option value={currentStatusVal}>{currentStatusVal}</option>}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-black uppercase text-slate-600 mb-1">
                      Validity / Expiry Date
                    </label>
                    <input
                      type="date"
                      disabled={savingVenueEdit}
                      value={editVenueForm.subscription_expiry}
                      onChange={(e) => setEditVenueForm({ ...editVenueForm, subscription_expiry: e.target.value })}
                      className="w-full px-3.5 py-2 rounded-xl border-2 border-[#e5e5e5] focus:border-[#58cc02] focus:outline-hidden text-xs font-bold text-[#3c3c3c]"
                    />
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    disabled={savingVenueEdit}
                    onClick={() => {
                      setVenueEditError(null);
                      setEditingVenue(null);
                    }}
                    className="px-4 py-2 rounded-xl text-xs font-black duo-btn-white cursor-pointer disabled:opacity-50 min-h-[40px]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingVenueEdit}
                    className="px-5 py-2 rounded-xl text-xs font-black duo-btn-green flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60 min-h-[40px]"
                  >
                    {savingVenueEdit && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>{savingVenueEdit ? 'Saving...' : 'Save Changes'}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
