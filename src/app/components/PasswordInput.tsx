"use client";

import { useState, type ChangeEventHandler, type Ref } from "react";

/** Password field with a show/hide toggle, shared by every Letterboxd sign-in form. */
export default function PasswordInput({
  id,
  ref,
  disabled,
  onChange,
}: {
  id: string;
  ref?: Ref<HTMLInputElement>;
  disabled?: boolean;
  onChange?: ChangeEventHandler<HTMLInputElement>;
}) {
  const [visible, setVisible] = useState(false);

  return (
    <div className="relative">
      <input
        ref={ref}
        type={visible ? "text" : "password"}
        id={id}
        name="password"
        autoComplete="current-password"
        onChange={onChange}
        disabled={disabled}
        placeholder="Password"
        className="field-input pr-12"
      />
      <button
        type="button"
        onClick={() => setVisible((value) => !value)}
        aria-label={visible ? "Hide password" : "Show password"}
        aria-pressed={visible}
        className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-control text-dim transition-colors hover:text-foreground"
      >
        {visible ? (
          <svg className="h-[18px] w-[18px]" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M3 3l18 18M10.6 10.6a2 2 0 002.8 2.8M9.9 5.1A9.7 9.7 0 0112 5c5 0 8.5 4.2 9.5 7a10.8 10.8 0 01-2.6 3.9M6.1 6.1A10.9 10.9 0 002.5 12c1 2.8 4.5 7 9.5 7 1.5 0 2.9-.4 4.1-1"
              strokeWidth={1.75}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        ) : (
          <svg className="h-[18px] w-[18px]" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M2.5 12C3.5 9.2 7 5 12 5s8.5 4.2 9.5 7c-1 2.8-4.5 7-9.5 7s-8.5-4.2-9.5-7z" strokeWidth={1.75} strokeLinejoin="round" />
            <circle cx="12" cy="12" r="3" strokeWidth={1.75} />
          </svg>
        )}
      </button>
    </div>
  );
}
