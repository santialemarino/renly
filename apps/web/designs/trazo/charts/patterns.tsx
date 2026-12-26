interface HatchProps {
  id: string;
  // `red` for what is owed or spent, `pencil` for what is worked out.
  tone: 'red' | 'pencil' | 'line';
}

// Pencil strokes at 45 degrees, for a face that is not solid.
export function Hatch({ id, tone }: HatchProps) {
  return (
    <pattern
      id={id}
      width="6"
      height="6"
      patternUnits="userSpaceOnUse"
      patternTransform="rotate(45)"
    >
      <path d="M0 0V6" className="tz-hatch" data-tone={tone} />
    </pattern>
  );
}
