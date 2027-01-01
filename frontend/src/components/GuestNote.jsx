import { useSession } from '../hooks/useSession';
import { t, tx } from '../i18n';

// For someone using the app without an account: what they keep here (their
// Salah log, challenges, charity, saved duas) is on this device and nowhere
// else, and signing in is how it is backed up. One quiet line at the end of
// the pages that hold such data; nothing for a signed-in reader.
export default function GuestNote() {
  const { isLoggedIn } = useSession();
  if (isLoggedIn !== false) return null;
  return (
    <p className="guest-note">
      <span className="material-symbols-rounded" aria-hidden="true">lock</span>
      <span>
        {tx('Kept on this device only. {link} to back it up and use it on your other devices.', {
          link: <a href="/login">{t('Sign in')}</a>,
        })}
      </span>
    </p>
  );
}
