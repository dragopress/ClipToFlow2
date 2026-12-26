import { Loader2 } from 'lucide-react';

interface FacebookSignInButtonProps {
  onClick: () => void;
  disabled?: boolean;
  label?: string;
}

export function FacebookSignInButton({
  onClick,
  disabled = false,
  label = 'Continue with Facebook',
}: FacebookSignInButtonProps) {
  return (
    <button
      type="button"
      id="btn-facebook-signin"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex items-center justify-center gap-2 h-9 px-3.5 rounded-md bg-[#1877F2] hover:bg-[#166FE5] active:bg-[#1464D0] text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
    >
      {disabled ? (
        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
      ) : (
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
          <path
            fill="currentColor"
            d="M24 12.073C24 5.405 18.627 0 12 0S0 5.405 0 12.073C0 18.1 4.388 23.094 10.125 24v-8.437H7.078v-3.49h3.047V9.41c0-3.025 1.792-4.697 4.533-4.697 1.312 0 2.686.235 2.686.235v2.97h-1.514c-1.491 0-1.956.93-1.956 1.886v2.269h3.328l-.532 3.49h-2.796V24C19.612 23.094 24 18.1 24 12.073Z"
          />
        </svg>
      )}
      <span>{label}</span>
    </button>
  );
}
