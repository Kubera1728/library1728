/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { ExternalLink, Megaphone } from 'lucide-react';

export interface DirectSponsorConfig {
  /** Toggle visibility of the direct sponsorship banner globally */
  enabled: boolean;
  /** Header micro-label shown on the banner (e.g. "SPONSORED" or "Ad Space Available") */
  label: string;
  /** Partner brand or slot headline */
  brandName: string;
  /** Short single-line promotional copy */
  tagline: string;
  /** Optional custom banner image URL (recommended horizontal ratio, e.g. 640x100) */
  imageUrl?: string;
  /** Optional click-through URL for the sponsor */
  targetUrl?: string;
  /** Optional short action label shown when targetUrl is provided */
  ctaText?: string;
}

/**
 * Central Direct Sponsorship Configuration
 * Update these fields anytime to feature a local coaching institute or brand partner,
 * or pass a custom `sponsor` prop directly to <DirectSponsorBanner />.
 */
export const DEFAULT_DIRECT_SPONSOR: DirectSponsorConfig = {
  enabled: true,
  label: 'Ad Space Available',
  brandName: 'Direct Library Partner Slot',
  tagline: 'Feature your coaching institute or student brand here.',
  imageUrl: '',
  targetUrl: '',
  ctaText: 'Visit',
};

interface DirectSponsorBannerProps {
  variant?: 'sticky-bottom' | 'inline';
  sponsor?: Partial<DirectSponsorConfig>;
  className?: string;
}

export const DirectSponsorBanner: React.FC<DirectSponsorBannerProps> = ({
  variant = 'sticky-bottom',
  sponsor,
  className = '',
}) => {
  const config: DirectSponsorConfig = {
    ...DEFAULT_DIRECT_SPONSOR,
    ...sponsor,
  };

  if (!config.enabled) return null;

  const hasImage = Boolean(config.imageUrl && config.imageUrl.trim());
  const hasLink = Boolean(config.targetUrl && /^https?:\/\//i.test(config.targetUrl.trim()));
  const badgeText = (config.label || (hasImage || hasLink ? 'SPONSORED' : 'Ad Space Available')).trim();

  const innerContent = hasImage ? (
    <div className="w-full h-full flex items-center justify-between gap-2.5 overflow-hidden">
      <span className="shrink-0 px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[8px] font-black uppercase tracking-wider text-slate-500">
        {badgeText}
      </span>
      <div className="flex-1 h-[44px] max-h-[48px] flex items-center justify-center overflow-hidden">
        <img
          src={config.imageUrl}
          alt={config.brandName || 'Sponsored Banner'}
          className="max-h-[44px] w-auto max-w-full object-contain rounded"
        />
      </div>
      {hasLink && (
        <span className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-900 text-white text-[10px] font-black">
          <span>{config.ctaText || 'Visit'}</span>
          <ExternalLink className="w-3 h-3" />
        </span>
      )}
    </div>
  ) : (
    <div className="w-full h-full flex items-center justify-between gap-2.5 overflow-hidden">
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="w-8 h-8 rounded-lg bg-slate-100 border border-slate-200/90 text-slate-600 flex items-center justify-center shrink-0">
          <Megaphone className="w-4 h-4" />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="text-[8.5px] font-black uppercase tracking-widest text-slate-400 leading-none">
              {badgeText}
            </span>
          </div>
          <p className="text-xs font-black text-slate-800 truncate leading-tight mt-0.5">
            {config.brandName}
            {config.tagline ? (
              <span className="font-semibold text-slate-500"> · {config.tagline}</span>
            ) : null}
          </p>
        </div>
      </div>

      {hasLink ? (
        <span className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 text-white text-[10px] font-black">
          <span>{config.ctaText || 'Learn More'}</span>
          <ExternalLink className="w-3 h-3" />
        </span>
      ) : (
        <span className="shrink-0 px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-[9px] font-extrabold uppercase tracking-wide text-slate-500">
          Partner Spot
        </span>
      )}
    </div>
  );

  const wrappedContent = hasLink ? (
    <a
      href={config.targetUrl}
      target="_blank"
      rel="noopener noreferrer"
      className="block w-full h-full no-underline hover:opacity-95 transition-opacity"
      aria-label={`${badgeText}: ${config.brandName}`}
    >
      {innerContent}
    </a>
  ) : (
    innerContent
  );

  if (variant === 'inline') {
    return (
      <div
        className={`w-full h-[58px] max-h-[60px] overflow-hidden bg-white duo-card px-3 flex items-center print:hidden ${className}`}
      >
        <div className="w-full h-full flex items-center">{wrappedContent}</div>
      </div>
    );
  }

  return (
    <aside
      aria-label="Direct sponsorship banner"
      className={`fixed bottom-0 inset-x-0 z-40 w-full h-[58px] max-h-[60px] overflow-hidden bg-white/95 backdrop-blur-xs border-t border-slate-200 shadow-[0_-2px_12px_rgba(15,23,42,0.06)] px-3 flex items-center print:hidden ${className}`}
    >
      <div className="max-w-xl w-full mx-auto h-full flex items-center">{wrappedContent}</div>
    </aside>
  );
};
