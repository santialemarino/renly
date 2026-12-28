'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { flushSync } from 'react-dom';
import { toast } from 'sonner';

import {
  Button,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Textarea,
} from '@repo/ui/components';
import { cn } from '@repo/ui/lib';
import { QUICK_SAVE_KEY, QuickSaveContext } from '@/app/(protected)/_components/quick-save-context';
import { buildNoteFormSchema } from '@/app/(protected)/notes/notes-form-schema';
import { ROUTES } from '@/config/routes';
import { NOTE_BODY_MAX } from '@/lib/constants/api-constants';
import { useFormatters } from '@/lib/i18n/formatters';
import { createNoteDraftStore, type NoteAttempt } from '@/lib/note-draft';
import { isPageShortcut } from '@/lib/utils/keyboard';

// Past this a save is given up on. The text stays, and trying it again can't store it twice.
const SAVE_TIMEOUT_MS = 15_000;

type SaveResult = 'saved' | 'signedOut' | 'failed';

async function sendNote(userId: string, note: NoteAttempt): Promise<SaveResult> {
  try {
    const res = await fetch('/api/notes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, clientId: note.clientId, body: note.body }),
      signal: AbortSignal.timeout(SAVE_TIMEOUT_MS),
    });
    if (res.ok) return 'saved';
    return res.status === 401 ? 'signedOut' : 'failed';
  } catch {
    return 'failed';
  }
}

/*
 * Keeps the box inside the part of the screen the phone's keyboard leaves free. The keyboard covers the
 * page without resizing it, so only the visual viewport knows. Not while zoomed in, which shrinks it too.
 */
function useVisibleArea() {
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const { style } = document.documentElement;
    const measure = () => {
      if (viewport.scale > 1.01) return;
      style.setProperty('--visible-top', `${viewport.offsetTop}px`);
      style.setProperty('--visible-height', `${viewport.height}px`);
    };
    measure();
    viewport.addEventListener('resize', measure);
    viewport.addEventListener('scroll', measure);
    return () => {
      viewport.removeEventListener('resize', measure);
      viewport.removeEventListener('scroll', measure);
      style.removeProperty('--visible-top');
      style.removeProperty('--visible-height');
    };
  }, []);
}

interface QuickSaveFormProps {
  body: string;
  kept: boolean;
  saving: boolean;
  problem: 'signedOut' | 'failed' | null;
  onChange: (body: string) => void;
  onSave: () => void;
}

function QuickSaveForm({ body, kept, saving, problem, onChange, onSave }: QuickSaveFormProps) {
  const fmt = useFormatters();
  const t = useTranslations('notes.new');
  const tCommon = useTranslations('common.form.errors');
  const noteId = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  // Whether Save was pressed on a blank box. Text that is too long is said at once.
  const [refused, setRefused] = useState(false);
  useVisibleArea();

  // Here and not in the dialog's own focus step, which comes too late for the phone's keyboard (see the
  // provider). At the end of a text that was already there.
  useLayoutEffect(() => {
    const { current } = field;
    current?.focus();
    current?.setSelectionRange(current.value.length, current.value.length);
  }, []);

  // Save loses focus while it is disabled; after a failure the text has it back.
  useEffect(() => {
    if (problem && document.activeElement === document.body) field.current?.focus();
  }, [problem]);

  const schema = buildNoteFormSchema(
    tCommon('required'),
    tCommon('tooLong', { max: fmt.value(NOTE_BODY_MAX) }),
  );
  const invalid = schema.safeParse({ body }).error?.issues[0]?.message;
  const fieldError = body.trim() || refused ? invalid : undefined;
  const signedOut = kept ? t('signedOut') : t('signedOutNotKept');
  const error = fieldError ?? (problem && (problem === 'signedOut' ? signedOut : t('error')));

  function submit() {
    setRefused(!!invalid);
    if (invalid) field.current?.focus();
    else onSave();
  }

  return (
    <form
      id="quick-save-form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return;
        event.preventDefault();
        if (!event.repeat) submit();
      }}
      className="flex flex-col min-h-0 gap-y-3"
    >
      {/* 16px text: Safari on a phone zooms the page into a field with less. */}
      <Textarea
        ref={field}
        value={body}
        onChange={(event) => {
          setRefused(false);
          onChange(event.target.value);
        }}
        readOnly={saving}
        placeholder={t('placeholder')}
        aria-label={t('label')}
        aria-required
        aria-invalid={!!fieldError}
        aria-describedby={noteId}
        data-testid="quick-save-body"
        className="h-52 min-h-20 shrink p-3 text-paragraph resize-none wrap-anywhere"
      />
      <div className="flex shrink-0 min-h-9 items-center justify-between gap-x-4">
        <p
          key={error ? 'error' : 'hint'}
          id={noteId}
          role={error ? 'alert' : undefined}
          data-testid={error ? 'quick-save-error' : 'quick-save-hint'}
          className={cn('text-paragraph-xs', error ? 'text-destructive' : 'text-muted-foreground')}
        >
          {error || (body.trim() && (kept ? t('kept') : t('notKept')))}
        </p>
        <Button brand size="lg" type="submit" disabled={saving} data-testid="quick-save-submit">
          {saving ? t('cta.loading') : t('cta.label')}
        </Button>
      </div>
    </form>
  );
}

interface QuickSaveBoxProps {
  userId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/*
 * The box itself, with its keyboard shortcut. Loaded with the page and never with its first open, so
 * there is nothing to wait for between the tap and the first letter.
 */
function QuickSaveBox({ userId, open, onOpenChange }: QuickSaveBoxProps) {
  const t = useTranslations('notes.new');
  const router = useRouter();
  const [store] = useState(() => createNoteDraftStore(userId));
  const draft = useSyncExternalStore(store.subscribe, store.get, store.getServer);
  // The text being saved. It stays through the close, so the box doesn't go blank on its way out.
  const [sending, setSending] = useState<string | null>(null);
  const [problem, setProblem] = useState<'signedOut' | 'failed' | null>(null);
  const inFlight = useRef(false);
  const openNow = useRef(open);

  // Before paint, so the box never shows a text another tab has moved on from.
  useLayoutEffect(() => {
    openNow.current = open;
    if (!open) return;
    store.pull();
    setProblem(null);
    if (!inFlight.current) setSending(null);
  }, [open, store]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isPageShortcut(event, QUICK_SAVE_KEY)) return;
      event.preventDefault();
      onOpenChange(true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onOpenChange]);

  async function save() {
    if (inFlight.current) return;
    inFlight.current = true;
    setSending(store.get().body);
    setProblem(null);

    // Nothing to send means another tab has saved this text.
    let result: SaveResult | 'elsewhere' = 'failed';
    try {
      const note = store.take();
      result = note ? await sendNote(userId, note) : 'elsewhere';
      if (note && result === 'saved') store.saved(note);
    } finally {
      inFlight.current = false;
      if (result === 'signedOut' || result === 'failed') {
        setSending(null);
        setProblem(result);
        // The box says it itself while it is open.
        if (!openNow.current) toast.error(t('closedError'), { id: 'quick-save' });
      }
    }
    if (result === 'signedOut' || result === 'failed') return;
    if (result === 'saved') toast.success(t('success'), { id: 'quick-save' });
    onOpenChange(false);
    if (window.location.pathname === ROUTES.notes) router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* At the top on a phone and centred from `sm`, always within what the keyboard leaves. */}
      <DialogContent
        aria-describedby={undefined}
        data-testid="quick-save"
        className="flex flex-col max-h-[calc(var(--visible-height,100dvh)-2rem)] top-[calc(var(--visible-top,0px)+1rem)] sm:top-[calc(var(--visible-top,0px)+var(--visible-height,100dvh)/2)] translate-y-0 sm:translate-y-[-50%] py-4 sm:py-6"
      >
        <DialogHeader className="pb-0">
          <DialogTitle>{t('title')}</DialogTitle>
        </DialogHeader>
        <QuickSaveForm
          body={sending ?? draft.body}
          kept={draft.kept}
          saving={sending !== null}
          problem={problem}
          onChange={(body) => {
            setProblem(null);
            store.write(body);
          }}
          onSave={() => void save()}
        />
      </DialogContent>
    </Dialog>
  );
}

interface QuickSaveProviderProps {
  // Null for someone without Your day: no box, no buttons and no shortcut.
  userId: string | null;
  children: React.ReactNode;
}

/*
 * One box to write anything down, from any page. Rendered by the protected layout beside the sidebar, so
 * a phone menu that closes doesn't take the box with it.
 */
export function QuickSaveProvider({ userId, children }: QuickSaveProviderProps) {
  const [open, setOpen] = useState(false);
  // At once, inside the tap: a phone brings its keyboard up only for a field focused during it.
  const [controls] = useState(() => ({ open: () => flushSync(() => setOpen(true)) }));

  return (
    <QuickSaveContext.Provider value={userId === null ? null : controls}>
      {children}
      {userId !== null && (
        <QuickSaveBox key={userId} userId={userId} open={open} onOpenChange={setOpen} />
      )}
    </QuickSaveContext.Provider>
  );
}
