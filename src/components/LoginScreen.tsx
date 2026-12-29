/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Building2,
  Dumbbell,
  KeyRound,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import { dataService } from '../lib/supabase';
import { playSound, fireDuolingoConfetti } from '../lib/utils';
import { AuthSession, Library, normalizeVenueType } from '../types/database';
import { EkaSigmaIcon, EkaWordmark } from './EkaLogoMark';
import { PublicFooter } from './PublicFooter';
import {
  LegalPageSlug,
  getLegalPagePath,
  handleLegalLinkClick,
} from '../lib/businessCompliance';

interface LoginScreenProps {
  onLoginSuccess: (session: AuthSession) => void;
  targetOwnerLibraryId?: string | null;
  onClearTargetLibrary?: () => void;
  onNavigateLegal?: (slug: LegalPageSlug) => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  onLoginSuccess,
  targetOwnerLibraryId,
  onClearTargetLibrary,
  onNavigateLegal,
}) => {
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [targetLibrary, setTargetLibrary] = useState<Library | null>(null);
  const [loadingTargetLibrary, setLoadingTargetLibrary] = useState(false);

  useEffect(() => {
    const libId = (targetOwnerLibraryId || '').trim();
    if (!libId) {
      setTargetLibrary(null);
      setLoadingTargetLibrary(false);
      return;
    }
    let cancelled = false;
    setLoadingTargetLibrary(true);
    setError(null);
    void dataService
      .getLibraryById(libId)
      .then((lib) => {
        if (cancelled) return;
        setTargetLibrary(lib);
        if (!lib) {
          setError('The account linked to this link could not be found.');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError('Unable to load details. Check your connection and try again.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingTargetLibrary(false);
      });
    return () => {
      cancelled = true;
    };
  }, [targetOwnerLibraryId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = code.trim().toUpperCase();
    if (!cleanCode) {
      setError('Please enter your access code.');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const record = await dataService.verifyAccessCode(cleanCode);
      if (!record) {
        playSound('pop');
        setError('Invalid or inactive access code. Please double-check and try again.');
        setLoading(false);
        return;
      }

      if (targetOwnerLibraryId) {
        if (record.role !== 'owner' || record.reference_id !== targetOwnerLibraryId) {
          playSound('pop');
          setError(
            `This link is assigned to ${
              targetLibrary?.name || targetOwnerLibraryId
            }. Please enter the matching access code.`
          );
          setLoading(false);
          return;
        }
      }

      // 1. MASTER ADMIN: Always routed directly to Admin Dashboard
      if (record.role === 'admin') {
        playSound('success');
        fireDuolingoConfetti();
        onLoginSuccess({
          code: record.code,
          role: 'admin',
          reference_id: record.reference_id,
        });
        return;
      }

      // 2. VENUE OWNER (Library or Gym): Auto-route based on linked venue_type
      if (record.role === 'owner') {
        if (!record.reference_id) {
          playSound('pop');
          setError('No venue is linked to this access code. Please contact the administrator.');
          setLoading(false);
          return;
        }

        const venue =
          targetLibrary && targetLibrary.id === record.reference_id
            ? targetLibrary
            : await dataService.getLibraryById(record.reference_id);

        if (!venue) {
          playSound('pop');
          setError('Your venue record could not be found. Please contact the administrator.');
          setLoading(false);
          return;
        }

        const venueStatus = (venue.subscription_status || '').trim().toLowerCase();
        if (venueStatus !== 'active') {
          playSound('pop');
          setError('Your subscription is inactive or expired. Please contact the administrator.');
          setLoading(false);
          return;
        }

        playSound('success');
        fireDuolingoConfetti();
        onLoginSuccess({
          code: record.code,
          role: 'owner',
          reference_id: record.reference_id,
          library: {
            ...venue,
            venue_type: normalizeVenueType(venue.venue_type),
          },
        });
        return;
      }

      playSound('pop');
      setError('Invalid access code for this portal. Please contact your administrator.');
    } catch (err: any) {
      setError(`Verification error: ${err.message || 'Could not verify code'}`);
    } finally {
      setLoading(false);
    }
  };

  const targetIsGym = normalizeVenueType(targetLibrary?.venue_type) === 'gym';

  return (
    <div className="min-h-dvh bg-[#f7f9fa] text-[#3c3c3c] flex flex-col">
      {/* Neutral Minimal Centered Access Screen */}
      <main className="flex-1 flex flex-col items-center justify-center px-4 py-10">
        <div id="portal-access" className="w-full max-w-sm space-y-6">
          {/* Brand Header: Sigma (Σ) + Ekā */}
          <div className="flex flex-col items-center text-center gap-3">
            <a
              href="/"
              aria-label="Ekā Home"
              className="w-16 h-16 rounded-2xl bg-white border-2 border-slate-200 shadow-xs flex items-center justify-center"
            >
              <EkaSigmaIcon className="w-10 h-10" />
            </a>
            <EkaWordmark className="text-3xl" />
          </div>

          <div className="duo-card p-6 sm:p-7 bg-white space-y-5">
            {targetOwnerLibraryId && (
              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
                  {loadingTargetLibrary ? (
                    <Loader2 className="w-5 h-5 animate-spin" />
                  ) : targetIsGym ? (
                    <Dumbbell className="w-5 h-5" />
                  ) : (
                    <Building2 className="w-5 h-5" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="font-display text-sm font-black text-[#0f0f0f] truncate">
                    {loadingTargetLibrary ? 'Loading...' : targetLibrary?.name || targetOwnerLibraryId}
                  </p>
                  {targetLibrary?.location && (
                    <p className="text-xs font-medium text-slate-500 truncate">
                      {targetLibrary.location}
                    </p>
                  )}
                </div>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="accessCode"
                  className="block text-xs font-bold text-slate-600 mb-2 text-center"
                >
                  Access Code
                </label>
                <div className="relative">
                  <input
                    id="accessCode"
                    type="text"
                    placeholder="Enter access code"
                    value={code}
                    onChange={(e) => {
                      setCode(e.target.value.toUpperCase());
                      setError(null);
                    }}
                    autoComplete="off"
                    autoFocus
                    spellCheck={false}
                    className="w-full px-4 py-3.5 pl-11 rounded-2xl border-2 border-[#e5e5e5] focus:border-[#0f0f0f] focus:ring-2 focus:ring-slate-900/10 focus:outline-hidden font-display text-base font-black text-[#0f0f0f] uppercase tracking-wide placeholder:normal-case placeholder:tracking-normal placeholder:font-normal placeholder:text-slate-400 bg-white transition-colors"
                  />
                  <KeyRound className="w-5 h-5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                </div>
              </div>

              {error && (
                <div
                  role="alert"
                  className="p-3.5 rounded-2xl bg-[#E53935]/10 border border-[#E53935]/40 text-xs font-bold text-[#C62828] flex items-start gap-2.5"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={loading || !code.trim()}
                className="w-full py-3.5 px-6 rounded-2xl text-sm sm:text-base font-black bg-[#0f0f0f] hover:bg-slate-800 active:translate-y-[1px] text-white flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed transition-all whitespace-nowrap"
              >
                <span>{loading ? 'Verifying...' : 'Continue'}</span>
                <ArrowRight className="w-5 h-5 stroke-[2.5]" />
              </button>

              {targetOwnerLibraryId && onClearTargetLibrary && (
                <button
                  type="button"
                  onClick={onClearTargetLibrary}
                  className="w-full py-2 text-xs font-bold text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  Use another access code
                </button>
              )}
            </form>

            <p className="text-[11px] leading-relaxed text-center text-slate-500 pt-1">
              By continuing, you agree to our{' '}
              <a
                href={getLegalPagePath('terms-and-conditions')}
                onClick={(e) => handleLegalLinkClick(e, 'terms-and-conditions', onNavigateLegal)}
                className="font-semibold text-slate-700 underline underline-offset-2 hover:text-slate-900"
              >
                Terms &amp; Conditions
              </a>{' '}
              and{' '}
              <a
                href={getLegalPagePath('privacy-policy')}
                onClick={(e) => handleLegalLinkClick(e, 'privacy-policy', onNavigateLegal)}
                className="font-semibold text-slate-700 underline underline-offset-2 hover:text-slate-900"
              >
                Privacy Policy
              </a>
              .
            </p>
          </div>
        </div>
      </main>

      <PublicFooter onNavigateLegal={onNavigateLegal} />
    </div>
  );
};
