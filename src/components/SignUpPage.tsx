import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Camera, Eye, EyeOff, X } from 'lucide-react';
import {
  KENPOLY_DEPARTMENTS,
  KENPOLY_LEVELS,
  isValidDepartment,
  isValidLevel,
  isValidNickname,
  isValidPin,
} from '../constants/kenpoly';
import { uploadFileToSupabaseStorageWithProgress } from '../lib/supabase';
import type { User } from '../types';
import {
  compressProfilePhotoToJpeg,
  createSafeImagePreviewUrl,
  isAcceptableImageFile,
  isHeicFile,
} from '../utils/imageCompress';
import { DEFAULT_FETCH_TIMEOUT_MS, fetchWithTimeout } from '../utils/network';
import { BrandMark } from './BrandMark';
import { SiteFooter, type LegalPageType } from './SiteFooter';

interface SignUpPageProps {
  onSuccess: (token: string, user: User) => void;
  onGoToSignIn: () => void;
  onOpenLegalPage?: (page: LegalPageType) => void;
}

export function SignUpPage({ onSuccess, onGoToSignIn, onOpenLegalPage }: SignUpPageProps) {
  const [fullName, setFullName] = useState('');
  const [nickname, setNickname] = useState('');
  const [department, setDepartment] = useState('');
  const [level, setLevel] = useState('');
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [showConfirmPin, setShowConfirmPin] = useState(false);

  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [uploadedPhotoUrl, setUploadedPhotoUrl] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const compressedFileRef = useRef<File | null>(null);
  const selectionVersionRef = useRef(0);
  const mountedRef = useRef(true);

  const [error, setError] = useState('');
  const [nicknameError, setNicknameError] = useState('');
  const [pinMatchError, setPinMatchError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [uploadStage, setUploadStage] = useState<'compressing' | 'uploading' | 'saving' | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const submittingRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (photoPreview && photoPreview.startsWith('blob:')) {
        URL.revokeObjectURL(photoPreview);
      }
    };
  }, [photoPreview]);

  function handleNicknameChange(val: string) {
    setNickname(val);
    setError('');
    if (/\s/.test(val)) {
      setNicknameError('Nickname cannot contain spaces.');
    } else {
      setNicknameError('');
    }
  }

  function handlePinChange(val: string) {
    const digitsOnly = val.replace(/\D/g, '').slice(0, 12);
    setPin(digitsOnly);
    setError('');
    if (confirmPin && digitsOnly !== confirmPin) {
      setPinMatchError('PINs do not match.');
    } else {
      setPinMatchError('');
    }
  }

  function handleConfirmPinChange(val: string) {
    const digitsOnly = val.replace(/\D/g, '').slice(0, 12);
    setConfirmPin(digitsOnly);
    setError('');
    if (digitsOnly && digitsOnly !== pin) {
      setPinMatchError('PINs do not match.');
    } else {
      setPinMatchError('');
    }
  }

  async function handlePhotoChange(e: ChangeEvent<HTMLInputElement>) {
    const pickVersion = ++selectionVersionRef.current;
    try {
      const file = e.target.files?.[0];
      if (!file) return;
      if (!isAcceptableImageFile(file)) {
        setError('Unsupported file format. Please select a JPG, PNG, WebP, or iPhone HEIC photo.');
        return;
      }
      if (file.size > 30 * 1024 * 1024) {
        setError('Profile photo must be under 30MB.');
        return;
      }
      setError('');
      compressedFileRef.current = null;
      setUploadedPhotoUrl(null);
      setUploadStage(null);
      setUploadProgress(null);
      setPhotoFile(file);

      if (isHeicFile(file)) {
        const safeUrl = await createSafeImagePreviewUrl(file);
        if (!mountedRef.current || selectionVersionRef.current !== pickVersion) {
          if (safeUrl) URL.revokeObjectURL(safeUrl);
          return;
        }
        setPhotoPreview((prev) => {
          if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
          return safeUrl;
        });
      } else {
        const nextUrl = URL.createObjectURL(file);
        setPhotoPreview((prev) => {
          if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
          return nextUrl;
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      setError(msg || 'Could not read selected photo. Please try another photo.');
    }
  }

  function clearPhoto() {
    selectionVersionRef.current += 1;
    compressedFileRef.current = null;
    setUploadedPhotoUrl(null);
    setPhotoFile(null);
    if (photoPreview && photoPreview.startsWith('blob:')) {
      URL.revokeObjectURL(photoPreview);
    }
    setPhotoPreview(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submittingRef.current) return;
    setError('');
    setNicknameError('');
    setPinMatchError('');

    const trimmedName = fullName.trim();
    const trimmedNick = nickname.trim();

    if (trimmedName.length < 2) {
      setError('Please enter your Full Name.');
      return;
    }

    if (!trimmedNick) {
      setNicknameError('Nickname is required.');
      return;
    }

    if (/\s/.test(trimmedNick)) {
      setNicknameError('Nickname cannot contain spaces.');
      return;
    }

    if (!isValidNickname(trimmedNick)) {
      setNicknameError('Use 2–30 letters, numbers, dots, hyphens, or underscores.');
      return;
    }

    if (!isValidDepartment(department)) {
      setError('Please select your Department.');
      return;
    }

    if (!isValidLevel(level)) {
      setError('Please select your Level.');
      return;
    }

    if (!isValidPin(pin)) {
      setError('PIN must be at least 6 digits.');
      return;
    }

    if (pin !== confirmPin) {
      setPinMatchError('PINs do not match.');
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);

    try {
      const checkRes = await fetchWithTimeout(
        `/api/auth/check-nickname?nickname=${encodeURIComponent(trimmedNick)}`,
        {},
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const checkData = (await checkRes.json().catch(() => ({}))) as {
        exists?: boolean;
        error?: string;
      };
      if (!checkRes.ok) {
        setError(checkData.error || 'Could not reach Supabase. Please try again.');
        return;
      }
      if (checkData.exists) {
        setNicknameError('Nickname don already exist');
        return;
      }

      let nextUploadedUrl = uploadedPhotoUrl;
      if (photoFile && !nextUploadedUrl) {
        setUploadStage('compressing');
        setUploadProgress(null);

        const compressedAvatar =
          compressedFileRef.current ?? (await compressProfilePhotoToJpeg(photoFile));
        compressedFileRef.current = compressedAvatar;

        if (!mountedRef.current) return;

        setUploadStage('uploading');
        setUploadProgress(10);

        nextUploadedUrl = await uploadFileToSupabaseStorageWithProgress(
          'avatars',
          compressedAvatar,
          (pct) => {
            if (mountedRef.current) setUploadProgress(pct);
          },
        );
        if (!mountedRef.current) return;
        setUploadedPhotoUrl(nextUploadedUrl);
      }

      setUploadStage('saving');
      setUploadProgress(nextUploadedUrl ? 100 : null);

      const formData = new FormData();
      formData.append('fullName', trimmedName);
      formData.append('nickname', trimmedNick);
      formData.append('department', department);
      formData.append('level', level);
      formData.append('pin', pin);
      formData.append('confirmPin', confirmPin);
      if (nextUploadedUrl) {
        formData.append('profilePhotoUrl', nextUploadedUrl);
      }

      const res = await fetchWithTimeout(
        '/api/auth/signup',
        {
          method: 'POST',
          body: formData,
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.token || !data.user) {
        const msg =
          typeof data?.error === 'string' && data.error.trim()
            ? data.error.trim()
            : `Could not complete sign up (HTTP ${res.status}). Please try again.`;
        if (res.status === 409 || msg.toLowerCase().includes('nickname')) {
          setNicknameError('Nickname don already exist');
        } else if (msg.toLowerCase().includes('match')) {
          setPinMatchError(msg);
        } else {
          setError(msg);
        }
        return;
      }

      onSuccess(data.token as string, data.user as User);
    } catch (err) {
      setError(
        err instanceof Error && err.message.trim()
          ? err.message.trim()
          : 'Network error while creating your account. Please try again.',
      );
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) {
        setSubmitting(false);
        setUploadStage(null);
        setUploadProgress(null);
      }
    }
  }

  return (
    <div className="min-h-screen bg-[#FAF8FF] dark:bg-[#0D0B14] flex flex-col justify-center py-8 px-4 sm:px-6 lg:px-8">
      <div className="w-full max-w-md mx-auto bg-white dark:bg-[#161221] rounded-3xl border border-[#EDE9FE] dark:border-[#2C2342] shadow-sm p-6 sm:p-8">
        <div className="text-center mb-7">
          <div className="flex justify-center mb-3">
            <BrandMark />
          </div>
          <p className="text-sm text-[#5B4B75] dark:text-[#B8AECB] mt-1">Join Kenpoly Community</p>
        </div>

        {error && (
          <div
            role="alert"
            className="mb-5 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#F5F3FF] dark:bg-[#231B36] px-4 py-3 text-sm font-medium text-[#5B21B6] dark:text-[#C4B5FD]"
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          {/* 1. Full Name */}
          <div>
            <label htmlFor="signup-fullname" className="block text-sm font-semibold text-[#2E1065] dark:text-white mb-1.5">
              Full Name
            </label>
            <input
              id="signup-fullname"
              type="text"
              required
              autoComplete="name"
              placeholder="Enter your full name"
              value={fullName}
              onChange={(e) => {
                setFullName(e.target.value);
                setError('');
              }}
              className="w-full min-h-[46px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] px-3.5 py-2.5 text-base text-[#1E1035] dark:text-white placeholder:text-[#8E7FA8] focus:outline-none focus:ring-2 focus:ring-[#6D28D9] focus:border-transparent"
            />
          </div>

          {/* 2. Nickname */}
          <div>
            <label htmlFor="signup-nickname" className="block text-sm font-semibold text-[#2E1065] dark:text-white mb-1.5">
              Nickname
            </label>
            <input
              id="signup-nickname"
              type="text"
              required
              autoComplete="username"
              placeholder="Unique nickname (no spaces)"
              value={nickname}
              onChange={(e) => handleNicknameChange(e.target.value)}
              className={`w-full min-h-[46px] rounded-xl border px-3.5 py-2.5 text-base text-[#1E1035] dark:text-white placeholder:text-[#8E7FA8] focus:outline-none focus:ring-2 focus:border-transparent ${
                nicknameError
                  ? 'border-[#6D28D9] bg-[#FAF8FF] dark:bg-[#231B36] focus:ring-[#6D28D9]'
                  : 'border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] focus:ring-[#6D28D9]'
              }`}
            />
            {nicknameError && (
              <p role="alert" className="mt-1.5 text-xs font-semibold text-[#5B21B6] dark:text-[#C4B5FD]">
                {nicknameError}
              </p>
            )}
          </div>

          {/* 3. Department */}
          <div>
            <label htmlFor="signup-department" className="block text-sm font-semibold text-[#2E1065] dark:text-white mb-1.5">
              Department
            </label>
            <select
              id="signup-department"
              required
              value={department}
              onChange={(e) => {
                setDepartment(e.target.value);
                setError('');
              }}
              className="w-full min-h-[46px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] px-3.5 py-2.5 text-base text-[#1E1035] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#6D28D9] focus:border-transparent"
            >
              <option value="">Select your department</option>
              {KENPOLY_DEPARTMENTS.map((dept) => (
                <option key={dept} value={dept}>
                  {dept}
                </option>
              ))}
            </select>
          </div>

          {/* 4. Level */}
          <div>
            <label htmlFor="signup-level" className="block text-sm font-semibold text-[#2E1065] dark:text-white mb-1.5">
              Level
            </label>
            <select
              id="signup-level"
              required
              value={level}
              onChange={(e) => {
                setLevel(e.target.value);
                setError('');
              }}
              className="w-full min-h-[46px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] px-3.5 py-2.5 text-base text-[#1E1035] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#6D28D9] focus:border-transparent"
            >
              <option value="">Select your level</option>
              {KENPOLY_LEVELS.map((lvl) => (
                <option key={lvl} value={lvl}>
                  {lvl}
                </option>
              ))}
            </select>
          </div>

          {/* 5. PIN */}
          <div>
            <label htmlFor="signup-pin" className="block text-sm font-semibold text-[#2E1065] dark:text-white mb-1.5">
              PIN (min 6 digits)
            </label>
            <div className="relative">
              <input
                id="signup-pin"
                type={showPin ? 'text' : 'password'}
                inputMode="numeric"
                maxLength={12}
                required
                autoComplete="new-password"
                placeholder="Min 6 digits"
                value={pin}
                onChange={(e) => handlePinChange(e.target.value)}
                className="w-full min-h-[46px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] pl-3.5 pr-12 py-2.5 text-base text-[#1E1035] dark:text-white tracking-widest placeholder:tracking-normal placeholder:text-[#8E7FA8] focus:outline-none focus:ring-2 focus:ring-[#6D28D9] focus:border-transparent"
              />
              <button
                type="button"
                onClick={() => setShowPin((prev) => !prev)}
                aria-label={showPin ? 'Hide PIN' : 'Show PIN'}
                className="absolute right-0.5 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] flex items-center justify-center text-[#5B21B6] dark:text-[#C4B5FD] hover:text-[#2E1065] dark:hover:text-white"
              >
                {showPin ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </div>

          {/* 6. Confirm PIN */}
          <div>
            <label htmlFor="signup-confirm-pin" className="block text-sm font-semibold text-[#2E1065] dark:text-white mb-1.5">
              Confirm PIN
            </label>
            <div className="relative">
              <input
                id="signup-confirm-pin"
                type={showConfirmPin ? 'text' : 'password'}
                inputMode="numeric"
                maxLength={12}
                required
                autoComplete="new-password"
                placeholder="Re-enter PIN"
                value={confirmPin}
                onChange={(e) => handleConfirmPinChange(e.target.value)}
                className={`w-full min-h-[46px] rounded-xl border pl-3.5 pr-12 py-2.5 text-base text-[#1E1035] dark:text-white tracking-widest placeholder:tracking-normal placeholder:text-[#8E7FA8] focus:outline-none focus:ring-2 focus:border-transparent ${
                  pinMatchError ? 'border-[#6D28D9] bg-[#FAF8FF] dark:bg-[#231B36]' : 'border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529]'
                } focus:ring-[#6D28D9]`}
              />
              <button
                type="button"
                onClick={() => setShowConfirmPin((prev) => !prev)}
                aria-label={showConfirmPin ? 'Hide Confirm PIN' : 'Show Confirm PIN'}
                className="absolute right-0.5 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] flex items-center justify-center text-[#5B21B6] dark:text-[#C4B5FD] hover:text-[#2E1065] dark:hover:text-white"
              >
                {showConfirmPin ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
            {pinMatchError && (
              <p role="alert" className="mt-1.5 text-xs font-semibold text-[#5B21B6] dark:text-[#C4B5FD]">
                {pinMatchError}
              </p>
            )}
          </div>

          {/* 7. Profile Photo (Optional) */}
          <div>
            <span className="block text-sm font-semibold text-[#2E1065] dark:text-white mb-1.5">
              Profile Photo <span className="font-normal text-[#6B5F7A] dark:text-[#B8AECB]">(Optional)</span>
            </span>
            <input
              ref={fileInputRef}
              id="signup-photo"
              type="file"
              accept="image/*,.heic,.heif"
              onChange={handlePhotoChange}
              className="sr-only"
            />
            {photoFile ? (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] p-3">
                  <div className="flex items-center gap-3 min-w-0">
                    {photoPreview ? (
                      <img
                        src={photoPreview}
                        alt="Profile preview"
                        onError={() => {
                          if (photoPreview.startsWith('blob:')) URL.revokeObjectURL(photoPreview);
                          setPhotoPreview(null);
                        }}
                        className="w-12 h-12 rounded-full object-cover border border-[#DDD6FE] shrink-0"
                      />
                    ) : (
                      <div className="w-12 h-12 rounded-full bg-[#EDE9FE] dark:bg-[#231B36] text-[#5B21B6] dark:text-[#C4B5FD] flex items-center justify-center shrink-0">
                        <Camera size={20} />
                      </div>
                    )}
                    <span className="text-xs font-medium text-[#2E1065] dark:text-white truncate">
                      {photoFile.name}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={clearPhoto}
                    aria-label="Remove profile photo"
                    className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg text-[#5B21B6] dark:text-[#C4B5FD] hover:bg-[#EDE9FE] dark:hover:bg-[#231B36] disabled:opacity-50"
                  >
                    <X size={18} />
                  </button>
                </div>

                {submitting && uploadStage && (
                  <div className="space-y-1" aria-live="polite">
                    <div className="flex items-center justify-between text-xs font-semibold text-[#5B21B6] dark:text-[#C4B5FD]">
                      <span>
                        {uploadStage === 'compressing'
                          ? 'Optimizing & converting photo...'
                          : uploadStage === 'saving'
                            ? 'Creating account...'
                            : (uploadProgress ?? 0) >= 90
                              ? 'Finalizing upload...'
                              : 'Uploading photo...'}
                      </span>
                      <span className="tabular-nums">
                        {uploadProgress !== null ? `${uploadProgress}%` : ''}
                      </span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-[#EDE9FE] dark:bg-[#2A2042] overflow-hidden">
                      {uploadProgress !== null ? (
                        <div
                          className="h-full bg-[#6D28D9] transition-all duration-150"
                          style={{ width: `${uploadProgress}%` }}
                        />
                      ) : (
                        <div className="h-full w-1/2 bg-[#6D28D9] animate-pulse rounded-full" />
                      )}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <label
                htmlFor="signup-photo"
                className="w-full min-h-[56px] flex items-center justify-center gap-2.5 rounded-xl border border-dashed border-[#C4B5FD] dark:border-[#3E2F63] bg-[#FAF8FF] dark:bg-[#1B1529] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] px-4 py-3 text-sm font-medium text-[#5B21B6] dark:text-[#C4B5FD] cursor-pointer transition-colors"
              >
                <Camera size={18} />
                <span>Tap to upload</span>
              </label>
            )}
          </div>

          {/* 8. Sign Up button - purple, large */}
          <button
            type="submit"
            disabled={submitting}
            className="w-full min-h-[52px] rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-60 text-white font-semibold text-base transition-all active:scale-[0.99] cursor-pointer mt-2"
          >
            {submitting
              ? uploadStage === 'compressing'
                ? 'Optimizing Photo...'
                : uploadStage === 'uploading' && uploadProgress !== null
                  ? uploadProgress >= 90
                    ? 'Finalizing Photo...'
                    : `Uploading Photo... ${uploadProgress}%`
                  : 'Creating Account...'
              : 'Sign Up'}
          </button>
        </form>

        {/* 9. Already have account? Sign In link */}
        <p className="mt-6 text-center text-sm text-[#5B4B75] dark:text-[#B8AECB]">
          Already have account?{' '}
          <button
            type="button"
            onClick={onGoToSignIn}
            className="font-semibold text-[#6D28D9] dark:text-[#C4B5FD] hover:text-[#4C1D95] underline underline-offset-2 cursor-pointer py-2 px-1"
          >
            Sign In
          </button>
        </p>

        {onOpenLegalPage && <SiteFooter compact onOpenLegalPage={onOpenLegalPage} />}
      </div>
    </div>
  );
}
