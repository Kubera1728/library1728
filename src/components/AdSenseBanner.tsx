/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef } from 'react';

export const ADSENSE_CLIENT_ID = 'ca-pub-6784679328086984';

interface AdSenseBannerProps {
  variant?: 'inline' | 'sticky-bottom' | 'interstitial';
  adSlot?: string;
  className?: string;
}

declare global {
  interface Window {
    adsbygoogle?: Array<Record<string, unknown>>;
  }
}

export const AdSenseBanner: React.FC<AdSenseBannerProps> = ({
  variant = 'inline',
  adSlot,
  className = '',
}) => {
  const insRef = useRef<HTMLModElement | null>(null);

  useEffect(() => {
    const el = insRef.current;
    if (!el || el.dataset.adInitialized === 'true') return;
    el.dataset.adInitialized = 'true';
    try {
      (window.adsbygoogle = window.adsbygoogle || []).push({});
    } catch {
      // Ignore AdSense push errors when ad-blockers are active or script is still loading
    }
  }, []);

  if (variant === 'sticky-bottom') {
    return (
      <div
        className={`fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-xs border-t-2 border-slate-200 shadow-[0_-4px_20px_rgba(15,23,42,0.08)] px-3 py-1.5 print:hidden ${className}`}
      >
        <div className="max-w-xl mx-auto">
          <div className="flex items-center justify-between mb-0.5">
            <span className="text-[9px] font-extrabold uppercase tracking-widest text-slate-400">
              Sponsored
            </span>
          </div>
          <div className="w-full min-h-[54px] max-h-[90px] overflow-hidden rounded-lg bg-slate-50 border border-slate-200/80 flex items-center justify-center">
            <ins
              ref={insRef}
              className="adsbygoogle block w-full"
              style={{ display: 'block', width: '100%' }}
              data-ad-client={ADSENSE_CLIENT_ID}
              {...(adSlot ? { 'data-ad-slot': adSlot } : {})}
              data-ad-format="auto"
              data-full-width-responsive="true"
            />
          </div>
        </div>
      </div>
    );
  }

  if (variant === 'interstitial') {
    return (
      <div
        className={`w-full rounded-2xl bg-slate-50 border-2 border-slate-200 p-3 flex flex-col items-center justify-center min-h-[220px] print:hidden ${className}`}
      >
        <span className="text-[9.5px] font-black uppercase tracking-widest text-slate-400 mb-2">
          Advertisement
        </span>
        <div className="w-full min-h-[180px] flex items-center justify-center overflow-hidden rounded-xl bg-white border border-slate-200/80">
          <ins
            ref={insRef}
            className="adsbygoogle block w-full"
            style={{ display: 'block', width: '100%' }}
            data-ad-client={ADSENSE_CLIENT_ID}
            {...(adSlot ? { 'data-ad-slot': adSlot } : {})}
            data-ad-format="auto"
            data-full-width-responsive="true"
          />
        </div>
      </div>
    );
  }

  return (
    <div
      className={`w-full bg-white duo-card p-3 space-y-1.5 print:hidden ${className}`}
    >
      <div className="flex items-center justify-between">
        <span className="text-[9.5px] font-black uppercase tracking-widest text-slate-400">
          Sponsored
        </span>
      </div>
      <div className="w-full min-h-[64px] overflow-hidden rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-center">
        <ins
          ref={insRef}
          className="adsbygoogle block w-full"
          style={{ display: 'block', width: '100%' }}
          data-ad-client={ADSENSE_CLIENT_ID}
          {...(adSlot ? { 'data-ad-slot': adSlot } : {})}
          data-ad-format="auto"
          data-full-width-responsive="true"
        />
      </div>
    </div>
  );
};
