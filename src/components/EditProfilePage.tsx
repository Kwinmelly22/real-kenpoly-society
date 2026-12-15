import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { ArrowLeft, Camera, Crown, Eye, EyeOff, Lock, Unlock } from 'lucide-react';
import {
  KENPOLY_DEPARTMENTS,
  KENPOLY_LEVELS,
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
import { Avatar } from './Avatar';

interface EditProfilePageProps {
  user: User;
  token: string;
  onBack: () => void;
  onSaved: (updatedUser: User) => void;
}

export function EditProfilePage({ user, token, onBack, onSaved }: EditProfilePageProps) {
  const [fullName, setFullName] = useState(user.fullName);
  const [nickname, setNickname] = useState(user.nickname);
  const [department, setDepartment] = useState(user.department);
  const [level, setLevel] = useState(user.level);
  const [departmentUnlocked, setDepartmentUnlocked] = useState(user.departmentUnlocked);
  const [deptMemberCount, setDeptMemberCount] = useState<number | null>(null);
  const [bio, setBio] = useState(user.bio);

  const [oldPin, setOldPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmNewPin, setConfirmNewPin] = useState('');
  const [showOldPin, setShowOldPin] = useState(false);
  const [showNewPin, setShowNewPin] = useState(false);
  const [showConfirmNewPin, setShowConfirmNewPin] = useState(false);

  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [uploadStage, setUploadStage] = useState<'compressing' | 'uploading' | 'saving' | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadedPhotoUrl, setUploadedPhotoUrl] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const compressedFileRef = useRef<File | null>(null);
  const selectionVersionRef = useRef(0);
  const mountedRef = useRef(true);

  const [confirmExitOpen, setConfirmExitOpen] = useState(false);
  const [exitingDept, setExitingDept] = useState(false);
  const [error, setError] = useState('');
  const [nicknameError, setNicknameError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    fetchWithTimeout(
      '/api/auth/me',
      { headers: { Authorization: `Bearer ${token}` } },
      DEFAULT_FETCH_TIMEOUT_MS,
    )
      .then((res) => (res.ok ? (res.json() as Promise<{ departmentMemberCount?: number; user?: User }>) : null))
      .then((data) => {
        if (!data) return;
        if (typeof data.departmentMemberCount === 'number') {
          setDeptMemberCount(data.departmentMemberCount);
        }
        if (data.user) {
          setDepartmentUnlocked(Boolean(data.user.departmentUnlocked));
        }
      })
      .catch(() => {});
  }, [token]);

  useEffect(() => {
    return () => {
      if (photoPreview) URL.revokeObjectURL(photoPreview);
    };
  }, [photoPreview]);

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
          if (prev) URL.revokeObjectURL(prev);
          return safeUrl;
        });
      } else {
        const nextUrl = URL.createObjectURL(file);
        setPhotoPreview((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return nextUrl;
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('denied')) {
        setError('Please allow Photo access in Settings to change your profile photo.');
      } else {
        setError(msg || 'Could not read selected photo. Please try another photo.');
      }
    }
  }

  async function handleConfirmExitDepartment() {
    setExitingDept(true);
    setError('');
    try {
      const res = await fetchWithTimeout(
        '/api/profile/exit-department',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.user) {
        setDepartmentUnlocked(true);
        setDeptMemberCount(
          typeof data.departmentMemberCount === 'number' ? data.departmentMemberCount : 0,
        );
        onSaved(data.user as User);
        setConfirmExitOpen(false);
      } else {
        setError(
          typeof data.error === 'string' ? data.error : 'Could not exit current department.',
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error. Please try again.');
    } finally {
      setExitingDept(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setNicknameError('');

    const trimmedName = fullName.trim();
    const trimmedNick = nickname.trim();

    if (trimmedName.length < 2) {
      setError('Full Name must be at least 2 characters.');
      return;
    }

    if (/\s/.test(nickname)) {
      setNicknameError('Nickname cannot contain spaces.');
      return;
    }

    if (!isValidNickname(trimmedNick)) {
      setNicknameError('Nickname must be 2–30 valid characters with no spaces.');
      return;
    }

    const wantsPinChange = Boolean(oldPin || newPin || confirmNewPin);
    if (wantsPinChange) {
      if (!isValidPin(oldPin) || !isValidPin(newPin) || !isValidPin(confirmNewPin)) {
        setError('All PIN fields must be at least 6 digits when changing your PIN.');
        return;
      }
      if (newPin !== confirmNewPin) {
        setError('New PINs do not match.');
        return;
      }
    }

    setSaving(true);
    try {
      const cleanBio = user.isOwner
        ? user.bio || 'Founder, owner and developer of Real Kenpoly Society.'
        : bio.trim();

      let nextPhotoUrl = uploadedPhotoUrl;
      if (photoFile && !nextPhotoUrl) {
        setUploadStage('compressing');
        setUploadProgress(null);

        const compressedPhoto =
          compressedFileRef.current ?? (await compressProfilePhotoToJpeg(photoFile));
        compressedFileRef.current = compressedPhoto;

        if (!mountedRef.current) return;

        setUploadStage('uploading');
        setUploadProgress(10);

        nextPhotoUrl = await uploadFileToSupabaseStorageWithProgress(
          'avatars',
          compressedPhoto,
          (pct) => {
            if (mountedRef.current) setUploadProgress(pct);
          },
        );
        if (!mountedRef.current) return;
        setUploadedPhotoUrl(nextPhotoUrl);
      }

      if (photoFile) {
        setUploadStage('saving');
        setUploadProgress(100);
      }

      const formData = new FormData();
      formData.append('fullName', trimmedName);
      formData.append('nickname', trimmedNick);
      formData.append('department', department);
      formData.append('level', level);
      formData.append('bio', cleanBio);
      if (wantsPinChange) {
        formData.append('oldPin', oldPin);
        formData.append('newPin', newPin);
        formData.append('confirmNewPin', confirmNewPin);
      }
      if (nextPhotoUrl) {
        formData.append('profilePhotoUrl', nextPhotoUrl);
      }

      const res = await fetchWithTimeout(
        '/api/profile',
        {
          method: 'PATCH',
          headers: { Authorization: `Bearer ${token}` },
          body: formData,
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.user) {
        const msg =
          typeof data?.error === 'string' && data.error.trim()
            ? data.error.trim()
            : `Could not update profile (HTTP ${res.status}). Please try again.`;
        if (res.status === 409 || msg.toLowerCase().includes('nickname')) {
          setNicknameError(msg);
        } else {
          setError(msg);
        }
        return;
      }

      onSaved(data.user as User);
      onBack();
    } catch (err) {
      const msg =
        err instanceof Error && err.message.trim()
          ? err.message.trim()
          : 'Network error while saving profile. Please check your connection and try again.';
      setError(msg);
    } finally {
      if (mountedRef.current) {
        setSaving(false);
        setUploadStage(null);
        setUploadProgress(null);
      }
    }
  }

  return (
    <section className="bg-white dark:bg-[#161221] border-b sm:border sm:rounded-2xl border-[#EDE9FE] dark:border-[#2C2342] overflow-hidden">
      <div className="flex items-center gap-3 px-4 py-3.5 border-b border-[#EDE9FE] dark:border-[#2C2342]">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to Settings"
          className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-[#111111] dark:text-white hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] cursor-pointer"
        >
          <ArrowLeft size={20} />
        </button>
        <h1 className="font-display text-lg font-bold text-[#111111] dark:text-white">
          Edit Profile
        </h1>
      </div>

      <form onSubmit={handleSubmit} className="p-5 space-y-5">
        {error && (
          <div
            role="alert"
            className="rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#F5F3FF] dark:bg-[#231B36] px-4 py-3 text-sm font-semibold text-[#5B21B6] dark:text-[#C4B5FD]"
          >
            {error}
          </div>
        )}

        {/* 1. Full Name */}
        <div>
          <label htmlFor="edit-fullname" className="block text-sm font-semibold text-[#111111] dark:text-white mb-1.5">
            Full Name
          </label>
          <input
            id="edit-fullname"
            type="text"
            required
            value={fullName}
            onChange={(e) => {
              setFullName(e.target.value);
              setError('');
            }}
            className="w-full min-h-[46px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] px-3.5 py-2.5 text-base text-[#111111] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
          />
        </div>

        {/* 2. Nickname */}
        <div>
          <label htmlFor="edit-nickname" className="block text-sm font-semibold text-[#111111] dark:text-white mb-1.5">
            Nickname
          </label>
          <input
            id="edit-nickname"
            type="text"
            required
            value={nickname}
            onChange={(e) => {
              setNickname(e.target.value);
              setNicknameError(/\s/.test(e.target.value) ? 'Nickname cannot contain spaces.' : '');
            }}
            className="w-full min-h-[46px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] px-3.5 py-2.5 text-base text-[#111111] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
          />
          {nicknameError && (
            <p role="alert" className="mt-1.5 text-xs font-semibold text-red-600">
              {nicknameError}
            </p>
          )}
        </div>

        {/* 3. Department (locked by default) */}
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label htmlFor="edit-department" className="text-sm font-semibold text-[#111111] dark:text-white flex items-center gap-1.5">
              {departmentUnlocked ? <Unlock size={14} className="text-[#6D28D9] dark:text-[#C4B5FD]" /> : <Lock size={14} className="text-[#6D28D9] dark:text-[#C4B5FD]" />}
              <span>Department</span>
            </label>
            {deptMemberCount !== null && (
              <span className="text-xs text-[#4B4458] dark:text-[#B8AECB] tabular-nums">
                Group members: {deptMemberCount}
              </span>
            )}
          </div>
          <select
            id="edit-department"
            disabled={!departmentUnlocked}
            value={department}
            onChange={(e) => setDepartment(e.target.value)}
            className="w-full min-h-[46px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] disabled:bg-[#F5F3FF] dark:disabled:bg-[#120E1C] disabled:opacity-75 px-3.5 py-2.5 text-base text-[#111111] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
          >
            {KENPOLY_DEPARTMENTS.map((dept) => (
              <option key={dept} value={dept}>
                {dept}
              </option>
            ))}
          </select>
        </div>

        {/* 4. Level (locked by default) */}
        <div>
          <label htmlFor="edit-level" className="text-sm font-semibold text-[#111111] dark:text-white flex items-center gap-1.5 mb-1.5">
            {departmentUnlocked ? <Unlock size={14} className="text-[#6D28D9] dark:text-[#C4B5FD]" /> : <Lock size={14} className="text-[#6D28D9] dark:text-[#C4B5FD]" />}
            <span>Level</span>
          </label>
          <select
            id="edit-level"
            disabled={!departmentUnlocked}
            value={level}
            onChange={(e) => setLevel(e.target.value)}
            className="w-full min-h-[46px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] disabled:bg-[#F5F3FF] dark:disabled:bg-[#120E1C] disabled:opacity-75 px-3.5 py-2.5 text-base text-[#111111] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
          >
            {KENPOLY_LEVELS.map((lvl) => (
              <option key={lvl} value={lvl}>
                {lvl}
              </option>
            ))}
          </select>

          {!departmentUnlocked && (
            <button
              type="button"
              onClick={() => setConfirmExitOpen(true)}
              className="mt-2.5 w-full min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1E1633] hover:bg-[#F5F3FF] dark:hover:bg-[#271D42] text-[#5B21B6] dark:text-[#C4B5FD] text-xs font-semibold px-4 cursor-pointer transition-colors"
            >
              Exit Current Department and Level
            </button>
          )}
        </div>

        {/* 5. Add Bio / Edit Bio */}
        <div>
          <label htmlFor="edit-bio" className="block text-sm font-semibold text-[#111111] dark:text-white mb-1.5">
            Add Bio / Edit Bio
          </label>
          {user.isOwner ? (
            <div className="rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1E1633] px-3.5 py-3 flex items-center gap-2 text-sm font-semibold text-[#111111] dark:text-white">
              <Crown size={17} className="text-[#6D28D9] dark:text-[#C4B5FD] shrink-0" />
              <span>{user.bio || 'Founder, owner and developer of Real Kenpoly Society.'}</span>
            </div>
          ) : (
            <textarea
              id="edit-bio"
              rows={3}
              maxLength={300}
              placeholder="Write a short bio about yourself..."
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              className="w-full rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] px-3.5 py-2.5 text-base text-[#111111] dark:text-white placeholder:text-[#8E7FA8] focus:outline-none focus:ring-2 focus:ring-[#6D28D9] resize-none"
            />
          )}
        </div>

        {/* 6. Change PIN */}
        <div className="pt-2 border-t border-[#F3EEFF] dark:border-[#2C2342] space-y-3">
          <p className="text-sm font-bold text-[#111111] dark:text-white">Change PIN (Optional)</p>

          <div>
            <label htmlFor="edit-old-pin" className="block text-xs font-semibold text-[#4B4458] dark:text-[#B8AECB] mb-1">
              Old PIN
            </label>
            <div className="relative">
              <input
                id="edit-old-pin"
                type={showOldPin ? 'text' : 'password'}
                inputMode="numeric"
                maxLength={12}
                placeholder="Enter current PIN"
                value={oldPin}
                onChange={(e) => setOldPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
                className="w-full min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] pl-3.5 pr-12 text-base text-[#111111] dark:text-white tracking-widest placeholder:tracking-normal focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
              />
              <button
                type="button"
                onClick={() => setShowOldPin((p) => !p)}
                aria-label={showOldPin ? 'Hide Old PIN' : 'Show Old PIN'}
                className="absolute right-0.5 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] flex items-center justify-center text-[#5B21B6] dark:text-[#C4B5FD]"
              >
                {showOldPin ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="edit-new-pin" className="block text-xs font-semibold text-[#4B4458] dark:text-[#B8AECB] mb-1">
              New PIN
            </label>
            <div className="relative">
              <input
                id="edit-new-pin"
                type={showNewPin ? 'text' : 'password'}
                inputMode="numeric"
                maxLength={12}
                placeholder="Enter new PIN (min 6 digits)"
                value={newPin}
                onChange={(e) => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
                className="w-full min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] pl-3.5 pr-12 text-base text-[#111111] dark:text-white tracking-widest placeholder:tracking-normal focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
              />
              <button
                type="button"
                onClick={() => setShowNewPin((p) => !p)}
                aria-label={showNewPin ? 'Hide New PIN' : 'Show New PIN'}
                className="absolute right-0.5 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] flex items-center justify-center text-[#5B21B6] dark:text-[#C4B5FD]"
              >
                {showNewPin ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="edit-confirm-pin" className="block text-xs font-semibold text-[#4B4458] dark:text-[#B8AECB] mb-1">
              Confirm New PIN
            </label>
            <div className="relative">
              <input
                id="edit-confirm-pin"
                type={showConfirmNewPin ? 'text' : 'password'}
                inputMode="numeric"
                maxLength={12}
                placeholder="Re-enter new PIN"
                value={confirmNewPin}
                onChange={(e) => setConfirmNewPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
                className="w-full min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] pl-3.5 pr-12 text-base text-[#111111] dark:text-white tracking-widest placeholder:tracking-normal focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
              />
              <button
                type="button"
                onClick={() => setShowConfirmNewPin((p) => !p)}
                aria-label={showConfirmNewPin ? 'Hide Confirm New PIN' : 'Show Confirm New PIN'}
                className="absolute right-0.5 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] flex items-center justify-center text-[#5B21B6] dark:text-[#C4B5FD]"
              >
                {showConfirmNewPin ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
          </div>
        </div>

        {/* 7. Profile Photo */}
        <div className="pt-2 border-t border-[#F3EEFF] dark:border-[#2C2342]">
          <span className="block text-sm font-semibold text-[#111111] dark:text-white mb-2">
            Profile Photo
          </span>
          <input
            ref={fileInputRef}
            id="edit-profile-photo"
            type="file"
            accept="image/*,.heic,.heif"
            onChange={handlePhotoChange}
            className="sr-only"
          />
          <div className="flex items-center gap-4">
            <Avatar src={photoPreview || user.profilePhoto} alt={user.fullName} size="xl" />
            <label
              htmlFor="edit-profile-photo"
              className="min-h-[44px] px-4 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1E1633] hover:bg-[#F5F3FF] text-sm font-semibold text-[#5B21B6] dark:text-[#C4B5FD] inline-flex items-center gap-2 cursor-pointer"
            >
              <Camera size={16} />
              <span>{photoFile ? 'Change Selected Photo' : 'Change Photo'}</span>
            </label>
          </div>
          {saving && uploadStage && (
            <div className="mt-3 space-y-1" aria-live="polite">
              <div className="flex items-center justify-between text-xs font-semibold text-[#5B21B6] dark:text-[#C4B5FD]">
                <span>
                  {uploadStage === 'compressing'
                    ? 'Optimizing & converting photo...'
                    : uploadStage === 'saving'
                      ? 'Saving profile photo...'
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

        <button
          type="submit"
          disabled={saving}
          className="w-full min-h-[50px] rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer"
        >
          {saving
            ? uploadStage === 'compressing'
              ? 'Optimizing Photo...'
              : uploadStage === 'saving'
                ? 'Saving Profile...'
                : uploadProgress !== null
                  ? `Uploading Photo... ${uploadProgress}%`
                  : 'Saving Changes...'
            : error && photoFile
              ? 'Retry Save Changes'
              : 'Save Changes'}
        </button>
      </form>

      {/* Exit Current Department & Level Warning Modal */}
      {confirmExitOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm bg-white dark:bg-[#161221] rounded-3xl border border-[#EDE9FE] dark:border-[#2C2342] p-6 space-y-4 shadow-xl">
            <h2 className="font-display text-lg font-bold text-[#111111] dark:text-white">
              Exit Current Department and Level
            </h2>
            <p className="text-sm text-[#4B4458] dark:text-[#B8AECB] leading-relaxed">
              If you exit, you will leave your current departmental group and your group member count will reduce. Are you sure?
            </p>
            <div className="flex items-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmExitOpen(false)}
                className="flex-1 min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-sm font-semibold text-[#111111] dark:text-white cursor-pointer"
              >
                No
              </button>
              <button
                type="button"
                onClick={handleConfirmExitDepartment}
                disabled={exitingDept}
                className="flex-1 min-h-[44px] rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-60 text-white text-sm font-semibold cursor-pointer"
              >
                {exitingDept ? 'Exiting...' : 'Yes'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
