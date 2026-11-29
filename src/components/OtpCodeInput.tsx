import { useEffect, useRef, type ClipboardEvent, type KeyboardEvent } from 'react';

interface OtpCodeInputProps {
  id: string;
  value: string;
  onChange: (nextValue: string) => void;
  disabled?: boolean;
  autoFocus?: boolean;
  ariaLabel?: string;
}

const OTP_LENGTH = 6;

export function OtpCodeInput({
  id,
  value,
  onChange,
  disabled = false,
  autoFocus = false,
  ariaLabel = '6-digit verification code',
}: OtpCodeInputProps) {
  const inputsRef = useRef<Array<HTMLInputElement | null>>([]);
  const digits = Array.from({ length: OTP_LENGTH }, (_, idx) => value[idx] || '');

  useEffect(() => {
    if (autoFocus && !disabled) {
      inputsRef.current[0]?.focus();
    }
  }, [autoFocus, disabled]);

  const updateDigit = (index: number, raw: string) => {
    const cleaned = raw.replace(/\D/g, '');
    if (!cleaned) {
      const next = [...digits];
      next[index] = '';
      onChange(next.join('').slice(0, OTP_LENGTH));
      return;
    }

    // Handle multi-digit entry (e.g. mobile OS autofill or paste into a single cell)
    if (cleaned.length > 1) {
      const next = [...digits];
      for (let offset = 0; offset < cleaned.length && index + offset < OTP_LENGTH; offset += 1) {
        next[index + offset] = cleaned[offset];
      }
      const joined = next.join('').slice(0, OTP_LENGTH);
      onChange(joined);
      const focusTarget = Math.min(index + cleaned.length, OTP_LENGTH - 1);
      inputsRef.current[focusTarget]?.focus();
      return;
    }

    const next = [...digits];
    next[index] = cleaned[0];
    onChange(next.join('').slice(0, OTP_LENGTH));
    if (index < OTP_LENGTH - 1) {
      inputsRef.current[index + 1]?.focus();
    }
  };

  const handleKeyDown = (index: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      if (digits[index]) {
        const next = [...digits];
        next[index] = '';
        onChange(next.join(''));
      } else if (index > 0) {
        const next = [...digits];
        next[index - 1] = '';
        onChange(next.join(''));
        inputsRef.current[index - 1]?.focus();
      }
      e.preventDefault();
      return;
    }

    if (e.key === 'ArrowLeft' && index > 0) {
      e.preventDefault();
      inputsRef.current[index - 1]?.focus();
      return;
    }

    if (e.key === 'ArrowRight' && index < OTP_LENGTH - 1) {
      e.preventDefault();
      inputsRef.current[index + 1]?.focus();
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, OTP_LENGTH);
    if (!pasted) return;
    e.preventDefault();
    onChange(pasted);
    const focusTarget = Math.min(pasted.length, OTP_LENGTH - 1);
    inputsRef.current[focusTarget]?.focus();
  };

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className="grid grid-cols-6 gap-2 sm:gap-2.5"
    >
      {digits.map((digit, index) => (
        <input
          key={index}
          ref={(el) => {
            inputsRef.current[index] = el;
          }}
          id={index === 0 ? id : `${id}-${index + 1}`}
          type="text"
          inputMode="numeric"
          autoComplete={index === 0 ? 'one-time-code' : 'off'}
          pattern="[0-9]*"
          maxLength={OTP_LENGTH}
          disabled={disabled}
          aria-label={`OTP digit ${index + 1} of ${OTP_LENGTH}`}
          value={digit}
          onChange={(e) => updateDigit(index, e.target.value)}
          onKeyDown={(e) => handleKeyDown(index, e)}
          onPaste={handlePaste}
          onFocus={(e) => e.currentTarget.select()}
          placeholder="·"
          className="w-full h-12 sm:h-13 rounded-xl bg-[#FAF8F5] border border-[#E3DBD0] text-center font-mono text-lg sm:text-xl font-semibold text-[#1E293B] placeholder:text-[#CBD5E1] focus:outline-none focus:bg-white focus:border-[#4A6B5D] focus:ring-2 focus:ring-[#4A6B5D]/15 disabled:opacity-60 transition tabular-nums"
        />
      ))}
    </div>
  );
}
