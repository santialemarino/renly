import type { ReactNode } from 'react';

interface DayHeadingProps {
  children: ReactNode;
}

// The day a group of tasks or notes goes under.
export function DayHeading({ children }: DayHeadingProps) {
  return (
    <h3 className="pb-2 text-paragraph-sm-medium text-muted-foreground first-letter:uppercase">
      {children}
    </h3>
  );
}
