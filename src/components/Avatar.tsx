import { useState, type MouseEvent } from 'react';
import { User as UserIcon } from 'lucide-react';

interface AvatarProps {
  src: string | null | undefined;
  alt: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl';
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

export function Avatar({ src, alt, size = 'md', onClick, className = '' }: AvatarProps) {
  const [failed, setFailed] = useState(false);

  const inner =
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
        className={`${SIZE_CLASSES[size]} rounded-full bg-[#F2EEF9] dark:bg-[#231B36] ring-1 ring-[#DDD6FE] dark:ring-[#3A2E58] text-[#5B21B6] dark:text-[#C4B5FD] flex items-center justify-center shrink-0 ${className}`}
      >
        <UserIcon size={ICON_SIZES[size]} strokeWidth={1.9} />
      </div>
    );

  if (!onClick) {
    return inner;
  }

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={alt}
      className="rounded-full shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6D28D9] transition-transform active:scale-95"
    >
      {inner}
    </button>
  );
}
