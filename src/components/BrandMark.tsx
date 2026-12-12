export const KENPOLY_CREST_URL = '/assets/aistudio/1f331dc0-95a4-d5fd-c7b2-3733453ad700_1e011db3.jpeg';

interface BrandMarkProps {
  compact?: boolean;
  inverted?: boolean;
}

export function BrandMark({ compact = false, inverted = false }: BrandMarkProps) {
  if (compact) {
    return (
      <div className="inline-flex items-center gap-2 select-none">
        <div
          className="w-9 h-9 rounded-lg bg-white border border-[#DDD6FE] dark:border-[#4C1D95]/60 flex items-center justify-center shrink-0 overflow-hidden shadow-xs"
          aria-hidden="true"
        >
          <img
            src={KENPOLY_CREST_URL}
            alt="Ken Saro-Wiwa Polytechnic crest"
            className="w-full h-full object-cover object-top scale-[1.52] origin-[50%_10%]"
          />
        </div>
        <div className="flex flex-col items-start leading-none min-w-0">
          <span
            className={`font-display font-bold tracking-tight whitespace-nowrap text-[14px] sm:text-[16px] ${
              inverted ? 'text-white' : 'text-[#2E1065] dark:text-white'
            }`}
          >
            Real Kenpoly Society
          </span>
          <span
            className={`mt-0.5 text-[8px] sm:text-[9px] font-extrabold tracking-[0.06em] uppercase whitespace-nowrap ${
              inverted ? 'text-[#EDE9FE]' : 'text-[#6D28D9] dark:text-[#C4B5FD]'
            }`}
          >
            KEN SARO-WIWA POLYTECHNIC
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="inline-flex flex-col items-center text-center select-none">
      <div className="w-14 h-14 rounded-2xl bg-white border border-[#DDD6FE] dark:border-[#4C1D95]/60 flex items-center justify-center overflow-hidden shadow-xs">
        <img
          src={KENPOLY_CREST_URL}
          alt="Ken Saro-Wiwa Polytechnic crest"
          className="w-full h-full object-cover object-top scale-[1.52] origin-[50%_10%]"
        />
      </div>
      <span
        className={`mt-2 text-[10px] sm:text-[11px] font-extrabold tracking-[0.08em] uppercase ${
          inverted ? 'text-[#EDE9FE]' : 'text-[#5B21B6] dark:text-[#C4B5FD]'
        }`}
      >
        KEN SARO-WIWA POLYTECHNIC
      </span>
      <span
        className={`mt-1 font-display font-bold tracking-tight text-xl sm:text-2xl whitespace-nowrap ${
          inverted ? 'text-white' : 'text-[#2E1065] dark:text-white'
        }`}
      >
        Real Kenpoly Society
      </span>
    </div>
  );
}
