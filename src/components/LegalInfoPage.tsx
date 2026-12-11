import { useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  Info,
  Mail,
  MapPin,
  MessageCircle,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { fetchWithTimeout } from '../utils/network';
import { BrandMark } from './BrandMark';
import type { LegalPageType } from './SiteFooter';

interface LegalInfoPageProps {
  page: LegalPageType;
  onBack: () => void;
  onSelectPage: (page: LegalPageType) => void;
  standalone?: boolean;
}

export function LegalInfoPage({
  page,
  onBack,
  onSelectPage,
  standalone = false,
}: LegalInfoPageProps) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [formError, setFormError] = useState('');
  const [formSuccess, setFormSuccess] = useState('');

  async function handleContactSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError('');
    setFormSuccess('');

    const trimmedName = name.trim();
    const trimmedEmail = email.trim();
    const trimmedMessage = message.trim();

    if (trimmedName.length < 2) {
      setFormError('Please enter your name.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setFormError('Please enter a valid email address.');
      return;
    }
    if (trimmedMessage.length < 5) {
      setFormError('Please enter your message (at least 5 characters).');
      return;
    }

    setSending(true);
    try {
      const res = await fetchWithTimeout(
        '/api/contact',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: trimmedName,
            email: trimmedEmail,
            message: trimmedMessage,
          }),
        },
        8000,
      );
      const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!res.ok) {
        setFormError(data.error || 'Could not send message. Please try again.');
        return;
      }
      setName('');
      setEmail('');
      setMessage('');
      setFormSuccess(
        data.message || 'Message sent! Thank you for reaching out to Real Kenpoly Society.',
      );
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Network error. Please try again.');
    } finally {
      setSending(false);
    }
  }

  const pageTitle =
    page === 'about' ? 'About Us' : page === 'contact' ? 'Contact Us' : 'Privacy Policy';

  return (
    <section className="bg-white dark:bg-[#161221] border-b sm:border sm:rounded-2xl border-[#EDE9FE] dark:border-[#2C2342] overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between gap-3 px-4 py-3.5 border-b border-[#EDE9FE] dark:border-[#2C2342]">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label="Go back"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-[#111111] dark:text-white hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] cursor-pointer shrink-0"
          >
            <ArrowLeft size={20} />
          </button>
          <h1 className="font-display text-lg font-bold text-[#2E1065] dark:text-white truncate">
            {pageTitle}
          </h1>
        </div>
        {standalone && (
          <div className="shrink-0">
            <BrandMark compact />
          </div>
        )}
      </div>

      {/* Quick Page Tabs */}
      <div className="flex items-center gap-2 px-5 pt-4 overflow-x-auto no-scrollbar">
        <button
          type="button"
          onClick={() => onSelectPage('about')}
          className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer shrink-0 ${
            page === 'about'
              ? 'bg-[#6D28D9] text-white'
              : 'bg-[#F5F3FF] dark:bg-[#231B36] text-[#5B21B6] dark:text-[#C4B5FD] hover:bg-[#EDE9FE]'
          }`}
        >
          About Us
        </button>
        <button
          type="button"
          onClick={() => onSelectPage('contact')}
          className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer shrink-0 ${
            page === 'contact'
              ? 'bg-[#6D28D9] text-white'
              : 'bg-[#F5F3FF] dark:bg-[#231B36] text-[#5B21B6] dark:text-[#C4B5FD] hover:bg-[#EDE9FE]'
          }`}
        >
          Contact Us
        </button>
        <button
          type="button"
          onClick={() => onSelectPage('privacy')}
          className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer shrink-0 ${
            page === 'privacy'
              ? 'bg-[#6D28D9] text-white'
              : 'bg-[#F5F3FF] dark:bg-[#231B36] text-[#5B21B6] dark:text-[#C4B5FD] hover:bg-[#EDE9FE]'
          }`}
        >
          Privacy Policy
        </button>
      </div>

      {/* Content */}
      <div className="p-5 sm:p-6 space-y-6">
        {page === 'about' && (
          <div className="space-y-5">
            <div className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-5 space-y-3">
              <div className="flex items-center gap-2.5 text-[#6D28D9] dark:text-[#C4B5FD]">
                <Info size={20} />
                <h2 className="font-display text-base font-bold text-[#2E1065] dark:text-white">
                  Welcome to Real Kenpoly Society
                </h2>
              </div>
              <p className="text-sm leading-relaxed text-[#2E1065] dark:text-[#E5DEF7]">
                Real Kenpoly Society is a student community for Kenpoly students to connect, share
                news, buy and sell in the marketplace, chat, and support each other. Our mission is
                to create a safe and fun online community for all Kenpoly students.
              </p>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-white dark:bg-[#1A1528] p-4 space-y-1.5">
                <h3 className="text-sm font-bold text-[#5B21B6] dark:text-[#C4B5FD]">
                  Connect & Share News
                </h3>
                <p className="text-xs leading-relaxed text-[#4B4458] dark:text-[#B8AECB]">
                  Stay updated with campus announcements, departmental groups, events, and student
                  stories in real time.
                </p>
              </div>
              <div className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-white dark:bg-[#1A1528] p-4 space-y-1.5">
                <h3 className="text-sm font-bold text-[#5B21B6] dark:text-[#C4B5FD]">
                  Campus Marketplace & Chat
                </h3>
                <p className="text-xs leading-relaxed text-[#4B4458] dark:text-[#B8AECB]">
                  Buy and sell safely with fellow students, chat directly, discover local Bori spots,
                  and support campus creators.
                </p>
              </div>
            </div>
          </div>
        )}

        {page === 'contact' && (
          <div className="space-y-6">
            <div className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-5 space-y-4">
              <h2 className="font-display text-base font-bold text-[#2E1065] dark:text-white">
                Get in Touch
              </h2>

              <div className="space-y-3 text-sm">
                <div className="flex items-start gap-3">
                  <Mail size={18} className="text-[#6D28D9] dark:text-[#C4B5FD] shrink-0 mt-0.5" />
                  <div>
                    <p className="text-xs font-semibold text-[#5B4B75] dark:text-[#B8AECB]">
                      Email
                    </p>
                    <a
                      href="mailto:realkenpolysociety@gmail.com"
                      className="font-semibold text-[#6D28D9] dark:text-[#C4B5FD] hover:underline break-all"
                    >
                      realkenpolysociety@gmail.com
                    </a>
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <MessageCircle
                    size={18}
                    className="text-[#6D28D9] dark:text-[#C4B5FD] shrink-0 mt-0.5"
                  />
                  <div>
                    <p className="text-xs font-semibold text-[#5B4B75] dark:text-[#B8AECB]">
                      WhatsApp
                    </p>
                    <a
                      href="https://wa.me/2349135374809"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-semibold text-[#6D28D9] dark:text-[#C4B5FD] hover:underline inline-flex items-center gap-1 break-all"
                    >
                      <span>https://wa.me/2349135374809</span>
                      <ExternalLink size={13} />
                    </a>
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <MapPin
                    size={18}
                    className="text-[#6D28D9] dark:text-[#C4B5FD] shrink-0 mt-0.5"
                  />
                  <div>
                    <p className="text-xs font-semibold text-[#5B4B75] dark:text-[#B8AECB]">
                      Location
                    </p>
                    <p className="font-semibold text-[#2E1065] dark:text-white">
                      Port Harcourt, Rivers State, Nigeria
                    </p>
                  </div>
                </div>
              </div>
            </div>

            <form onSubmit={handleContactSubmit} noValidate className="space-y-4">
              <h2 className="font-display text-base font-bold text-[#2E1065] dark:text-white">
                Send Us a Message
              </h2>

              {formError && (
                <div
                  role="alert"
                  className="rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#F5F3FF] dark:bg-[#231B36] px-4 py-3 text-sm font-semibold text-[#5B21B6] dark:text-[#C4B5FD]"
                >
                  {formError}
                </div>
              )}

              {formSuccess && (
                <div
                  role="status"
                  className="rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#F5F3FF] dark:bg-[#231B36] px-4 py-3 text-sm font-semibold text-[#5B21B6] dark:text-[#C4B5FD] flex items-center gap-2"
                >
                  <CheckCircle2 size={18} className="shrink-0" />
                  <span>{formSuccess}</span>
                </div>
              )}

              <div>
                <label
                  htmlFor="contact-name"
                  className="block text-sm font-semibold text-[#2E1065] dark:text-white mb-1.5"
                >
                  Name
                </label>
                <input
                  id="contact-name"
                  type="text"
                  required
                  placeholder="Enter your name"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    setFormError('');
                  }}
                  className="w-full min-h-[46px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] px-3.5 py-2.5 text-sm text-[#1E1035] dark:text-white placeholder:text-[#8E7FA8] focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
                />
              </div>

              <div>
                <label
                  htmlFor="contact-email"
                  className="block text-sm font-semibold text-[#2E1065] dark:text-white mb-1.5"
                >
                  Email
                </label>
                <input
                  id="contact-email"
                  type="email"
                  required
                  placeholder="Enter your email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setFormError('');
                  }}
                  className="w-full min-h-[46px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] px-3.5 py-2.5 text-sm text-[#1E1035] dark:text-white placeholder:text-[#8E7FA8] focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
                />
              </div>

              <div>
                <label
                  htmlFor="contact-message"
                  className="block text-sm font-semibold text-[#2E1065] dark:text-white mb-1.5"
                >
                  Message
                </label>
                <textarea
                  id="contact-message"
                  required
                  rows={4}
                  placeholder="How can we help you?"
                  value={message}
                  onChange={(e) => {
                    setMessage(e.target.value);
                    setFormError('');
                  }}
                  className="w-full rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] px-3.5 py-2.5 text-sm text-[#1E1035] dark:text-white placeholder:text-[#8E7FA8] focus:outline-none focus:ring-2 focus:ring-[#6D28D9] resize-y"
                />
              </div>

              <button
                type="submit"
                disabled={sending}
                className="w-full min-h-[48px] rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-60 text-white font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Send size={16} />
                <span>{sending ? 'Sending...' : 'Send Message'}</span>
              </button>
            </form>
          </div>
        )}

        {page === 'privacy' && (
          <div className="space-y-4">
            <div className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-5 space-y-3">
              <div className="flex items-center gap-2.5 text-[#6D28D9] dark:text-[#C4B5FD]">
                <ShieldCheck size={20} />
                <h2 className="font-display text-base font-bold text-[#2E1065] dark:text-white">
                  Privacy Policy — Real Kenpoly Society
                </h2>
              </div>
              <p className="text-sm leading-relaxed text-[#2E1065] dark:text-[#E5DEF7]">
                We collect Nickname and PIN for login. We do not share your personal data with third
                parties. We use cookies to improve user experience. We show adverts from Google
                AdSense and local shops. If you have questions, contact us on WhatsApp.
              </p>
            </div>

            <div className="space-y-3">
              <div className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-white dark:bg-[#1A1528] p-4 space-y-1">
                <h3 className="text-sm font-bold text-[#5B21B6] dark:text-[#C4B5FD]">
                  1. Information We Collect
                </h3>
                <p className="text-xs leading-relaxed text-[#4B4458] dark:text-[#B8AECB]">
                  We collect Nickname and PIN for login, along with optional profile information you
                  choose to share on campus feeds and marketplace listings.
                </p>
              </div>

              <div className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-white dark:bg-[#1A1528] p-4 space-y-1">
                <h3 className="text-sm font-bold text-[#5B21B6] dark:text-[#C4B5FD]">
                  2. Data Protection & Third Parties
                </h3>
                <p className="text-xs leading-relaxed text-[#4B4458] dark:text-[#B8AECB]">
                  We do not share your personal data with third parties. Your account details remain
                  private to support your experience inside Real Kenpoly Society.
                </p>
              </div>

              <div className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-white dark:bg-[#1A1528] p-4 space-y-1">
                <h3 className="text-sm font-bold text-[#5B21B6] dark:text-[#C4B5FD]">
                  3. Cookies & Advertising
                </h3>
                <p className="text-xs leading-relaxed text-[#4B4458] dark:text-[#B8AECB]">
                  We use cookies to improve user experience and keep your session active. We show
                  adverts from Google AdSense and local shops across the platform.
                </p>
              </div>

              <div className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-white dark:bg-[#1A1528] p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-[#5B21B6] dark:text-[#C4B5FD]">
                    4. Questions or Support
                  </h3>
                  <p className="text-xs text-[#4B4458] dark:text-[#B8AECB]">
                    If you have questions, contact us on WhatsApp or via our Contact Us page.
                  </p>
                </div>
                <a
                  href="https://wa.me/2349135374809"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[40px] px-4 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
                >
                  <MessageCircle size={15} />
                  <span>WhatsApp Us</span>
                </a>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
