/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect } from 'react';
import {
  ArrowLeft,
  Building2,
  Clock,
  Globe,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  ShieldCheck,
} from 'lucide-react';
import {
  BUSINESS_INFO,
  LEGAL_NAV_ITEMS,
  LegalPageSlug,
  handleLegalLinkClick,
} from '../lib/businessCompliance';
import { EkaSigmaIcon, EkaWordmark } from './EkaLogoMark';
import { PublicFooter } from './PublicFooter';

interface LegalCompliancePageProps {
  slug: LegalPageSlug;
  onNavigateLegal: (slug: LegalPageSlug) => void;
  onNavigateHome: () => void;
}

const PAGE_TITLES: Record<LegalPageSlug, string> = {
  'privacy-policy': 'Privacy Policy',
  'terms-and-conditions': 'Terms & Conditions',
  'refund-policy': 'Refund & Cancellation Policy',
  contact: 'Contact Us',
};

const PolicySection: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <section className="space-y-2.5 pt-6 first:pt-0 border-t first:border-t-0 border-slate-100">
    <h2 className="font-display text-base sm:text-lg font-black text-slate-900 tracking-tight">
      {title}
    </h2>
    <div className="space-y-2.5 text-sm leading-relaxed text-slate-700">{children}</div>
  </section>
);

export const LegalCompliancePage: React.FC<LegalCompliancePageProps> = ({
  slug,
  onNavigateLegal,
  onNavigateHome,
}) => {
  useEffect(() => {
    const previousTitle = document.title;
    document.title = `${PAGE_TITLES[slug]} | ${BUSINESS_INFO.legalName}`;
    window.scrollTo({ top: 0, behavior: 'auto' });
    return () => {
      document.title = previousTitle;
    };
  }, [slug]);

  const handleHomeClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    onNavigateHome();
  };

  return (
    <div className="min-h-dvh bg-[#f7f9fa] text-slate-800 flex flex-col">
      {/* Clean Public Header */}
      <header className="w-full bg-white border-b border-slate-200 sticky top-0 z-20">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <a
            href="/"
            onClick={handleHomeClick}
            className="flex items-center gap-2.5 shrink-0"
            aria-label={`${BUSINESS_INFO.legalName} Home`}
          >
            <span className="w-9 h-9 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-center">
              <EkaSigmaIcon className="w-5 h-5" />
            </span>
            <EkaWordmark className="text-xl" />
          </a>

          <a
            href="/"
            onClick={handleHomeClick}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 transition-colors shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Home</span>
          </a>
        </div>

        {/* Public Navigation Tabs */}
        <nav
          aria-label="Legal documents navigation"
          className="border-t border-slate-100 bg-white overflow-x-auto"
        >
          <div className="max-w-4xl mx-auto px-4 sm:px-6 flex items-center gap-1 py-2 min-w-max">
            {LEGAL_NAV_ITEMS.map((item) => {
              const isActive = item.slug === slug;
              return (
                <a
                  key={item.slug}
                  href={item.path}
                  onClick={(e) => handleLegalLinkClick(e, item.slug, onNavigateLegal)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-colors ${
                    isActive
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  {item.shortLabel}
                </a>
              );
            })}
          </div>
        </nav>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-4xl mx-auto px-4 sm:px-6 py-8 sm:py-10">
        <article className="bg-white border border-slate-200 rounded-2xl shadow-xs p-5 sm:p-8 space-y-6">
          {/* Document Header */}
          <div className="space-y-2 pb-5 border-b border-slate-200">
            <h1 className="font-display text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
              {PAGE_TITLES[slug]}
            </h1>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 font-medium">
              <span>Business: <strong className="text-slate-800">{BUSINESS_INFO.legalName}</strong></span>
              <span>Udyam No.: <strong className="text-slate-800">{BUSINESS_INFO.udyamNumber}</strong></span>
              <span>Effective / Last Updated: <strong className="text-slate-800">{BUSINESS_INFO.effectiveDate}</strong></span>
            </div>
          </div>

          {slug === 'privacy-policy' && (
            <div className="space-y-6">
              <PolicySection title="1. Overview & Business Identity">
                <p>
                  This Privacy Policy describes how <strong>{BUSINESS_INFO.legalName}</strong> ({BUSINESS_INFO.businessType},
                  Udyam Registration Number: <strong>{BUSINESS_INFO.udyamNumber}</strong>), registered at{' '}
                  {BUSINESS_INFO.registeredAddress}, collects, uses, stores, and protects information when you visit{' '}
                  <a href={BUSINESS_INFO.websiteUrl} className="underline text-slate-900">
                    {BUSINESS_INFO.websiteUrl}
                  </a>{' '}
                  or use our library, study hall, and venue management platform and related WhatsApp notifications.
                </p>
              </PolicySection>

              <PolicySection title="2. Information We Collect">
                <p>
                  We collect only the information reasonably necessary to operate the service requested by venue owners
                  and their enrolled students or members:
                </p>
                <ul className="list-disc pl-5 space-y-1.5">
                  <li>
                    <strong>Owner &amp; Account Details:</strong> Venue name, owner name, phone number, email (if provided),
                    venue address, and subscription validity status.
                  </li>
                  <li>
                    <strong>Student / Member Details:</strong> Name, phone/WhatsApp number, assigned seat or plan, shift
                    timings, joining/renewal dates, and fee receipt details.
                  </li>
                  <li>
                    <strong>Attendance Logs:</strong> QR scan verification records and check-in / check-out timestamps.
                  </li>
                  <li>
                    <strong>Technical Information:</strong> Basic request metadata required for security, access code
                    verification, and reliable service delivery.
                  </li>
                </ul>
              </PolicySection>

              <PolicySection title="3. How We Use Information">
                <p>
                  Student/member names, phone numbers, and check-in/out timestamps are collected{' '}
                  <strong>solely for library and venue attendance tracking, subscription/receipt management, and requested WhatsApp notifications</strong>{' '}
                  (such as fee receipts, admission confirmations, shift/attendance alerts, and renewal reminders).
                </p>
                <p>
                  We do <strong>not</strong> use personal contact information for unrelated third-party advertising or
                  unauthorized marketing campaigns.
                </p>
              </PolicySection>

              <PolicySection title="4. No Selling of Personal Data">
                <p>
                  <strong>{BUSINESS_INFO.legalName} does not sell, rent, lease, or trade personal data to any third party</strong>,
                  advertiser, or data broker. Information is shared only with essential infrastructure and messaging
                  service providers (such as cloud hosting, database storage, and the Meta WhatsApp Cloud API / WhatsApp
                  Business platform) strictly as required to deliver the core service and requested notifications.
                </p>
              </PolicySection>

              <PolicySection title="5. WhatsApp Notifications: Opt-In & Opt-Out (STOP)">
                <p>
                  <strong>Opt-In:</strong> WhatsApp messages (such as digital receipts, admission/welcome details,
                  renewal reminders, or attendance updates) are sent only when a student, member, or venue owner provides
                  their phone number and consents to receive service-related messages via WhatsApp.
                </p>
                <p>
                  <strong>Opt-Out:</strong> You may opt out of receiving WhatsApp notifications at any time by:
                </p>
                <ul className="list-disc pl-5 space-y-1.5">
                  <li>
                    Replying <strong>&ldquo;STOP&rdquo;</strong> to any WhatsApp message received from us, or
                  </li>
                  <li>
                    Informing your library/venue administrator, or
                  </li>
                  <li>
                    Emailing us at{' '}
                    <a
                      href={`mailto:${BUSINESS_INFO.supportEmail}?subject=WhatsApp%20Opt-Out`}
                      className="font-semibold underline text-slate-900"
                    >
                      {BUSINESS_INFO.supportEmail}
                    </a>{' '}
                    with your registered phone number.
                  </li>
                </ul>
                <p>
                  Once opted out, we will stop sending non-essential/automated WhatsApp notifications to that number
                  promptly. Essential service communications requested directly by you (such as replying to a support
                  ticket you initiate) may still be answered.
                </p>
              </PolicySection>

              <PolicySection title="6. Data Security & Retention">
                <p>
                  We use encrypted HTTPS transport, passcode/PIN-protected dashboards, and scoped database access to
                  safeguard stored records. Data is retained only for as long as the associated venue account remains
                  active, as needed for legitimate accounting or legal compliance, or until a valid deletion request is
                  fulfilled.
                </p>
              </PolicySection>

              <PolicySection title="7. Data Deletion Requests & Your Rights">
                <p>
                  You may request access to, correction of, or permanent deletion of your personal data (including your
                  name, phone number, attendance records, and WhatsApp notification preferences) at any time.
                </p>
                <p>
                  To submit a data deletion request, send an email to{' '}
                  <a
                    href={`mailto:${BUSINESS_INFO.supportEmail}?subject=Data%20Deletion%20Request`}
                    className="font-semibold underline text-slate-900"
                  >
                    {BUSINESS_INFO.supportEmail}
                  </a>{' '}
                  (or contact us on WhatsApp at{' '}
                  <a
                    href={BUSINESS_INFO.supportWhatsAppUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-semibold underline text-slate-900"
                  >
                    {BUSINESS_INFO.supportPhoneDisplay}
                  </a>
                  ) with your name, registered phone number, and venue name. We will verify the request and complete
                  deletion promptly (generally within 7–14 business days), unless retention is required by law.
                </p>
              </PolicySection>

              <PolicySection title="8. Changes to This Policy & Contact">
                <p>
                  We may update this Privacy Policy periodically to reflect operational, legal, or regulatory updates.
                  The revised effective date will be posted at the top of this page. For privacy questions, contact:
                </p>
                <p className="text-slate-800">
                  <strong>{BUSINESS_INFO.legalName}</strong> &middot; {BUSINESS_INFO.registeredAddress}
                  <br />
                  Email:{' '}
                  <a href={`mailto:${BUSINESS_INFO.supportEmail}`} className="underline">
                    {BUSINESS_INFO.supportEmail}
                  </a>{' '}
                  &middot; Phone/WhatsApp:{' '}
                  <a href={`tel:${BUSINESS_INFO.supportPhoneTel}`} className="underline">
                    {BUSINESS_INFO.supportPhoneDisplay}
                  </a>
                </p>
              </PolicySection>
            </div>
          )}

          {slug === 'terms-and-conditions' && (
            <div className="space-y-6">
              <PolicySection title="1. Acceptance of Terms">
                <p>
                  These Terms &amp; Conditions govern access to and use of the software platform operated by{' '}
                  <strong>{BUSINESS_INFO.legalName}</strong> ({BUSINESS_INFO.businessType}, Udyam Registration Number:{' '}
                  <strong>{BUSINESS_INFO.udyamNumber}</strong>) at{' '}
                  <a href={BUSINESS_INFO.websiteUrl} className="underline text-slate-900">
                    {BUSINESS_INFO.websiteUrl}
                  </a>
                  . By accessing the platform, signing in with an access code or PIN, or using any associated attendance
                  or messaging features, you agree to these Terms.
                </p>
              </PolicySection>

              <PolicySection title="2. Scope of SaaS Service">
                <p>
                  {BUSINESS_INFO.legalName} provides a cloud-based Software-as-a-Service (SaaS) platform designed to help
                  reading libraries, study halls, and fitness venues manage seats or memberships, shifts, fee receipts,
                  QR-based check-in/check-out attendance, renewal tracking, and optional WhatsApp notifications.
                </p>
                <p>
                  Features may be updated, improved, or maintained from time to time to ensure reliability, security, and
                  compliance with applicable platform policies.
                </p>
              </PolicySection>

              <PolicySection title="3. Acceptable Use">
                <p>You agree to use the platform solely for lawful business and attendance management purposes. You must not:</p>
                <ul className="list-disc pl-5 space-y-1.5">
                  <li>
                    Upload or message phone numbers without appropriate permission or consent from the recipient.
                  </li>
                  <li>
                    Send spam, unsolicited bulk promotions, fraudulent notices, or content that violates Meta WhatsApp
                    Business Messaging policies or applicable Indian laws.
                  </li>
                  <li>
                    Attempt to bypass QR verification, authentication, access controls, or rate limits, or interfere with
                    other venues&rsquo; data.
                  </li>
                  <li>
                    Reverse-engineer, copy, resell, or redistribute the platform without written permission from{' '}
                    {BUSINESS_INFO.legalName}.
                  </li>
                </ul>
              </PolicySection>

              <PolicySection title="4. Account, Access Code & Passcode Responsibility">
                <p>
                  Access to venue dashboards, administrative tools, and attendance screens is secured through assigned
                  access codes and 4-digit PINs/passcodes. Venue owners and authorized users are responsible for:
                </p>
                <ul className="list-disc pl-5 space-y-1.5">
                  <li>Maintaining the confidentiality of their access codes, PINs, and shared links.</li>
                  <li>Ensuring only authorized staff or registered members access venue records.</li>
                  <li>Notifying us immediately at {BUSINESS_INFO.supportEmail} if they suspect unauthorized access.</li>
                </ul>
                <p>
                  Venue owners are solely responsible for the accuracy of student/member records, fee amounts, and consent
                  collected before triggering WhatsApp messages.
                </p>
              </PolicySection>

              <PolicySection title="5. Third-Party & WhatsApp Service Dependencies">
                <p>
                  Certain capabilities—such as WhatsApp notification delivery and cloud hosting—rely on third-party
                  infrastructure (including Meta&rsquo;s WhatsApp platform and telecom networks). While we strive for high
                  availability, we cannot guarantee uninterrupted delivery of third-party network messages.
                </p>
              </PolicySection>

              <PolicySection title="6. Intellectual Property">
                <p>
                  All software, branding, logos, layouts, and underlying platform code remain the intellectual property of{' '}
                  <strong>{BUSINESS_INFO.legalName}</strong>. Venue owners retain ownership of the customer, attendance,
                  and payment data they lawfully enter into their workspace.
                </p>
              </PolicySection>

              <PolicySection title="7. Limitation of Liability">
                <p>
                  The service is provided on an &ldquo;as is&rdquo; and &ldquo;as available&rdquo; basis. To the fullest
                  extent permitted by applicable law, <strong>{BUSINESS_INFO.legalName}</strong> shall not be liable for
                  any indirect, incidental, special, consequential, or business-interruption damages, loss of data, or
                  delays caused by third-party networks or user misuse. In all cases, our total aggregate liability
                  arising out of or relating to the service shall not exceed the subscription fees actually paid to us for
                  the affected venue during the billing cycle immediately preceding the claim.
                </p>
              </PolicySection>

              <PolicySection title="8. Termination & Governing Law">
                <p>
                  We reserve the right to suspend or terminate access for accounts that materially breach these Terms,
                  misuse WhatsApp messaging, or remain unpaid past their active subscription period. These Terms are
                  governed by the laws of India, and any disputes shall be subject to the jurisdiction of competent
                  courts in Gorakhpur, Uttar Pradesh.
                </p>
              </PolicySection>
            </div>
          )}

          {slug === 'refund-policy' && (
            <div className="space-y-6">
              <PolicySection title="1. Subscription Billing Cycle">
                <p>
                  <strong>{BUSINESS_INFO.legalName}</strong> ({BUSINESS_INFO.udyamNumber}) offers SaaS subscriptions to
                  library, study hall, and venue owners on agreed prepaid billing cycles (such as monthly, quarterly, or
                  custom multi-month plans). The applicable plan duration, fee, and validity date are shared during
                  onboarding or renewal confirmation.
                </p>
              </PolicySection>

              <PolicySection title="2. Trial & Manual UPI Renewal Terms">
                <ul className="list-disc pl-5 space-y-1.5">
                  <li>
                    <strong>Evaluation / Trial Access:</strong> Where a free trial or demo period is provided, venue
                    owners may evaluate the platform without obligation to purchase a paid subscription afterward.
                  </li>
                  <li>
                    <strong>Manual UPI Renewals:</strong> Subscription renewals are handled manually via UPI or other
                    mutually agreed payment methods. We do not impose unexpected automatic recurring debits unless
                    explicitly agreed in writing.
                  </li>
                  <li>
                    <strong>Activation &amp; Validity:</strong> Upon verification of a renewal payment, the venue&rsquo;s
                    subscription expiry date is extended for the purchased cycle.
                  </li>
                </ul>
              </PolicySection>

              <PolicySection title="3. Cancellation Policy">
                <p>
                  You may cancel your subscription at any time before your next renewal date by contacting us via email
                  at{' '}
                  <a href={`mailto:${BUSINESS_INFO.supportEmail}`} className="font-semibold underline text-slate-900">
                    {BUSINESS_INFO.supportEmail}
                  </a>{' '}
                  or WhatsApp/phone at{' '}
                  <a href={`tel:${BUSINESS_INFO.supportPhoneTel}`} className="font-semibold underline text-slate-900">
                    {BUSINESS_INFO.supportPhoneDisplay}
                  </a>
                  .
                </p>
                <p>
                  Because renewals are manual, simply choosing not to renew will stop future billing. Following a
                  cancellation request, access typically continues until the end of the already-paid active validity
                  period.
                </p>
              </PolicySection>

              <PolicySection title="4. Refund Eligibility">
                <p>
                  Since our SaaS platform provides immediate digital access and infrastructure provisioning, payments for
                  active or already-used billing cycles are generally <strong>non-refundable</strong>. However, refunds or
                  billing adjustments are gladly considered in the following cases:
                </p>
                <ul className="list-disc pl-5 space-y-1.5">
                  <li>Duplicate payment made accidentally for the same venue and billing period.</li>
                  <li>Verified excess amount charged due to a billing error.</li>
                  <li>
                    Paid subscription not activated within 48 hours of confirmed payment due to a fault on our side.
                  </li>
                </ul>
              </PolicySection>

              <PolicySection title="5. How to Request a Refund">
                <p>
                  To submit a refund request, email{' '}
                  <a
                    href={`mailto:${BUSINESS_INFO.supportEmail}?subject=Refund%20Request`}
                    className="font-semibold underline text-slate-900"
                  >
                    {BUSINESS_INFO.supportEmail}
                  </a>{' '}
                  within <strong>7 calendar days</strong> of the payment date with:
                </p>
                <ul className="list-disc pl-5 space-y-1.5">
                  <li>Venue name and owner name.</li>
                  <li>Registered phone number.</li>
                  <li>Payment date, amount paid, and UPI Transaction ID / UTR reference number.</li>
                  <li>Brief reason for the refund request.</li>
                </ul>
                <p>
                  We review all refund requests within <strong>5–7 business days</strong>. Approved refunds are processed
                  back to the original payment method / UPI source within <strong>7–10 business days</strong> of approval
                  (subject to bank/UPI settlement timelines).
                </p>
              </PolicySection>

              <PolicySection title="6. Student / Member Fees Paid to Venues">
                <p>
                  Please note that membership, seat, or tuition fees collected by individual libraries, study halls, or
                  gyms from their students/members are paid directly to those venues. Any cancellation or refund of such
                  member fees must be requested directly from the respective venue owner.
                </p>
              </PolicySection>
            </div>
          )}

          {slug === 'contact' && (
            <div className="space-y-6">
              <p className="text-sm leading-relaxed text-slate-700">
                Have questions about our platform, subscriptions, refunds, WhatsApp notification opt-in/opt-out, or data
                deletion requests? Reach out to us using the official business contact details below.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                  <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-slate-500">
                    <Building2 className="w-4 h-4 text-slate-600" />
                    <span>Legal / Business Name</span>
                  </div>
                  <p className="text-sm font-bold text-slate-900">{BUSINESS_INFO.legalName}</p>
                  <p className="text-xs text-slate-600">{BUSINESS_INFO.businessType}</p>
                </div>

                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                  <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-slate-500">
                    <ShieldCheck className="w-4 h-4 text-slate-600" />
                    <span>Udyam Registration Number</span>
                  </div>
                  <p className="text-sm font-bold text-slate-900 font-mono">{BUSINESS_INFO.udyamNumber}</p>
                  <p className="text-xs text-slate-600">Government of India MSME Registration</p>
                </div>

                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5 sm:col-span-2">
                  <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-slate-500">
                    <MapPin className="w-4 h-4 text-slate-600" />
                    <span>Registered Address</span>
                  </div>
                  <p className="text-sm font-semibold text-slate-900">{BUSINESS_INFO.registeredAddress}</p>
                </div>

                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                  <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-slate-500">
                    <Mail className="w-4 h-4 text-slate-600" />
                    <span>Support &amp; Privacy Email</span>
                  </div>
                  <a
                    href={`mailto:${BUSINESS_INFO.supportEmail}`}
                    className="inline-block text-sm font-bold text-slate-900 underline underline-offset-4 break-all hover:text-slate-700"
                  >
                    {BUSINESS_INFO.supportEmail}
                  </a>
                </div>

                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                  <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-slate-500">
                    <Phone className="w-4 h-4 text-slate-600" />
                    <span>Support Phone / WhatsApp</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <a
                      href={`tel:${BUSINESS_INFO.supportPhoneTel}`}
                      className="text-sm font-bold text-slate-900 underline underline-offset-4 tabular-nums hover:text-slate-700"
                    >
                      {BUSINESS_INFO.supportPhoneDisplay}
                    </a>
                    <a
                      href={BUSINESS_INFO.supportWhatsAppUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-colors"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      <span>Chat on WhatsApp</span>
                    </a>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                  <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-slate-500">
                    <Clock className="w-4 h-4 text-slate-600" />
                    <span>Support Hours</span>
                  </div>
                  <p className="text-sm font-bold text-slate-900">{BUSINESS_INFO.supportHours}</p>
                  <p className="text-xs text-slate-600">Typical email response within 1–2 business days.</p>
                </div>

                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                  <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-slate-500">
                    <Globe className="w-4 h-4 text-slate-600" />
                    <span>Official Website</span>
                  </div>
                  <a
                    href={BUSINESS_INFO.websiteUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-block text-sm font-bold text-slate-900 underline underline-offset-4 hover:text-slate-700"
                  >
                    {BUSINESS_INFO.websiteUrl}
                  </a>
                </div>
              </div>

              <PolicySection title="Data Deletion & WhatsApp Support">
                <p>
                  To opt out of WhatsApp messages, reply <strong>STOP</strong> directly on WhatsApp. To request deletion
                  of your stored personal records or attendance history, email{' '}
                  <a
                    href={`mailto:${BUSINESS_INFO.supportEmail}?subject=Data%20Deletion%20Request`}
                    className="font-semibold underline text-slate-900"
                  >
                    {BUSINESS_INFO.supportEmail}
                  </a>{' '}
                  with your registered name and phone number.
                </p>
              </PolicySection>
            </div>
          )}
        </article>
      </main>

      <PublicFooter onNavigateLegal={onNavigateLegal} activeLegalSlug={slug} />
    </div>
  );
};
