'use client';

import { useMemo } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { Lock } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useForm, useWatch } from 'react-hook-form';

import { Button, Input } from '@repo/ui/components';
import { signupFormSchema, type SignupFormData } from '@/app/(auth)/signup/form-schema';
import {
  Form,
  FormControl,
  FormError,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/form';
import { PasswordMeter } from '@/components/password-meter';
import {
  InviteInvalidError,
  PasswordRejectedError,
  RateLimitedError,
  registerRequest,
} from '@/lib/auth-api';
import {
  PASSWORD_CONTAINS_LOWERCASE_REGEX,
  PASSWORD_CONTAINS_NUMBER_REGEX,
  PASSWORD_CONTAINS_SPECIAL_CHARACTER_REGEX,
  PASSWORD_CONTAINS_UPPERCASE_REGEX,
  PASSWORD_MIN_LENGTH,
} from '@/lib/constants/form';
import { resolveApiError } from '@/lib/i18n/api-errors';

interface SignupFormProps {
  // Invite-only mode (valid link): the email is locked to the invited address and the token is sent
  // with the registration. Both null in open mode.
  lockedEmail?: string | null;
  inviteToken?: string | null;
  onSuccess: (email: string) => void;
  onError: () => void;
}

export function SignupForm({
  lockedEmail = null,
  inviteToken = null,
  onSuccess,
  onError,
}: SignupFormProps) {
  const locale = useLocale();
  const t = useTranslations('signup');
  const tCommon = useTranslations('common');
  const tApiErrors = useTranslations('apiErrors');

  const form = useForm<SignupFormData>({
    defaultValues: { name: '', email: lockedEmail ?? '', password: '', confirmPassword: '' },
    mode: 'onSubmit',
    reValidateMode: 'onChange',
    resolver: zodResolver(signupFormSchema(tCommon)),
  });

  const password = useWatch({ control: form.control, name: 'password' }) ?? '';

  const passingChecks = useMemo(
    () => ({
      characters: password.length >= PASSWORD_MIN_LENGTH,
      uppercase: PASSWORD_CONTAINS_UPPERCASE_REGEX.test(password),
      lowercase: PASSWORD_CONTAINS_LOWERCASE_REGEX.test(password),
      number: PASSWORD_CONTAINS_NUMBER_REGEX.test(password),
      special: PASSWORD_CONTAINS_SPECIAL_CHARACTER_REGEX.test(password),
    }),
    [password],
  );

  const onSubmit = async (data: SignupFormData) => {
    // In invite mode the email is locked to the invited address; never trust an edited value.
    const email = lockedEmail ?? data.email;
    try {
      // Anti-enumeration: the API returns the same response whether or not the email is taken, so
      // there is no auto-login — the user verifies via the emailed link, then logs in.
      await registerRequest({
        name: data.name,
        email,
        password: data.password,
        inviteToken: inviteToken ?? undefined,
        language: locale,
      });
      onSuccess(email);
    } catch (err) {
      onError();
      if (err instanceof PasswordRejectedError) {
        form.setError('password', { message: t('form.errors.passwordRejected') });
      } else if (err instanceof InviteInvalidError) {
        form.setError('root', { message: t('form.errors.inviteInvalid') });
      } else if (err instanceof RateLimitedError) {
        form.setError('root', {
          message: resolveApiError(tApiErrors, err.apiError, tCommon('form.errors.serverError')),
        });
      } else {
        form.setError('root', { message: tCommon('form.errors.serverError') });
      }
    }
  };

  return (
    <Form {...form}>
      <form
        className="flex flex-col px-6 gap-y-8"
        onSubmit={form.handleSubmit(onSubmit)}
        noValidate
      >
        <div className="flex flex-col gap-y-5">
          <FormField
            control={form.control}
            name="name"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('form.name.label')}</FormLabel>
                <FormControl>
                  <Input
                    {...field}
                    type="text"
                    autoComplete="name"
                    placeholder={t('form.name.placeholder')}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="email"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('form.email.label')}</FormLabel>
                <FormControl>
                  <Input
                    {...field}
                    type="email"
                    autoComplete="email"
                    placeholder={t('form.email.placeholder')}
                    readOnly={!!lockedEmail}
                    aria-readonly={!!lockedEmail}
                    endIcon={
                      lockedEmail ? (
                        <Lock className="size-4 text-muted-foreground" aria-hidden />
                      ) : undefined
                    }
                  />
                </FormControl>
                {lockedEmail ? (
                  <p className="text-paragraph-xs text-muted-foreground">
                    {t('form.email.lockedHint')}
                  </p>
                ) : (
                  <FormMessage />
                )}
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="password"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('form.password.label')}</FormLabel>
                <FormControl>
                  <Input
                    {...field}
                    type="password"
                    passwordToggleLabel={tCommon('form.togglePassword')}
                    autoComplete="new-password"
                    placeholder={t('form.password.placeholder')}
                    brandEye
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <PasswordMeter
            passingChecks={passingChecks}
            showErrors={form.formState.submitCount > 0}
          />

          <FormField
            control={form.control}
            name="confirmPassword"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('form.confirmPassword.label')}</FormLabel>
                <FormControl>
                  <Input
                    {...field}
                    type="password"
                    passwordToggleLabel={tCommon('form.togglePassword')}
                    autoComplete="new-password"
                    placeholder={t('form.confirmPassword.placeholder')}
                    brandEye
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormError message={form.formState.errors.root?.message} />
        </div>

        <Button brand type="submit" size="lg" disabled={form.formState.isSubmitting}>
          {form.formState.isSubmitting ? t('form.cta.loading') : t('form.cta.label')}
        </Button>
      </form>
    </Form>
  );
}
