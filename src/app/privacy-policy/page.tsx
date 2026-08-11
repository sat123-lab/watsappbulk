import type { Metadata } from 'next'
import Link from 'next/link'
import { MessageSquare } from 'lucide-react'

export const metadata: Metadata = {
  title: 'Privacy Policy',
  description:
    'Privacy Policy for the WhatsApp CRM (wacrm) service, covering WhatsApp Business Platform data, Meta integration, and user rights.',
  robots: {
    index: true,
    follow: true,
  },
}

const LAST_UPDATED = 'August 11, 2026'

const sections = [
  { id: 'introduction', label: 'Introduction' },
  { id: 'information-we-collect', label: 'Information We Collect' },
  { id: 'whatsapp-business-data', label: 'WhatsApp Business Data' },
  { id: 'how-we-use-information', label: 'How We Use Information' },
  { id: 'data-sharing', label: 'Data Sharing' },
  { id: 'data-storage-and-security', label: 'Data Storage and Security' },
  { id: 'user-data-rights', label: 'User Data Rights' },
  { id: 'data-retention-and-deletion', label: 'Data Retention and Deletion' },
  { id: 'third-party-services', label: 'Third-Party Services / Meta' },
  { id: 'cookies', label: 'Cookies' },
  { id: 'changes', label: 'Changes to This Privacy Policy' },
  { id: 'contact', label: 'Contact Us' },
] as const

export default function PrivacyPolicyPage() {
  return (
    <div className="min-h-screen bg-slate-950 text-slate-200">
      <header className="border-b border-slate-800/80 bg-slate-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <Link
            href="/login"
            className="flex items-center gap-2 text-sm font-medium text-white hover:text-primary"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10">
              <MessageSquare className="h-4 w-4 text-primary" />
            </span>
            wacrm
          </Link>
          <p className="text-xs text-slate-500">Privacy Policy</p>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6 sm:py-14">
        <div className="mb-10">
          <p className="text-xs font-medium uppercase tracking-wider text-primary">
            Legal
          </p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-white sm:text-4xl">
            Privacy Policy
          </h1>
          <p className="mt-3 text-sm text-slate-400">
            Last updated: {LAST_UPDATED}
          </p>
          <p className="mt-4 text-sm leading-relaxed text-slate-300">
            This Privacy Policy describes how the WhatsApp CRM application
            (&ldquo;wacrm,&rdquo; &ldquo;we,&rdquo; &ldquo;us,&rdquo; or
            &ldquo;our&rdquo;) collects, uses, stores, and protects information
            when you use our service, including integrations with Meta&rsquo;s
            WhatsApp Business Platform and Cloud API.
          </p>
        </div>

        <nav
          aria-label="Privacy Policy sections"
          className="mb-10 rounded-xl border border-slate-800 bg-slate-900/60 p-4 sm:p-5"
        >
          <p className="mb-3 text-xs font-medium uppercase tracking-wider text-slate-500">
            On this page
          </p>
          <ol className="grid gap-2 text-sm sm:grid-cols-2">
            {sections.map((section, index) => (
              <li key={section.id}>
                <a
                  href={`#${section.id}`}
                  className="text-slate-300 underline-offset-2 hover:text-primary hover:underline"
                >
                  {index + 1}. {section.label}
                </a>
              </li>
            ))}
          </ol>
        </nav>

        <article className="space-y-10 text-sm leading-relaxed text-slate-300">
          <section id="introduction" className="scroll-mt-8">
            <h2 className="text-xl font-semibold text-white">1. Introduction</h2>
            <p className="mt-3">
              wacrm is a customer relationship management (CRM) platform designed
              to help businesses manage WhatsApp conversations, contacts,
              templates, broadcasts, and related workflows. By creating an
              account or using the service, you agree to the practices described
              in this Privacy Policy.
            </p>
            <p className="mt-3">
              This policy is intended to meet transparency expectations for Meta
              App Review and WhatsApp Cloud API integrations, and to explain how
              business customer data and end-user messaging data are handled.
            </p>
          </section>

          <section id="information-we-collect" className="scroll-mt-8">
            <h2 className="text-xl font-semibold text-white">
              2. Information We Collect
            </h2>
            <p className="mt-3">We may collect the following categories of information:</p>
            <ul className="mt-3 list-disc space-y-2 pl-5">
              <li>
                <span className="font-medium text-slate-100">Account information:</span>{' '}
                name, email address, password (stored in hashed form by our
                authentication provider), and account/team membership details.
              </li>
              <li>
                <span className="font-medium text-slate-100">Business profile data:</span>{' '}
                company or workspace name and settings you configure in the CRM.
              </li>
              <li>
                <span className="font-medium text-slate-100">CRM content:</span>{' '}
                contacts, conversation records, message content, templates,
                broadcast campaign metadata, automation/flow configurations, and
                related notes or pipeline data you choose to store.
              </li>
              <li>
                <span className="font-medium text-slate-100">
                  WhatsApp / Meta connection data:
                </span>{' '}
                identifiers and tokens required to operate the WhatsApp Business
                Platform integration (described in the next section).
              </li>
              <li>
                <span className="font-medium text-slate-100">Technical data:</span>{' '}
                IP address, browser type, device information, timestamps, and
                diagnostic logs needed to operate, secure, and troubleshoot the
                service.
              </li>
            </ul>
          </section>

          <section id="whatsapp-business-data" className="scroll-mt-8">
            <h2 className="text-xl font-semibold text-white">
              3. WhatsApp Business Data
            </h2>
            <p className="mt-3">
              When you connect WhatsApp through Meta Embedded Signup or related
              WhatsApp Business Platform flows, we may process:
            </p>
            <ul className="mt-3 list-disc space-y-2 pl-5">
              <li>
                WhatsApp Business Account (WABA) identifiers and business phone
                number identifiers returned by Meta.
              </li>
              <li>
                Display phone numbers and connection status information provided
                by Meta APIs.
              </li>
              <li>
                Authorization codes and access tokens issued by Meta, which we
                exchange and store securely for API use.
              </li>
              <li>
                Inbound and outbound WhatsApp message content and metadata
                delivered through Meta webhooks and Cloud API (for example,
                message text, media references, delivery/read status, timestamps,
                and WhatsApp user phone numbers associated with conversations).
              </li>
              <li>
                Template definitions and approval statuses synchronized from
                Meta.
              </li>
              <li>
                Where coexistence / WhatsApp Business app onboarding is used,
                additional sync-related metadata permitted by Meta (such as
                contact or history sync request identifiers).
              </li>
            </ul>
            <p className="mt-3">
              We process WhatsApp Business data solely to provide the CRM
              features you enable (inbox, messaging, templates, broadcasts,
              automations, reporting, and account administration). We do not
              sell WhatsApp message content.
            </p>
          </section>

          <section id="how-we-use-information" className="scroll-mt-8">
            <h2 className="text-xl font-semibold text-white">
              4. How We Use Information
            </h2>
            <p className="mt-3">We use collected information to:</p>
            <ul className="mt-3 list-disc space-y-2 pl-5">
              <li>Authenticate users and manage team access.</li>
              <li>
                Send and receive WhatsApp messages on behalf of connected
                business accounts via Meta Cloud API.
              </li>
              <li>
                Display conversations in the CRM inbox and support customer
                support / sales workflows.
              </li>
              <li>
                Create, sync, and manage message templates and broadcast
                campaigns.
              </li>
              <li>
                Operate automations, scheduling, webhooks, and related product
                features.
              </li>
              <li>
                Maintain security, prevent abuse, diagnose errors, and improve
                reliability.
              </li>
              <li>
                Comply with legal obligations and Meta / WhatsApp platform
                policies applicable to our integration.
              </li>
            </ul>
          </section>

          <section id="data-sharing" className="scroll-mt-8">
            <h2 className="text-xl font-semibold text-white">5. Data Sharing</h2>
            <p className="mt-3">
              We do not sell personal data. We share information only as needed
              to operate the service:
            </p>
            <ul className="mt-3 list-disc space-y-2 pl-5">
              <li>
                <span className="font-medium text-slate-100">Meta Platforms:</span>{' '}
                to authenticate businesses, connect WhatsApp assets, send and
                receive messages, manage templates, and receive webhook events.
              </li>
              <li>
                <span className="font-medium text-slate-100">Infrastructure providers:</span>{' '}
                such as hosting, database, and authentication providers that
                process data on our behalf under contractual obligations.
              </li>
              <li>
                <span className="font-medium text-slate-100">Account members:</span>{' '}
                users invited to your workspace may access CRM data according to
                their permissions.
              </li>
              <li>
                <span className="font-medium text-slate-100">Legal requirements:</span>{' '}
                when disclosure is required by law, regulation, or valid legal
                process, or to protect the rights, safety, and integrity of the
                service and its users.
              </li>
            </ul>
          </section>

          <section id="data-storage-and-security" className="scroll-mt-8">
            <h2 className="text-xl font-semibold text-white">
              6. Data Storage and Security
            </h2>
            <p className="mt-3">
              We store application data in secured cloud infrastructure. Access
              tokens and other sensitive WhatsApp credentials are encrypted at
              rest using application-level encryption where implemented, and
              access is restricted to authenticated server-side processes.
            </p>
            <p className="mt-3">
              We use industry-standard safeguards such as encrypted transport
              (HTTPS), authentication and authorization controls, webhook
              signature verification for Meta callbacks, and least-privilege
              access patterns. No method of transmission or storage is 100%
              secure; we continuously work to protect your information but
              cannot guarantee absolute security.
            </p>
          </section>

          <section id="user-data-rights" className="scroll-mt-8">
            <h2 className="text-xl font-semibold text-white">
              7. User Data Rights
            </h2>
            <p className="mt-3">
              Depending on your location and applicable law, you may have rights
              to:
            </p>
            <ul className="mt-3 list-disc space-y-2 pl-5">
              <li>Access personal data we hold about you.</li>
              <li>Correct inaccurate or incomplete information.</li>
              <li>Request deletion of personal data we control.</li>
              <li>Export or receive a copy of certain data.</li>
              <li>Object to or restrict certain processing.</li>
              <li>Withdraw consent where processing is based on consent.</li>
            </ul>
            <p className="mt-3">
              Account administrators can manage many CRM records directly in the
              product. For additional requests, contact us using the details in
              the Contact section. We may need to verify your identity before
              fulfilling a request.
            </p>
          </section>

          <section id="data-retention-and-deletion" className="scroll-mt-8">
            <h2 className="text-xl font-semibold text-white">
              8. Data Retention and Deletion
            </h2>
            <p className="mt-3">
              We retain account, CRM, and WhatsApp-related data for as long as
              your account remains active and as needed to provide the service.
              Message and conversation history is retained until deleted by an
              authorized user or until the account is closed, subject to backup
              and legal retention requirements.
            </p>
            <p className="mt-3">
              When you disconnect WhatsApp, request account deletion, or ask us
              to delete specific data, we will delete or de-identify associated
              records within a reasonable period, except where we must retain
              information for security, dispute resolution, legal compliance, or
              legitimate business records. Meta may independently retain data
              according to Meta&rsquo;s policies when it was processed on
              Meta&rsquo;s platforms.
            </p>
          </section>

          <section id="third-party-services" className="scroll-mt-8">
            <h2 className="text-xl font-semibold text-white">
              9. Third-Party Services / Meta
            </h2>
            <p className="mt-3">
              Our WhatsApp features rely on Meta Platforms, Inc. products,
              including Facebook Login for Business, WhatsApp Embedded Signup,
              WhatsApp Cloud API, and related Graph API / webhook services. When
              you connect WhatsApp, Meta may collect and process information
              according to Meta&rsquo;s terms and privacy policy.
            </p>
            <p className="mt-3">
              We request only the permissions and assets needed to operate
              WhatsApp Business messaging on your behalf. You are responsible for
              complying with WhatsApp Business messaging policies, consent
              requirements, and applicable laws for messages you send to
              end users.
            </p>
            <p className="mt-3">
              Please review Meta&rsquo;s privacy documentation and WhatsApp
              Business Platform terms for details on Meta&rsquo;s independent
              processing.
            </p>
          </section>

          <section id="cookies" className="scroll-mt-8">
            <h2 className="text-xl font-semibold text-white">10. Cookies</h2>
            <p className="mt-3">
              We use cookies and similar technologies that are necessary to
              operate the service, including authentication session cookies and
              preference storage (for example, theme settings). These cookies are
              used to keep you signed in, protect accounts, and remember UI
              preferences.
            </p>
            <p className="mt-3">
              We do not use advertising cookies for cross-site tracking as part
              of the core CRM product. You can control cookies through your
              browser settings; disabling essential cookies may prevent login or
              core features from working.
            </p>
          </section>

          <section id="changes" className="scroll-mt-8">
            <h2 className="text-xl font-semibold text-white">
              11. Changes to This Privacy Policy
            </h2>
            <p className="mt-3">
              We may update this Privacy Policy from time to time to reflect
              product, legal, or operational changes. When we do, we will revise
              the &ldquo;Last updated&rdquo; date at the top of this page. For
              material changes, we may provide additional notice through the
              application or by email where appropriate. Continued use of the
              service after an update constitutes acceptance of the revised
              policy to the extent permitted by law.
            </p>
          </section>

          <section id="contact" className="scroll-mt-8">
            <h2 className="text-xl font-semibold text-white">12. Contact Us</h2>
            <p className="mt-3">
              If you have questions about this Privacy Policy, WhatsApp data
              processing, or wish to exercise privacy rights, contact the
              operator of this deployment:
            </p>
            <ul className="mt-3 list-disc space-y-2 pl-5">
              <li>
                Service: <span className="text-slate-100">wacrm WhatsApp CRM</span>
              </li>
              <li>
                Public site:{' '}
                <a
                  href="https://watsappbulk.vercel.app"
                  className="text-primary underline-offset-2 hover:underline"
                  rel="noopener noreferrer"
                >
                  https://watsappbulk.vercel.app
                </a>
              </li>
              <li>
                Privacy Policy URL:{' '}
                <a
                  href="https://watsappbulk.vercel.app/privacy-policy"
                  className="text-primary underline-offset-2 hover:underline"
                  rel="noopener noreferrer"
                >
                  https://watsappbulk.vercel.app/privacy-policy
                </a>
              </li>
              <li>
                In-product: signed-in administrators can manage WhatsApp
                connection and workspace data under Settings.
              </li>
            </ul>
            <p className="mt-3">
              For Meta App Review or platform compliance inquiries related to
              this application, use the contact details associated with the Meta
              developer app that integrates this CRM.
            </p>
          </section>
        </article>

        <footer className="mt-14 border-t border-slate-800 pt-6 text-xs text-slate-500">
          <p>
            © {new Date().getFullYear()} wacrm. All rights reserved.{' '}
            <Link href="/login" className="text-slate-400 hover:text-primary">
              Sign in
            </Link>
          </p>
        </footer>
      </main>
    </div>
  )
}
