interface BrandMarkProps {
  compact?: boolean;
}

export function BrandMark({ compact = false }: BrandMarkProps) {
  return (
    <div className="inline-flex items-center gap-2.5 select-none">
      <div
        className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#4C1D95] to-[#6D28D9] flex items-center justify-center shrink-0 shadow-sm ring-1 ring-black/5"
        aria-hidden="true"
      >
        <svg viewBox="0 0 24 24" width="20" height="20" className="w-5 h-5 text-white" fill="none" stroke="currentColor" strokeWidth="2.1">
          <path d="M12 3L3 7.5L12 12L21 7.5L12 3Z" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M6 10.5V16.5C6 18.2 8.7 20 12 20C15.3 20 18 18.2 18 16.5V10.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>
      <span
        className={`font-display font-bold tracking-tight text-[#1A102E] dark:text-white whitespace-nowrap ${
          compact ? 'text-[16px] sm:text-lg' : 'text-xl sm:text-2xl'
        }`}
      >
        Real Kenpoly Society
      </span>
    </div>
  );
}
