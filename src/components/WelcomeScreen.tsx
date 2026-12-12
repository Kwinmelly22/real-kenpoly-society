import { useEffect } from 'react';
import { motion } from 'motion/react';
import { KENPOLY_CREST_URL } from './BrandMark';

interface WelcomeScreenProps {
  fullName: string;
  onComplete: () => void;
}

export function WelcomeScreen({ fullName, onComplete }: WelcomeScreenProps) {
  useEffect(() => {
    const timer = window.setTimeout(() => {
      onComplete();
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [onComplete]);

  return (
    <div className="fixed inset-0 z-50 bg-[#5B21B6] text-white flex flex-col items-center justify-center px-6 text-center">
      <motion.div
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
        className="max-w-lg mx-auto"
      >
        <div
          className="w-16 h-16 rounded-2xl bg-white flex items-center justify-center mx-auto mb-3 overflow-hidden shadow-lg"
          aria-hidden="true"
        >
          <img
            src={KENPOLY_CREST_URL}
            alt="Ken Saro-Wiwa Polytechnic crest"
            className="w-full h-full object-cover object-top scale-[1.52] origin-[50%_10%]"
          />
        </div>
        <p className="text-[11px] font-extrabold tracking-[0.08em] uppercase text-[#EDE9FE] mb-4">
          KEN SARO-WIWA POLYTECHNIC
        </p>
        <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-balance">
          Welcome to Kenpoly
        </h1>
        <p className="mt-3 text-lg sm:text-xl font-medium text-[#EDE9FE]">
          Welcome, {fullName}
        </p>
      </motion.div>
    </div>
  );
}
