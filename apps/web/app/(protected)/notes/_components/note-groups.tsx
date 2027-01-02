'use client';

import { AnimatePresence, motion } from 'motion/react';
import { useTranslations } from 'next-intl';

import { DayHeading } from '@/app/(protected)/_components/day-heading';
import { NoteCard } from '@/app/(protected)/notes/_components/note-card';
import type { NoteList } from '@/app/(protected)/notes/_components/use-note-list';
import { LIST_COLLAPSE } from '@/lib/constants/animations';
import { useFormatters } from '@/lib/i18n/formatters';
import type { NoteDay } from '@/lib/notes';

interface NoteGroupsProps {
  list: NoteList;
}

// The notes of a list under their days. A note coming or going moves the ones around it.
export function NoteGroups({ list }: NoteGroupsProps) {
  const fmt = useFormatters();
  const t = useTranslations('notes');
  const { days, handleMove, setEditOpen, setDeleting } = list;

  function dayTitle({ key, name }: NoteDay) {
    return name ? t(`days.${name}`) : fmt.date(key);
  }

  return (
    <AnimatePresence initial={false}>
      {days.map((day) => (
        <motion.div key={day.key} {...LIST_COLLAPSE}>
          <DayHeading>{dayTitle(day)}</DayHeading>
          <ul aria-label={dayTitle(day)} className="pb-4">
            <AnimatePresence initial={false}>
              {day.notes.map((note) => (
                <motion.li key={note.id} {...LIST_COLLAPSE}>
                  <div className="pb-2">
                    <NoteCard
                      note={note}
                      onMove={() => void handleMove(note)}
                      onEdit={() => setEditOpen(note, true)}
                      onDelete={() => setDeleting(note)}
                    />
                  </div>
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
        </motion.div>
      ))}
    </AnimatePresence>
  );
}
