'use client';

import { useRef, useState } from 'react';
import { FileUp, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { cn } from '@repo/ui/lib';
import type { DataTypeKey } from '@/app/(protected)/data/_components/import-section';
import { InlineLink } from '@/components/inline-link';

const ACCEPT = '.csv,.tsv,.xlsx';

// Downloadable starter template per importable entity — keyed by the entity type, so an entity added to
// DATA_TYPES without a template fails the type check instead of silently offering the investments one.
const TEMPLATE_HREFS: Record<DataTypeKey, string> = {
  investments: '/templates/investments-import-template.csv',
  expenses: '/templates/expenses-import-template.csv',
  income: '/templates/income-import-template.csv',
  snapshots: '/templates/snapshots-import-template.csv',
  transactions: '/templates/transactions-import-template.csv',
};

interface FileStepProps {
  entity: DataTypeKey;
  onSelect: (file: File) => void;
  loading: boolean;
}

export function FileStep({ entity, onSelect, loading }: FileStepProps) {
  const t = useTranslations('data');
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  function handleFiles(files: FileList | null) {
    const file = files?.[0];
    if (file) onSelect(file);
  }

  return (
    <div className="flex flex-col items-start gap-y-3">
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          handleFiles(e.dataTransfer.files);
        }}
        disabled={loading}
        className={cn(
          'group/dropzone flex flex-col items-center justify-center w-full p-10 gap-y-3 border-2 border-dashed rounded-xl outline-none transition-colors duration-200',
          // Focus-visible mirrors hover's brand border but without the bg tint (and no ring), so the
          // keyboard cue is clearly present yet distinct from the hover state.
          'hover:border-brand-interactive hover:bg-brand-subtle/40 focus-visible:border-brand-interactive disabled:opacity-50 disabled:pointer-events-none',
          dragging ? 'border-brand-interactive bg-brand-subtle/40' : 'border-border',
        )}
      >
        {loading ? (
          <Loader2 className="size-8 text-muted-foreground animate-spin" />
        ) : (
          // Icon tints to the brand buttons' colour on hover (animated both ways) — an extra hover-only cue
          // on top of the bg tint, so hover reads even more distinct from focus.
          <FileUp className="size-8 text-muted-foreground transition-colors duration-200 group-hover/dropzone:text-brand" />
        )}
        <span className="text-paragraph-sm-medium">
          {loading ? t('import.upload.loading') : t('import.upload.cta')}
        </span>
        <span className="text-paragraph-xs text-muted-foreground">
          {t('import.upload.formats')}
        </span>
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT}
          className="hidden"
          onChange={(e) => handleFiles(e.target.files)}
        />
      </button>

      <InlineLink
        href={TEMPLATE_HREFS[entity]}
        color="link"
        download
        className="text-paragraph-xs-medium"
      >
        {t('import.upload.template')}
      </InlineLink>
    </div>
  );
}
