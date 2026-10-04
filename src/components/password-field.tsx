"use client";
import { useState, type InputHTMLAttributes, type ReactNode } from "react";
import { Eye, EyeOff } from "lucide-react";
import "./auth-ui.css";

type FieldChrome = {
  id: string;
  label: string;
  /** Helper text. Linked to the input with aria-describedby. */
  hint?: ReactNode;
  /** Put the hint between the label and the input (used for password rules). */
  hintAbove?: boolean;
  /** Inline error for this field; marks the input invalid. */
  error?: string;
};

type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "id">;

function describedBy(id: string, hint: ReactNode, error?: string) {
  return (
    [hint ? `${id}-hint` : "", error ? `${id}-error` : ""]
      .filter(Boolean)
      .join(" ") || undefined
  );
}

function FieldShell({
  id,
  label,
  hint,
  hintAbove,
  error,
  required,
  children,
}: FieldChrome & { required?: boolean; children: ReactNode }) {
  const hintNode = hint ? (
    <small id={`${id}-hint`} className="auth-hint">
      {hint}
    </small>
  ) : null;
  return (
    <div className="auth-field">
      <div className="auth-field-head">
        <label htmlFor={id}>{label}</label>
        {required && (
          <span className="auth-req" aria-hidden="true">
            *
          </span>
        )}
      </div>
      {hintAbove && hintNode}
      {children}
      {!hintAbove && hintNode}
      {error && (
        <small id={`${id}-error`} className="auth-field-error" role="alert">
          {error}
        </small>
      )}
    </div>
  );
}

/** A labelled text input with linked hint, inline error and required marker. */
export function TextField({
  id,
  label,
  hint,
  hintAbove,
  error,
  ...input
}: FieldChrome & InputProps) {
  return (
    <FieldShell
      id={id}
      label={label}
      hint={hint}
      hintAbove={hintAbove}
      error={error}
      required={input.required}
    >
      <input
        {...input}
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, hint, error)}
        aria-required={input.required || undefined}
      />
    </FieldShell>
  );
}

/**
 * Password input with a show/hide (eye) toggle. The rule goes above the field.
 * `noun` completes the toggle's name ("Show password", "Show new password").
 */
export function PasswordField({
  id,
  label,
  hint,
  hintAbove = true,
  error,
  noun = "password",
  ...input
}: FieldChrome & InputProps & { noun?: string }) {
  const [shown, setShown] = useState(false);
  return (
    <FieldShell
      id={id}
      label={label}
      hint={hint}
      hintAbove={hintAbove}
      error={error}
      required={input.required}
    >
      <div className="password-input">
        <input
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          {...input}
          id={id}
          type={shown ? "text" : "password"}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(id, hint, error)}
          aria-required={input.required || undefined}
        />
        <button
          type="button"
          className="password-toggle"
          aria-label={`${shown ? "Hide" : "Show"} ${noun}`}
          aria-pressed={shown}
          onClick={() => setShown((value) => !value)}
        >
          {shown ? (
            <EyeOff size={20} aria-hidden="true" />
          ) : (
            <Eye size={20} aria-hidden="true" />
          )}
        </button>
      </div>
    </FieldShell>
  );
}
