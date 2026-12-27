interface LetterProps {
  // Its three notches close up below about 48 px, so only a large one has them.
  isNotched?: boolean;
}

/*
 * The r of the name, built as an instrument: the stem is a staff, the arm is the level. It is the font's
 * own stem and x-height, so it reads as the first letter of the word.
 */
export function Letter({ isNotched = false }: LetterProps) {
  return (
    <svg aria-hidden viewBox="0 0 22 32" className="af-letter">
      <path
        className="af-letter-stem"
        d={
          isNotched
            ? 'M0 0h8.2v32H0v-3.6h3.8v-2.4H0v-4.2h3.8v-2.4H0v-4.2h3.8v-2.4H0z'
            : 'M0 0h8.2v32H0z'
        }
      />
      <path
        className="af-letter-arm"
        d="M8.2 15.5C8.4 9.7 11.4 7.4 16 7.4h6V0h-6C12.6 0 9.9 1.3 8.2 4z"
      />
    </svg>
  );
}
