'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { Check, Pencil, Trash2, Undo2 } from 'lucide-react';
import { animate, useReducedMotion } from 'motion/react';
import { useTranslations } from 'next-intl';

import { Button } from '@repo/ui/components';
import { InlineLink } from '@/components/inline-link';
import { RowActionButton } from '@/components/row-action-button';
import type { Note } from '@/lib/api/notes';
import { ANIMATION_DEFAULT } from '@/lib/constants/animations';
import { notePreview } from '@/lib/notes';

interface NoteCardProps {
  note: Note;
  onMove: () => void;
  onEdit: () => void;
  onDelete: () => void;
}

// One note: its text as it was written, shortened when it is long, and what can be done with it.
export function NoteCard({ note, onMove, onEdit, onDelete }: NoteCardProps) {
  const t = useTranslations('notes');
  const reduceMotion = useReducedMotion();
  const cardRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  // The text's height just before it was expanded or shortened, for the change to animate from.
  const heightBefore = useRef<number | null>(null);
  const [expanded, setExpanded] = useState(false);

  const preview = notePreview(note.body);
  const isDone = note.doneAt !== null;

  useLayoutEffect(() => {
    const card = cardRef.current;
    const text = textRef.current;
    const from = heightBefore.current;
    heightBefore.current = null;
    if (!card || !text || from === null) return;
    text.style.height = '';
    text.style.overflow = '';
    // Shortened from far down a long note: go back to its start instead of leaving the reader below it.
    if (!expanded && card.getBoundingClientRect().top < 0) {
      card.scrollIntoView({ block: 'start', behavior: 'instant' });
      return;
    }
    if (reduceMotion) return;
    const to = text.offsetHeight;
    text.style.overflow = 'hidden';
    const animation = animate(text, { height: [from, to] }, { duration: ANIMATION_DEFAULT });
    void animation.then(() => {
      text.style.height = '';
      text.style.overflow = '';
    });
    return () => animation.stop();
  }, [expanded, reduceMotion]);

  function handleToggle() {
    heightBefore.current = textRef.current?.offsetHeight ?? null;
    setExpanded(!expanded);
  }

  return (
    // Focusable only by script: focus lands here when the note beside it leaves the list.
    <div
      ref={cardRef}
      tabIndex={-1}
      data-note-id={note.id}
      data-testid="note"
      className="@container p-4 bg-card border border-border rounded-xl outline-none focus-visible:focus-line scroll-mt-20 md:scroll-mt-4"
    >
      <div className="flex flex-col @lg:flex-row @lg:items-start gap-x-4 gap-y-2">
        <div className="flex flex-col flex-1 min-w-0 items-start gap-y-1.5">
          <div ref={textRef} className="w-full">
            <p className="whitespace-pre-wrap wrap-anywhere text-paragraph-sm">
              {expanded ? note.body : (preview ?? note.body)}
            </p>
          </div>
          {preview !== null && (
            <InlineLink onClick={handleToggle} expanded={expanded} color="muted">
              {expanded ? t('showLess') : t('showAll')}
            </InlineLink>
          )}
        </div>
        {/* Its own width decides: a row below the text where it is narrow, beside the text where it is wide. */}
        <div className="flex flex-wrap shrink-0 items-center justify-between -mb-1.5 -ml-2.5 -mr-1.5 @lg:mb-0 @lg:ml-0 @lg:-mt-1.5 gap-x-1">
          <Button
            key={isDone ? 'put-back' : 'done'}
            variant="ghost"
            size="sm"
            onClick={onMove}
            data-testid={isDone ? 'note-put-back' : 'note-done'}
            className="h-8 text-muted-foreground"
          >
            {isDone ? <Undo2 /> : <Check />}
            {isDone ? t('actions.putBack') : t('actions.done')}
          </Button>
          <div className="flex gap-x-1">
            <RowActionButton
              icon={Pencil}
              tooltip={t('actions.edit')}
              onClick={onEdit}
              testId="note-edit"
            />
            <RowActionButton
              icon={Trash2}
              tooltip={t('actions.delete')}
              variant="destructive"
              onClick={onDelete}
              testId="note-delete"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
