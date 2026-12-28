'use server';

import {
  fetchImportConfirm,
  fetchImportPreview,
  type ImportPreview,
  type ImportResult,
} from '@/lib/api/imports';
import {
  fetchRestoreConfirm,
  fetchRestorePreview,
  RestoreRefusedError,
  type RestorePreview,
  type RestoreResult,
} from '@/lib/api/restore';

// Action results carry either the data or a message the client toasts. Returned (not thrown) so the
// API's detail message survives — Next.js sanitizes thrown server-action errors in production.
export type PreviewActionResult = { data: ImportPreview } | { error: string };
export type ConfirmActionResult = { data: ImportResult } | { error: string };
// For a restore, `error` is null when the API did not say why, and the client shows its own message.
export type RestorePreviewActionResult = { data: RestorePreview } | { error: string | null };
export type RestoreConfirmActionResult = { data: RestoreResult } | { error: string | null };

// Dry-run preview of an import file. `formData` carries `file` and an optional `mapping` (JSON).
export async function previewImport(
  entity: string,
  formData: FormData,
): Promise<PreviewActionResult> {
  try {
    return { data: await fetchImportPreview(entity, formData) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'import_failed' };
  }
}

// Confirms an import: the API re-validates and bulk-inserts. `formData` carries file, mapping, import_duplicates.
export async function confirmImport(
  entity: string,
  formData: FormData,
): Promise<ConfirmActionResult> {
  try {
    return { data: await fetchImportConfirm(entity, formData) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'import_failed' };
  }
}

// Dry-run preview of restoring a Renly export. `formData` carries the export `file`.
export async function previewRestore(formData: FormData): Promise<RestorePreviewActionResult> {
  try {
    return { data: await fetchRestorePreview(formData) };
  } catch (error) {
    return { error: error instanceof RestoreRefusedError ? error.message : null };
  }
}

// Confirms a restore: the API re-validates and inserts the restorable rows. `formData` carries the file.
export async function confirmRestore(formData: FormData): Promise<RestoreConfirmActionResult> {
  try {
    return { data: await fetchRestoreConfirm(formData) };
  } catch (error) {
    return { error: error instanceof RestoreRefusedError ? error.message : null };
  }
}
