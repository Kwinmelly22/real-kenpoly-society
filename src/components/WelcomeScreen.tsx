import { useEffect } from 'react';
import { motion } from 'motion/react';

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
          className="w-16 h-16 rounded-2xl bg-white text-[#5B21B6] flex items-center justify-center mx-auto mb-6 shadow-lg"
          aria-hidden="true"
        >
          <svg viewBox="0 0 24 24" className="w-9 h-9" fill="none" stroke="currentColor" strokeWidth="2.1">
            <path d="M12 3L3 7.5L12 12L21 7.5L12 3Z" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M6 10.5V16.5C6 18.2 8.7 20 12 20C15.3 20 18 18.2 18 16.5V10.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>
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
