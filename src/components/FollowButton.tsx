import { UserCheck, UserMinus, UserPlus, Users } from 'lucide-react';

export type FollowButtonLabel = 'Follow' | 'Follow Back' | 'Following' | 'Mutual';

export function getFollowButtonLabel(
  isFollowing: boolean,
  isFollowedBy: boolean,
): FollowButtonLabel {
  if (isFollowing && isFollowedBy) return 'Mutual';
  if (!isFollowing && isFollowedBy) return 'Follow Back';
  if (isFollowing) return 'Following';
  return 'Follow';
}

interface FollowButtonProps {
  isFollowing: boolean;
  isFollowedBy: boolean;
  busy?: boolean;
  compact?: boolean;
  onCoverVideo?: boolean;
  onClick: () => void;
  className?: string;
}

export function FollowButton({
  isFollowing,
  isFollowedBy,
  busy = false,
  compact = false,
  onCoverVideo = false,
  onClick,
  className = '',
}: FollowButtonProps) {
  const label = getFollowButtonLabel(isFollowing, isFollowedBy);
  const isMutual = label === 'Mutual';
  const isActionPrimary = label === 'Follow' || label === 'Follow Back';

  const baseSize = compact
    ? 'min-h-[34px] px-3 rounded-lg text-xs font-bold gap-1 shrink-0'
    : 'min-h-[46px] px-3 rounded-xl text-sm font-semibold gap-1.5';

  let palette: string;
  if (isActionPrimary) {
    palette = 'bg-[#7C3AED] hover:bg-[#6D28D9] text-white shadow-xs';
  } else if (isMutual) {
    palette = onCoverVideo
      ? 'bg-[#7C3AED]/45 hover:bg-[#7C3AED]/60 border border-[#C4B5FD]/70 text-white backdrop-blur-xs'
      : 'bg-[#F5F3FF] hover:bg-[#EDE9FE] dark:bg-[#231B36] dark:hover:bg-[#2F2447] border border-[#A855F7] text-[#6D28D9] dark:text-[#DDD6FE]';
  } else {
    palette = onCoverVideo
      ? 'bg-white/20 hover:bg-white/30 border border-white/30 text-white backdrop-blur-xs'
      : 'bg-zinc-100 hover:bg-zinc-200/80 dark:bg-[#231B36] dark:hover:bg-[#2F2447] border border-zinc-200 dark:border-[#3E2F63] text-[#4C1D95] dark:text-[#C4B5FD]';
  }

  const iconSize = compact ? 13 : 16;

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      className={`inline-flex items-center justify-center transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap ${baseSize} ${palette} ${className}`}
    >
      {isMutual ? (
        <Users size={iconSize} />
      ) : isFollowing ? (
        <UserCheck size={iconSize} />
      ) : (
        <UserPlus size={iconSize} />
      )}
      <span>{label}</span>
    </button>
  );
}

interface MutualUnfollowMenuProps {
  open: boolean;
  nickname: string;
  busy?: boolean;
  onCancel: () => void;
  onConfirmUnfollow: () => void;
}

export function MutualUnfollowMenu({
  open,
  nickname,
  busy = false,
  onCancel,
  onConfirmUnfollow,
}: MutualUnfollowMenuProps) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-[60] bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Mutual follow options for @${nickname}`}
      onClick={onCancel}
    >
      <div
        className="w-full sm:max-w-sm bg-white dark:bg-[#14121B] rounded-t-3xl sm:rounded-3xl border-t sm:border border-zinc-200 dark:border-[#262332] p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] space-y-2.5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="w-10 h-1 rounded-full bg-zinc-300 dark:bg-zinc-700 mx-auto mb-2 sm:hidden" />
        <p className="font-display text-base font-bold text-zinc-900 dark:text-white px-1">
          Mutual with @{nickname}
        </p>
        <p className="text-xs text-zinc-500 dark:text-zinc-400 px-1 pb-1">
          You and @{nickname} follow each other.
        </p>
        <button
          type="button"
          disabled={busy}
          onClick={onConfirmUnfollow}
          className="w-full min-h-[48px] px-4 rounded-2xl bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-sm font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
        >
          <UserMinus size={17} />
          <span>{busy ? 'Unfollowing...' : `Unfollow @${nickname}`}</span>
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onCancel}
          className="w-full min-h-[44px] rounded-xl bg-zinc-100 hover:bg-zinc-200/80 dark:bg-[#1E1A2A] dark:hover:bg-[#292338] text-zinc-800 dark:text-white text-sm font-semibold transition-colors cursor-pointer"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
