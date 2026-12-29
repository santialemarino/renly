'use client';

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { flushSync } from 'react-dom';
import { toast } from 'sonner';

import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@repo/ui/components';
import { QUICK_SAVE_KEY, QuickSaveContext } from '@/app/(protected)/_components/quick-save-context';
import { NoteBodyField, useNoteForm } from '@/app/(protected)/notes/_components/note-body-field';
import { Form } from '@/components/form';
import { ROUTES } from '@/config/routes';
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
  onCancel: () => void;
}

function QuickSaveForm({
  body,
  kept,
  saving,
  problem,
  onChange,
  onSave,
  onCancel,
}: QuickSaveFormProps) {
  const t = useTranslations('notes.new');
  const form = useNoteForm(body);
  useVisibleArea();

  // The draft can change under the form, as another tab writes or saves it. Before paint, so the old text never shows.
  useLayoutEffect(() => {
    if (form.getValues('body') === body) return;
    form.setValue('body', body);
    form.clearErrors('body');
  }, [body, form]);

  // Save loses focus while it is disabled; after a failure the text has it back.
  useEffect(() => {
    if (problem && document.activeElement === document.body) form.setFocus('body');
  }, [problem, form]);

  const signedOut = kept ? t('signedOut') : t('signedOutNotKept');

  return (
    <>
      <Form {...form}>
        <form
          id="quick-save-form"
          noValidate
          onSubmit={form.handleSubmit(() => onSave())}
          className="flex flex-col min-h-0"
        >
          <NoteBodyField
            saving={saving}
            onTextChange={onChange}
            hint={body.trim() && (kept ? t('kept') : t('notKept'))}
            problem={problem && (problem === 'signedOut' ? signedOut : t('error'))}
            testId="quick-save-body"
          />
        </form>
      </Form>
      <DialogFooter>
        <Button variant="outline" onClick={onCancel} data-testid="quick-save-cancel">
          {t('cancel')}
        </Button>
        <Button
          brand
          type="submit"
          form="quick-save-form"
          disabled={saving}
          data-testid="quick-save-submit"
        >
          {saving ? t('cta.loading') : t('cta.label')}
        </Button>
      </DialogFooter>
    </>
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
        className="flex flex-col max-h-[calc(var(--visible-height,100dvh)-2rem)] top-[calc(var(--visible-top,0px)+1rem)] sm:top-[calc(var(--visible-top,0px)+var(--visible-height,100dvh)/2)] translate-y-0 sm:translate-y-[-50%]"
      >
        <DialogHeader>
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
          onCancel={() => onOpenChange(false)}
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
