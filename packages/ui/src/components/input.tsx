import * as React from 'react';
import { Eye, EyeOff } from 'lucide-react';

import { cn } from '@repo/ui/lib';

interface InputProps extends Omit<React.ComponentProps<'input'>, 'prefix'> {
  startIcon?: React.ReactNode;
  endIcon?: React.ReactNode;
  prefix?: React.ReactNode;
  suffix?: React.ReactNode;
  containerClassName?: string;
  brand?: boolean;
  brandEye?: boolean;
  surface?: boolean;
  // Accessible name for the password show/hide toggle; pass a translated string.
  passwordToggleLabel?: string;
}

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  (
    {
      className,
      containerClassName,
      startIcon,
      endIcon,
      prefix,
      suffix,
      type,
      brand = false,
      brandEye = false,
      surface = false,
      passwordToggleLabel,
      ...props
    },
    ref,
  ) => {
    const hasError = props['aria-invalid'];
    const [showPassword, setShowPassword] = React.useState(false);

    const isPassword = type === 'password';
    const inputType = isPassword && showPassword ? 'text' : type;

    return (
      <div
        className={cn(
          'relative flex h-9 w-full items-center rounded-lg border shadow-xs',
          props.readOnly ? 'bg-input-readonly' : surface ? 'bg-background' : 'bg-input',
          brand ? 'border-brand-interactive/50' : 'border-border',
          'transition-[border-color,box-shadow] duration-200 ease-in-out',
          brand
            ? 'focus-within:border-brand-interactive focus-within:ring-[3px] focus-within:ring-brand-interactive/30'
            : 'focus-within:border-ring focus-within:ring-3 focus-within:ring-ring-glow',
          hasError &&
            'border-destructive focus-within:border-destructive focus-within:ring-destructive/30',
          containerClassName,
        )}
      >
        {prefix && (
          <div className="pointer-events-none shrink-0 px-3 text-paragraph-sm uppercase text-muted-foreground">
            {prefix}
          </div>
        )}

        {startIcon && !prefix && (
          <div className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2">
            {startIcon}
          </div>
        )}

        <input
          ref={ref}
          type={inputType}
          data-slot="input"
          className={cn(
            'h-full w-full min-w-0 rounded-lg border-0 bg-transparent px-3 py-1 text-ellipsis',
            'text-paragraph-sm text-foreground placeholder:text-muted-foreground',
            'outline-none transition-[color,box-shadow]',
            'file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground',
            'disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50',
            'focus-visible:outline-none focus-visible:ring-0',
            '[&:-webkit-autofill]:[-webkit-box-shadow:0_0_0_1000px_var(--color-input)_inset] [&:-webkit-autofill]:[transition:background-color_9999s_ease-in-out_0s]',
            'aria-invalid:ring-destructive/20',
            startIcon && !prefix && 'pl-9',
            prefix && 'pl-0',
            isPassword && 'pr-9',
            endIcon && !isPassword && 'pr-9',
            suffix && 'pr-0',
            className,
          )}
          {...props}
        />

        {endIcon && !isPassword && (
          <div className="absolute right-2.5 top-1/2 -translate-y-1/2">{endIcon}</div>
        )}

        {isPassword && (
          <button
            type="button"
            onClick={() => setShowPassword((prev) => !prev)}
            aria-label={passwordToggleLabel}
            aria-pressed={showPassword}
            className={cn(
              // Hover grows the eye (scale-110) and shifts its color; keyboard focus plays the icon-button
              // focus-bump on the icon instead (ux-motion's `group/<name>` idiom), so the two read
              // differently and the native outline is replaced. The brand eye darkens brand→brand-hover
              // like the brand button.
              // A 24px box around the 16px eye (WCAG 2.5.8's minimum target), placed so the eye sits
              // exactly where it did when the box was the eye itself.
              'group/password-toggle absolute right-1.5 top-1/2 inline-flex size-6 -translate-y-1/2 items-center justify-center cursor-pointer transition-all outline-none hover:scale-110',
              hasError
                ? 'text-destructive'
                : brand || brandEye
                  ? 'text-brand hover:text-brand-hover'
                  : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <span className="grid group-focus-visible/password-toggle:animate-focus-bump">
              <Eye
                className={cn(
                  'col-start-1 row-start-1 size-4 transition-all duration-200',
                  showPassword ? 'scale-0 opacity-0' : 'scale-100 opacity-100',
                )}
              />
              <EyeOff
                className={cn(
                  'col-start-1 row-start-1 size-4 transition-all duration-200',
                  showPassword ? 'scale-100 opacity-100' : 'scale-0 opacity-0',
                )}
              />
            </span>
          </button>
        )}

        {suffix && (
          <div className="pointer-events-none shrink-0 px-3 text-paragraph-sm text-muted-foreground">
            {suffix}
          </div>
        )}
      </div>
    );
  },
);

Input.displayName = 'Input';

export { Input };
