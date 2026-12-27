interface HatchProps {
  id: string;
  // `loss` for what is owed, `ink` for what went out.
  tone: 'loss' | 'ink';
}

// What is taken away is always striped, so it never rests on its colour alone.
export function Hatch({ id, tone }: HatchProps) {
  return (
    <pattern
      id={id}
      width="6.5"
      height="6.5"
      patternUnits="userSpaceOnUse"
      patternTransform="rotate(35)"
    >
      <rect width="2" height="6.5" className="af-hatch" data-tone={tone} />
    </pattern>
  );
}
