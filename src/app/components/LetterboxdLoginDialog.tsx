"use client";

import { useEffect, useRef, useState } from "react";
import { OtpInput } from "../configure/components/OtpInput";
import PasswordInput from "./PasswordInput";
import { retryWhileRateLimited } from "../../lib/login-retry";
import { humanCheckMessage, humanToken } from "../../lib/human-check";

const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:3001";
const LOGIN_RATE_LIMIT_RETRIES = 2;

/** What a sign-in endpoint answers: the error fields this dialog reads, and the rest for the caller. */
export interface LoginAnswer {
  code?: string;
  error?: string;
  [key: string]: unknown;
}

/**
 * The Letterboxd sign-in as a dialog over the page: username and password, then the 2FA code,
 * with the same layout as /configure. Posts to `path` (with `extraBody`) and hands the answer to
 * `onSignedIn`; the caller decides what the session means.
 */
export default function LetterboxdLoginDialog({
  open,
  onClose,
  onSignedIn,
  path = "/auth/login",
  extraBody,
  submitLabel = "Continue to checkout",
  failureMessage,
}: {
  open: boolean;
  onClose: () => void;
  onSignedIn: (answer: LoginAnswer, method: "password" | "totp") => void;
  path?: string;
  extraBody?: Record<string, unknown>;
  submitLabel?: string;
  /** The message for a refusal that is not about the credentials, by error code; null keeps the default. */
  failureMessage?: (code: string | undefined) => string | null;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  /** Where the human check shows when Cloudflare wants an answer: inside the dialog, the page behind it cannot be clicked. */
  const humanCheckRef = useRef<HTMLDivElement>(null);
  const credentialsRef = useRef({ username: "", password: "" });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [show2FA, setShow2FA] = useState(false);
  const [totpCode, setTotpCode] = useState("");
  const [otpKey, setOtpKey] = useState(0);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      titleRef.current?.focus();
    }
    if (!open && dialog.open) dialog.close();
  }, [open]);

  const reset = () => {
    setLoading(false);
    setError(null);
    setShow2FA(false);
    setTotpCode("");
    credentialsRef.current = { username: "", password: "" };
  };

  const login = async (totp?: string) => {
    const { username, password } = credentialsRef.current;
    setLoading(true);
    setError(null);
    try {
      const { response, data } = await retryWhileRateLimited(
        async () =>
          fetch(`${BACKEND_URL}${path}`, {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            // A token is good once: each try gets its own.
            body: JSON.stringify({
              username,
              password,
              ...extraBody,
              ...(totp ? { totp } : {}),
              turnstileToken: await humanToken(humanCheckRef.current),
            }),
          }),
        {
          maxRetries: LOGIN_RATE_LIMIT_RETRIES,
          onWait: (seconds) => setError(`Letterboxd is busy right now. Trying again in ${seconds} seconds…`),
        },
      );
      const body = data as LoginAnswer;
      if (!response.ok) {
        if (!totp && body.code === "2FA_REQUIRED") {
          setShow2FA(true);
          setTotpCode("");
          return;
        }
        throw new Error(
          failureMessage?.(body.code) ||
            humanCheckMessage(body.code) ||
            body.error ||
            (totp ? "Invalid code. Try the latest one from your app." : "Sign-in failed. Check your username and password."),
        );
      }
      reset();
      onSignedIn(body, totp ? "totp" : "password");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Try again in a moment.");
      if (totp) {
        setTotpCode("");
        setOtpKey((key) => key + 1);
      }
    } finally {
      setLoading(false);
    }
  };

  const submit = () => {
    const username = usernameRef.current?.value.trim() ?? "";
    const password = passwordRef.current?.value.trim() ?? "";
    if (!username || !password) {
      setError("Enter your Letterboxd username and password.");
      (username ? passwordRef : usernameRef).current?.focus();
      return;
    }
    credentialsRef.current = { username, password };
    void login();
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="checkout-login-title"
      onClose={() => {
        reset();
        onClose();
      }}
      onClick={(e) => {
        // A click on the backdrop lands on the <dialog> itself.
        if (e.target === e.currentTarget && !loading) dialogRef.current?.close();
      }}
      className="m-auto max-h-dvh w-full max-w-[640px] overflow-y-auto overscroll-contain bg-transparent px-4 py-6 text-foreground backdrop:bg-background/90 backdrop:backdrop-blur-sm sm:px-6"
    >
      {/* Same layout as the /configure sign-in: centred title, then the form card. A click beside it closes. */}
      <div className="animate-fade-in">
        {/* Initial focus on the title, not the field: no ring at open and no keyboard popping up on mobile. */}
        <h2
          id="checkout-login-title"
          ref={titleRef}
          tabIndex={-1}
          className="text-center text-[28px] font-medium leading-[1.08] tracking-[-0.035em] sm:text-[40px]"
        >
          {show2FA ? "One more step." : "Connect your Letterboxd."}
        </h2>
        {show2FA && (
          <p className="mt-3 text-center text-[16px] text-muted">Enter the code from your authenticator app.</p>
        )}

        <div className="surface mt-8 p-5 sm:p-8">
          {show2FA ? (
            <div className="grid gap-6">
              <OtpInput
                key={otpKey}
                value={totpCode}
                onChange={setTotpCode}
                onComplete={(code) => void login(code)}
                disabled={loading}
              />
              <button
                type="button"
                onClick={() => {
                  setShow2FA(false);
                  setTotpCode("");
                  setError(null);
                }}
                disabled={loading}
                className="link-quiet justify-self-center py-1 text-[14px]"
              >
                Back
              </button>
            </div>
          ) : (
            <form
              className="grid gap-6"
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                submit();
              }}
            >
              <div className="grid gap-2">
                <label htmlFor="checkout-username" className="text-[14px] text-muted">
                  Letterboxd username
                </label>
                <input
                  ref={usernameRef}
                  type="text"
                  id="checkout-username"
                  name="username"
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="your-username"
                  disabled={loading}
                  className="field-input"
                />
              </div>
              <div className="grid gap-2">
                <label htmlFor="checkout-password" className="text-[14px] text-muted">
                  Password
                </label>
                <PasswordInput id="checkout-password" ref={passwordRef} disabled={loading} />
                <p className="text-[14px] text-dim">Used once to sign in, never stored.</p>
              </div>
              <button type="submit" disabled={loading} className="btn btn-primary w-full">
                {loading ? "Connecting…" : submitLabel}
              </button>
            </form>
          )}
          <div ref={humanCheckRef} className="mt-6 flex justify-center empty:hidden" />

          <div aria-live="polite">
            {error && (
              <p className="mt-5 border-l-2 border-red-500/80 pl-3 text-[14px] leading-relaxed text-foreground">{error}</p>
            )}
          </div>
        </div>

      </div>
    </dialog>
  );
}
