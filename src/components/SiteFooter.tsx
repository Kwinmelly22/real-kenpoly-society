import type { MouseEvent } from 'react';

export type LegalPageType = 'about' | 'contact' | 'privacy';

export function getLegalPageFromPath(pathname: string): LegalPageType | null {
  const clean = pathname.replace(/\/+$/, '').toLowerCase();
  if (clean === '/about') return 'about';
  if (clean === '/contact') return 'contact';
  if (clean === '/privacy-policy' || clean === '/privacy') return 'privacy';
  return null;
}

export function getPathForLegalPage(page: LegalPageType): string {
  if (page === 'about') return '/about';
  if (page === 'contact') return '/contact';
  return '/privacy-policy';
}

interface SiteFooterProps {
  onOpenLegalPage: (page: LegalPageType) => void;
  activePage?: LegalPageType | null;
  compact?: boolean;
}

export function SiteFooter({ onOpenLegalPage, activePage = null, compact = false }: SiteFooterProps) {
  function handleNav(e: MouseEvent<HTMLAnchorElement>, page: LegalPageType) {
    e.preventDefault();
    onOpenLegalPage(page);
  }

  return (
    <footer
      aria-label="Site footer"
      className={`w-full border-t border-[#EDE9FE] dark:border-[#2C2342] bg-white/95 dark:bg-[#14121B]/95 text-center ${
        compact ? 'mt-6 pt-4 pb-2' : 'mt-6 sm:rounded-2xl border px-4 py-4'
      }`}
    >
      <nav
        aria-label="Footer legal links"
        className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-xs font-semibold"
      >
        <a
          href="/about"
          onClick={(e) => handleNav(e, 'about')}
          className={`py-1 px-1.5 rounded-lg transition-colors ${
            activePage === 'about'
              ? 'text-[#4C1D95] dark:text-white underline underline-offset-4'
              : 'text-[#6D28D9] dark:text-[#C4B5FD] hover:text-[#4C1D95] dark:hover:text-white hover:underline underline-offset-2'
          }`}
        >
          About Us
        </a>
        <span className="text-[#DDD6FE] dark:text-[#34294D]" aria-hidden="true">
          ·
        </span>
        <a
          href="/contact"
          onClick={(e) => handleNav(e, 'contact')}
          className={`py-1 px-1.5 rounded-lg transition-colors ${
            activePage === 'contact'
              ? 'text-[#4C1D95] dark:text-white underline underline-offset-4'
              : 'text-[#6D28D9] dark:text-[#C4B5FD] hover:text-[#4C1D95] dark:hover:text-white hover:underline underline-offset-2'
          }`}
        >
          Contact Us
        </a>
        <span className="text-[#DDD6FE] dark:text-[#34294D]" aria-hidden="true">
          ·
        </span>
        <a
          href="/privacy-policy"
          onClick={(e) => handleNav(e, 'privacy')}
          className={`py-1 px-1.5 rounded-lg transition-colors ${
            activePage === 'privacy'
              ? 'text-[#4C1D95] dark:text-white underline underline-offset-4'
              : 'text-[#6D28D9] dark:text-[#C4B5FD] hover:text-[#4C1D95] dark:hover:text-white hover:underline underline-offset-2'
          }`}
        >
          Privacy Policy
        </a>
      </nav>
      <p className="mt-2 text-[11px] text-[#6B5F7A] dark:text-[#9E93B3]">
        © {new Date().getFullYear()} Real Kenpoly Society · Port Harcourt, Rivers State, Nigeria
      </p>
    </footer>
  );
}
