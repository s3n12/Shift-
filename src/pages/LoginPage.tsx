import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { ConfirmationResult } from 'firebase/auth';
import {
  ArrowLeft,
  ArrowRight,
  AtSign,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  Phone,
  ShieldCheck,
  User,
} from 'lucide-react';
import { OtpCodeInput } from '../components/OtpCodeInput.tsx';
import {
  clearPhoneRecaptcha,
  sendFirebasePhoneOtp,
  verifyFirebasePhoneOtp,
} from '../lib/firebase-phone-auth.ts';
import { COUNTRY_DIAL_CODES } from '../lib/phone-utils.ts';
import {
  sendSupabaseEmailOtp,
  updateSupabaseUserPassword,
  verifySupabaseEmailOtp,
} from '../lib/supabase.ts';
import {
  classifyLoginIdentifier,
  maskEmailTarget,
  MIN_RESET_PASSWORD_LENGTH,
  validateNewPassword,
  validateUsername,
} from '../lib/supabase-otp.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { LOGIN_HERO_IMAGE } from '../types.ts';
import { MediaImage } from '../components/MediaImage.tsx';

type AuthMode = 'login' | 'signup' | 'otp' | 'phone';
type OtpStep = 'email' | 'verify' | 'reset-password';

const OTP_RESEND_COOLDOWN_SECONDS = 30;
const PHONE_RECAPTCHA_ID = 'shift-phone-recaptcha';

export function LoginPage() {
  const {
    loginWithEmail,
    registerWithEmail,
    loginWithGoogle,
    completeFirebaseUserLogin,
    passwordResetPending,
    pendingResetEmail,
    beginPasswordResetVerification,
    confirmPasswordResetPending,
    abortPasswordResetVerification,
    completePasswordReset,
    cancelPasswordReset,
    authError,
    clearAuthError,
  } = useAuth();

  const [authMode, setAuthMode] = useState<AuthMode>(() =>
    passwordResetPending ? 'otp' : 'login'
  );
  const [otpStep, setOtpStep] = useState<OtpStep>(() =>
    passwordResetPending ? 'reset-password' : 'email'
  );
  const [email, setEmail] = useState(() => pendingResetEmail || '');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [signupNotice, setSignupNotice] = useState<string | null>(null);
  const [dialCode, setDialCode] = useState('+91');
  const [phoneInput, setPhoneInput] = useState('');
  const [phoneE164, setPhoneE164] = useState('');
  const phoneConfirmationRef = useRef<ConfirmationResult | null>(null);
  const otpRequestLockRef = useRef(false);
  const otpVerifyLockRef = useRef(false);
  const passwordSaveLockRef = useRef(false);
  const [otpInput, setOtpInput] = useState('');
  const [maskedTarget, setMaskedTarget] = useState(() =>
    pendingResetEmail ? maskEmailTarget(pendingResetEmail) : ''
  );
  const [otpEmail, setOtpEmail] = useState(() => pendingResetEmail || '');
  const [busy, setBusy] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [cancellingReset, setCancellingReset] = useState(false);
  const [resending, setResending] = useState(false);
  const [resentNotice, setResentNotice] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const errorMessage = localError || authError;

  // Restore "Set your new password" state automatically after refresh or direct route navigation
  useEffect(() => {
    if (passwordResetPending) {
      setAuthMode('otp');
      setOtpStep('reset-password');
      if (pendingResetEmail) {
        setEmail(pendingResetEmail);
        setOtpEmail(pendingResetEmail);
        setMaskedTarget(maskEmailTarget(pendingResetEmail));
      }
      setOtpInput('');
      setResendCooldown(0);
      setResentNotice(false);
    }
  }, [passwordResetPending, pendingResetEmail]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown]);

  useEffect(() => {
    return () => {
      clearPhoneRecaptcha();
    };
  }, []);

  const redirectToDashboard = () => {
    if (typeof window !== 'undefined' && window.location.pathname !== '/') {
      window.history.replaceState({}, document.title, '/');
    }
  };

  const clearResetFlowFields = () => {
    setOtpInput('');
    setNewPassword('');
    setConfirmPassword('');
    setShowNewPassword(false);
    setShowConfirmPassword(false);
    setOtpEmail('');
    setMaskedTarget('');
    setResentNotice(false);
    setResendCooldown(0);
    setLocalError(null);
    clearAuthError();
  };

  const handleEmailChange = (nextEmail: string) => {
    setEmail(nextEmail);
    const hadOtpProgress =
      Boolean(otpInput) ||
      Boolean(newPassword) ||
      Boolean(confirmPassword) ||
      Boolean(otpEmail) ||
      Boolean(maskedTarget) ||
      resendCooldown > 0 ||
      resentNotice ||
      Boolean(localError) ||
      otpStep !== 'email';

    if (hadOtpProgress) {
      setOtpStep('email');
      clearResetFlowFields();
    }
    if (passwordResetPending) {
      void cancelPasswordReset();
    }
  };

  const switchMode = async (next: AuthMode) => {
    if (savingPassword || cancellingReset) return;
    if (authMode === 'phone' && next !== 'phone') {
      clearPhoneRecaptcha();
      phoneConfirmationRef.current = null;
    }
    if (passwordResetPending && next !== 'otp') {
      setCancellingReset(true);
      try {
        await cancelPasswordReset();
      } finally {
        setCancellingReset(false);
      }
    }
    setAuthMode(next);
    setOtpStep('email');
    setSignupNotice(null);
    clearResetFlowFields();
  };

  const handleCancelPasswordReset = async () => {
    if (savingPassword || cancellingReset) return;
    setCancellingReset(true);
    setLocalError(null);
    clearAuthError();
    try {
      await cancelPasswordReset();
      setOtpStep('email');
      clearResetFlowFields();
    } finally {
      setCancellingReset(false);
    }
  };

  const handlePrimarySubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || resending || savingPassword || cancellingReset) return;
    setLocalError(null);
    setSignupNotice(null);
    clearAuthError();

    if (authMode === 'otp') {
      if (otpRequestLockRef.current) return;
      otpRequestLockRef.current = true;
    }

    setBusy(true);
    try {
      if (authMode === 'login') {
        classifyLoginIdentifier(email);
        if (!password || password.length < 6) {
          throw new Error('Please enter your password (at least 6 characters).');
        }

        await loginWithEmail(email.trim(), password);
        redirectToDashboard();
        return;
      }

      if (authMode === 'signup') {
        const cleanEmail = email.trim().toLowerCase();
        if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
          throw new Error('Please enter a valid email address.');
        }
        const normalizedUsername = validateUsername(username);
        if (!password || password.length < 6) {
          throw new Error('Password must be at least 6 characters.');
        }

        const result = await registerWithEmail(
          cleanEmail,
          password,
          displayName.trim() || undefined,
          normalizedUsername
        );
        if (result.needsEmailConfirmation) {
          setSignupNotice(
            `Account created for @${normalizedUsername}. Please check your email to confirm your address, then sign in with your email or username.`
          );
          setPassword('');
          return;
        }
        redirectToDashboard();
        return;
      }

      if (authMode === 'phone') {
        const sent = await sendFirebasePhoneOtp({
          phone: phoneInput,
          dialCode,
          recaptchaContainerId: PHONE_RECAPTCHA_ID,
        });
        phoneConfirmationRef.current = sent.confirmationResult;
        setPhoneE164(sent.e164);
        setMaskedTarget(sent.maskedPhone);
        setOtpInput('');
        setResentNotice(false);
        setResendCooldown(OTP_RESEND_COOLDOWN_SECONDS);
        setOtpStep('verify');
        return;
      }

      // STEP 1: Existing-account-only Supabase Email OTP (shouldCreateUser: false)
      const sent = await sendSupabaseEmailOtp(email, {
        shouldCreateUser: false,
      });
      setOtpEmail(sent.email);
      setMaskedTarget(sent.maskedEmail);
      setOtpInput('');
      setNewPassword('');
      setConfirmPassword('');
      setResentNotice(false);
      setResendCooldown(OTP_RESEND_COOLDOWN_SECONDS);
      setOtpStep('verify');
    } catch (err: unknown) {
      setLocalError(
        err instanceof Error ? err.message : 'Unable to continue. Please try again.'
      );
    } finally {
      otpRequestLockRef.current = false;
      setBusy(false);
    }
  };

  const handleVerifyOtp = async (e: FormEvent) => {
    e.preventDefault();
    if (otpVerifyLockRef.current || busy || resending) return;
    otpVerifyLockRef.current = true;
    setLocalError(null);
    clearAuthError();
    setBusy(true);
    try {
      if (authMode === 'phone') {
        const fbUser = await verifyFirebasePhoneOtp({
          confirmationResult: phoneConfirmationRef.current,
          code: otpInput.trim(),
        });
        await completeFirebaseUserLogin(fbUser);
        redirectToDashboard();
        return;
      }

      // STEP 2: Verify OTP and lock temporary session in password-reset-pending state
      const targetEmail = (otpEmail || email).trim().toLowerCase();
      beginPasswordResetVerification(targetEmail);
      try {
        const verified = await verifySupabaseEmailOtp({
          email: targetEmail,
          token: otpInput.trim(),
          type: 'email',
        });

        await confirmPasswordResetPending(verified);
        const verifiedEmail = verified.user.email || targetEmail;
        setOtpEmail(verifiedEmail);
        setMaskedTarget(maskEmailTarget(verifiedEmail));
        setOtpInput('');
        setNewPassword('');
        setConfirmPassword('');
        setResentNotice(false);
        setResendCooldown(0);
        setOtpStep('reset-password');
      } catch (verifyErr: unknown) {
        abortPasswordResetVerification();
        throw verifyErr;
      }
    } catch (err: unknown) {
      setLocalError(
        err instanceof Error ? err.message : 'Invalid verification code.'
      );
    } finally {
      otpVerifyLockRef.current = false;
      setBusy(false);
    }
  };

  const handleSaveNewPassword = async (e: FormEvent) => {
    e.preventDefault();
    if (passwordSaveLockRef.current || savingPassword || cancellingReset) return;
    setLocalError(null);
    clearAuthError();

    let validatedPassword: string;
    try {
      validatedPassword = validateNewPassword(newPassword, confirmPassword);
    } catch (validationErr: unknown) {
      setLocalError(
        validationErr instanceof Error
          ? validationErr.message
          : 'Please check your new password and try again.'
      );
      return;
    }

    passwordSaveLockRef.current = true;
    setSavingPassword(true);
    try {
      // STEP 3: Update password via Supabase Auth on the verified temporary session
      const updatedUser = await updateSupabaseUserPassword(validatedPassword);
      // Only unlock SHIFT workspace after Supabase confirms the password update
      await completePasswordReset(updatedUser);
      setNewPassword('');
      setConfirmPassword('');
      setShowNewPassword(false);
      setShowConfirmPassword(false);
      redirectToDashboard();
    } catch (err: unknown) {
      setLocalError(
        err instanceof Error
          ? err.message
          : 'Could not update your password right now. Please try again.'
      );
    } finally {
      passwordSaveLockRef.current = false;
      setSavingPassword(false);
    }
  };

  const handleResendOtp = async () => {
    if (resendCooldown > 0 || resending || busy || otpRequestLockRef.current) {
      return;
    }

    otpRequestLockRef.current = true;
    setLocalError(null);
    clearAuthError();
    setResentNotice(false);
    setResending(true);
    try {
      if (authMode === 'phone') {
        const sent = await sendFirebasePhoneOtp({
          phone: phoneE164 || phoneInput,
          dialCode,
          recaptchaContainerId: PHONE_RECAPTCHA_ID,
        });
        phoneConfirmationRef.current = sent.confirmationResult;
        setPhoneE164(sent.e164);
        setMaskedTarget(sent.maskedPhone);
        setOtpInput('');
        setResentNotice(true);
        setResendCooldown(OTP_RESEND_COOLDOWN_SECONDS);
        return;
      }

      const sent = await sendSupabaseEmailOtp(otpEmail || email, {
        shouldCreateUser: false,
      });
      setOtpEmail(sent.email);
      setMaskedTarget(sent.maskedEmail);
      setOtpInput('');
      setResentNotice(true);
      setResendCooldown(OTP_RESEND_COOLDOWN_SECONDS);
    } catch (err: unknown) {
      setLocalError(
        err instanceof Error ? err.message : 'Could not resend code.'
      );
    } finally {
      otpRequestLockRef.current = false;
      setResending(false);
    }
  };

  const handleGoogleSignIn = async () => {
    if (googleBusy || savingPassword || cancellingReset) return;
    setLocalError(null);
    setGoogleBusy(true);
    try {
      await loginWithGoogle();
      redirectToDashboard();
    } catch {
      // AuthContext already populates authError
    } finally {
      setGoogleBusy(false);
    }
  };

  const isOtpVerifyView =
    (authMode === 'otp' || authMode === 'phone') && otpStep === 'verify';
  const isResetPasswordView =
    authMode === 'otp' && otpStep === 'reset-password';

  return (
    <div className="min-h-screen bg-[#FAF8F5] grid grid-cols-1 lg:grid-cols-2 items-stretch">
      {/* Left Side: Sign In, Sign Up, Phone, Email OTP Password Reset + Login with Google */}
      <div className="flex flex-col justify-between px-6 py-8 sm:px-12 lg:px-16 xl:px-20">
        <div className="flex items-center justify-between">
          <span className="font-display text-2xl font-semibold tracking-tight text-[#1E293B]">
            Shift
          </span>
          <span className="text-xs text-[#64748B]">
            Work Mode · Weekend Mode
          </span>
        </div>

        <div className="w-full max-w-md mx-auto my-8">
          <div className="mb-7">
            <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-[#1E293B] leading-tight [text-wrap:balance]">
              Work with clarity. Unwind without guilt.
            </h1>
            <p className="mt-3 text-[15px] text-[#5C6672] leading-relaxed">
              Sign in with your phone number, email and password, Email OTP, or Google to manage weekday priorities and weekend rituals.
            </p>
          </div>

          {/* 4-option Auth Method Selector */}
          <div
            role="tablist"
            aria-label="Sign in method"
            className="grid grid-cols-4 gap-1 p-1 mb-6 rounded-full bg-[#EFEAE2] border border-[#E3DBD0]"
          >
            {(
              [
                { id: 'login', label: 'Sign In' },
                { id: 'signup', label: 'Sign Up' },
                { id: 'phone', label: 'Phone' },
                { id: 'otp', label: 'Email OTP' },
              ] as const
            ).map((tab) => {
              const active = authMode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  disabled={savingPassword || cancellingReset}
                  onClick={() => void switchMode(tab.id)}
                  className={`py-2 px-2 rounded-full text-xs font-medium whitespace-nowrap transition-all duration-200 disabled:opacity-60 cursor-pointer ${
                    active
                      ? 'bg-[#1E293B] text-white shadow-sm'
                      : 'text-[#5C6672] hover:text-[#1E293B]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {errorMessage && (
            <div
              role="alert"
              className="mb-5 px-4 py-3 rounded-2xl bg-[#FDF2EE] border border-[#EBC6B9] text-sm text-[#9A3D22]"
            >
              {errorMessage}
            </div>
          )}

          {signupNotice && (
            <div
              role="status"
              className="mb-5 flex items-start gap-2.5 px-4 py-3 rounded-2xl bg-[#EDF5F0] border border-[#C6DDD0] text-sm text-[#2F5243]"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#4A6B5D]" />
              <span>{signupNotice}</span>
            </div>
          )}

          {isResetPasswordView ? (
            <form onSubmit={handleSaveNewPassword} className="space-y-4">
              <div className="p-4 rounded-2xl bg-white border border-[#D8E2DC]">
                <div className="flex items-start gap-3">
                  <ShieldCheck
                    className="w-5 h-5 text-[#4A6B5D] shrink-0 mt-0.5"
                    strokeWidth={1.8}
                  />
                  <div className="flex-1 min-w-0">
                    <h2 className="font-display text-lg font-semibold text-[#1E293B] leading-snug">
                      Set your new password
                    </h2>
                    <p className="text-[#5C6672] mt-1 text-xs leading-relaxed">
                      Code verified for{' '}
                      <span className="font-medium text-[#1E293B]">
                        {maskedTarget ||
                          (pendingResetEmail
                            ? maskEmailTarget(pendingResetEmail)
                            : 'your account')}
                      </span>
                      . Choose a new password to finish entering your SHIFT workspace.
                    </p>
                  </div>
                </div>
              </div>

              <div>
                <label
                  htmlFor="shift-new-password"
                  className="block text-xs font-medium text-[#475569] mb-1.5"
                >
                  New password
                </label>
                <div className="relative">
                  <Lock
                    className="w-4 h-4 text-[#8C95A0] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none"
                    strokeWidth={1.8}
                  />
                  <input
                    id="shift-new-password"
                    type={showNewPassword ? 'text' : 'password'}
                    required
                    minLength={MIN_RESET_PASSWORD_LENGTH}
                    autoComplete="new-password"
                    autoFocus
                    disabled={savingPassword || cancellingReset}
                    value={newPassword}
                    onChange={(e) => {
                      setNewPassword(e.target.value);
                      if (localError) setLocalError(null);
                    }}
                    placeholder={`At least ${MIN_RESET_PASSWORD_LENGTH} characters`}
                    className="w-full pl-11 pr-11 py-3 rounded-2xl bg-white border border-[#E3DBD0] text-sm text-[#1E293B] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#1E293B] focus:ring-2 focus:ring-[#1E293B]/10 transition disabled:opacity-60"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword((prev) => !prev)}
                    aria-label={
                      showNewPassword ? 'Hide new password' : 'Show new password'
                    }
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 p-1 text-[#8C95A0] hover:text-[#1E293B] transition cursor-pointer"
                  >
                    {showNewPassword ? (
                      <EyeOff className="w-4 h-4" strokeWidth={1.8} />
                    ) : (
                      <Eye className="w-4 h-4" strokeWidth={1.8} />
                    )}
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="shift-confirm-password"
                  className="block text-xs font-medium text-[#475569] mb-1.5"
                >
                  Confirm new password
                </label>
                <div className="relative">
                  <Lock
                    className="w-4 h-4 text-[#8C95A0] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none"
                    strokeWidth={1.8}
                  />
                  <input
                    id="shift-confirm-password"
                    type={showConfirmPassword ? 'text' : 'password'}
                    required
                    minLength={MIN_RESET_PASSWORD_LENGTH}
                    autoComplete="new-password"
                    disabled={savingPassword || cancellingReset}
                    value={confirmPassword}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value);
                      if (localError) setLocalError(null);
                    }}
                    placeholder="Re-enter your new password"
                    className="w-full pl-11 pr-11 py-3 rounded-2xl bg-white border border-[#E3DBD0] text-sm text-[#1E293B] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#1E293B] focus:ring-2 focus:ring-[#1E293B]/10 transition disabled:opacity-60"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword((prev) => !prev)}
                    aria-label={
                      showConfirmPassword
                        ? 'Hide confirm password'
                        : 'Show confirm password'
                    }
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 p-1 text-[#8C95A0] hover:text-[#1E293B] transition cursor-pointer"
                  >
                    {showConfirmPassword ? (
                      <EyeOff className="w-4 h-4" strokeWidth={1.8} />
                    ) : (
                      <Eye className="w-4 h-4" strokeWidth={1.8} />
                    )}
                  </button>
                </div>
                <p className="mt-1.5 text-[11px] text-[#7B8490]">
                  Use at least {MIN_RESET_PASSWORD_LENGTH} characters. Both fields must match.
                </p>
              </div>

              <button
                type="submit"
                disabled={savingPassword || cancellingReset}
                className="w-full inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-full bg-[#4A6B5D] text-white text-sm font-medium hover:bg-[#3A564A] active:scale-[0.99] transition-all duration-200 disabled:opacity-50 cursor-pointer"
              >
                {savingPassword && (
                  <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
                )}
                <span>
                  {savingPassword ? 'Saving Password...' : 'Save Password'}
                </span>
                {!savingPassword && (
                  <ArrowRight className="w-4 h-4 shrink-0" strokeWidth={1.9} />
                )}
              </button>

              <div className="flex items-center justify-between pt-1 text-xs">
                <button
                  type="button"
                  disabled={savingPassword || cancellingReset}
                  onClick={() => void handleCancelPasswordReset()}
                  className="inline-flex items-center gap-1 text-[#64748B] hover:text-[#1E293B] disabled:opacity-50 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>
                    {cancellingReset ? 'Cancelling...' : 'Cancel reset'}
                  </span>
                </button>
                <span className="text-[11px] text-[#7B8490]">
                  Password required before entering workspace
                </span>
              </div>
            </form>
          ) : !isOtpVerifyView ? (
            <form onSubmit={handlePrimarySubmit} className="space-y-4">
              {authMode === 'signup' && (
                <>
                  <div>
                    <label
                      htmlFor="shift-name"
                      className="block text-xs font-medium text-[#475569] mb-1.5"
                    >
                      Your name
                    </label>
                    <div className="relative">
                      <User
                        className="w-4 h-4 text-[#8C95A0] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none"
                        strokeWidth={1.8}
                      />
                      <input
                        id="shift-name"
                        type="text"
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder="Alex Rivera"
                        className="w-full pl-11 pr-4 py-3 rounded-2xl bg-white border border-[#E3DBD0] text-sm text-[#1E293B] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#1E293B] focus:ring-2 focus:ring-[#1E293B]/10 transition"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="shift-username"
                      className="block text-xs font-medium text-[#475569] mb-1.5"
                    >
                      Username
                    </label>
                    <div className="relative">
                      <AtSign
                        className="w-4 h-4 text-[#8C95A0] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none"
                        strokeWidth={1.8}
                      />
                      <input
                        id="shift-username"
                        type="text"
                        required
                        autoComplete="username"
                        autoCapitalize="none"
                        spellCheck={false}
                        value={username}
                        onChange={(e) => {
                          setUsername(e.target.value.toLowerCase());
                          if (localError) setLocalError(null);
                        }}
                        placeholder="alex_rivera"
                        className="w-full pl-11 pr-4 py-3 rounded-2xl bg-white border border-[#E3DBD0] text-sm text-[#1E293B] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#1E293B] focus:ring-2 focus:ring-[#1E293B]/10 transition"
                      />
                    </div>
                    <p className="mt-1.5 text-[11px] text-[#7B8490]">
                      3–30 characters: lowercase letters, numbers, and underscores.
                    </p>
                  </div>
                </>
              )}

              {authMode === 'phone' ? (
                <div>
                  <label
                    htmlFor="shift-phone"
                    className="block text-xs font-medium text-[#475569] mb-1.5"
                  >
                    Mobile number
                  </label>
                  <div className="flex gap-2">
                    <select
                      aria-label="Country dial code"
                      value={dialCode}
                      onChange={(e) => setDialCode(e.target.value)}
                      className="w-[104px] shrink-0 px-3 py-3 rounded-2xl bg-white border border-[#E3DBD0] text-sm font-medium text-[#1E293B] focus:outline-none focus:border-[#1E293B] focus:ring-2 focus:ring-[#1E293B]/10 transition cursor-pointer"
                    >
                      {COUNTRY_DIAL_CODES.map((opt) => (
                        <option
                          key={`${opt.code}-${opt.dialCode}`}
                          value={opt.dialCode}
                        >
                          {opt.code} {opt.dialCode}
                        </option>
                      ))}
                    </select>
                    <div className="relative flex-1 min-w-0">
                      <Phone
                        className="w-4 h-4 text-[#8C95A0] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none"
                        strokeWidth={1.8}
                      />
                      <input
                        id="shift-phone"
                        type="tel"
                        required
                        autoComplete="tel-national"
                        value={phoneInput}
                        onChange={(e) => setPhoneInput(e.target.value)}
                        placeholder={
                          dialCode === '+1' ? '415 555 2671' : '98765 43210'
                        }
                        className="w-full pl-11 pr-4 py-3 rounded-2xl bg-white border border-[#E3DBD0] text-sm text-[#1E293B] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#1E293B] focus:ring-2 focus:ring-[#1E293B]/10 transition tabular-nums"
                      />
                    </div>
                  </div>
                  <p className="mt-1.5 text-[11px] text-[#7B8490]">
                    We&apos;ll text you a 6-digit verification code via Firebase Phone Auth.
                  </p>
                </div>
              ) : (
                <div>
                  <label
                    htmlFor="shift-email"
                    className="block text-xs font-medium text-[#475569] mb-1.5"
                  >
                    {authMode === 'login' ? 'Email or username' : 'Email address'}
                  </label>
                  <div className="relative">
                    {authMode === 'login' && !email.includes('@') && email.trim().length > 0 ? (
                      <AtSign
                        className="w-4 h-4 text-[#8C95A0] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none"
                        strokeWidth={1.8}
                      />
                    ) : (
                      <Mail
                        className="w-4 h-4 text-[#8C95A0] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none"
                        strokeWidth={1.8}
                      />
                    )}
                    <input
                      id="shift-email"
                      type={authMode === 'login' ? 'text' : 'email'}
                      required
                      autoComplete={authMode === 'login' ? 'username' : 'email'}
                      autoCapitalize="none"
                      spellCheck={false}
                      value={email}
                      onChange={(e) => handleEmailChange(e.target.value)}
                      placeholder={
                        authMode === 'login'
                          ? 'you@example.com or username'
                          : 'you@example.com'
                      }
                      className="w-full pl-11 pr-4 py-3 rounded-2xl bg-white border border-[#E3DBD0] text-sm text-[#1E293B] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#1E293B] focus:ring-2 focus:ring-[#1E293B]/10 transition"
                    />
                  </div>
                  {authMode === 'otp' && (
                    <p className="mt-1.5 text-[11px] text-[#7B8490]">
                      Existing accounts only. Enter your registered email to receive a 6-digit verification code and set a new password.
                    </p>
                  )}
                </div>
              )}

              {authMode !== 'otp' && authMode !== 'phone' && (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label
                      htmlFor="shift-password"
                      className="block text-xs font-medium text-[#475569]"
                    >
                      Password
                    </label>
                    {authMode === 'login' && (
                      <button
                        type="button"
                        onClick={() => void switchMode('otp')}
                        className="text-xs font-medium text-[#D97757] hover:text-[#BF6243] transition cursor-pointer"
                      >
                        Forgot password?
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <Lock
                      className="w-4 h-4 text-[#8C95A0] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none"
                      strokeWidth={1.8}
                    />
                    <input
                      id="shift-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      autoComplete={
                        authMode === 'signup'
                          ? 'new-password'
                          : 'current-password'
                      }
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={
                        authMode === 'signup'
                          ? 'At least 6 characters'
                          : 'Enter your password'
                      }
                      className="w-full pl-11 pr-11 py-3 rounded-2xl bg-white border border-[#E3DBD0] text-sm text-[#1E293B] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#1E293B] focus:ring-2 focus:ring-[#1E293B]/10 transition"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={
                        showPassword ? 'Hide password' : 'Show password'
                      }
                      className="absolute right-3.5 top-1/2 -translate-y-1/2 p-1 text-[#8C95A0] hover:text-[#1E293B] transition cursor-pointer"
                    >
                      {showPassword ? (
                        <EyeOff className="w-4 h-4" strokeWidth={1.8} />
                      ) : (
                        <Eye className="w-4 h-4" strokeWidth={1.8} />
                      )}
                    </button>
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={busy || resending}
                className="w-full inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-full bg-[#1E293B] text-white text-sm font-medium hover:bg-[#0F172A] active:scale-[0.99] transition-all duration-200 disabled:opacity-60 cursor-pointer"
              >
                {busy || resending ? (
                  <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
                ) : (
                  (authMode === 'otp' || authMode === 'phone') && (
                    <ShieldCheck className="w-4 h-4 shrink-0" strokeWidth={1.9} />
                  )
                )}
                <span>
                  {busy || resending
                    ? authMode === 'login'
                      ? 'Verifying credentials...'
                      : authMode === 'signup'
                        ? 'Creating account...'
                        : authMode === 'phone'
                          ? 'Sending SMS code...'
                          : 'Sending OTP...'
                    : authMode === 'login'
                      ? 'Sign in to SHIFT'
                      : authMode === 'signup'
                        ? 'Create Account'
                        : authMode === 'phone'
                          ? 'Send SMS Code'
                          : 'Send OTP'}
                </span>
                {!(busy || resending) && (
                  <ArrowRight className="w-4 h-4 shrink-0" strokeWidth={1.9} />
                )}
              </button>
            </form>
          ) : (
            <form onSubmit={handleVerifyOtp} className="space-y-4">
              <div className="p-4 rounded-2xl bg-white border border-[#E3DBD0]">
                <div className="flex items-start gap-3">
                  <KeyRound
                    className="w-5 h-5 text-[#4A6B5D] shrink-0 mt-0.5"
                    strokeWidth={1.8}
                  />
                  <div className="text-sm flex-1 min-w-0">
                    <p className="font-medium text-[#1E293B]">
                      Enter Verification Code
                    </p>
                    <p className="text-[#5C6672] mt-0.5 text-xs leading-relaxed">
                      {authMode === 'phone'
                        ? 'We texted a 6-digit SMS code to '
                        : 'We emailed a 6-digit verification code to '}
                      <span className="font-medium text-[#1E293B]">
                        {maskedTarget}
                      </span>
                      {authMode === 'phone'
                        ? '. Enter it below to finish signing in.'
                        : '. Verify the code to set your new password.'}
                    </p>
                    {resentNotice && (
                      <p
                        role="status"
                        className="text-[#4A6B5D] mt-1.5 text-xs font-medium"
                      >
                        {authMode === 'phone'
                          ? 'A new SMS verification code was sent to your phone.'
                          : 'A new verification code was sent to your inbox.'}
                      </p>
                    )}
                  </div>
                </div>
              </div>

              <div>
                <label
                  htmlFor="shift-otp"
                  className="block text-xs font-medium text-[#475569] mb-2"
                >
                  6-Digit Verification Code
                </label>
                <OtpCodeInput
                  id="shift-otp"
                  value={otpInput}
                  onChange={setOtpInput}
                  disabled={busy}
                  autoFocus
                  ariaLabel="6-digit verification code"
                />
              </div>

              <button
                type="submit"
                disabled={busy || resending || otpInput.length !== 6}
                className="w-full inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-full bg-[#4A6B5D] text-white text-sm font-medium hover:bg-[#3A564A] active:scale-[0.99] transition-all duration-200 disabled:opacity-50 cursor-pointer"
              >
                {busy && <Loader2 className="w-4 h-4 shrink-0 animate-spin" />}
                <span>
                  {busy
                    ? 'Verifying...'
                    : authMode === 'phone'
                      ? 'Verify & Sign In'
                      : 'Verify Code'}
                </span>
                {!busy && (
                  <ArrowRight className="w-4 h-4 shrink-0" strokeWidth={1.9} />
                )}
              </button>

              <div className="flex items-center justify-between pt-1 text-xs">
                <button
                  type="button"
                  disabled={busy || resending}
                  onClick={() => {
                    if (authMode === 'phone') {
                      clearPhoneRecaptcha();
                      phoneConfirmationRef.current = null;
                    }
                    setOtpStep('email');
                    clearResetFlowFields();
                  }}
                  className="inline-flex items-center gap-1 text-[#64748B] hover:text-[#1E293B] disabled:opacity-50 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Change email</span>
                </button>
                <button
                  type="button"
                  onClick={handleResendOtp}
                  disabled={busy || resending || resendCooldown > 0}
                  className="font-medium text-[#D97757] hover:text-[#BF6243] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer tabular-nums"
                >
                  {resending
                    ? 'Sending...'
                    : resendCooldown > 0
                      ? `Resend code (${resendCooldown}s)`
                      : 'Resend code'}
                </button>
              </div>
            </form>
          )}

          {/* Persistent invisible Firebase reCAPTCHA container for Phone Auth */}
          <div id={PHONE_RECAPTCHA_ID} aria-hidden="true" />

          <div className="relative my-6 flex items-center">
            <div className="flex-grow border-t border-[#E3DBD0]" />
            <span className="mx-4 text-xs text-[#7B8490]">or continue with</span>
            <div className="flex-grow border-t border-[#E3DBD0]" />
          </div>

          {/* Pill-shaped Login with Google Button */}
          <button
            type="button"
            onClick={handleGoogleSignIn}
            disabled={googleBusy || savingPassword || cancellingReset}
            className="w-full inline-flex items-center justify-center gap-3 px-6 py-3.5 rounded-full bg-white border border-[#DED7CC] text-sm font-medium text-[#1E293B] hover:bg-[#F5F1EB] hover:border-[#CFC7BA] active:scale-[0.99] transition-all duration-200 disabled:opacity-60 cursor-pointer shadow-[0_1px_2px_rgba(30,41,59,0.04)]"
          >
            <svg
              aria-hidden="true"
              className="w-4 h-4 shrink-0"
              viewBox="0 0 24 24"
            >
              <path
                fill="#4285F4"
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
              />
              <path
                fill="#34A853"
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
              />
              <path
                fill="#FBBC05"
                d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
              />
              <path
                fill="#EA4335"
                d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
              />
            </svg>
            <span>{googleBusy ? 'Connecting Google...' : 'Login with Google'}</span>
          </button>
        </div>

        <p className="text-xs text-[#848D98]">
          Your tasks, habits, and getaways sync automatically to your private account.
        </p>
      </div>

      {/* Right Side: Full-height Editorial Lifestyle & Travel Photo */}
      <div className="hidden lg:block p-5">
        <div className="relative h-full min-h-[640px] w-full rounded-[28px] overflow-hidden">
          <MediaImage
            src={LOGIN_HERO_IMAGE}
            alt="Sunlit Mediterranean balcony with coffee cup, linen notebook, olive branch, and coastal view"
            fallbackLabel="Coastal Morning Retreat"
            className="w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#1E293B]/75 via-[#1E293B]/15 to-transparent" />
          <div className="absolute bottom-0 inset-x-0 p-10 text-white">
            <p className="text-xs tracking-wide text-white/80 mb-2">
              One switch · Two distinct rhythms
            </p>
            <h2 className="font-display text-2xl xl:text-3xl font-medium leading-snug max-w-md [text-wrap:balance]">
              Finish your three most important tasks, then leave work completely behind.
            </h2>
          </div>
        </div>
      </div>
    </div>
  );
}
