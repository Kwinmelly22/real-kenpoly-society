import { Clock, Plus } from 'lucide-react';
import type { User, UserStatusGroup } from '../types';
import { Avatar } from './Avatar';

interface StatusBarProps {
  currentUser: User;
  myGroup: UserStatusGroup | null;
  groups: UserStatusGroup[];
  loading?: boolean;
  onAddStatus: () => void;
  onOpenGroup: (userId: string) => void;
}

export function StatusBar({
  currentUser,
  myGroup,
  groups,
  loading = false,
  onAddStatus,
  onOpenGroup,
}: StatusBarProps) {
  const hasMyStatus = Boolean(myGroup && myGroup.items.length > 0);

  return (
    <section
      aria-label="Campus Status"
      className="bg-white dark:bg-[#0B0B0F] border-y sm:border sm:rounded-2xl border-zinc-200/85 dark:border-[#24242B] surface-card px-4 py-3 space-y-2.5"
    >
      {/* Compact Header Row with small Add Status button */}
      <div className="flex items-center justify-between gap-2">
        <span className="font-display text-xs font-bold tracking-tight text-zinc-700 dark:text-white">
          Status
        </span>
        <button
          type="button"
          onClick={onAddStatus}
          className="min-h-[32px] px-2.5 rounded-lg bg-[#F3EFFA] hover:bg-[#E7DDF7] dark:bg-[#1F1F23] dark:hover:bg-[#2A2A30] text-[#7C3AED] dark:text-[#A855F7] text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
        >
          <Plus size={13} strokeWidth={2.5} />
          <span>Add Status</span>
        </button>
      </div>

      {/* Horizontal Status Circles */}
      <div className="flex items-start gap-3.5 overflow-x-auto no-scrollbar py-0.5">
        {/* First Circle: My Status with + clock icon at bottom-right */}
        <div className="flex flex-col items-center gap-1.5 shrink-0 w-[70px]">
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                if (hasMyStatus) {
                  onOpenGroup(currentUser.id);
                } else {
                  onAddStatus();
                }
              }}
              aria-label={hasMyStatus ? 'View your status' : 'Add your status'}
              className={`w-[64px] h-[64px] rounded-full p-[2px] flex items-center justify-center transition-transform active:scale-95 cursor-pointer ${
                hasMyStatus
                  ? 'border-[3px] border-[#A855F7]'
                  : 'border-[3px] border-zinc-300 dark:border-[#2A2A30]'
              }`}
            >
              <div className="w-full h-full rounded-full overflow-hidden flex items-center justify-center">
                <Avatar
                  src={currentUser.profilePhoto}
                  alt={currentUser.fullName}
                  size="lg"
                  className="!w-full !h-full !ring-0"
                />
              </div>
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onAddStatus();
              }}
              aria-label="Add new status"
              title="Add Status"
              className="absolute -bottom-0.5 -right-0.5 w-6 h-6 rounded-full bg-[#7C3AED] hover:bg-[#6D28D9] text-white border-2 border-white dark:border-[#0B0B0F] flex items-center justify-center shadow-sm transition-transform active:scale-95 cursor-pointer"
            >
              {hasMyStatus ? (
                <Clock size={12} strokeWidth={2.5} />
              ) : (
                <Plus size={13} strokeWidth={2.8} />
              )}
            </button>
          </div>

          <span className="w-full text-center text-[11px] font-medium text-zinc-700 dark:text-zinc-200 truncate leading-tight">
            My Status
          </span>
        </div>

        {/* Next Circles: Other Users' Statuses (#A855F7 unviewed, #9CA3AF viewed, 3px ring + 2px gap) */}
        {groups.map((group) => {
          const isUnviewed = group.hasUnviewed;
          return (
            <button
              key={group.user.id}
              type="button"
              onClick={() => onOpenGroup(group.user.id)}
              aria-label={`View ${group.user.fullName}'s status${isUnviewed ? ' (unviewed)' : ''}`}
              className="flex flex-col items-center gap-1.5 shrink-0 w-[70px] cursor-pointer group focus:outline-none"
            >
              <div
                className={`w-[64px] h-[64px] rounded-full p-[2px] flex items-center justify-center transition-transform group-active:scale-95 ${
                  isUnviewed
                    ? 'border-[3px] border-[#A855F7]'
                    : 'border-[3px] border-[#9CA3AF]'
                }`}
              >
                <div className="w-full h-full rounded-full overflow-hidden flex items-center justify-center">
                  <Avatar
                    src={group.user.profilePhoto}
                    alt={group.user.fullName}
                    size="lg"
                    className="!w-full !h-full !ring-0"
                  />
                </div>
              </div>
              <span
                className={`w-full text-center text-[11px] truncate leading-tight ${
                  isUnviewed
                    ? 'font-semibold text-zinc-900 dark:text-white'
                    : 'font-normal text-zinc-500 dark:text-zinc-400'
                }`}
              >
                {group.user.nickname}
              </span>
            </button>
          );
        })}

        {loading && groups.length === 0 && (
          <div className="flex items-center gap-3.5 shrink-0" aria-label="Loading statuses">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="flex flex-col items-center gap-1.5 w-[68px] animate-pulse">
                <div className="w-[62px] h-[62px] rounded-full bg-zinc-200 dark:bg-[#241D35]" />
                <div className="h-2.5 w-11 rounded bg-zinc-200 dark:bg-[#241D35]" />
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
