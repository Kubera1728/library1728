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
    if (!el) return;

    if (el.dataset.adInitialized !== 'true') {
      el.dataset.adInitialized = 'true';
      try {
        (window.adsbygoogle = window.adsbygoogle || []).push({});
      } catch {
        // Ignore AdSense push errors when ad-blockers are active or script is still loading
      }
    }

    if (variant === 'interstitial') return;

    const targetHeight = variant === 'sticky-bottom' ? '50px' : '60px';
    const clampAdHeight = () => {
      if (el.style.height !== targetHeight) {
        el.style.height = targetHeight;
      }
      if (el.style.maxHeight !== targetHeight) {
        el.style.maxHeight = targetHeight;
      }
      el.style.overflow = 'hidden';
    };

    clampAdHeight();
    const observer = new MutationObserver(() => clampAdHeight());
    observer.observe(el, { attributes: true, attributeFilter: ['style', 'data-ad-status'] });
    return () => observer.disconnect();
  }, [variant]);

  if (variant === 'sticky-bottom') {
    return (
      <div
        className={`fixed bottom-0 inset-x-0 z-40 w-full h-[60px] max-h-[60px] overflow-hidden bg-white/95 backdrop-blur-xs border-t border-slate-200 shadow-[0_-2px_14px_rgba(15,23,42,0.08)] px-2 print:hidden ${className}`}
      >
        <div className="max-w-xl mx-auto h-full flex flex-col justify-start">
          <div className="h-[10px] flex items-center justify-between overflow-hidden shrink-0">
            <span className="text-[8px] leading-none font-extrabold uppercase tracking-widest text-slate-400">
              Sponsored
            </span>
          </div>
          <div className="eka-compact-ad w-full h-[50px] max-h-[50px] overflow-hidden rounded bg-slate-50 border border-slate-200/70 flex items-center justify-center shrink-0">
            <ins
              ref={insRef}
              className="adsbygoogle block w-full h-[50px] max-h-[50px] overflow-hidden"
              style={{
                display: 'inline-block',
                width: '100%',
                height: '50px',
                maxHeight: '50px',
                overflow: 'hidden',
              }}
              data-ad-client={ADSENSE_CLIENT_ID}
              {...(adSlot ? { 'data-ad-slot': adSlot } : {})}
              data-ad-format="horizontal"
              data-full-width-responsive="false"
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
      className={`w-full bg-white duo-card p-2.5 space-y-1 overflow-hidden print:hidden ${className}`}
    >
      <div className="flex items-center justify-between">
        <span className="text-[9px] leading-none font-black uppercase tracking-widest text-slate-400">
          Sponsored
        </span>
      </div>
      <div className="eka-compact-ad-inline w-full h-[60px] max-h-[60px] overflow-hidden rounded-lg bg-slate-50 border border-slate-200/80 flex items-center justify-center">
        <ins
          ref={insRef}
          className="adsbygoogle block w-full h-[60px] max-h-[60px] overflow-hidden"
          style={{
            display: 'inline-block',
            width: '100%',
            height: '60px',
            maxHeight: '60px',
            overflow: 'hidden',
          }}
          data-ad-client={ADSENSE_CLIENT_ID}
          {...(adSlot ? { 'data-ad-slot': adSlot } : {})}
          data-ad-format="horizontal"
          data-full-width-responsive="false"
        />
      </div>
    </div>
  );
};

