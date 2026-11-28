import { useState, type FormEvent } from 'react';
import {
  createUserWithEmailAndPassword,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
  updateProfile,
  type User,
} from 'firebase/auth';
import { KeyRound, ShieldCheck, X } from 'lucide-react';
import { auth, googleProvider } from '../firebase';
import { ensureZetammationsAccount } from '../services/lambdafilesService';

interface ZetammationsAuthModalProps {
  open: boolean;
  user: User | null;
  onClose: () => void;
}

export function ZetammationsAuthModal({ open, user, onClose }: ZetammationsAuthModalProps) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (!open) return null;

  const handleGoogleSignIn = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      await ensureZetammationsAccount(cred.user, 'google');
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in failed.';
      setError(msg.replace(/^Firebase:\s*/i, ''));
    } finally {
      setBusy(false);
    }
  };

  const handleEmailSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (mode === 'signup') {
        const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
        if (displayName.trim()) {
          await updateProfile(cred.user, { displayName: displayName.trim().slice(0, 100) });
        }
        await sendEmailVerification(cred.user).catch(() => {});
        if (cred.user.emailVerified) {
          await ensureZetammationsAccount(cred.user, 'password');
          onClose();
        } else {
          setNotice(
            'Account created under Zetammations! Please verify your email from the link sent to your inbox, or continue with Google SSO for immediate cloud sync.'
          );
        }
      } else {
        const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
        if (cred.user.emailVerified) {
          await ensureZetammationsAccount(cred.user, 'password');
          onClose();
        } else {
          setNotice(
            'Email verification is pending. Please verify your email inbox and click Refresh Status, or continue with Google SSO.'
          );
        }
      }
    } catch (err) {
      const raw = err instanceof Error ? err.message : 'Authentication failed.';
      if (raw.includes('operation-not-allowed')) {
        setError(
          'Email/Password sign-in is not yet enabled in Firebase Console (Authentication → Sign-in method). Use Continue with Google below or enable Email/Password in Firebase Console.'
        );
      } else {
        setError(raw.replace(/^Firebase:\s*/i, ''));
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRefreshVerification = async () => {
    if (!user) return;
    setBusy(true);
    setError(null);
    try {
      await user.reload();
      if (auth.currentUser?.emailVerified) {
        await ensureZetammationsAccount(auth.currentUser, 'password');
        onClose();
      } else {
        setNotice('Still awaiting email verification. Check your inbox or click Resend Email.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to refresh account state.');
    } finally {
      setBusy(false);
    }
  };

  const handleResendVerification = async () => {
    if (!user) return;
    setBusy(true);
    try {
      await sendEmailVerification(user);
      setNotice('Verification link re-sent to your email address.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not resend verification email.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="zetammations-auth-title"
      className="fixed inset-0 z-50 bg-slate-950/80 flex items-center justify-center p-4"
    >
      <div className="w-full max-w-md bg-[#10151F] border border-slate-800 rounded-lg p-6 space-y-5 shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-slate-800 pb-4">
          <div>
            <p className="text-xs font-mono text-cyan-400">ZETAMMATIONS · ZETA GAMMATIONS</p>
            <h2 id="zetammations-auth-title" className="font-display text-xl font-bold text-slate-50 mt-0.5">
              Lambdafiles Cloud Authorization
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Zetammations authorization modal"
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {user && !user.emailVerified ? (
          <div className="space-y-4">
            <div className="p-3.5 rounded-md bg-amber-950/50 border border-amber-500/40 text-xs text-amber-200 leading-relaxed">
              Signed in as <span className="font-mono font-semibold">{user.email}</span>. Verify
              your email address to unlock persistent Lambdafiles cloud sync, or switch to Google
              Sign-In.
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={handleRefreshVerification}
                className="flex-1 py-2 px-3 text-xs font-semibold text-slate-950 bg-cyan-400 hover:bg-cyan-300 rounded-md transition-colors cursor-pointer"
              >
                Refresh Verification Status
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleResendVerification}
                className="py-2 px-3 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 rounded-md transition-colors cursor-pointer"
              >
                Resend Email
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Sign In / Sign Up Switcher */}
            <div className="grid grid-cols-2 gap-1.5 bg-[#090C12] p-1 rounded-md border border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                  setNotice(null);
                }}
                className={`py-1.5 text-xs font-semibold rounded transition-colors cursor-pointer ${
                  mode === 'login'
                    ? 'bg-cyan-400/15 text-cyan-300 border border-cyan-400/50'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Log In / Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('signup');
                  setError(null);
                  setNotice(null);
                }}
                className={`py-1.5 text-xs font-semibold rounded transition-colors cursor-pointer ${
                  mode === 'signup'
                    ? 'bg-cyan-400/15 text-cyan-300 border border-cyan-400/50'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Sign Up
              </button>
            </div>

            <form onSubmit={handleEmailSubmit} className="space-y-3">
              {mode === 'signup' && (
                <div>
                  <label htmlFor="zeta-name" className="block text-xs text-slate-300 mb-1">
                    Account Name
                  </label>
                  <input
                    id="zeta-name"
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Zeta Operator"
                    className="w-full px-3 py-2 bg-[#090C12] border border-slate-700 rounded-md text-sm text-slate-100 focus:outline-none focus:border-cyan-400"
                  />
                </div>
              )}

              <div>
                <label htmlFor="zeta-email" className="block text-xs text-slate-300 mb-1">
                  Email Address
                </label>
                <input
                  id="zeta-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="operator@zetammations.com"
                  className="w-full px-3 py-2 bg-[#090C12] border border-slate-700 rounded-md text-sm font-mono text-slate-100 focus:outline-none focus:border-cyan-400"
                />
              </div>

              <div>
                <label htmlFor="zeta-pass" className="block text-xs text-slate-300 mb-1">
                  Password
                </label>
                <input
                  id="zeta-pass"
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 6 characters"
                  className="w-full px-3 py-2 bg-[#090C12] border border-slate-700 rounded-md text-sm font-mono text-slate-100 focus:outline-none focus:border-cyan-400"
                />
              </div>

              <button
                type="submit"
                disabled={busy}
                className="w-full inline-flex items-center justify-center gap-2 py-2 px-4 text-xs font-semibold text-slate-950 bg-cyan-400 hover:bg-cyan-300 disabled:opacity-50 rounded-md transition-colors cursor-pointer"
              >
                <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{mode === 'login' ? 'Log In with Zetammations' : 'Create Zetammations Account'}</span>
              </button>
            </form>

            <div className="relative flex items-center py-1">
              <div className="flex-grow border-t border-slate-800" />
              <span className="shrink mx-3 text-[11px] font-mono text-slate-500">OR SSO</span>
              <div className="flex-grow border-t border-slate-800" />
            </div>
          </>
        )}

        <button
          type="button"
          disabled={busy}
          onClick={handleGoogleSignIn}
          className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-xs font-semibold text-slate-100 bg-[#090C12] hover:bg-slate-800 border border-slate-700 rounded-md transition-colors cursor-pointer"
        >
          <ShieldCheck className="w-4 h-4 text-cyan-400" aria-hidden="true" />
          <span>Continue with Google (Zetammations SSO)</span>
        </button>

        {error && (
          <p role="alert" className="text-xs text-rose-300 bg-rose-950/50 border border-rose-500/40 rounded-md px-3 py-2">
            {error}
          </p>
        )}

        {notice && (
          <p className="text-xs text-cyan-200 bg-cyan-950/40 border border-cyan-500/30 rounded-md px-3 py-2">
            {notice}
          </p>
        )}
      </div>
    </div>
  );
}
