'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslations } from 'next-intl';
import { flushSync } from 'react-dom';
import { useForm } from 'react-hook-form';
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
import {
  buildQuickSaveSchema,
  type QuickSaveFormValues,
} from '@/app/(protected)/_components/quick-save-form-schema';
import { NoteBodyField } from '@/app/(protected)/notes/_components/note-body-field';
import { Reveal } from '@/app/(protected)/tasks/_components/reveal';
import { TaskDayField } from '@/app/(protected)/tasks/_components/task-day-field';
import { Form } from '@/components/form';
import { PillToggleGroup } from '@/components/pill-toggle-group';
import { WarningHint } from '@/components/styled-hint';
import { ROUTES } from '@/config/routes';
import { NOTE_BODY_MAX, TASK_TITLE_MAX } from '@/lib/constants/api-constants';
import { useToday } from '@/lib/hooks/use-today';
import { IN_VISIBLE_AREA, useVisibleArea } from '@/lib/hooks/use-visible-area';
import { useFormatters } from '@/lib/i18n/formatters';
import {
  createQuickSaveDraftStore,
  hasSeveralLines,
  QUICK_SAVE_KINDS,
  savedOtherwise,
  type QuickSaveKind,
  type SaveAttempt,
} from '@/lib/quick-save-draft';
import { todayInTimezone } from '@/lib/utils/dates';
import { isPageShortcut } from '@/lib/utils/keyboard';

// Past this a save is given up on. The text stays, and trying it again can't store it twice.
const SAVE_TIMEOUT_MS = 15_000;

// The page that lists each kind.
const PAGES = { note: ROUTES.notes, task: ROUTES.tasks } as const;

type SaveResult = 'saved' | 'signedOut' | 'failed';

async function send(userId: string, attempt: SaveAttempt): Promise<SaveResult> {
  const { kind, clientId, body, day } = attempt;
  const request = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId, clientId, body, day }),
    signal: AbortSignal.timeout(SAVE_TIMEOUT_MS),
  };
  try {
    const res = await (kind === 'task'
      ? fetch('/api/tasks', request)
      : fetch('/api/notes', request));
    if (res.ok) return 'saved';
    return res.status === 401 ? 'signedOut' : 'failed';
  } catch {
    return 'failed';
  }
}

interface QuickSaveFormProps {
  kind: QuickSaveKind;
  body: string;
  day: string | null;
  // What saving this could leave twice, and as what.
  maybeSaved: QuickSaveKind | null;
  kept: boolean;
  saving: boolean;
  problem: 'signedOut' | 'failed' | null;
  timeZone?: string;
  onKindChange: (kind: QuickSaveKind) => void;
  onBodyChange: (body: string) => void;
  onDayChange: (day: string | null) => void;
  onSave: () => void;
  onCancel: () => void;
}

function QuickSaveForm({
  kind,
  body,
  day,
  maybeSaved,
  kept,
  saving,
  problem,
  timeZone,
  onKindChange,
  onBodyChange,
  onDayChange,
  onSave,
  onCancel,
}: QuickSaveFormProps) {
  const fmt = useFormatters();
  const t = useTranslations('notes.new');
  const tTask = useTranslations('tasks.new');
  const tErrors = useTranslations('common.form.errors');
  const today = useToday(todayInTimezone(timeZone), timeZone);
  const isTask = kind === 'task';
  const max = isTask ? TASK_TITLE_MAX : NOTE_BODY_MAX;
  const form = useForm<QuickSaveFormValues>({
    resolver: zodResolver(
      buildQuickSaveSchema(kind, tErrors('required'), tErrors('tooLong', { max: fmt.value(max) })),
    ),
    defaultValues: { body, day },
  });
  // The last reason to warn, so its words stay while the warning closes.
  const [warned, setWarned] = useState(maybeSaved);
  if (maybeSaved && warned !== maybeSaved) setWarned(maybeSaved);
  useVisibleArea();

  // The draft can change under the form, as another tab writes or saves it. Before paint, so the old text never shows.
  useLayoutEffect(() => {
    if (form.getValues('day') !== day) form.setValue('day', day);
    if (form.getValues('body') === body) return;
    form.setValue('body', body);
    form.clearErrors('body');
  }, [body, day, form]);

  // A text can be too long for a task and not for a note. As while typing, it is said at once.
  useEffect(() => {
    if (form.getValues('body').trim()) void form.trigger('body');
    else form.clearErrors('body');
  }, [kind, form]);

  // Save loses focus while it is disabled; after a failure the text has it back.
  useEffect(() => {
    if (problem && document.activeElement === document.body) form.setFocus('body');
  }, [problem, form]);

  function hint() {
    if (!body.trim()) return '';
    if (!kept) return t('notKept');
    return isTask && hasSeveralLines(body) ? t('task.oneLine') : t('kept');
  }

  function problemText() {
    if (problem === 'signedOut') return kept ? t('signedOut') : t('signedOutNotKept');
    return problem && (isTask ? tTask('error') : t('error'));
  }

  function warning(saved: QuickSaveKind) {
    return saved === 'task' && isTask ? t('maybeSaved.otherDay') : t(`maybeSaved.${saved}`);
  }

  return (
    <>
      <Form {...form}>
        {/* Where room is short this part scrolls, under its own padding so that no focus line is cut, and
            Save stays in reach. */}
        <form
          id="quick-save-form"
          noValidate
          onSubmit={form.handleSubmit(() => onSave())}
          className="flex flex-col min-h-0 -m-1 p-1 gap-y-5 overflow-y-auto"
        >
          {/* A press here leaves the focus in the text, and with it a phone's keyboard up. */}
          <div className="flex shrink-0" onMouseDown={(event) => event.preventDefault()}>
            <PillToggleGroup
              items={QUICK_SAVE_KINDS.map((value) => ({ value, label: t(`kind.${value}`) }))}
              value={kind}
              onValueChange={(value) => onKindChange(value as QuickSaveKind)}
              ariaLabel={t('kind.label')}
              disabled={saving}
            />
          </div>
          <NoteBodyField
            task={isTask}
            saving={saving}
            onTextChange={onBodyChange}
            hint={hint()}
            problem={problemText()}
            testId="quick-save-body"
            className="shrink-0"
            inputClassName="max-h-[max(5rem,min(50dvh,calc(var(--visible-height,100dvh)-19rem)))]"
          />
          <Reveal show={isTask}>
            <TaskDayField
              saving={saving}
              today={today}
              onPick={(next) => {
                form.setValue('day', next);
                onDayChange(next);
              }}
            />
          </Reveal>
          {/* Always here, so that a screen reader hears the warning come. */}
          <div role="status" className="contents">
            <Reveal show={maybeSaved !== null}>
              <WarningHint surface testId="quick-save-maybe-saved">
                {warned && warning(warned)}
              </WarningHint>
            </Reveal>
          </div>
        </form>
      </Form>
      {/* Side by side on a phone too: the keyboard leaves no room for two rows. */}
      <DialogFooter className="flex-row shrink-0 [&>*]:flex-1 sm:[&>*]:flex-none">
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
  timeZone?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

// What is being saved, as the box shows it.
interface Sending {
  body: string;
  day: string | null;
  maybeSaved: QuickSaveKind | null;
  saved: boolean;
}

/*
 * The box itself, with its keyboard shortcut. Loaded with the page and never with its first open, so
 * there is nothing to wait for between the tap and the first letter.
 *
 * It opens on Note every time. Opened again while it still saves, it shows what it is saving.
 */
function QuickSaveBox({ userId, timeZone, open, onOpenChange }: QuickSaveBoxProps) {
  const t = useTranslations('notes.new');
  const tTask = useTranslations('tasks.new');
  const router = useRouter();
  const [store] = useState(() => createQuickSaveDraftStore(userId));
  const draft = useSyncExternalStore(store.subscribe, store.get, store.getServer);
  const [kind, setKind] = useState<QuickSaveKind>('note');
  // It stays through the close, so the box doesn't go blank on its way out.
  const [sending, setSending] = useState<Sending | null>(null);
  const [problem, setProblem] = useState<'signedOut' | 'failed' | null>(null);
  const inFlight = useRef(false);
  const openNow = useRef(open);

  // While it renders and not in an effect, so the box never moves from Task to Note as it opens.
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) {
      setProblem(null);
      if (!sending || sending.saved) {
        setSending(null);
        setKind('note');
      }
    }
  }

  const maybeSaved = useMemo(() => savedOtherwise(draft, kind), [draft, kind]);
  const shown = sending ?? { body: draft.body, day: draft.day, maybeSaved };

  // Before paint, so the box never shows a text another tab has moved on from.
  useLayoutEffect(() => {
    openNow.current = open;
    if (open) store.open();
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
    setSending({ ...shown, saved: false });
    setProblem(null);

    // Nothing to send means another tab has saved this text.
    let result: SaveResult | 'elsewhere' = 'failed';
    try {
      const attempt = store.take(kind);
      result = attempt ? await send(userId, attempt) : 'elsewhere';
      if (attempt && result === 'saved') store.saved(attempt);
    } finally {
      inFlight.current = false;
      if (result === 'signedOut' || result === 'failed') {
        setSending(null);
        setProblem(result);
        // The box says it itself while it is open.
        if (!openNow.current) {
          toast.error(kind === 'task' ? t('task.closedError') : t('closedError'), {
            id: 'quick-save',
          });
        }
      }
    }
    if (result === 'signedOut' || result === 'failed') return;
    setSending((current) => current && { ...current, saved: true });
    if (result === 'saved') {
      toast.success(kind === 'task' ? tTask('success') : t('success'), { id: 'quick-save' });
    }
    onOpenChange(false);
    if (window.location.pathname === PAGES[kind]) router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        aria-describedby={undefined}
        data-testid="quick-save"
        className={IN_VISIBLE_AREA}
      >
        <DialogHeader>
          <DialogTitle>{kind === 'task' ? tTask('title') : t('title')}</DialogTitle>
        </DialogHeader>
        <QuickSaveForm
          kind={kind}
          body={shown.body}
          day={shown.day}
          maybeSaved={shown.maybeSaved}
          kept={draft.kept}
          saving={sending !== null}
          problem={problem}
          timeZone={timeZone}
          onKindChange={(next) => {
            setProblem(null);
            setKind(next);
          }}
          onBodyChange={(body) => {
            setProblem(null);
            store.write(body);
          }}
          onDayChange={(day) => {
            setProblem(null);
            store.pickDay(day);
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
  // The person's, which a task's Today and Tomorrow go by.
  timeZone?: string;
  children: React.ReactNode;
}

/*
 * One box to write anything down, from any page. Rendered by the protected layout beside the sidebar, so
 * a phone menu that closes doesn't take the box with it.
 */
export function QuickSaveProvider({ userId, timeZone, children }: QuickSaveProviderProps) {
  const [open, setOpen] = useState(false);
  // At once, inside the tap: a phone brings its keyboard up only for a field focused during it.
  const [controls] = useState(() => ({ open: () => flushSync(() => setOpen(true)) }));

  return (
    <QuickSaveContext.Provider value={userId === null ? null : controls}>
      {children}
      {userId !== null && (
        <QuickSaveBox
          key={userId}
          userId={userId}
          timeZone={timeZone}
          open={open}
          onOpenChange={setOpen}
        />
      )}
    </QuickSaveContext.Provider>
  );
}
