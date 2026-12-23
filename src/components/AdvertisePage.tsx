import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ImagePlus,
  Megaphone,
  Receipt,
  Sparkles,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import type { AdvertConfig, AdvertDurationDays, AdvertRequest, AdvertType } from '../types';
import { formatAdvertNaira, formatAdvertRemaining } from '../utils/adverts';
import { DEFAULT_FETCH_TIMEOUT_MS, fetchWithTimeout } from '../utils/network';
import { formatRelativeTime } from '../utils/time';
import { FullscreenMediaModal } from './MediaViewer';

interface AdvertisePageProps {
  token: string;
  onBack: () => void;
  onToast: (msg: string) => void;
}

const DEFAULT_CONFIG: AdvertConfig = {
  prices: { '1': 2000, '3': 5000, '7': 10000 },
  bankName: '',
  accountNumber: '',
  accountName: '',
};

const DURATION_OPTIONS: Array<{ value: AdvertDurationDays; label: string }> = [
  { value: 1, label: '1 Day' },
  { value: 3, label: '3 Days' },
  { value: 7, label: '7 Days' },
];

const TYPE_OPTIONS: Array<{ value: AdvertType; label: string }> = [
  { value: 'banner', label: 'Banner' },
  { value: 'post', label: 'Post' },
  { value: 'video', label: 'Video' },
];

export function AdvertisePage({ token, onBack, onToast }: AdvertisePageProps) {
  const [config, setConfig] = useState<AdvertConfig>(DEFAULT_CONFIG);
  const [configLoading, setConfigLoading] = useState(true);
  const [myAdverts, setMyAdverts] = useState<AdvertRequest[]>([]);
  const [copiedAccount, setCopiedAccount] = useState(false);

  // Form fields
  const [brandName, setBrandName] = useState('');
  const [description, setDescription] = useState('');
  const [advertType, setAdvertType] = useState<AdvertType>('banner');
  const [durationDays, setDurationDays] = useState<AdvertDurationDays>(1);
  const [contactLink, setContactLink] = useState('');
  const [bannerFile, setBannerFile] = useState<File | null>(null);
  const [bannerPreview, setBannerPreview] = useState<string | null>(null);
  const [bannerIsVideo, setBannerIsVideo] = useState(false);
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [proofPreview, setProofPreview] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [submittedSuccess, setSubmittedSuccess] = useState(false);
  const [previewImages, setPreviewImages] = useState<string[] | null>(null);

  const bannerInputRef = useRef<HTMLInputElement | null>(null);
  const proofInputRef = useRef<HTMLInputElement | null>(null);

  const loadData = useCallback(async () => {
    setConfigLoading(true);
    try {
      const [cfgRes, mineRes] = await Promise.all([
        fetchWithTimeout('/api/adverts/config', {}, DEFAULT_FETCH_TIMEOUT_MS),
        fetchWithTimeout(
          '/api/adverts/mine',
          { headers: { Authorization: `Bearer ${token}` } },
          DEFAULT_FETCH_TIMEOUT_MS,
        ),
      ]);
      if (cfgRes.ok) {
        const cfgData = await cfgRes.json().catch(() => ({}));
        if (cfgData?.config) setConfig(cfgData.config as AdvertConfig);
      }
      if (mineRes.ok) {
        const mineData = await mineRes.json().catch(() => ({}));
        if (Array.isArray(mineData.adverts)) {
          setMyAdverts(mineData.adverts as AdvertRequest[]);
        }
      }
    } catch {
      // Non-fatal; defaults stay visible
    } finally {
      setConfigLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    return () => {
      if (bannerPreview) URL.revokeObjectURL(bannerPreview);
      if (proofPreview) URL.revokeObjectURL(proofPreview);
    };
  }, [bannerPreview, proofPreview]);

  const currentPrice = config.prices[String(durationDays) as '1' | '3' | '7'] ?? 0;

  function handleBannerSelected(file: File | null) {
    if (bannerPreview) URL.revokeObjectURL(bannerPreview);
    if (!file) {
      setBannerFile(null);
      setBannerPreview(null);
      setBannerIsVideo(false);
      return;
    }
    setBannerFile(file);
    setBannerIsVideo(file.type.startsWith('video/'));
    setBannerPreview(URL.createObjectURL(file));
    setFormError('');
  }

  function handleProofSelected(file: File | null) {
    if (proofPreview) URL.revokeObjectURL(proofPreview);
    if (!file) {
      setProofFile(null);
      setProofPreview(null);
      return;
    }
    setProofFile(file);
    setProofPreview(URL.createObjectURL(file));
    setFormError('');
  }

  async function handleCopyAccount() {
    if (!config.accountNumber) return;
    try {
      await navigator.clipboard.writeText(config.accountNumber);
      setCopiedAccount(true);
      onToast('Account number copied.');
      window.setTimeout(() => setCopiedAccount(false), 1800);
    } catch {
      onToast('Could not copy account number.');
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError('');
    setSubmittedSuccess(false);

    if (brandName.trim().length < 2) {
      setFormError('Please enter your business or brand name.');
      return;
    }
    if (description.trim().length < 5) {
      setFormError('Please describe what you want to advertise.');
      return;
    }
    if (!bannerFile) {
      setFormError('Please upload your banner image or flyer.');
      return;
    }
    if (!proofFile) {
      setFormError('Please upload your payment screenshot / proof of payment.');
      return;
    }

    setSubmitting(true);
    try {
      const fd = new FormData();
      fd.append('brandName', brandName.trim());
      fd.append('description', description.trim());
      fd.append('advertType', advertType);
      fd.append('durationDays', String(durationDays));
      fd.append('contactLink', contactLink.trim());
      fd.append('bannerMedia', bannerFile);
      fd.append('paymentProof', proofFile);

      const res = await fetchWithTimeout(
        '/api/adverts',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: fd,
        },
        45000,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFormError(typeof data.error === 'string' ? data.error : 'Could not submit advert.');
        return;
      }

      if (data?.advert) {
        setMyAdverts((prev) => [data.advert as AdvertRequest, ...prev]);
      }
      setBrandName('');
      setDescription('');
      setAdvertType('banner');
      setDurationDays(1);
      setContactLink('');
      handleBannerSelected(null);
      handleProofSelected(null);
      if (bannerInputRef.current) bannerInputRef.current.value = '';
      if (proofInputRef.current) proofInputRef.current.value = '';
      setSubmittedSuccess(true);
      onToast('Your advert has been submitted. Wait for approval.');
    } catch {
      setFormError('Network error while submitting advert. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  const hasAccountDetails = Boolean(config.bankName || config.accountNumber || config.accountName);

  return (
    <section className="bg-white dark:bg-[#161221] border-b sm:border sm:rounded-2xl border-[#EDE9FE] dark:border-[#2C2342] overflow-hidden">
      {/* Header */}
      <div className="flex items-center gap-3 px-4 py-3.5 border-b border-[#EDE9FE] dark:border-[#2C2342]">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back"
          className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-[#111111] dark:text-white hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] cursor-pointer shrink-0"
        >
          <ArrowLeft size={20} />
        </button>
        <div className="min-w-0">
          <h1 className="font-display text-base sm:text-lg font-bold text-[#111111] dark:text-white truncate">
            Advertise on Real Kenpoly Society
          </h1>
          <p className="text-[11px] font-semibold text-[#7C3AED] dark:text-[#C4B5FD] truncate">
            Reach every student right on the Home feed
          </p>
        </div>
      </div>

      <div className="p-4 space-y-5">
        {/* Hero Intro */}
        <div className="rounded-2xl bg-[#7C3AED] text-white p-4 space-y-1.5">
          <div className="flex items-center gap-2">
            <span className="w-8 h-8 rounded-xl bg-white/20 flex items-center justify-center shrink-0">
              <Megaphone size={17} />
            </span>
            <h2 className="font-display text-lg font-extrabold">Advertise With Us</h2>
          </div>
          <p className="text-xs sm:text-sm text-white/90 leading-relaxed">
            Promote your business, event, hostel, food spot, or service. Once approved, your advert
            shows directly on the Home page for everyone on Real Kenpoly Society.
          </p>
        </div>

        {/* Plans / Prices */}
        <div className="space-y-2.5">
          <div className="flex items-center gap-1.5">
            <Sparkles size={15} className="text-[#7C3AED] dark:text-[#C4B5FD]" />
            <h3 className="font-display text-sm font-bold text-[#111111] dark:text-white">
              Advert Prices &amp; Plans
            </h3>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {DURATION_OPTIONS.map((opt) => {
              const price = config.prices[String(opt.value) as '1' | '3' | '7'] ?? 0;
              const selected = durationDays === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setDurationDays(opt.value)}
                  className={`rounded-2xl border p-3.5 text-left transition-colors cursor-pointer ${
                    selected
                      ? 'border-[#7C3AED] bg-[#F5F3FF] dark:bg-[#231B36]'
                      : 'border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] hover:border-[#C4B5FD]'
                  }`}
                >
                  <p className="text-[11px] font-bold text-[#7C3AED] dark:text-[#C4B5FD]">
                    Banner Advert
                  </p>
                  <p className="text-sm font-bold text-[#111111] dark:text-white mt-0.5">
                    {opt.label}
                  </p>
                  <p className="font-display text-lg font-extrabold text-[#111111] dark:text-white mt-1 tabular-nums">
                    {configLoading ? '—' : formatAdvertNaira(price)}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Payment Account Details */}
        <div className="rounded-2xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Building2 size={17} className="text-[#7C3AED] dark:text-[#C4B5FD] shrink-0" />
            <h3 className="font-display text-sm font-bold text-[#111111] dark:text-white">
              Payment Account Details
            </h3>
          </div>

          {hasAccountDetails ? (
            <div className="rounded-xl bg-white dark:bg-[#161221] border border-[#EDE9FE] dark:border-[#2C2342] p-3 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#5B4B75] dark:text-[#9D92B3] font-medium">Bank:</span>
                <span className="font-bold text-[#111111] dark:text-white text-right">
                  {config.bankName || 'Not set'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#5B4B75] dark:text-[#9D92B3] font-medium">
                  Account Number:
                </span>
                <div className="flex items-center gap-1.5">
                  <span className="font-display text-sm font-extrabold text-[#7C3AED] dark:text-[#C4B5FD] tabular-nums">
                    {config.accountNumber || 'Not set'}
                  </span>
                  {config.accountNumber && (
                    <button
                      type="button"
                      onClick={() => void handleCopyAccount()}
                      className="min-h-[28px] px-2 rounded-lg bg-[#EDE9FE] dark:bg-[#2A1D47] text-[#6D28D9] dark:text-[#C4B5FD] text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      {copiedAccount ? <Check size={12} /> : <Copy size={12} />}
                      <span>{copiedAccount ? 'Copied' : 'Copy'}</span>
                    </button>
                  )}
                </div>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#5B4B75] dark:text-[#9D92B3] font-medium">
                  Account Name:
                </span>
                <span className="font-bold text-[#111111] dark:text-white text-right">
                  {config.accountName || 'Not set'}
                </span>
              </div>
            </div>
          ) : (
            <div className="rounded-xl bg-white dark:bg-[#161221] border border-dashed border-[#DDD6FE] dark:border-[#34294D] p-3 text-xs text-[#4B4458] dark:text-[#B8AECB]">
              {configLoading
                ? 'Loading payment account details...'
                : 'Payment account details have not been added by the Admin yet. Please check back shortly.'}
            </div>
          )}

          <p className="text-xs font-semibold text-[#6D28D9] dark:text-[#C4B5FD]">
            Pay to the account above, then upload your payment screenshot below.
          </p>
        </div>

        {/* Success Message */}
        {submittedSuccess && (
          <div className="rounded-2xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 p-4 flex items-start gap-2.5">
            <CheckCircle2 size={20} className="text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <p className="text-sm font-bold text-emerald-900 dark:text-emerald-200">
                Your advert has been submitted. Wait for approval.
              </p>
              <p className="text-xs text-emerald-700 dark:text-emerald-300 mt-0.5">
                You will receive a notification as soon as the Admin reviews your advert.
              </p>
            </div>
          </div>
        )}

        {/* Advert Request Form */}
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div className="flex items-center justify-between gap-2 pt-1">
            <h3 className="font-display text-sm font-bold text-[#111111] dark:text-white">
              Submit Your Advert
            </h3>
            <span className="text-xs font-extrabold text-[#7C3AED] dark:text-[#C4B5FD] tabular-nums">
              Total: {formatAdvertNaira(currentPrice)}
            </span>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="adv-brand"
              className="block text-xs font-bold text-[#111111] dark:text-white"
            >
              Business / Brand Name *
            </label>
            <input
              id="adv-brand"
              type="text"
              required
              maxLength={100}
              value={brandName}
              onChange={(e) => setBrandName(e.target.value)}
              placeholder="e.g. Mama Put Foods, Bori Phone Hub"
              className="w-full h-11 px-3.5 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] text-sm text-[#111111] dark:text-white placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#7C3AED]"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="adv-desc"
              className="block text-xs font-bold text-[#111111] dark:text-white"
            >
              What do you want to advertise? *
            </label>
            <textarea
              id="adv-desc"
              required
              rows={3}
              maxLength={1000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Write a short, clear message about your product, service, or event..."
              className="w-full p-3.5 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] text-sm text-[#111111] dark:text-white placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#7C3AED] resize-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label
                htmlFor="adv-type"
                className="block text-xs font-bold text-[#111111] dark:text-white"
              >
                Advert Type
              </label>
              <select
                id="adv-type"
                value={advertType}
                onChange={(e) => setAdvertType(e.target.value as AdvertType)}
                className="w-full h-11 px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] text-sm font-medium text-[#111111] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#7C3AED]"
              >
                {TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="adv-duration"
                className="block text-xs font-bold text-[#111111] dark:text-white"
              >
                Duration
              </label>
              <select
                id="adv-duration"
                value={durationDays}
                onChange={(e) => setDurationDays(Number(e.target.value) as AdvertDurationDays)}
                className="w-full h-11 px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] text-sm font-medium text-[#111111] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#7C3AED]"
              >
                {DURATION_OPTIONS.map((opt) => {
                  const p = config.prices[String(opt.value) as '1' | '3' | '7'] ?? 0;
                  return (
                    <option key={opt.value} value={opt.value}>
                      {opt.label} — {formatAdvertNaira(p)}
                    </option>
                  );
                })}
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="adv-link"
              className="block text-xs font-bold text-[#111111] dark:text-white"
            >
              Link / WhatsApp / Instagram (optional)
            </label>
            <input
              id="adv-link"
              type="text"
              maxLength={300}
              value={contactLink}
              onChange={(e) => setContactLink(e.target.value)}
              placeholder="e.g. 08012345678, @yourbrand, or https://..."
              className="w-full h-11 px-3.5 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] text-sm text-[#111111] dark:text-white placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#7C3AED]"
            />
          </div>

          {/* Banner Upload */}
          <div className="space-y-2">
            <label className="block text-xs font-bold text-[#111111] dark:text-white">
              Upload Banner Image / Flyer *
            </label>
            <input
              ref={bannerInputRef}
              type="file"
              accept={advertType === 'video' ? 'image/*,video/*' : 'image/*'}
              className="hidden"
              onChange={(e) => handleBannerSelected(e.target.files?.[0] ?? null)}
            />
            {bannerPreview ? (
              <div className="relative rounded-2xl overflow-hidden border border-[#DDD6FE] dark:border-[#34294D] bg-zinc-100 dark:bg-zinc-900">
                {bannerIsVideo ? (
                  <video
                    src={bannerPreview}
                    controls
                    playsInline
                    className="w-full max-h-64 object-contain bg-black"
                  />
                ) : (
                  <img
                    src={bannerPreview}
                    alt="Banner preview"
                    className="w-full max-h-64 object-contain"
                  />
                )}
                <button
                  type="button"
                  onClick={() => {
                    handleBannerSelected(null);
                    if (bannerInputRef.current) bannerInputRef.current.value = '';
                  }}
                  aria-label="Remove banner"
                  className="absolute top-2 right-2 w-8 h-8 rounded-full bg-black/70 text-white flex items-center justify-center cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => bannerInputRef.current?.click()}
                className="w-full rounded-2xl border-2 border-dashed border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] hover:border-[#7C3AED] p-5 flex flex-col items-center justify-center gap-1.5 text-center transition-colors cursor-pointer"
              >
                <ImagePlus size={24} className="text-[#7C3AED] dark:text-[#C4B5FD]" />
                <span className="text-xs font-bold text-[#111111] dark:text-white">
                  {advertType === 'video'
                    ? 'Tap to pick banner image or video'
                    : 'Tap to pick banner image / flyer from gallery'}
                </span>
                <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  Shown to all students on the Home feed
                </span>
              </button>
            )}
          </div>

          {/* Payment Screenshot Upload */}
          <div className="space-y-2">
            <label className="block text-xs font-bold text-[#111111] dark:text-white">
              Upload Payment Screenshot / Proof of Payment *
            </label>
            <input
              ref={proofInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => handleProofSelected(e.target.files?.[0] ?? null)}
            />
            {proofPreview ? (
              <div className="relative rounded-2xl overflow-hidden border border-[#DDD6FE] dark:border-[#34294D] bg-zinc-100 dark:bg-zinc-900">
                <img
                  src={proofPreview}
                  alt="Payment screenshot preview"
                  className="w-full max-h-60 object-contain"
                />
                <button
                  type="button"
                  onClick={() => {
                    handleProofSelected(null);
                    if (proofInputRef.current) proofInputRef.current.value = '';
                  }}
                  aria-label="Remove payment screenshot"
                  className="absolute top-2 right-2 w-8 h-8 rounded-full bg-black/70 text-white flex items-center justify-center cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => proofInputRef.current?.click()}
                className="w-full rounded-2xl border-2 border-dashed border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] hover:border-[#7C3AED] p-5 flex flex-col items-center justify-center gap-1.5 text-center transition-colors cursor-pointer"
              >
                <Receipt size={24} className="text-[#7C3AED] dark:text-[#C4B5FD]" />
                <span className="text-xs font-bold text-[#111111] dark:text-white">
                  Tap to upload payment screenshot
                </span>
                <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  Amount to pay: {formatAdvertNaira(currentPrice)}
                </span>
              </button>
            )}
          </div>

          {formError && (
            <p
              role="alert"
              className="text-xs font-semibold text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 rounded-xl px-3.5 py-2.5"
            >
              {formError}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full min-h-[48px] rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] disabled:opacity-60 text-white text-sm font-bold inline-flex items-center justify-center gap-2 shadow-sm transition-colors cursor-pointer"
          >
            <Upload size={17} />
            <span>
              {submitting ? 'Submitting Advert...' : 'Submit Advert For Review'}
            </span>
          </button>
        </form>

        {/* User's Submitted Adverts */}
        {myAdverts.length > 0 && (
          <div className="pt-3 border-t border-[#EDE9FE] dark:border-[#2C2342] space-y-3">
            <h3 className="font-display text-sm font-bold text-[#111111] dark:text-white">
              My Advert Requests
            </h3>
            <div className="space-y-2.5">
              {myAdverts.map((adv) => {
                const isLive =
                  adv.status === 'approved' &&
                  typeof adv.expiresAt === 'number' &&
                  adv.expiresAt > Date.now();
                return (
                  <div
                    key={adv.id}
                    className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-3 flex gap-3"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        adv.bannerMediaType === 'image' && setPreviewImages([adv.bannerUrl])
                      }
                      className="w-16 h-16 rounded-xl overflow-hidden bg-zinc-200 dark:bg-zinc-800 shrink-0 cursor-pointer"
                    >
                      {adv.bannerMediaType === 'video' ? (
                        <video
                          src={adv.bannerUrl}
                          muted
                          playsInline
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <img
                          src={adv.bannerUrl}
                          alt={adv.brandName}
                          className="w-full h-full object-cover"
                        />
                      )}
                    </button>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-xs font-bold text-[#111111] dark:text-white truncate">
                          {adv.brandName}
                        </p>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 inline-flex items-center gap-1 ${
                            adv.status === 'approved'
                              ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : adv.status === 'rejected'
                                ? 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                                : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                          }`}
                        >
                          {adv.status === 'approved' ? (
                            <CheckCircle2 size={10} />
                          ) : adv.status === 'rejected' ? (
                            <XCircle size={10} />
                          ) : (
                            <Clock size={10} />
                          )}
                          <span>
                            {adv.status === 'approved'
                              ? isLive
                                ? 'Live'
                                : 'Expired'
                              : adv.status === 'rejected'
                                ? 'Rejected'
                                : 'Pending'}
                          </span>
                        </span>
                      </div>
                      <p className="text-[11px] text-[#4B4458] dark:text-[#B8AECB] line-clamp-2">
                        {adv.description}
                      </p>
                      <p className="text-[10px] text-[#6B5F7A] tabular-nums">
                        {adv.durationDays === 1 ? '1 Day' : `${adv.durationDays} Days`} ·{' '}
                        {formatAdvertNaira(adv.priceNgn)} · {formatRelativeTime(adv.createdAt)}
                        {isLive && adv.expiresAt ? ` · ${formatAdvertRemaining(adv.expiresAt)}` : ''}
                      </p>
                      {adv.status === 'rejected' && adv.rejectionReason && (
                        <p className="text-[11px] font-medium text-red-600 dark:text-red-400">
                          Reason: {adv.rejectionReason}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {previewImages && (
        <FullscreenMediaModal
          images={previewImages}
          initialIndex={0}
          onClose={() => setPreviewImages(null)}
        />
      )}
    </section>
  );
}
