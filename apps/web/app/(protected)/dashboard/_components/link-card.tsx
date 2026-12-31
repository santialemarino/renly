import Link from 'next/link';
import type { LucideIcon } from 'lucide-react';

import { Card } from '@repo/ui/components';

interface LinkCardProps {
  href: string;
  icon: LucideIcon;
  label: string;
  hint: string;
}

export function LinkCard({ href, icon: Icon, label, hint }: LinkCardProps) {
  return (
    <Link href={href} className="group/link focus-visible:outline-none">
      <Card
        compact
        className="h-full cursor-pointer transition-[border-color,box-shadow] duration-200 hover:border-brand/50 group-focus-visible/link:border-ring group-focus-visible/link:ring-3 group-focus-visible/link:ring-ring-glow group-focus-visible/link:focus-line-contrast"
      >
        <Icon className="size-5 text-brand group-focus-visible/link:animate-focus-bump-soft" />
        <span className="text-paragraph-sm-medium">{label}</span>
        <span className="text-paragraph-xs text-muted-foreground">{hint}</span>
      </Card>
    </Link>
  );
}
