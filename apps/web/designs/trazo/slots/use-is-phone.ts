'use client';

import { useEffect, useState } from 'react';

// Where this design's phone layouts end, the same width as in its stylesheets.
const PHONE_QUERY = '(max-width: 599px)';

export function useIsPhone() {
  const [isPhone, setIsPhone] = useState(false);

  useEffect(() => {
    const query = window.matchMedia(PHONE_QUERY);
    const update = () => setIsPhone(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  return isPhone;
}
