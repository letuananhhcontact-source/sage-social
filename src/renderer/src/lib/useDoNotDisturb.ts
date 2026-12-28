import { useEffect, useState } from 'react';

const ASK_EVERY_MS = 60_000;

/** Whether Windows keeps notifications off the screen. It does not tell when that changes. */
export function useDoNotDisturb(): boolean {
  const [active, setActive] = useState(false);
  useEffect(() => {
    const ask = (): void => {
      void window.sageApi.isDoNotDisturb().then(setActive, () => {});
    };
    ask();
    const timer = setInterval(ask, ASK_EVERY_MS);
    window.addEventListener('focus', ask);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', ask);
    };
  }, []);
  return active;
}
