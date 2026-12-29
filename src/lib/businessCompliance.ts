/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type React from 'react';

export type LegalPageSlug =
  | 'privacy-policy'
  | 'terms-and-conditions'
  | 'refund-policy'
  | 'contact';

export const BUSINESS_INFO = {
  legalName: 'Eka',
  udyamNumber: 'UDYAM-UP-32-0140925',
  businessType: 'Proprietary / Services',
  registeredAddress: 'Bhatgava, Belwa Babu Sardarnagar, Gorakhpur, 273001, Uttar Pradesh',
  supportEmail: 'kubera6174@gmail.com',
  supportPhoneDisplay: '+91 9076774839',
  supportPhoneTel: '+919076774839',
  supportWhatsAppNumber: '919076774839',
  supportWhatsAppUrl: 'https://wa.me/919076774839',
  websiteUrl: 'https://ekalibrary.xyz',
  effectiveDate: '29 December 2026',
  supportHours: 'Monday – Saturday, 9:00 AM – 7:00 PM IST',
} as const;

export const LEGAL_NAV_ITEMS: Array<{ slug: LegalPageSlug; label: string; shortLabel: string; path: string }> = [
  { slug: 'privacy-policy', label: 'Privacy Policy', shortLabel: 'Privacy Policy', path: '/privacy-policy' },
  { slug: 'terms-and-conditions', label: 'Terms & Conditions', shortLabel: 'Terms & Conditions', path: '/terms-and-conditions' },
  { slug: 'refund-policy', label: 'Refund & Cancellation Policy', shortLabel: 'Refund Policy', path: '/refund-policy' },
  { slug: 'contact', label: 'Contact Us', shortLabel: 'Contact Us', path: '/contact' },
];

export function getLegalPagePath(slug: LegalPageSlug): string {
  return `/${slug}`;
}

export function parseLegalSlugFromPathname(rawPathname: string): LegalPageSlug | null {
  const normalized = (rawPathname.replace(/\/+$/, '') || '/').toLowerCase();
  if (normalized === '/privacy-policy' || normalized === '/privacy') return 'privacy-policy';
  if (normalized === '/terms-and-conditions' || normalized === '/terms') return 'terms-and-conditions';
  if (
    normalized === '/refund-policy' ||
    normalized === '/refund' ||
    normalized === '/refund-and-cancellation-policy' ||
    normalized === '/cancellation-policy'
  ) {
    return 'refund-policy';
  }
  if (normalized === '/contact' || normalized === '/contact-us') return 'contact';
  return null;
}

export function handleLegalLinkClick(
  e: React.MouseEvent<HTMLAnchorElement>,
  slug: LegalPageSlug,
  onNavigateLegal?: (slug: LegalPageSlug) => void
): void {
  if (!onNavigateLegal) return;
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
  e.preventDefault();
  onNavigateLegal(slug);
}
