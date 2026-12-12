import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { UserSummary } from '../types';
import { fetchWithTimeout } from '../utils/network';
import { Avatar } from './Avatar';

interface FollowListModalProps {
  mode: 'followers' | 'following' | null;
  userId: string;
  token: string;
  onClose: () => void;
  onOpenProfile: (userId: string) => void;
}

export function FollowListModal({
  mode,
  userId,
  token,
  onClose,
  onOpenProfile,
}: FollowListModalProps) {
  const [users, setUsers] = useState<UserSummary[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!mode) return;
    let cancelled = false;
    setLoading(true);
    fetchWithTimeout(`/api/users/${encodeURIComponent(userId)}/${mode}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((res) => res.json())
      .then((data) => {
        if (!cancelled) {
          setUsers(Array.isArray(data.users) ? data.users : []);
        }
      })
      .catch(() => {
        if (!cancelled) setUsers([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [mode, userId, token]);

  if (!mode) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={mode === 'followers' ? 'Followers' : 'Following'}
    >
      <div className="w-full sm:max-w-md bg-white dark:bg-[#161221] rounded-t-3xl sm:rounded-3xl border border-[#EDE9FE] dark:border-[#2C2342] shadow-xl max-h-[80vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#EDE9FE] dark:border-[#2C2342]">
          <h2 className="font-display text-lg font-bold text-[#111111] dark:text-white capitalize">
            {mode}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close list"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full text-[#5B21B6] dark:text-[#C4B5FD] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] cursor-pointer"
          >
            <X size={20} />
          </button>
        </div>

        <div className="p-4 overflow-y-auto space-y-2">
          {loading ? (
            <p className="py-6 text-center text-sm text-[#4B4458] dark:text-[#B8AECB]">
              Loading...
            </p>
          ) : users.length === 0 ? (
            <p className="py-6 text-center text-sm text-[#4B4458] dark:text-[#B8AECB]">
              {mode === 'followers' ? 'No followers yet.' : 'Not following anyone yet.'}
            </p>
          ) : (
            users.map((u) => (
              <div
                key={u.id}
                className="flex items-center gap-3 p-2.5 rounded-2xl hover:bg-[#FAF8FF] dark:hover:bg-[#1F192E] transition-colors"
              >
                <Avatar
                  src={u.profilePhoto}
                  alt={u.fullName}
                  size="md"
                  onClick={() => {
                    onClose();
                    onOpenProfile(u.id);
                  }}
                />
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenProfile(u.id);
                  }}
                  className="flex-1 min-w-0 text-left cursor-pointer"
                >
                  <p className="text-sm font-bold text-[#111111] dark:text-white truncate">
                    {u.fullName}
                  </p>
                  <p className="text-xs font-medium text-[#6D28D9] dark:text-[#C4B5FD] truncate">
                    @{u.nickname}
                  </p>
                  <p className="text-xs text-[#4B4458] dark:text-[#B8AECB] truncate">
                    {u.department} - {u.level}
                  </p>
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
