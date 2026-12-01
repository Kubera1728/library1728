/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { ExternalLink } from 'lucide-react';
import { EkaSigmaIcon, EkaWordmark } from './EkaLogoMark';

export interface DirectSponsorConfig {
  /** Toggle visibility of the direct sponsorship banner globally */
  enabled: boolean;
  /** Header micro-label shown when featuring an external partner (e.g. "SPONSORED") */
  label: string;
  /** Brand or partner headline */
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
 * Central Brand & Direct Sponsorship Configuration
 * Defaults to clean in-house Ekā SaaS branding. Update these fields anytime
 * (or pass a `sponsor` prop) to feature a local coaching institute or partner banner.
 */
export const DEFAULT_DIRECT_SPONSOR: DirectSponsorConfig = {
  enabled: true,
  label: '',
  brandName: 'Ekā',
  tagline: 'Ekā Library SaaS • Powered for Smart Study Halls',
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
  const badgeText = (config.label || (hasImage || hasLink ? 'SPONSORED' : '')).trim();
  const isInHouseEka = config.brandName.trim() === 'Ekā' && !hasImage;

  const innerContent = hasImage ? (
    <div className="w-full h-full flex items-center justify-between gap-2.5 overflow-hidden">
      {badgeText && (
        <span className="shrink-0 px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[8px] font-black uppercase tracking-wider text-slate-500">
          {badgeText}
        </span>
      )}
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
        <div className="w-8 h-8 rounded-lg bg-slate-100 border border-slate-200/90 flex items-center justify-center shrink-0">
          <EkaSigmaIcon className="w-5 h-5" />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            {isInHouseEka ? (
              <EkaWordmark className="text-[13px] leading-none" />
            ) : (
              <span className="font-display text-[13px] font-black text-[#0f0f0f] leading-none truncate">
                {config.brandName}
              </span>
            )}
            {badgeText && (
              <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[8px] font-extrabold uppercase tracking-wider text-slate-500 leading-none">
                {badgeText}
              </span>
            )}
          </div>
          {config.tagline && (
            <p className="text-[11px] font-semibold text-slate-500 truncate leading-tight mt-0.5">
              {config.tagline}
            </p>
          )}
        </div>
      </div>

      {hasLink && (
        <span className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 text-white text-[10px] font-black">
          <span>{config.ctaText || 'Learn More'}</span>
          <ExternalLink className="w-3 h-3" />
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
      aria-label={`${badgeText ? `${badgeText}: ` : ''}${config.brandName}`}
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
