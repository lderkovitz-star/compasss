'use client';

/**
 * Shown when an optional CV upload fails or stops responding.
 *
 * The CV never decides whether someone can start, so the message offers both
 * ways forward instead of leaving the person with a file they cannot get past.
 */
export default function CvUploadProblem({
  message,
  onRetry,
  onSkip,
  skipLabel,
  disabled = false,
}: {
  message: string;
  onRetry: () => void;
  onSkip: () => void;
  skipLabel: string;
  disabled?: boolean;
}) {
  return (
    <div
      role="alert"
      className="mb-4 rounded-lg border border-amber-400/30 bg-amber-400/10 px-3.5 py-3 text-[13px] text-amber-200"
    >
      <p>
        {message} Your CV is optional: you can try again, or go on without it.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={onRetry}
          disabled={disabled}
          className="rounded-lg bg-white/10 px-3 py-1.5 font-semibold text-white hover:bg-white/15 disabled:opacity-50"
        >
          Try again
        </button>
        <button
          type="button"
          onClick={onSkip}
          disabled={disabled}
          className="rounded-lg px-3 py-1.5 font-semibold text-amber-100 hover:bg-white/5 disabled:opacity-50"
        >
          {skipLabel}
        </button>
      </div>
    </div>
  );
}
