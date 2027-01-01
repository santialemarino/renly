'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { FieldValues, UseFormReturn } from 'react-hook-form';
import { toast } from 'sonner';

// A save refused because the record changed after the dialog opened: what to tell the user, and the way on.
export interface EditConflict {
  message: string;
  // How many saves in a row it refused: the message is the same each time, so this is what changes.
  attempt: number;
  isLoading: boolean;
  loadLatest: () => Promise<void>;
}

interface UseEntityFormDialogOptions<TValues extends FieldValues, TEntity> {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  form: UseFormReturn<TValues>;
  // Entity being edited (undefined in create mode). A change re-resets the form while open.
  entity: TEntity | undefined;
  // Maps the entity (or undefined) to the form's reset values. Read through a ref so the
  // inline closure doesn't retrigger the reset effect every render (which would wipe input).
  toValues: (entity: TEntity | undefined) => TValues;
  onSuccess: () => void;
  // Reads the stored version of the entity, null when it is gone. Given by a dialog whose save says which
  // version it started from; without it a refused save is only a toast.
  loadLatest?: (entity: TEntity) => Promise<TEntity | null>;
  // The list behind the dialog is out of date too: the caller refreshes it.
  onEditConflict?: () => void;
}

/*
 * Shared create/edit form-dialog lifecycle: resets the form to the entity's values when
 * the dialog opens (or the entity changes while open), and wraps a save call with the
 * success-toast → onSuccess → close / error-toast sequence the aligned dialogs repeat.
 *
 * `current` is the version the form was filled from: the entity the caller passed, or the newer one the user
 * loaded after an edit conflict. A dialog that sends a version, or decides anything from the entity (a
 * locked field), reads it from `current`.
 */
export function useEntityFormDialog<TValues extends FieldValues, TEntity>({
  open,
  onOpenChange,
  form,
  entity,
  toValues,
  onSuccess,
  loadLatest,
  onEditConflict,
}: UseEntityFormDialogOptions<TValues, TEntity>) {
  const t = useTranslations();
  const toValuesRef = useRef(toValues);
  toValuesRef.current = toValues;

  // Both belong to the entity they came from, so neither can show on another one opened since.
  const [conflict, setConflict] = useState<{
    entity: TEntity;
    message: string;
    attempt: number;
  } | null>(null);
  const [latest, setLatest] = useState<{ entity: TEntity; version: TEntity } | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  // Dropped on opening rather than on closing, so the dialog keeps its content while it fades out.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setConflict(null);
      setLatest(null);
    }
  }

  const current = latest && latest.entity === entity ? latest.version : entity;

  // Reset form when dialog opens or the edited entity changes.
  useEffect(() => {
    if (open) form.reset(toValuesRef.current(current));
  }, [open, current, form]);

  // Fills the form from the stored version, which is then the one the next save starts from.
  async function loadLatestVersion() {
    if (!entity || !loadLatest) return;
    setIsLoading(true);
    try {
      const version = await loadLatest(entity);
      if (!version) {
        toast.error(t('apiErrors.not_found'));
        return;
      }
      setLatest({ entity, version });
      setConflict(null);
    } catch {
      toast.error(t('common.form.errors.serverError'));
    } finally {
      setIsLoading(false);
    }
  }

  /*
   * Wraps the entity-specific save call with the shared toast/refresh/close sequence.
   *
   * A save may return a conflict instead of throwing: the actions return the backend's 409 detail as
   * DATA, because the Server Action boundary strips prototype chains and a thrown class instance
   * arrives client-side as a plain Error. Returning `{ ok: false, conflictDetail }` surfaces the
   * localized reason (e.g. an entry a reconciliation owns) instead of the generic errorMessage, which
   * stays the fallback for a genuine failure — network, 500, an unmapped status. A save that returns
   * nothing (most of them) is treated as success, so existing callers are unaffected.
   *
   * `editConflict` marks the record having changed since the form was filled. The dialog stays open with the
   * reason in it (EditConflictNotice) instead of a toast, which would be gone before the user has decided.
   */
  async function submitWithLifecycle(
    save: () => Promise<{ ok: boolean; conflictDetail?: string; editConflict?: boolean } | unknown>,
    successMessage: string,
    errorMessage: string,
  ) {
    try {
      const result = await save();
      if (result && typeof result === 'object' && 'ok' in result && result.ok === false) {
        const { conflictDetail, editConflict: isEditConflict } = result as {
          conflictDetail?: string;
          editConflict?: boolean;
        };
        if (isEditConflict && conflictDetail && entity && loadLatest) {
          setConflict((previous) => ({
            entity,
            message: conflictDetail,
            attempt: (previous?.attempt ?? 0) + 1,
          }));
          onEditConflict?.();
          return;
        }
        toast.error(conflictDetail || errorMessage);
        return;
      }
      toast.success(successMessage);
      onSuccess();
      onOpenChange(false);
    } catch {
      toast.error(errorMessage);
    }
  }

  const editConflict: EditConflict | null =
    conflict && conflict.entity === entity
      ? {
          message: conflict.message,
          attempt: conflict.attempt,
          isLoading,
          loadLatest: loadLatestVersion,
        }
      : null;

  return { submitWithLifecycle, current, editConflict };
}
