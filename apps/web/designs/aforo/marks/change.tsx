interface ChangeMarkProps {
  value: number;
}

// Up or down, for whoever does not see the colour. Nothing when it did not move.
export function ChangeMark({ value }: ChangeMarkProps) {
  if (value === 0) return null;
  return <i aria-hidden className="af-change-mark" data-tone={value > 0 ? 'up' : 'down'} />;
}
