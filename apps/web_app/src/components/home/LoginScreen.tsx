import * as React from 'react';
import { motion } from 'motion/react';
import { SplitField } from '../ui/split-field';
import { AppAccount, matchAccount } from '../../services/authService';

/**
 * Login gate for the app. Two accounts exist (HR Admin + Staff) — see
 * authService.ts. The signed-in role decides what the user can do
 * (Reports, Send Mail and deletes are admin-only).
 */

export const LoginScreen: React.FC<{ onLogin: (account: AppAccount) => void }> = ({ onLogin }) => {
  // SplitField calls onPassword with the credentials but onDone without them,
  // so remember which account matched while the success animation plays.
  const matchedRef = React.useRef<AppAccount | null>(null);

  return (
    <div className="relative h-screen w-full overflow-y-auto bg-gradient-to-br from-[#fff8f3] via-[#ffedd5] to-[#fed7aa]">
      {/* Soft orange backdrop shapes */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -top-24 -left-24 h-96 w-96 rounded-full bg-orange-300/40 blur-3xl" />
        <div className="absolute top-1/3 -right-32 h-[28rem] w-[28rem] rounded-full bg-orange-400/30 blur-3xl" />
        <div className="absolute -bottom-32 left-1/4 h-96 w-96 rounded-full bg-amber-200/50 blur-3xl" />
      </div>

      <div className="relative flex min-h-full items-center justify-center px-4 py-10">
        <motion.div
          className="w-full max-w-xl"
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
        >
          <SplitField
            logo={
              <div className="flex items-center gap-3">
                <div className="grid size-10 place-items-center rounded-xl bg-orange-500 text-lg font-bold text-white shadow-md">
                  D
                </div>
                <div>
                  <p className="text-sm font-semibold leading-4 text-[#431407]">Doc Editor</p>
                  <p className="text-xs text-[#9a3412]/70">Seamless Global — Team login</p>
                </div>
              </div>
            }
            copy={{
              title: 'Log in to Doc Editor',
              description: 'HR documents portal — Seamless Global.',
              wrongPassword: 'Wrong email or password. Try again.',
              verified: 'Welcome back',
              opening: 'Opening workspace',
            }}
            noCode
            onPassword={({ email, password }) => {
              const account = matchAccount(email, password);
              matchedRef.current = account;
              return account !== null;
            }}
            onDone={() => {
              if (matchedRef.current) onLogin(matchedRef.current);
            }}
            footer={
              <span>
                Access for <span className="font-medium text-[#431407]">hr@seamless-global.com</span> and team accounts.
              </span>
            }
          />
        </motion.div>
      </div>
    </div>
  );
};
