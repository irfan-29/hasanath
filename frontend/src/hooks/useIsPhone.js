import { useEffect, useState } from 'react';

// True on a phone-sized screen (600px wide or less), where choices open as a
// sheet from the bottom instead of a small menu under the field.
const QUERY = '(max-width: 600px)';

export function useIsPhone() {
  const [phone, setPhone] = useState(() => typeof window !== 'undefined' && window.matchMedia(QUERY).matches);
  useEffect(() => {
    const mq = window.matchMedia(QUERY);
    const update = () => setPhone(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  return phone;
}
