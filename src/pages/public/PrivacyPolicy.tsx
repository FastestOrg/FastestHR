import { motion } from 'framer-motion';
import { Link } from 'react-router-dom';
import { PublicLayout } from '@/components/layout/PublicLayout';
import {
  Shield,
  Lock,
  Database,
  Eye,
  Users,
  Trash2,
  Globe,
  FileCheck,
  Bell,
  Mail,
  Server,
  Smartphone,
  ArrowUpRight,
} from 'lucide-react';

interface PolicySection {
  id: string;
  number: string;
  title: string;
  icon: typeof Shield;
  summary: string;
  bullets?: { label: string; text: string }[];
  note?: string;
}

const LAST_UPDATED = 'December 21, 2026';

const SECTIONS: PolicySection[] = [
  {
    id: 'scope',
    number: '01',
    title: 'Introduction & Scope',
    icon: Shield,
    summary:
      'This Privacy Policy explains how FastestHR Inc. ("FastestHR", "we", "us", or "our") collects, uses, stores, and protects personal information across our website (https://fastesthr.com), web application, APIs, and mobile applications (Android and iOS).',
    bullets: [
      {
        label: 'As a Data Processor',
        text: 'When employers ("Customer Organizations") use FastestHR to manage their workforce, FastestHR processes employee, candidate, and contractor data strictly on behalf of and under the instructions of that Customer Organization.',
      },
      {
        label: 'As a Data Controller',
        text: 'FastestHR acts as a Data Controller for account registration details, billing contacts, support inquiries, and website visitor diagnostics.',
      },
    ],
  },
  {
    id: 'collection',
    number: '02',
    title: 'Information We Collect',
    icon: Database,
    summary:
      'We collect only the information necessary to operate a secure, multi-tenant HR and workforce management platform.',
    bullets: [
      {
        label: 'Account & Identity Data',
        text: 'Full name, work email address, encrypted authentication credentials, organization name, job title, and assigned access roles.',
      },
      {
        label: 'Workforce & HR Records',
        text: 'Information entered by you or your employer, including employee profiles, attendance logs, leave balances, payroll/compensation details, onboarding/exit records, performance reviews, and recruitment applications.',
      },
      {
        label: 'Technical & App Diagnostics',
        text: 'IP address, browser or OS version, device model, app version, session timestamps, crash reports, and anonymized usage telemetry used to maintain reliability and security.',
      },
      {
        label: 'Mobile Device Permissions',
        text: 'On Android and iOS, the app only requests permissions you explicitly trigger—such as Camera/Photos for uploading profile pictures or HR documents, and Notifications for workflow alerts. We do not access contacts, SMS, or background location.',
      },
    ],
  },
  {
    id: 'usage',
    number: '03',
    title: 'How We Use Your Information',
    icon: Eye,
    summary:
      'We process personal data solely to deliver, secure, and improve the FastestHR service.',
    bullets: [
      {
        label: 'Core Platform Operations',
        text: 'Authenticating users, enforcing tenant isolation, processing attendance, leave, payroll, onboarding, and recruitment workflows.',
      },
      {
        label: 'Communications',
        text: 'Sending transactional emails, offer letters, password resets, security alerts, and administrative notifications.',
      },
      {
        label: 'Security & Abuse Prevention',
        text: 'Detecting unauthorized access, rate-limiting malicious traffic, and maintaining immutable audit trails for compliance.',
      },
      {
        label: 'No Sale or Ad Tracking',
        text: 'We never sell, rent, or trade your personal or workforce data, and we do not use your data for third-party advertising or cross-app tracking.',
      },
    ],
  },
  {
    id: 'legal-basis',
    number: '04',
    title: 'Legal Bases for Processing',
    icon: FileCheck,
    summary:
      'Where required under GDPR, UK GDPR, India DPDP Act, or similar laws, we rely on the following legal bases:',
    bullets: [
      {
        label: 'Contractual Necessity',
        text: 'Processing required to provide the FastestHR platform under our agreement with your organization or with you directly.',
      },
      {
        label: 'Legitimate Interests',
        text: 'Ensuring platform security, preventing fraud, diagnosing errors, and improving service performance without overriding your fundamental rights.',
      },
      {
        label: 'Legal Obligation & Consent',
        text: 'Complying with applicable statutory labor, tax, or court requirements, or where you have provided explicit consent (which may be withdrawn at any time).',
      },
    ],
  },
  {
    id: 'sharing',
    number: '05',
    title: 'Data Sharing & Subprocessors',
    icon: Users,
    summary:
      'Access to your data is strictly restricted and never shared with unauthorized third parties.',
    bullets: [
      {
        label: 'Within Your Organization',
        text: 'Workforce data is visible to authorized HR administrators, managers, and team members within your organization according to role-based permissions.',
      },
      {
        label: 'Infrastructure Subprocessors',
        text: 'We use vetted cloud hosting, database, email delivery, and monitoring providers bound by written Data Processing Agreements (DPAs) and confidentiality obligations.',
      },
      {
        label: 'Legal Disclosures',
        text: 'We may disclose information if required by a valid subpoena, court order, or applicable law, and will notify the affected Customer Organization unless legally prohibited.',
      },
    ],
  },
  {
    id: 'security',
    number: '06',
    title: 'Security & Multi-Tenant Isolation',
    icon: Lock,
    summary:
      'FastestHR is engineered with defense-in-depth controls to protect sensitive workforce records.',
    bullets: [
      {
        label: 'Encryption',
        text: 'All data is encrypted in transit using TLS 1.2/1.3 and encrypted at rest using AES-256. Passwords are never stored in plain text.',
      },
      {
        label: 'Row-Level Isolation',
        text: 'Database-level Row-Level Security (RLS) and role-based access control (RBAC) ensure strict separation between customer organizations.',
      },
      {
        label: 'Auditability',
        text: 'Sensitive administrative actions, role changes, and data exports are recorded in tamper-evident audit logs.',
      },
    ],
  },
  {
    id: 'retention',
    number: '07',
    title: 'Data Retention',
    icon: Server,
    summary:
      'We retain personal data only for as long as necessary to fulfill the purposes described in this policy or as required by law.',
    bullets: [
      {
        label: 'Active Workspaces',
        text: 'Customer Organization data is retained for the duration of the active subscription or as configured by the organization’s administrators.',
      },
      {
        label: 'Post-Termination',
        text: 'Upon workspace closure or verified deletion request, data is permanently deleted or anonymized from active systems within 30 days, and purged from encrypted backups on their standard rotation cycle, unless statutory retention (e.g., tax or payroll laws) applies.',
      },
    ],
  },
  {
    id: 'deletion',
    number: '08',
    title: 'Account & Data Deletion Requests',
    icon: Trash2,
    summary:
      'In accordance with Google Play Store policies and global privacy laws, users and organizations can request account or data deletion at any time.',
    bullets: [
      {
        label: 'Employees & Candidates',
        text: 'Because your HR profile is managed by your employer, please contact your organization’s HR Administrator to update or delete workforce records, or email privacy@fastesthr.com and we will coordinate with your organization.',
      },
      {
        label: 'Workspace Administrators & Direct Users',
        text: 'You may delete your account or organization data from Workspace Settings, or submit a verified deletion request to privacy@fastesthr.com with your registered email and organization name.',
      },
    ],
    note: 'Verified deletion requests are acknowledged promptly and completed within 30 days, except where retention is mandated by applicable law.',
  },
  {
    id: 'rights',
    number: '09',
    title: 'Your Privacy Rights',
    icon: Globe,
    summary:
      'Depending on your jurisdiction (including the EEA/UK under GDPR, California under CCPA/CPRA, and India under the DPDP Act 2023), you may have the right to:',
    bullets: [
      {
        label: 'Access & Portability',
        text: 'Request a copy of the personal data held about you in a structured, machine-readable format.',
      },
      {
        label: 'Correction & Erasure',
        text: 'Request correction of inaccurate data or deletion of personal information no longer needed.',
      },
      {
        label: 'Restriction & Objection',
        text: 'Object to or restrict certain processing activities, or withdraw consent without affecting prior lawful processing.',
      },
    ],
  },
  {
    id: 'cookies',
    number: '10',
    title: 'Cookies, Local Storage & Mobile Diagnostics',
    icon: Smartphone,
    summary:
      'We use strictly necessary browser storage and session tokens to keep you signed in, remember theme/workspace preferences, and protect against CSRF attacks. We do not use third-party advertising cookies.',
  },
  {
    id: 'children-updates',
    number: '11',
    title: "Children's Privacy & Policy Updates",
    icon: Bell,
    summary:
      'FastestHR is a business workforce platform and is not intended for or directed at children under the age of 16 (or 13 where permitted by local law). We do not knowingly collect personal information from children.',
    note: 'We may update this Privacy Policy periodically to reflect legal, technical, or operational changes. Material updates will be posted on this page with a revised "Last Updated" date and, where appropriate, communicated via email or in-app notice.',
  },
];

const PrivacyPolicy = () => {
  return (
    <PublicLayout title="Privacy Policy">
      <div className="relative z-10 space-y-16 py-10 max-w-4xl mx-auto">
        {/* Hero */}
        <section className="space-y-6">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-[11px] font-mono text-emerald-400 uppercase tracking-widest">
            Last Updated: {LAST_UPDATED}
          </div>
          <h1 className="font-syne text-4xl sm:text-5xl md:text-6xl font-extrabold tracking-tighter text-white">
            Privacy <span className="text-zinc-500">Policy.</span>
          </h1>
          <p className="font-outfit text-lg sm:text-xl text-zinc-400 font-light max-w-2xl leading-relaxed">
            Clear, transparent practices on how FastestHR Inc. collects, processes, protects, and deletes personal and workforce data across our web and mobile applications.
          </p>

          {/* Quick Nav */}
          <div className="pt-2 flex flex-wrap gap-2">
            {SECTIONS.map((s) => (
              <a
                key={s.id}
                href={`#${s.id}`}
                className="px-3 py-1.5 rounded-xl bg-white/5 border border-white/10 text-xs font-mono text-zinc-400 hover:text-emerald-400 hover:border-emerald-500/40 transition-colors"
              >
                {s.number}. {s.title}
              </a>
            ))}
          </div>
        </section>

        {/* Key Commitments Summary */}
        <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {[
            { label: 'Data Ownership', value: 'You own your workforce data' },
            { label: 'Encryption', value: 'TLS 1.3 in transit · AES-256 at rest' },
            { label: 'Monetization', value: 'Zero data selling or ad tracking' },
          ].map((item) => (
            <div
              key={item.label}
              className="p-5 rounded-2xl bg-[#050505] border border-white/10 space-y-1.5"
            >
              <div className="text-[11px] font-mono uppercase tracking-wider text-emerald-400">
                {item.label}
              </div>
              <div className="font-outfit text-sm text-zinc-200 font-medium">
                {item.value}
              </div>
            </div>
          ))}
        </section>

        {/* Policy Sections */}
        <section className="space-y-6">
          {SECTIONS.map((section, i) => {
            const Icon = section.icon;
            return (
              <motion.article
                key={section.id}
                id={section.id}
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: Math.min(i * 0.04, 0.25) }}
                className="scroll-mt-28 group p-6 sm:p-8 rounded-3xl bg-[#050505] border border-white/5 hover:border-emerald-500/20 transition-all"
              >
                <div className="flex flex-col sm:flex-row gap-6 items-start">
                  <div className="w-11 h-11 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center text-zinc-400 group-hover:text-emerald-400 group-hover:bg-emerald-500/10 group-hover:border-emerald-500/30 transition-all flex-shrink-0">
                    <Icon className="w-5 h-5" />
                  </div>
                  <div className="flex-1 space-y-4">
                    <div className="flex items-center gap-3">
                      <span className="text-xs font-mono text-emerald-400/80">
                        {section.number}
                      </span>
                      <h2 className="font-syne text-xl sm:text-2xl font-bold text-white">
                        {section.title}
                      </h2>
                    </div>
                    <p className="font-outfit text-zinc-400 leading-relaxed">
                      {section.summary}
                    </p>
                    {section.bullets && (
                      <ul className="space-y-3 pt-1">
                        {section.bullets.map((b) => (
                          <li
                            key={b.label}
                            className="font-outfit text-sm sm:text-base text-zinc-400 leading-relaxed pl-4 border-l border-white/10"
                          >
                            <span className="text-zinc-200 font-medium">
                              {b.label}:{' '}
                            </span>
                            {b.text}
                          </li>
                        ))}
                      </ul>
                    )}
                    {section.note && (
                      <p className="font-outfit text-sm text-zinc-500 bg-white/[0.02] border border-white/5 rounded-xl p-4 leading-relaxed">
                        {section.note}
                      </p>
                    )}
                  </div>
                </div>
              </motion.article>
            );
          })}
        </section>

        {/* Contact & Related Legal Links */}
        <section className="p-8 sm:p-10 rounded-[2rem] bg-zinc-900/40 border border-white/10 space-y-6 relative overflow-hidden">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-8">
            <div className="space-y-2 max-w-xl">
              <div className="inline-flex items-center gap-2 text-xs font-mono text-emerald-400 uppercase tracking-wider">
                <Mail className="w-3.5 h-3.5" />
                Privacy & Data Protection Contact
              </div>
              <h2 className="font-syne text-2xl sm:text-3xl font-bold text-white">
                Questions or Data Requests?
              </h2>
              <p className="font-outfit text-sm sm:text-base text-zinc-400 leading-relaxed">
                For privacy inquiries, data access/deletion requests, or DPA requests, contact FastestHR Inc. at{' '}
                <a
                  href="mailto:privacy@fastesthr.com"
                  className="text-emerald-400 hover:underline font-medium"
                >
                  privacy@fastesthr.com
                </a>
                .
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Link
                to="/legal/terms"
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white/5 border border-white/10 text-xs font-mono text-zinc-300 hover:text-white hover:border-white/25 transition-colors"
              >
                Terms of Service <ArrowUpRight className="w-3.5 h-3.5" />
              </Link>
              <Link
                to="/legal/security"
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white/5 border border-white/10 text-xs font-mono text-zinc-300 hover:text-white hover:border-white/25 transition-colors"
              >
                Security Overview <ArrowUpRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>
        </section>
      </div>
    </PublicLayout>
  );
};

export default PrivacyPolicy;
