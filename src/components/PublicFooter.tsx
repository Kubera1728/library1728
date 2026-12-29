/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Mail, MapPin, MessageCircle, Phone, ShieldCheck, Globe } from 'lucide-react';
import {
  BUSINESS_INFO,
  LEGAL_NAV_ITEMS,
  LegalPageSlug,
  handleLegalLinkClick,
} from '../lib/businessCompliance';
import { EkaSigmaIcon, EkaWordmark } from './EkaLogoMark';

interface PublicFooterProps {
  onNavigateLegal?: (slug: LegalPageSlug) => void;
  activeLegalSlug?: LegalPageSlug | null;
}

export const PublicFooter: React.FC<PublicFooterProps> = ({
  onNavigateLegal,
  activeLegalSlug = null,
}) => {
  return (
    <footer className="w-full bg-white border-t border-slate-200 text-slate-600">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 sm:py-10">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
          {/* Business Identity */}
          <div className="space-y-3">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-center shrink-0">
                <EkaSigmaIcon className="w-5 h-5" />
              </div>
              <EkaWordmark className="text-xl" />
            </div>
            <div className="space-y-1 text-xs leading-relaxed">
              <p className="font-bold text-slate-900">
                {BUSINESS_INFO.legalName}{' '}
                <span className="font-normal text-slate-500">({BUSINESS_INFO.businessType})</span>
              </p>
              <p className="inline-flex items-center gap-1.5 text-slate-700 font-semibold">
                <ShieldCheck className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <span>Udyam Reg. No.: {BUSINESS_INFO.udyamNumber}</span>
              </p>
              <p className="flex items-start gap-1.5 text-slate-500 pt-0.5">
                <MapPin className="w-3.5 h-3.5 mt-0.5 shrink-0 text-slate-400" />
                <span>{BUSINESS_INFO.registeredAddress}</span>
              </p>
            </div>
          </div>

          {/* Contact Details */}
          <div className="space-y-2.5">
            <h2 className="text-xs font-black uppercase tracking-wider text-slate-900">
              Contact &amp; Support
            </h2>
            <ul className="space-y-2 text-xs">
              <li>
                <a
                  href={`mailto:${BUSINESS_INFO.supportEmail}`}
                  className="inline-flex items-center gap-2 text-slate-600 hover:text-slate-900 transition-colors break-all"
                >
                  <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span>{BUSINESS_INFO.supportEmail}</span>
                </a>
              </li>
              <li>
                <a
                  href={`tel:${BUSINESS_INFO.supportPhoneTel}`}
                  className="inline-flex items-center gap-2 text-slate-600 hover:text-slate-900 transition-colors tabular-nums"
                >
                  <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span>{BUSINESS_INFO.supportPhoneDisplay}</span>
                </a>
              </li>
              <li>
                <a
                  href={BUSINESS_INFO.supportWhatsAppUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 text-emerald-700 hover:text-emerald-800 font-semibold transition-colors"
                >
                  <MessageCircle className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>WhatsApp Support ({BUSINESS_INFO.supportPhoneDisplay})</span>
                </a>
              </li>
              <li>
                <a
                  href={BUSINESS_INFO.websiteUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 text-slate-600 hover:text-slate-900 transition-colors"
                >
                  <Globe className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span>{BUSINESS_INFO.websiteUrl.replace(/^https?:\/\//, '')}</span>
                </a>
              </li>
            </ul>
          </div>

          {/* Legal & Policy Links */}
          <div className="space-y-2.5">
            <h2 className="text-xs font-black uppercase tracking-wider text-slate-900">
              Legal &amp; Policies
            </h2>
            <nav aria-label="Legal and compliance links">
              <ul className="space-y-2 text-xs">
                {LEGAL_NAV_ITEMS.map((item) => {
                  const isActive = activeLegalSlug === item.slug;
                  return (
                    <li key={item.slug}>
                      <a
                        href={item.path}
                        onClick={(e) => handleLegalLinkClick(e, item.slug, onNavigateLegal)}
                        className={`transition-colors ${
                          isActive
                            ? 'font-bold text-slate-900 underline underline-offset-4'
                            : 'text-slate-600 hover:text-slate-900 hover:underline underline-offset-4'
                        }`}
                      >
                        {item.label}
                      </a>
                    </li>
                  );
                })}
              </ul>
            </nav>
          </div>
        </div>

        <div className="mt-8 pt-5 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] text-slate-500">
          <p>
            &copy; 2026 {BUSINESS_INFO.legalName}. All rights reserved.
          </p>
          <p>
            Last Updated: {BUSINESS_INFO.effectiveDate}
          </p>
        </div>
      </div>
    </footer>
  );
};
