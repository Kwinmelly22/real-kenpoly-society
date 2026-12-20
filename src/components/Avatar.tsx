import { useEffect, useState, type MouseEvent } from 'react';
import { User as UserIcon } from 'lucide-react';

interface AvatarProps {
  src: string | null | undefined;
  alt: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl';
  isOnline?: boolean;
  statusRing?: 'none' | 'unviewed' | 'viewed';
  onClick?: (e: MouseEvent<HTMLButtonElement>) => void;
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<AvatarProps['size']>, string> = {
  xs: 'w-7 h-7',
  sm: 'w-9 h-9',
  md: 'w-11 h-11',
  lg: 'w-14 h-14',
  xl: 'w-16 h-16',
  '2xl': 'w-28 h-28 sm:w-32 sm:h-32',
};

const ICON_SIZES: Record<NonNullable<AvatarProps['size']>, number> = {
  xs: 14,
  sm: 18,
  md: 20,
  lg: 26,
  xl: 28,
  '2xl': 52,
};

export function Avatar({
  src,
  alt,
  size = 'md',
  isOnline = false,
  statusRing = 'none',
  onClick,
  className = '',
}: AvatarProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  const ringClass =
    statusRing === 'unviewed'
      ? 'bg-gradient-to-tr from-[#6D28D9] via-[#A855F7] to-[#E9D5FF] p-[3px] rounded-full shadow-xs'
      : statusRing === 'viewed'
        ? 'bg-[#9CA3AF] p-[3px] rounded-full'
        : '';

  const circle =
    src && !failed ? (
      <img
        src={src}
        alt={alt}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={`${SIZE_CLASSES[size]} rounded-full object-cover ring-1 ring-black/10 dark:ring-white/15 bg-[#EFE9FE] dark:bg-[#1C1926] shrink-0 ${className}`}
      />
    ) : (
      <div
        aria-label={alt}
        className={`${SIZE_CLASSES[size]} rounded-full bg-[#F2EEF9] dark:bg-[#231B36] ring-1 ring-[#DDD6FE] dark:ring-[#3A2E58] text-[#7C3AED] dark:text-[#A855F7] flex items-center justify-center shrink-0 ${className}`}
      >
        <UserIcon size={ICON_SIZES[size]} strokeWidth={1.9} />
      </div>
    );

  const ringed =
    statusRing !== 'none' ? (
      <span className={`inline-flex items-center justify-center shrink-0 ${ringClass}`}>
        <span className="inline-flex items-center justify-center rounded-full bg-white dark:bg-[#0B0A0F] p-[2px]">
          {circle}
        </span>
      </span>
    ) : (
      circle
    );

  const inner = isOnline ? (
    <span className="relative inline-flex shrink-0">
      {ringed}
      <span
        aria-label="Online"
        className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-[#A855F7] border-2 border-white box-border"
      />
    </span>
  ) : (
    ringed
  );

  if (!onClick) {
    return inner;
  }

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={alt}
      className="rounded-full shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A855F7] transition-transform active:scale-95"
    >
      {inner}
    </button>
  );
}
