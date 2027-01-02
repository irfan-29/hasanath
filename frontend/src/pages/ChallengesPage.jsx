import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  challenges as api,
  friendChallenges as sharedApi,
  friends as friendsApi,
} from '../services/api';
import { useConfirm } from '../components/ConfirmProvider';
import { useToast, useErrorToast } from '../components/ToastProvider';
import { celebrate } from '../services/celebrate';
import { useSession } from '../hooks/useSession.jsx';
import { personName, personHandle } from '../utils/personalization';
import Loader from '../components/Loader';
import GuestNote from '../components/GuestNote';
import Avatar from '../components/Avatar';
import DateField from '../components/DateField';
import FormSelect from '../components/FormSelect';
import { t, locale, tx, tn, txn } from '../i18n';
import { useRememberedTab } from '../hooks/useRememberedTab';

// Shared-challenge days are ISO keys chosen by the server. Parsing at noon
// keeps a key on the same calendar day wherever the browser sits, and the day
// strip only ever renders keys the server sent, so the client never decides
// what can be marked.
const isoDay = (date = new Date()) => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const parseDay = (key) => new Date(`${key}T12:00:00`);
const shortDay = (key) => parseDay(key).toLocaleDateString(locale('en-US'), { weekday: 'short' });
const dayNumber = (key) => parseDay(key).getDate();
const dayFull = (key) => parseDay(key).toLocaleDateString(locale('en-US'), {
  weekday: 'long', month: 'short', day: 'numeric',
});

const DAY_MS = 24 * 60 * 60 * 1000;
const shiftKey = (key, days) => {
  const date = parseDay(key);
  date.setDate(date.getDate() + days);
  return isoDay(date);
};
const daysBetweenKeys = (start, end) => Math.round((parseDay(end) - parseDay(start)) / DAY_MS);
// A challenge may start today or up to six days ago: those are the days a
// check-in can still repair. Future starts are allowed because the card simply
// waits for its first day.
const earliestStartKey = () => shiftKey(isoDay(), -6);
const formatWindowDay = (key) => parseDay(key).toLocaleDateString(locale('en-GB'), {
  day: 'numeric', month: 'short', year: 'numeric',
});
const PERIOD_OPTIONS = [
  { value: '10', label: t('10 days') },
  { value: '30', label: t('30 days') },
  { value: '90', label: t('90 days') },
  { value: 'custom', label: t('Custom end date') },
];
// The last day of a preset window. Ten days from the 11th is the 20th, so the
// start day counts as day one.
const windowEnd = (start, period) => (
  !start || period === 'custom' ? '' : shiftKey(start, Number(period) - 1)
);
const DATE_ERROR_MESSAGES = {
  'invalid-start': t('Pick a valid start date.'),
  'start-too-old': 'A challenge can start today or up to 6 days ago.',
  'invalid-period': t('Choose a 10, 30 or 90 day period, or a custom end date.'),
  'invalid-end': t('Pick a valid end date.'),
  'end-before-start': t('The end date cannot be before the start date.'),
  'end-in-past': t('The end date cannot be in the past.'),
  'period-too-long': t('That challenge is too long.'),
  'not-supported': t('This challenge has no window to edit.'),
  'invalid-target': t('Choose between 1 and 50 ayahs a day.'),
  'read-required': 'A reading challenge completes when you read, not from a checkbox.',
};

// The later of two ISO keys, used as a date picker's lower bound.
const laterKey = (a, b) => (a && b ? (a > b ? a : b) : a || b || '');

// Mirrors the server's start-date rule: the same seven-day window a new
// challenge gets, and never after the end date it will be stored with. A later
// start deletes the check-ins that fall before it, which the form warns about.
function validateStartEdit(startDate, endDate) {
  if (!startDate) return t('Pick a start date.');
  if (startDate < earliestStartKey()) return 'A challenge can start today or up to 6 days ago.';
  if (endDate && startDate > endDate) return t('The start date cannot be after the end date.');
  return '';
}

// Mirrors the server's end rules. A finished challenge is normally extended,
// which is why a new end date must be today or later - shortening into the past
// would hide days people already logged.
function validateEndEdit(startDate, endDate, noEnd) {
  if (noEnd) return '';
  if (!endDate) return 'Pick an end date, or tick “No end date”.';
  if (startDate && endDate < startDate) return t('The end date cannot be before the start date.');
  if (endDate < isoDay()) return t('The end date cannot be in the past.');
  if (startDate && daysBetweenKeys(startDate, endDate) > 3660) return t('That challenge is too long.');
  return '';
}

// A date the user can read but not move. Rendered with the same .app-field shell
// as DateField so a locked start date sits in the grid without looking broken.
function LockedDateField({ id, label, value }) {
  return (
    <div className="app-field app-field--locked">
      <label className="app-field-label" htmlFor={id}>{label}</label>
      <input
        id={id}
        className="app-field-control"
        type="text"
        value={formatWindowDay(value)}
        readOnly
      />
      <span className="app-field-icon material-symbols-rounded" aria-hidden="true">lock</span>
    </div>
  );
}

// The same window line on personal and friends' cards, so a challenge reads the
// same wherever it appears.
function ChallengeWindowLine({ startDate, endDate, status, daysRemaining }) {
  if (!startDate && !endDate) return null;
  let state = '';
  if (status === 'upcoming') state = t('Not started');
  else if (status === 'ended') state = 'Ended';
  else if (typeof daysRemaining === 'number') {
    state = daysRemaining <= 1 ? t('Last day') : t('{daysRemaining} days left', { daysRemaining });
  }
  const tone = status === 'ended' ? ' is-ended' : status === 'upcoming' ? ' is-upcoming' : '';
  return (
    <p className="challenge-window">
      <span className="material-symbols-rounded" aria-hidden="true">calendar_month</span>
      <span className="challenge-window-dates">
        {startDate ? formatWindowDay(startDate) : '—'}
        {endDate
          ? ` – ${formatWindowDay(endDate)}`
          : (startDate ? t(' – no end date') : '')}
      </span>
      {state && <span className={`challenge-window-state${tone}`}>{state}</span>}
    </p>
  );
}

// Markup mirrors views/challenges.ejs so the shared stylesheet applies.
export default function ChallengesPage() {
  const { isLoggedIn, username } = useSession();
  const ask = useConfirm();
  const toast = useToast();
  const [list, setList] = useState([]);
  const [canManage, setCanManage] = useState(false);
  const [loading, setLoading] = useState(true);
  // Each personal card checks in on its own, so the busy id identifies the card
  // being written rather than blocking the whole page.
  const [checkinBusy, setCheckinBusy] = useState('');
  const [editing, setEditing] = useState(null);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  // Challenges that could not be loaded are said in the page, under the
  // tabs. What a tap or a form could not do is a popup: the strip it used to
  // be sat above the list, out of sight from a challenge further down.
  const [loadError, setLoadError] = useState('');
  const setError = useErrorToast();

  // Shared-with-friends state. Kept apart from the personal list because it is
  // served by a different document and can fail without taking the page down.
  const [friendList, setFriendList] = useState([]);
  const [sharedChallenges, setSharedChallenges] = useState([]);
  const [sharedBusy, setSharedBusy] = useState('');
  const [sharedLoadError, setSharedLoadError] = useState('');
  const setSharedError = useErrorToast();
  // The page is split the same way the profile is: your own streaks, and the
  // ones you share. The active tab also decides what a new challenge becomes.
  // Opens on the tab last used (mine or with friends), unless the link names
  // one (?tab=friends from a friend-challenge reminder).
  const [searchParams] = useSearchParams();
  const [tab, setTab] = useRememberedTab('challenges', ['self', 'friends'], 'self', searchParams.get('tab') || '');
  const linkedTab = searchParams.get('tab');
  useEffect(() => {
    if (linkedTab === 'self' || linkedTab === 'friends') setTab(linkedTab);
  }, [linkedTab, setTab]);
  const [selectedFriends, setSelectedFriends] = useState([]);
  // One-time challenges skip streak math and land under a hidden
  // "Completed" tab once they are done, so a single task can be reused
  // without cluttering the active list.
  const [oneTimeChallenge, setOneTimeChallenge] = useState(false);
  // A challenge is either a manual habit (the original checkbox) or a Qur'an
  // reading challenge, which the reader counts one ayah at a time.
  const [kind, setKind] = useState('manual');
  const [dailyTarget, setDailyTarget] = useState('5');
  // The daily target shown while editing an existing reading challenge.
  const [editTarget, setEditTarget] = useState('5');
  // The window for a new challenge. Preset periods produce an end date on the
  // server; "custom" sends the chosen end date instead.
  const [startDate, setStartDate] = useState(isoDay());
  const [period, setPeriod] = useState('30');
  const [endDate, setEndDate] = useState('');
  // Open-ended challenge: no end date at all, so it never reaches "Ended".
  const [noEnd, setNoEnd] = useState(false);
  const [dateError, setDateError] = useState('');
  // The end date and the start date are the parts of an existing challenge's
  // window that can move. A later start drops the check-ins before it, so the
  // form warns before saving.
  const [editStartDate, setEditStartDate] = useState('');
  const [editEndDate, setEditEndDate] = useState('');
  const [editNoEnd, setEditNoEnd] = useState(false);
  // Editing a shared challenge adds late friends; only the creator sees it.
  const [editingShared, setEditingShared] = useState(null);
  const [sharedDraft, setSharedDraft] = useState('');
  const [sharedSelected, setSharedSelected] = useState([]);
  const [sharedEndDate, setSharedEndDate] = useState('');
  const [sharedNoEnd, setSharedNoEnd] = useState(false);
  const [sharedTarget, setSharedTarget] = useState('5');
  const [sharedDateError, setSharedDateError] = useState('');
  const [sharedSaving, setSharedSaving] = useState(false);
  const [completedOpen, setCompletedOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await api.list();
      setList(data.challenges || []);
      setCanManage(Boolean(data.canManage));
      setLoadError('');
    } catch (err) {
      setLoadError(t('Could not load your challenges.'));
    } finally {
      setLoading(false);
    }
  }, []);

  const loadShared = useCallback(async () => {
    try {
      const [friends, shared] = await Promise.all([
        friendsApi.list(),
        sharedApi.list(),
      ]);
      setFriendList(friends.friends || []);
      setSharedChallenges(shared.challenges || []);
      setSharedLoadError('');
    } catch (err) {
      // The friends module is additive: a failure must not hide personal
      // challenges that loaded fine.
      setSharedLoadError(t('Could not load your friends’ challenges.'));
    }
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (isLoggedIn) loadShared();
  }, [isLoggedIn, loadShared]);

  // isLoggedIn is null until /api/session resolves. Rendering the list during
  // that window showed signed-out visitors "No challenges yet" instead of the
  // sign-in gate - the empty state silently answered a question the page had
  // not been told yet. Wait rather than guess.
  if (isLoggedIn === null) {
    return (
      <>
        <div className="page-header">
          <h1>{t('Challenges')}</h1>
          <p>{t('Build habits and track your streaks')}</p>
        </div>
        <Loader variant="inline" label={t('Loading challenges')} />
      </>
    );
  }

  if (loading) {
    return (
      <>
        <div className="page-header">
          <h1>{t('Challenges')}</h1>
          <p>{t('Build habits and track your streaks')}</p>
        </div>
        <Loader variant="inline" label={t('Loading challenges')} />
      </>
    );
  }

  // A personal check-in names one card and (optionally) one day. The server
  // owns the 7-day window, so a 400 here is always the window message.
  async function checkinSelf(challenge, day) {
    const forToday = !day || day === isoDay();
    const id = String(challenge._id);
    setCheckinBusy(id);
    setError('');
    try {
      const result = await api.checkin(id, day);
      setList(result.challenges || []);
      if (result.checkedIn) {
        toast(forToday ? t('Checked in for today') : t('Logged for {dayFull}', { dayFull: dayFull(day) }));
        if (forToday) {
          const mine = (result.challenges || []).find((entry) => String(entry._id) === id);
          celebrate(`checkin:${id}`, { size: 'small', streak: mine?.currentStreak });
        }
      } else {
        toast(forToday ? t('Today’s check-in removed') : t('Removed {dayFull}', { dayFull: dayFull(day) }), { kind: 'delete' });
      }
    } catch (err) {
      setError(err.status === 400
        ? t('That day is outside the 7-day check-in window.')
        : t('Could not save that check-in.'));
    } finally {
      setCheckinBusy('');
    }
  }

  // One-time tasks are a single completion, not a streak, but they still go
  // through the same per-card route so no other challenge is reset.
  async function completeOneTime(challenge) {
    const id = String(challenge._id);
    setCheckinBusy(id);
    setError('');
    try {
      const result = await api.checkin(id);
      setList(result.challenges || []);
      if (result.checkedIn) {
        setCompletedOpen(true);
        toast(t('Task completed'));
        celebrate(`task:${id}`, { size: 'small' });
      } else {
        toast(t('Task reopened'), { kind: 'delete' });
      }
    } catch (err) {
      setError(t('Could not update that task.'));
    } finally {
      setCheckinBusy('');
    }
  }

  // Reset the create form's window whenever it opens, closes or switches tabs.
  function resetWindow() {
    setStartDate(isoDay());
    setPeriod('30');
    setEndDate('');
    setNoEnd(false);
    setDateError('');
    setOneTimeChallenge(false);
    setKind('manual');
    setDailyTarget('5');
  }

  function chooseStartDate(next) {
    setStartDate(next);
    setDateError('');
    // Keep a custom end from landing before the new start.
    if (period === 'custom' && endDate && endDate < next) setEndDate(next);
  }

  function choosePeriod(next) {
    setPeriod(next);
    // Picking a period means the challenge should have an end date again.
    setNoEnd(false);
    setDateError('');
    // A custom window needs a concrete date to edit, so seed it with the same
    // 30-day default the preset offers.
    if (next === 'custom' && !endDate) setEndDate(shiftKey(startDate, 29));
  }

  // Mirrors the server's rules so the user sees the problem before a request.
  function validateWindow() {
    if (!startDate) return t('Pick a start date.');
    if (startDate < earliestStartKey()) return 'A challenge can start today or up to 6 days ago.';
    if (noEnd) return '';
    if (period === 'custom') {
      if (!endDate) return 'Pick an end date, or tick “No end date”.';
      if (endDate < startDate) return t('The end date cannot be before the start date.');
      if (daysBetweenKeys(startDate, endDate) > 3660) return t('That challenge is too long.');
    }
    return '';
  }

  async function create() {
    const name = draft.trim();
    if (!name) return;
    const withFriends = tab === 'friends';
    if (withFriends && selectedFriends.length === 0) return;

    // A reading challenge is counted from the reader. Personal and shared
    // challenges both use a daily target; a shared one applies to everyone.
    const reading = kind === 'quran';
    if (reading) {
      const parsed = Number(dailyTarget);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 50) {
        setDateError(t('Choose between 1 and 50 ayahs a day.'));
        return;
      }
    }

    // One-time tasks are a checkbox, not a streak, so they have no window.
    const noWindow = !withFriends && !reading && oneTimeChallenge;
    if (!noWindow) {
      const invalid = validateWindow();
      if (invalid) {
        setDateError(invalid);
        return;
      }
    }
    const windowPayload = noWindow
      ? {}
      : {
          startDate,
          period: noEnd ? 'none' : period,
          ...(noEnd ? {} : { ...(period === 'custom' ? { endDate } : {}) }),
        };

    setSaving(true);
    setError('');
    setSharedError('');
    setDateError('');
    try {
      if (withFriends) {
        await sharedApi.create({
          name,
          friends: selectedFriends,
          ...(reading ? { kind: 'quran', dailyTarget: Number(dailyTarget) } : {}),
          ...windowPayload,
        });
        toast(reading
          ? tn(selectedFriends.length, 'Reading challenge sent to {n} friend', 'Reading challenge sent to {n} friends')
          : tn(selectedFriends.length, 'Challenge sent to {n} friend', 'Challenge sent to {n} friends'));
      } else {
        await api.create({
          name,
          oneTime: reading ? false : oneTimeChallenge,
          ...(reading ? { kind: 'quran', dailyTarget: Number(dailyTarget) } : {}),
          ...windowPayload,
        });
        setOneTimeChallenge(false);
        toast(reading ? t('Reading challenge added') : t('Challenge added'));
      }
      setDraft('');
      setEditing(null);
      setSelectedFriends([]);
      resetWindow();
      if (withFriends) await loadShared();
      else await load();
    } catch (err) {
      const message = err.status === 400 && err.body && DATE_ERROR_MESSAGES[err.body.error];
      if (message) {
        setDateError(message);
      } else if (withFriends) {
        setSharedError(t('Could not send that challenge.'));
      } else {
        setError(t('Could not add that challenge.'));
      }
    } finally {
      setSaving(false);
    }
  }

  // Seed the window editors from the challenge itself.
  function startEdit(challenge) {
    setEditing(String(challenge._id));
    setDraft(challenge.challenge);
    setEditStartDate(challenge.startDate || '');
    setEditEndDate(challenge.endDate || '');
    setEditNoEnd(Boolean(challenge.startDate) && !challenge.endDate);
    setEditTarget(String(challenge.dailyTarget || 5));
    setDateError('');
  }

  async function saveEdit() {
    const name = draft.trim();
    if (!name || !editing) return;

    // Only send the window when it actually changed: renaming a challenge that
    // ended in the past must not trip the "no past end date" rule.
    const target = editingTarget;
    const windowEditable = Boolean(target && !target.oneTime && target.startDate);
    const storedEnd = (target && target.endDate) || '';
    const storedOpen = windowEditable && !storedEnd;
    const startChanged = windowEditable && editStartDate !== target.startDate;
    const endChanged = windowEditable
      && (editNoEnd !== storedOpen || (!editNoEnd && editEndDate !== storedEnd));
    // When only the start moves, the stored end date stays as it is - including
    // one in the past, which is why the end rules are skipped in that case.
    const endForStart = endChanged ? (editNoEnd ? '' : editEndDate) : storedEnd;

    if (startChanged) {
      const invalid = validateStartEdit(editStartDate, endForStart);
      if (invalid) {
        setDateError(invalid);
        return;
      }
    }

    if (endChanged) {
      const invalid = validateEndEdit(editStartDate, editEndDate, editNoEnd);
      if (invalid) {
        setDateError(invalid);
        return;
      }
    }

    const window = {};
    if (startChanged) window.startDate = editStartDate;
    if (endChanged) {
      window.endDate = editNoEnd ? '' : editEndDate;
      window.noEnd = editNoEnd;
    }

    // A reading challenge can move its daily target without touching the
    // window or the streak already earned.
    const targetEditable = Boolean(target && target.kind === 'quran');
    const targetChanged = targetEditable && String(editTarget) !== String(target.dailyTarget || '');
    if (targetChanged) {
      const parsed = Number(editTarget);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 50) {
        setDateError(t('Choose between 1 and 50 ayahs a day.'));
        return;
      }
      window.dailyTarget = parsed;
    }

    setSaving(true);
    setDateError('');
    try {
      await api.rename(editing, name, (startChanged || endChanged || targetChanged) ? window : undefined);
      setEditing(null);
      setDraft('');
      await load();
      toast(startChanged || endChanged || targetChanged ? t('Challenge updated') : t('Challenge renamed'));
    } catch (err) {
      const message = err.status === 400 && err.body && DATE_ERROR_MESSAGES[err.body.error];
      if (message) setDateError(message);
      else setError(t('Could not update that challenge.'));
    } finally {
      setSaving(false);
    }
  }

  async function remove(id) {
    // Same confirmation the EJS form used, so the destructive action is never
    // one stray click away - now as an in-app dialog instead of a browser
    // alert, which the installed app cannot show.
    const ok = await ask({
      title: t('Delete this challenge?'),
      message: t('Its check-in history goes with it.'),
      confirmLabel: t('Delete'),
      danger: true
    });
    if (!ok) return;
    try {
      await api.remove(id);
      await load();
      toast(t('Challenge deleted'), { kind: 'delete' });
    } catch (err) {
      setError(t('Could not delete that challenge.'));
    }
  }

  // ---- Shared challenges ---------------------------------------------------

  async function respondShared(challenge, action) {
    setSharedBusy(challenge.id);
    setSharedError('');
    try {
      const result = await sharedApi.respond(challenge.id, action);
      if (action === 'decline') {
        setSharedChallenges((current) => current.filter((entry) => entry.id !== challenge.id));
        toast(t('Invitation declined'), { kind: 'delete' });
      } else {
        setSharedChallenges((current) => current.map((entry) => (
          entry.id === challenge.id ? result.challenge : entry
        )));
        toast(t('Challenge joined'));
      }
    } catch (err) {
      setSharedError(t('Could not update that invitation.'));
    } finally {
      setSharedBusy('');
    }
  }

  async function checkinShared(challenge, date) {
    const forToday = !date || date === isoDay();
    setSharedBusy(challenge.id);
    setSharedError('');
    try {
      const result = await sharedApi.checkin(challenge.id, date);
      setSharedChallenges((current) => current.map((entry) => (
        entry.id === challenge.id ? result.challenge : entry
      )));
      if (result.checkedIn) {
        toast(forToday ? t('Checked in for today') : t('Logged for {dayFull}', { dayFull: dayFull(date) }));
        if (forToday) celebrate(`checkin:shared-${challenge.id}`, { size: 'small', streak: result.challenge?.me?.currentStreak });
      } else {
        toast(forToday ? t('Today’s check-in removed') : t('Removed {dayFull}', { dayFull: dayFull(date) }), { kind: 'delete' });
      }
    } catch (err) {
      setSharedError(err.status === 400
        ? t('That day is outside the 7-day check-in window.')
        : t('Could not save that check-in.'));
    } finally {
      setSharedBusy('');
    }
  }

  async function removeShared(challenge) {
    const deleting = challenge.creator.username === username;
    const ok = await ask({
      title: deleting ? t('Delete this challenge?') : t('Leave this challenge?'),
      message: deleting
        ? t('It disappears for everyone and its streaks go with it.')
        : t('Your streak in this challenge goes with you.'),
      confirmLabel: deleting ? t('Delete') : t('Leave'),
      danger: true
    });
    if (!ok) return;

    setSharedBusy(challenge.id);
    setSharedError('');
    try {
      await sharedApi.remove(challenge.id);
      setSharedChallenges((current) => current.filter((entry) => entry.id !== challenge.id));
      toast(deleting ? t('Challenge deleted') : t('You left the challenge'), { kind: 'delete' });
    } catch (err) {
      setSharedError(t('Could not update that challenge.'));
    } finally {
      setSharedBusy('');
    }
  }

  function startEditShared(challenge) {
    setEditingShared(challenge.id);
    setSharedDraft(challenge.name);
    setSharedSelected([]);
    setSharedEndDate(challenge.endDate || '');
    setSharedNoEnd(Boolean(challenge.startDate) && !challenge.endDate);
    setSharedTarget(String(challenge.dailyTarget || 5));
    setSharedDateError('');
    setSharedError('');
  }

  function cancelSharedEdit() {
    setEditingShared(null);
    setSharedDraft('');
    setSharedSelected([]);
    setSharedTarget('5');
    setSharedDateError('');
  }

  function toggleSharedFriend(handle) {
    setSharedSelected((current) => (
      current.includes(handle)
        ? current.filter((entry) => entry !== handle)
        : [...current, handle]
    ));
  }

  async function saveSharedEdit(challenge) {
    const name = sharedDraft.trim();
    if (!name) return;

    // Same rule as a personal challenge: the start is locked, so the window is
    // only sent when the end date actually moved. Renaming an old challenge
    // that ended in the past stays possible.
    const windowEditable = Boolean(challenge.startDate);
    const storedEnd = challenge.endDate || '';
    const storedOpen = windowEditable && !storedEnd;
    const windowChanged = windowEditable
      && (sharedNoEnd !== storedOpen || (!sharedNoEnd && sharedEndDate !== storedEnd));

    if (windowChanged) {
      const invalid = validateEndEdit(challenge.startDate, sharedEndDate, sharedNoEnd);
      if (invalid) {
        setSharedDateError(invalid);
        return;
      }
    }

    const invitedCount = sharedSelected.length;
    // A reading challenge can move its daily target without touching the
    // window or the streak already earned.
    const targetChanged = challenge.kind === 'quran'
      && String(sharedTarget) !== String(challenge.dailyTarget || '');
    if (targetChanged) {
      const parsed = Number(sharedTarget);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 50) {
        setSharedDateError(t('Choose between 1 and 50 ayahs a day.'));
        return;
      }
    }

    setSharedSaving(true);
    setSharedError('');
    setSharedDateError('');
    try {
      const result = await sharedApi.update(challenge.id, {
        name,
        friends: sharedSelected,
        ...(targetChanged ? { dailyTarget: Number(sharedTarget) } : {}),
        ...(windowChanged
          ? { endDate: sharedNoEnd ? '' : sharedEndDate, noEnd: sharedNoEnd }
          : {}),
      });
      setSharedChallenges((current) => current.map((entry) => (
        entry.id === challenge.id ? result.challenge : entry
      )));
      cancelSharedEdit();
      toast(invitedCount > 0
        ? tn(invitedCount, 'Challenge updated · {n} invite sent', 'Challenge updated · {n} invites sent')
        : t('Challenge updated'));
    } catch (err) {
      const message = err.status === 400 && err.body && DATE_ERROR_MESSAGES[err.body.error];
      if (message) setSharedDateError(message);
      else setSharedError(err.status === 400
        ? t('Give the challenge a name before saving.')
        : t('Could not update that challenge.'));
    } finally {
      setSharedSaving(false);
    }
  }

  function toggleFriend(handle) {
    setSelectedFriends((current) => (
      current.includes(handle)
        ? current.filter((entry) => entry !== handle)
        : [...current, handle]
    ));
  }

  function selectTab(next) {
    if (next === tab) return;
    setTab(next);
    // An editor opened for one kind of challenge does not belong in the other.
    setEditing(null);
    setDraft('');
    setSelectedFriends([]);
    setEditingShared(null);
    setSharedDraft('');
    setSharedSelected([]);
    setSharedTarget('5');
    resetWindow();
    setError('');
    setSharedError('');
  }

  const selfTasks = list.filter((item) => item.kind !== 'shared');
  const activeTasks = selfTasks.filter((item) => !item.oneTime || !item.completed);
  const completedTasks = selfTasks.filter((item) => item.oneTime && item.completed);

  const bestCurrent = list.reduce((best, item) => Math.max(best, Number(item.currentStreak) || 0), 0);
  const bestEver = list.reduce((best, item) => Math.max(best, Number(item.maxStreak ?? item.currentStreak) || 0), 0);
  const activeCount = list.filter((item) => (Number(item.currentStreak) || 0) > 0).length;

  const creating = editing === '__new__';
  // The record behind an open edit panel, so the form can show its locked start
  // date and the end date it currently ends on.
  const editingTarget = creating || !editing
    ? null
    : list.find((item) => String(item._id) === String(editing)) || null;

  // Moving the start later pushes earlier check-ins outside the challenge and
  // the server deletes them, so the form counts them for its warning.
  const editStartMoved = Boolean(
    editingTarget && editStartDate && editingTarget.startDate
    && editStartDate > editingTarget.startDate
  );
  const editDroppedCheckins = editStartMoved
    ? (editingTarget.history || []).filter((day) => day && day < editStartDate).length
    : 0;

  return (
    <>
      <div className="page-header page-header-with-action challenges-header">
        <div>
          <h1>{t('Challenges')}</h1>
          <p>{t('Build habits and track your streaks')}</p>
        </div>
        <Link className="btn btn-outline" to="/stats/challenges">
          <span className="material-symbols-rounded" aria-hidden="true" data-icon="bar_chart">bar_chart</span>
          {t('View detailed stats')}
        </Link>
      </div>

      <div className="challenge-tabs" role="tablist" aria-label={t('Challenge type')}>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'self'}
          className={`challenge-tab${tab === 'self' ? ' is-active' : ''}`}
          onClick={() => selectTab('self')}
        >
          <span className="material-symbols-rounded" aria-hidden="true">task_alt</span>
          {tx('My challenges{part}', {
  part: <span className="challenge-tab-count">{list.length}</span>,
})}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'friends'}
          className={`challenge-tab${tab === 'friends' ? ' is-active' : ''}`}
          onClick={() => selectTab('friends')}
        >
          <span className="material-symbols-rounded" aria-hidden="true">group</span>
          {tx('Friends{part}', {
  part: <span className="challenge-tab-count">{sharedChallenges.length}</span>,
})}
        </button>
      </div>


      {tab === 'self' && list.length > 0 && (
        <div className="challenge-consistency">
          <div className="challenge-consistency-head">
            <span className="challenge-consistency-eyebrow">{t('Consistency')}</span>
            <span className="challenge-consistency-pill">
              {tn(bestEver, '{n} day best', '{n} days best')}
            </span>
          </div>
          <div className="challenge-consistency-body">
            <span className="challenge-consistency-flame material-symbols-rounded" aria-hidden="true">
              local_fire_department
            </span>
            <div className="challenge-consistency-copy">
              <strong>{bestCurrent}</strong>
              <span>{t('day streak')}</span>
            </div>
            {/* On a phone the way to the stats sits at the end of this line
                (see styles.css), where the Salah page has it too; the wide
                button in the page header is for larger screens. */}
            <Link className="btn btn-outline btn-sm challenge-consistency-stats" to="/stats/challenges">
              <span className="material-symbols-rounded" aria-hidden="true" data-icon="bar_chart">bar_chart</span>
              {t('View stats')}
            </Link>
            <div className="challenge-consistency-meta">
              <span className="challenge-consistency-best">
                {tn(bestEver, '{n} day best', '{n} days best')}
              </span>
              <span>{tn(list.length, '{n} challenge', '{n} challenges')}</span>
              <span>{tx('{activeCount} active', {
  activeCount: activeCount,
})}</span>
            </div>
          </div>
          <p className="challenge-consistency-hint">{t('Small and steady beats big and brief.')}</p>
        </div>
      )}

      {tab === 'self' && canManage && (
        <div className="post-actions challenge-add-row">
          <button type="button" className="btn btn-primary" onClick={() => { setEditing('__new__'); setDraft(''); resetWindow(); }}>
            <span className="material-symbols-rounded" aria-hidden="true">add</span>
            {t('Add new challenge')}
          </button>
        </div>
      )}

      {editing && (
        <div className="container1 challenge-panel">
          <div className="form-floating">
            <input
              className="form-control form-control-sm"
              type="text"
              value={draft}
              autoFocus
              placeholder={t('Read for 20 minutes')}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') creating ? create() : saveEdit(); }}
            />
            <label>{t('Challenge')}</label>
          </div>

          {/* Habit or Qur'an reading. A reading challenge is counted from the
              reader, whether it is personal or shared with friends. */}
          {creating && (
            <div className="challenge-kind-row">
              <span className="challenge-kind-label">{t('Type')}</span>
              <div className="challenge-kind-toggle" role="group" aria-label={t('Challenge type')}>
                <button
                  type="button"
                  className={`challenge-kind-btn${kind === 'manual' ? ' is-active' : ''}`}
                  aria-pressed={kind === 'manual'}
                  onClick={() => { setKind('manual'); setDateError(''); }}
                >
                  <span className="material-symbols-rounded" aria-hidden="true">task_alt</span>
                  {t('Habit')}
                </button>
                <button
                  type="button"
                  className={`challenge-kind-btn${kind === 'quran' ? ' is-active' : ''}`}
                  aria-pressed={kind === 'quran'}
                  onClick={() => { setKind('quran'); setOneTimeChallenge(false); setDateError(''); }}
                >
                  <span className="material-symbols-rounded" aria-hidden="true">auto_stories</span>
                  {t('Qur’an reading')}
                </button>
              </div>
            </div>
          )}

          {creating && kind === 'quran' && (
            <div className="challenge-target-row">
              <div className="form-floating">
                <input
                  id="challenge-target"
                  className="form-control form-control-sm"
                  type="number"
                  min="1"
                  max="50"
                  placeholder="5"
                  value={dailyTarget}
                  onChange={(e) => { setDailyTarget(e.target.value); setDateError(''); }}
                />
                <label htmlFor="challenge-target">{t('Ayahs per day')}</label>
              </div>
              <p className="help-text">
                {tab === 'friends'
                  ? t('Each ayah you open in the reader counts once. Reaching the target checks the day in automatically for everyone working toward the same goal.')
                  : t('Each ayah you open in the reader counts once. Reaching the target checks the day in automatically.')}
              </p>
            </div>
          )}

          {/* The start date is fixed once the challenge exists - check-ins
              already belong to it. Only the end date can move: extending a
              challenge that is about to finish, or clearing it entirely. */}
          {creating && !(tab === 'self' && oneTimeChallenge) && (
            <div className="challenge-window-form">
              <div className="salah-form-grid">
                <DateField
                  id="challenge-start"
                  label={t('Start date')}
                  value={startDate}
                  min={earliestStartKey()}
                  onChange={chooseStartDate}
                />
                {!noEnd && (
                  <FormSelect
                    id="challenge-period"
                    label={t('Challenge period')}
                    value={period}
                    options={PERIOD_OPTIONS}
                    onChange={choosePeriod}
                  />
                )}
                {!noEnd && period === 'custom' && (
                  <DateField
                    id="challenge-end"
                    label={t('End date')}
                    value={endDate}
                    min={startDate}
                    onChange={(next) => { setEndDate(next); setDateError(''); }}
                  />
                )}
              </div>
              <label className="challenge-type-toggle" htmlFor="challenge-no-end">
                <input
                  id="challenge-no-end"
                  type="checkbox"
                  checked={noEnd}
                  onChange={(e) => { setNoEnd(e.target.checked); setDateError(''); }}
                />
                <span>{t('No end date')}</span>
              </label>
              <p className="challenge-form-hint">
                {tx('{t} Start today, up to 6 days ago, or in the future.', {
                  t: noEnd
                  ? t('Runs from {windowDay}, with no end date.', { windowDay: formatWindowDay(startDate) })
                  : period === 'custom'
                    ? t('Choose any end date on or after the start date.')
                    : t('Runs {windowDay} – {windowDay2}.', { windowDay: formatWindowDay(startDate), windowDay2: formatWindowDay(windowEnd(startDate, period)) }),
                })}
              </p>
              {dateError && (
                <p className="challenge-form-error" role="alert">{dateError}</p>
              )}
            </div>
          )}

          {!creating && editingTarget && editingTarget.kind === 'quran' && (
            <div className="challenge-target-row">
              <div className="form-floating">
                <input
                  id="challenge-edit-target"
                  className="form-control form-control-sm"
                  type="number"
                  min="1"
                  max="50"
                  placeholder="5"
                  value={editTarget}
                  onChange={(e) => { setEditTarget(e.target.value); setDateError(''); }}
                />
                <label htmlFor="challenge-edit-target">{t('Ayahs per day')}</label>
              </div>
              <p className="help-text">
                {t('Changing the target affects today\'s progress, not the streak already earned.')}
              </p>
            </div>
          )}

          {!creating && editingTarget && !editingTarget.oneTime && editingTarget.startDate && (
            <div className="challenge-window-form challenge-window-form--edit">
              <div className="salah-form-grid">
                <DateField
                  id="challenge-edit-start"
                  label={t('Start date')}
                  value={editStartDate}
                  min={earliestStartKey()}
                  onChange={(next) => { setEditStartDate(next); setDateError(''); }}
                />
                {!editNoEnd && (
                  <DateField
                    id="challenge-edit-end"
                    label={t('End date')}
                    value={editEndDate}
                    min={laterKey(editStartDate, isoDay())}
                    onChange={(next) => { setEditEndDate(next); setDateError(''); }}
                  />
                )}
              </div>
              <label className="challenge-type-toggle" htmlFor="challenge-edit-no-end">
                <input
                  id="challenge-edit-no-end"
                  type="checkbox"
                  checked={editNoEnd}
                  onChange={(e) => { setEditNoEnd(e.target.checked); setDateError(''); }}
                />
                <span>{t('No end date')}</span>
              </label>
              <p className="challenge-form-hint">
                {tx('The start can be today, one of the last 6 days, or later. {t}', {
  t: editNoEnd
                  ? t('This challenge will keep running until you give it an end date.')
                  : t('Pick a later end date to extend it.'),
})}
              </p>
              {editStartMoved && (
                <p className="challenge-form-warning" role="status">
                  <span className="material-symbols-rounded" aria-hidden="true">warning</span>
                  <span>
                    {editDroppedCheckins > 0
                      ? tn(editDroppedCheckins, '{n} check-in before {day} will be removed when you save, and your streak will be recalculated.', '{n} check-ins before {day} will be removed when you save, and your streak will be recalculated.', { day: formatWindowDay(editStartDate) })
                      : `No check-ins fall before ${formatWindowDay(editStartDate)}, so nothing is removed.`}
                  </span>
                </p>
              )}
              {dateError && (
                <p className="challenge-form-error" role="alert">{dateError}</p>
              )}
            </div>
          )}

          {creating && tab === 'self' && kind === 'manual' && (
            <div>
              <label className="challenge-type-toggle" htmlFor="one-time-checkbox">
                <input
                  id="one-time-checkbox"
                  type="checkbox"
                  checked={oneTimeChallenge}
                  onChange={(e) => setOneTimeChallenge(e.target.checked)}
                />
                <span>{t('One-time task')}</span>
              </label>
              <span className="help-text">{t('Done tasks move to Completed and do not keep a streak.')}</span>
            </div>
          )}


          {/* The tab chooses the kind: your own streak, or one shared with
              friends. The picker stays hidden while renaming because the
              participants of an existing challenge are not part of an edit. */}
          {creating && tab === 'friends' && (
            <div className="friend-picker">
              <span className="friend-picker-title">{t('Invite friends')}</span>
              {friendList.length === 0 ? (
                <p className="friend-picker-empty">
                  {tx('Add friends from {link} first, then invite them here.', {
  link: <Link to={`/u/${username}`}>{t('your profile')}</Link>,
})}
                </p>
              ) : (
                <div className="friend-picker-list">
                  {friendList.map((friend) => (
                    <label className="friend-picker-option" key={friend.id}>
                      <input
                        type="checkbox"
                        checked={selectedFriends.includes(friend.username)}
                        onChange={() => toggleFriend(friend.username)}
                      />
                      <Avatar className="friend-avatar" src={friend.avatarUrl} name={personName(friend)} />
                      <span className="friend-picker-name">
                        {personName(friend)}
                        {personHandle(friend) && (
                          <span className="friend-picker-handle">{personHandle(friend)}</span>
                        )}
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          )}
          <div className="challenge-form-actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={saving || (creating && tab === 'friends' && selectedFriends.length === 0)}
              onClick={() => (creating ? create() : saveEdit())}
            >
              <span className="material-symbols-rounded" aria-hidden="true">check</span>
              {creating ? t('Add') : t('Save')}
            </button>
            <button type="button" className="btn btn-outline"
              onClick={() => { setEditing(null); setDraft(''); setSelectedFriends([]); resetWindow(); }}
            >
              {t('Cancel')}
            </button>
          </div>
        </div>
      )}

      {tab === 'self' && loadError && (
        <div className="auth-alert" role="alert">
          <span className="material-symbols-rounded">error</span>
          {loadError}
        </div>
      )}

      {tab === 'self' && (
        <div className="container1 challenge-panel is-flat">
          <div className="challenge-list">
            {activeTasks.length === 0 && completedTasks.length === 0 && (
              <div className="challenge-empty-state">
                <span className="challenge-empty-icon material-symbols-rounded" aria-hidden="true">local_fire_department</span>
                <strong>{t('Start with one small habit.')}</strong>
                <p>{canManage
                  ? t('Add a challenge above, then check in each day to build your streak.')
                  : t('No challenges have been added yet.')}</p>
              </div>
            )}

            {activeTasks.map((challenge, i) => {
              const isOneTime = Boolean(challenge.oneTime);
              const isReading = challenge.kind === 'quran';
              const streak = Number(challenge.currentStreak) || 0;
              const best = Number(challenge.maxStreak) || 0;
              const busy = checkinBusy === String(challenge._id);
              // Legacy cards have no status field; they behave as active.
              const status = challenge.status || 'active';
              // Reading progress is always today's: the server resets the
              // counter at the day boundary and only returns today's verses.
              const target = Number(challenge.dailyTarget) || 0;
              const todayAyahs = Number(challenge.todayAyahs) || 0;
              const percent = target ? Math.min(100, Math.round((todayAyahs / target) * 100)) : 0;
              // Reopen at the verse the challenge last counted, else at the
              // reader's own position.
              const readingTo = (() => {
                const [surahNo, ayahNo] = String(challenge.lastAyah || '').split(':').map(Number);
                if (Number.isInteger(surahNo) && surahNo >= 1 && Number.isInteger(ayahNo) && ayahNo >= 1) {
                  return `/surah/${surahNo}?ayah=${ayahNo}&view=single`;
                }
                return '/quran';
              })();
              return (
                <article
                  className={`challenge-card${challenge.checkedInToday ? ' is-done' : ''}${isOneTime ? ' is-one-time' : ''}${isReading ? ' is-reading' : ''}`}
                  data-challenge-id={challenge._id}
                  key={challenge._id}
                >
                  {canManage && isOneTime && (
                    <label className="challenge-check">
                      <input
                        type="checkbox"
                        checked={Boolean(challenge.completed)}
                        aria-label={t('Mark {challenge} complete', { challenge: challenge.challenge })}
                        disabled={busy}
                        onChange={() => completeOneTime(challenge)}
                        id={`challenge_${i}`}
                      />
                      <span className="challenge-check-box" aria-hidden="true">
                        <span className="material-symbols-rounded">check</span>
                      </span>
                    </label>
                  )}
                  <div className="challenge-info">
                    <div className="challenge-header-row">
                      <div className="challenge-title-block">
                        <span className="challenge-card-eyebrow">{isOneTime ? t('One-time task') : isReading ? t('Qur’an reading') : t('Challenge')}</span>
                        <strong className="challenge-card-title">{challenge.challenge}</strong>
                      </div>
                      {canManage && (
                        <div className="challenge-actions">
                          <button
                            type="button"
                            className="challenge-icon-btn challenge-icon-btn-edit"
                            aria-label={t('Edit challenge')}
                            title="Edit"
                            onClick={() => startEdit(challenge)}
                          >
                            <span className="material-symbols-rounded" aria-hidden="true">edit</span>
                          </button>
                          <button
                            type="button"
                            className="challenge-icon-btn challenge-icon-btn-danger"
                            aria-label={t('Delete challenge')}
                            title="Delete"
                            onClick={() => remove(challenge._id)}
                          >
                            <span className="material-symbols-rounded" aria-hidden="true">delete</span>
                          </button>
                        </div>
                      )}
                    </div>

                    {!isOneTime && (
                      <ChallengeWindowLine
                        startDate={challenge.startDate}
                        endDate={challenge.endDate}
                        status={status}
                        daysRemaining={challenge.daysRemaining}
                      />
                    )}

                    {isOneTime ? (
                      <div className="challenge-card-stats">
                        <span className="challenge-meta">{t('No streak · check to complete')}</span>
                      </div>
                    ) : isReading ? (
                      <>
                        {/* A reading challenge is never ticked by hand: the
                            reader counts the verses and the server checks the
                            day in when the target is reached. The card shows
                            today's progress and the way back into the reader. */}
                        <div className="challenge-reading-progress">
                          <div className="challenge-reading-head">
                            <span className="challenge-reading-label">{t('Today’s reading')}</span>
                            <span className="challenge-reading-count">
                              {tx('{todayAyahs} of {target} ayahs', {
                                todayAyahs: todayAyahs,
                                target: target,
                              })}
                            </span>
                          </div>
                          <span
                            className="challenge-reading-bar"
                            role="progressbar"
                            aria-valuemin={0}
                            aria-valuemax={target}
                            aria-valuenow={todayAyahs}
                            aria-label={t('{challenge}: {todayAyahs} of {target} ayahs today', { challenge: challenge.challenge, todayAyahs, target })}
                          >
                            <span style={{ width: `${percent}%` }} />
                          </span>
                          <p className="challenge-reading-hint">
                            {challenge.checkedInToday
                              ? t('Target reached — today is checked in.')
                              : tn(Math.max(target - todayAyahs, 0), '{n} more ayah to check in today.', '{n} more ayahs to check in today.')}
                          </p>
                        </div>
                        <div className="challenge-checkin-meta">
                          <span className="streak-badge">
                            <span className="material-symbols-rounded" aria-hidden="true">local_fire_department</span>
                            {tx('{streak} day streak', {
                              streak: streak,
                            })}
                          </span>
                          <span className="challenge-best-badge">{tx('Best {best}', {
  best: best,
})}</span>
                          {canManage && status === 'active' && (
                            <Link className="btn btn-primary btn-sm" to={readingTo}>
                              <span className="material-symbols-rounded" aria-hidden="true">menu_book</span>
                              {challenge.checkedInToday ? t('Read more') : t('Continue reading')}
                            </Link>
                          )}
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="challenge-checkin-meta">
                          <span className="streak-badge">
                            <span className="material-symbols-rounded" aria-hidden="true">local_fire_department</span>
                            {tx('{streak} day streak', {
                              streak: streak,
                            })}
                          </span>
                          <span className="challenge-best-badge">{tx('Best {best}', {
  best: best,
})}</span>
                          {canManage && status === 'active' && (
                            <button
                              type="button"
                              className={`btn btn-sm ${challenge.checkedInToday ? 'btn-outline' : 'btn-primary'}`}
                              disabled={busy}
                              aria-pressed={Boolean(challenge.checkedInToday)}
                              title={challenge.checkedInToday ? t('Undo today’s check-in') : t('Mark today complete')}
                              onClick={() => checkinSelf(challenge)}
                            >
                              <span className="material-symbols-rounded" aria-hidden="true">{challenge.checkedInToday ? 'task_alt' : 'check'}</span>
                              {challenge.checkedInToday ? t('Checked in today') : t('Check in today')}
                            </button>
                          )}
                        </div>

                        {canManage && Array.isArray(challenge.recentDays) && challenge.recentDays.length > 0 && (
                          <div className="challenge-backfill">
                            <div className="backfill-head">
                              <span className="backfill-title">{t('Catch up on the week')}</span>
                              <span className="backfill-hint">{t('Tap a day to log or undo · last 7 days')}</span>
                            </div>
                            <div className="backfill-days">
                              {challenge.recentDays.map((day) => (
                                <button
                                  key={day.key}
                                  type="button"
                                  className={`backfill-day${day.checked ? ' is-done' : ''}`}
                                  aria-pressed={day.checked}
                                  aria-label={`${day.checked ? 'Remove' : 'Log'} check-in for ${dayFull(day.key)}`}
                                  title={dayFull(day.key)}
                                  disabled={busy}
                                  onClick={() => checkinSelf(challenge, day.key)}
                                >
                                  <span className="backfill-weekday">{shortDay(day.key)}</span>
                                  <span className="backfill-date">
                                    {dayNumber(day.key)}
                                    {day.checked && (
                                      <span className="material-symbols-rounded" aria-hidden="true">check</span>
                                    )}
                                  </span>
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </article>
              );
            })}
          </div>

          {completedTasks.length > 0 && (
            <section className="challenge-completed-section" aria-label={t('Completed one-time tasks')}>
              <button
                type="button"
                className="challenge-completed-toggle"
                aria-expanded={completedOpen}
                onClick={() => setCompletedOpen((v) => !v)}
              >
                <span>{tx('Completed ({count})', {
  count: completedTasks.length,
})}</span>
                <span className="material-symbols-rounded" aria-hidden="true">
                  {completedOpen ? 'expand_less' : 'expand_more'}
                </span>
              </button>
              {completedOpen && (
                <div className="challenge-list challenge-completed-list">
                  {completedTasks.map((challenge) => (
                    <article
                      className="challenge-card is-done is-closed"
                      data-challenge-id={challenge._id}
                      key={challenge._id}
                    >
                      <div className="challenge-info">
                        <div className="challenge-header-row">
                          <div className="challenge-title-block">
                            <span className="challenge-card-eyebrow">{t('Completed')}</span>
                            <strong className="challenge-card-title">{challenge.challenge}</strong>
                          </div>
                          {canManage && (
                            <div className="challenge-actions">
                              <button
                                type="button"
                                className="challenge-icon-btn"
                                aria-label={t('Reopen task')}
                                title="Reopen"
                                disabled={checkinBusy === String(challenge._id)}
                                onClick={() => completeOneTime(challenge)}
                              >
                                <span className="material-symbols-rounded" aria-hidden="true">undo</span>
                              </button>
                              <button
                                type="button"
                                className="challenge-icon-btn challenge-icon-btn-danger"
                                aria-label={t('Delete challenge')}
                                title="Delete"
                                onClick={() => remove(challenge._id)}
                              >
                                <span className="material-symbols-rounded" aria-hidden="true">delete</span>
                              </button>
                            </div>
                          )}
                        </div>
                        <div className="challenge-card-stats">
                          <span className="challenge-meta">{t('One-time task · completed')}</span>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {/* Challenges with friends are between accounts, so they need one. A
          guest's own challenges are on the other tab, kept on this device. */}
      {tab === 'friends' && isLoggedIn === false && (
        <div className="gate-notice">
          <span className="gate-icon material-symbols-rounded" aria-hidden="true">group</span>
          <div className="gate-body">
            <h2 className="gate-title">{t('Sign in to take on challenges with friends')}</h2>
            <p className="gate-text">
              {t('Inviting friends and seeing where each of you stands needs an account. Your own challenges work without one.')}
            </p>
            <div className="gate-actions">
              <a href="/login" className="btn btn-primary">
                <span className="material-symbols-rounded" aria-hidden="true">login</span>
                {t('Sign in to continue')}
              </a>
              <a href="/register" className="btn btn-outline">
                <span className="material-symbols-rounded" aria-hidden="true">person_add</span>
                {t('Create account')}
              </a>
            </div>
          </div>
        </div>
      )}

      {tab === 'friends' && isLoggedIn !== false && (
        <>
          {sharedLoadError && (
            <div className="auth-alert" role="alert">
              <span className="material-symbols-rounded">error</span>
              {sharedLoadError}
            </div>
          )}

          <section className="friend-challenge-section is-tabbed">
            <div className="friend-challenge-head friend-challenge-head-row">
              <div>
                <h2>{t('Friends’ challenges')}</h2>
                <p>{t('Share a habit or a daily Qur’an reading goal, then see where you stand.')}</p>
              </div>
              {canManage && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => { setEditing('__new__'); setDraft(''); setSelectedFriends([]); resetWindow(); }}
                >
                  <span className="material-symbols-rounded" aria-hidden="true">add</span>
                  {t('New challenge')}
                </button>
              )}
            </div>

            {friendList.length === 0 && (
              <p className="friend-challenge-note">
                <span className="material-symbols-rounded" aria-hidden="true">group</span>
                <span>
                  {tx('Add friends from {link} to start one together.', {
  link: <Link to={`/u/${username}`}>{t('your profile')}</Link>,
})}
                </span>
              </p>
            )}

            {sharedChallenges.length === 0 ? (
              <div className="challenge-empty-state friend-challenge-empty">
                <span className="challenge-empty-icon material-symbols-rounded" aria-hidden="true">group</span>
                <strong>{t('No friends’ challenges yet.')}</strong>
                <p>{t('Start one and invite a friend to keep each other accountable.')}</p>
              </div>
            ) : (
              <div className="friend-challenge-list">
                {sharedChallenges.map((challenge) => (
                  <FriendChallengeCard
                    key={challenge.id}
                    challenge={challenge}
                    busy={sharedBusy === challenge.id}
                    friends={friendList}
                    editing={editingShared === challenge.id}
                    draft={sharedDraft}
                    saving={sharedSaving}
                    selected={sharedSelected}
                    endDate={sharedEndDate}
                    noEnd={sharedNoEnd}
                    target={sharedTarget}
                    dateError={sharedDateError}
                    onDraftChange={setSharedDraft}
                    onToggleFriend={toggleSharedFriend}
                    onEndDateChange={(next) => { setSharedEndDate(next); setSharedDateError(''); }}
                    onNoEndChange={(next) => { setSharedNoEnd(next); setSharedDateError(''); }}
                    onTargetChange={(next) => { setSharedTarget(next); setSharedDateError(''); }}
                    onStartEdit={startEditShared}
                    onSave={saveSharedEdit}
                    onCancel={cancelSharedEdit}
                    onCheckin={checkinShared}
                    onRespond={respondShared}
                    onRemove={removeShared}
                  />
                ))}
              </div>
            )}
          </section>
        </>
      )}

      {tab === 'self' && <GuestNote />}
    </>
  );
}

// One shared challenge: invitation controls while pending, streak + leaderboard
// once accepted.
function FriendChallengeCard({
  challenge, busy, friends = [], editing, draft, saving, selected = [],
  endDate = '', noEnd = false, target = '5', dateError = '',
  onDraftChange, onToggleFriend, onEndDateChange, onNoEndChange, onTargetChange,
  onStartEdit, onSave, onCancel,
  onCheckin, onRespond, onRemove,
}) {
  const { username } = useSession();
  const pending = Boolean(challenge.me && challenge.me.status === 'pending');
  const status = challenge.status || 'active';
  const mine = challenge.me || {};
  const creatorIsYou = challenge.creator.username === username;
  // A reading challenge is counted from the reader; the manual check-in and
  // the catch-up strip belong only to the original habit challenge.
  const reading = challenge.kind === 'quran';
  const dailyTarget = Number(challenge.dailyTarget) || 0;
  const todayAyahs = Number(mine.todayAyahs) || 0;
  const percent = dailyTarget ? Math.min(100, Math.round((todayAyahs / dailyTarget) * 100)) : 0;
  // Reopen at the verse this challenge last counted, else at the reader's own
  // position - the same rule the personal reading card uses.
  const readingTo = (() => {
    const [surahNo, ayahNo] = String(mine.lastAyah || '').split(':').map(Number);
    if (Number.isInteger(surahNo) && surahNo >= 1 && Number.isInteger(ayahNo) && ayahNo >= 1) {
      return `/surah/${surahNo}?ayah=${ayahNo}&view=single`;
    }
    return '/quran';
  })();
  // Existing members and pending invitees are already in the challenge; the
  // picker offers only friends who could actually be added.
  const taken = new Set([
    challenge.creator.username,
    ...challenge.leaderboard.map((entry) => entry.username),
    ...challenge.invited.map((entry) => entry.username),
  ]);
  const candidates = friends.filter((friend) => !taken.has(friend.username));

  return (
    <article className={`friend-challenge-card${pending ? ' is-pending' : ''}`}>
      <div className="friend-challenge-top">
        <div>
          <span className="challenge-card-eyebrow">
            {pending ? t('Invitation') : reading ? t('Qur’an reading · Friends') : t('Friends’ challenge')}
          </span>
          <h3 className="friend-challenge-name">{challenge.name}</h3>
          <p className="friend-challenge-creator">
            Started by{' '}
            {creatorIsYou ? (
              'you'
            ) : (
              <Link to={`/u/${challenge.creator.username}`}>{personName(challenge.creator)}</Link>
            )}
            {!creatorIsYou && personHandle(challenge.creator) && (
              <span className="challenge-handle">{personHandle(challenge.creator)}</span>
            )}
            {' · '}
            {challenge.participantCount} {challenge.participantCount === 1 ? 'member' : 'members'}
          </p>
        </div>
        {!pending && (
          <div className="friend-challenge-top-actions">
            {creatorIsYou && !editing && (
              <button
                type="button"
                className="challenge-icon-btn challenge-icon-btn-edit"
                aria-label={t('Edit challenge')}
                title={t('Edit and invite')}
                disabled={busy}
                onClick={() => onStartEdit(challenge)}
              >
                <span className="material-symbols-rounded" aria-hidden="true">edit</span>
              </button>
            )}
            {!editing && (
              <button
                type="button"
                className="challenge-icon-btn challenge-icon-btn-danger"
                aria-label={creatorIsYou ? t('Delete challenge') : t('Leave challenge')}
                title={creatorIsYou ? 'Delete' : 'Leave'}
                disabled={busy}
                onClick={() => onRemove(challenge)}
              >
                <span className="material-symbols-rounded" aria-hidden="true">
                  {creatorIsYou ? 'delete' : 'logout'}
                </span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Full width under the title row, exactly like a personal card: keeping
          it inside the title block made the dates compete with the edit and
          delete buttons for the same line, so they dropped to their own row on
          a phone. */}
      <ChallengeWindowLine
        startDate={challenge.startDate}
        endDate={challenge.endDate}
        status={status}
        daysRemaining={challenge.daysRemaining}
      />

      {editing ? (
        <form
          className="friend-challenge-edit"
          onSubmit={(event) => { event.preventDefault(); onSave(challenge); }}
        >
          <label
            className="friend-challenge-edit-label"
            htmlFor={`friend-challenge-name-${challenge.id}`}
          >
            {t('Challenge name')}
          </label>
          <input
            id={`friend-challenge-name-${challenge.id}`}
            className="form-control"
            type="text"
            value={draft}
            maxLength={80}
            onChange={(event) => onDraftChange(event.target.value)}
          />

          {reading && (
            <div className="challenge-target-row">
              <div className="form-floating">
                <input
                  id={`friend-challenge-target-${challenge.id}`}
                  className="form-control form-control-sm"
                  type="number"
                  min="1"
                  max="50"
                  placeholder="5"
                  value={target}
                  onChange={(event) => onTargetChange(event.target.value)}
                />
                <label htmlFor={`friend-challenge-target-${challenge.id}`}>{t('Ayahs per day')}</label>
              </div>
              <p className="help-text">
                {t('Everyone works toward the same daily target. Changing it affects today\'s progress, not the streak already earned.')}
              </p>
            </div>
          )}

          {challenge.startDate && (
            <div className="challenge-window-form challenge-window-form--edit">
              <div className="salah-form-grid">
                <LockedDateField
                  id={`friend-start-${challenge.id}`}
                  label={t('Start date')}
                  value={challenge.startDate}
                />
                {!noEnd && (
                  <DateField
                    id={`friend-end-${challenge.id}`}
                    label={t('End date')}
                    value={endDate}
                    min={laterKey(challenge.startDate, isoDay())}
                    onChange={onEndDateChange}
                  />
                )}
              </div>
              <label className="challenge-type-toggle" htmlFor={`friend-no-end-${challenge.id}`}>
                <input
                  id={`friend-no-end-${challenge.id}`}
                  type="checkbox"
                  checked={noEnd}
                  onChange={(event) => onNoEndChange(event.target.checked)}
                />
                <span>{t('No end date')}</span>
              </label>
              <p className="challenge-form-hint">
                {t('The start date is locked. Pick a later end date to extend the challenge, or remove its end date entirely.')}
              </p>
              {dateError && (
                <p className="challenge-form-error" role="alert">{dateError}</p>
              )}
            </div>
          )}

          <p className="friend-challenge-edit-hint">
            {t('Invite friends who joined later. They will get an invitation to accept.')}
          </p>

          {candidates.length === 0 ? (
            <p className="friend-challenge-edit-empty">
              {friends.length === 0 ? (
                <>{tx('Add friends from {link} first.', {
  link: <Link to={`/u/${username}`}>{t('your profile')}</Link>,
})}</>
              ) : (
                t('Everyone on your friends list is already in this challenge.')
              )}
            </p>
          ) : (
            <div className="friend-picker-list">
              {candidates.map((friend) => (
                <label className="friend-picker-option" key={friend.id}>
                  <input
                    type="checkbox"
                    checked={selected.includes(friend.username)}
                    onChange={() => onToggleFriend(friend.username)}
                  />
                  <Avatar className="friend-avatar" src={friend.avatarUrl} name={personName(friend)} />
                  <span className="friend-picker-name">
                    {personName(friend)}
                    {personHandle(friend) && (
                      <span className="friend-picker-handle">{personHandle(friend)}</span>
                    )}
                  </span>
                </label>
              ))}
            </div>
          )}

          <div className="challenge-form-actions">
            <button type="submit" className="btn btn-primary" disabled={saving || !draft.trim()}>
              <span className="material-symbols-rounded" aria-hidden="true">check</span>
              {saving ? t('Saving…') : t('Save')}
            </button>
            <button
              type="button"
              className="btn btn-outline"
              disabled={saving}
              onClick={onCancel}
            >
              {t('Cancel')}
            </button>
          </div>
        </form>
      ) : pending ? (
        <div className="friend-challenge-pending">
          <p>{t('Accept to join the leaderboard and start your streak.')}</p>
          <div className="friend-challenge-actions">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={busy}
              onClick={() => onRespond(challenge, 'accept')}
            >
              <span className="material-symbols-rounded" aria-hidden="true">check</span>
              {t('Accept')}
            </button>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              disabled={busy}
              onClick={() => onRespond(challenge, 'decline')}
            >
              <span className="material-symbols-rounded" aria-hidden="true">close</span>
              {t('Decline')}
            </button>
          </div>
        </div>
      ) : (
        <>
          {reading ? (
            <>
              {/* A shared reading challenge is never ticked by hand: the reader
                  counts the verses and the server checks each member's day in
                  when the shared target is reached. */}
              <div className="challenge-reading-progress">
                <div className="challenge-reading-head">
                  <span className="challenge-reading-label">{t('Today’s reading')}</span>
                  <span className="challenge-reading-count">
                    {tx('{todayAyahs} of {dailyTarget} ayahs', {
                      todayAyahs: todayAyahs,
                      dailyTarget: dailyTarget,
                    })}
                  </span>
                </div>
                <span
                  className="challenge-reading-bar"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={dailyTarget}
                  aria-valuenow={todayAyahs}
                  aria-label={t('{name}: {todayAyahs} of {dailyTarget} ayahs today', { name: challenge.name, todayAyahs, dailyTarget })}
                >
                  <span style={{ width: `${percent}%` }} />
                </span>
                <p className="challenge-reading-hint">
                  {mine.checkedInToday
                    ? t('Target reached — today is checked in.')
                    : tn(Math.max(dailyTarget - todayAyahs, 0), '{n} more ayah to check in today.', '{n} more ayahs to check in today.')}
                </p>
              </div>
              <div className="challenge-checkin-meta">
                <span className="streak-badge">
                  <span className="material-symbols-rounded" aria-hidden="true">local_fire_department</span>
                  {tx('{currentStreak} day streak', {
                    currentStreak: mine.currentStreak || 0,
                  })}
                </span>
                <span className="challenge-best-badge">{tx('Best {maxStreak}', {
  maxStreak: mine.maxStreak || 0,
})}</span>
                {status === 'active' && (
                  <Link className="btn btn-primary btn-sm" to={readingTo}>
                    <span className="material-symbols-rounded" aria-hidden="true">menu_book</span>
                    {mine.checkedInToday ? t('Read more') : t('Continue reading')}
                  </Link>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="challenge-checkin-meta">
                <span className="streak-badge">
                  <span className="material-symbols-rounded" aria-hidden="true">local_fire_department</span>
                  {tx('{currentStreak} day streak', {
                    currentStreak: mine.currentStreak || 0,
                  })}
                </span>
                <span className="challenge-best-badge">{tx('Best {maxStreak}', {
  maxStreak: mine.maxStreak || 0,
})}</span>
                {status === 'active' && (
                  <button
                    type="button"
                    className={`btn btn-sm ${mine.checkedInToday ? 'btn-outline' : 'btn-primary'}`}
                    disabled={busy}
                    aria-pressed={Boolean(mine.checkedInToday)}
                    title={mine.checkedInToday ? t('Undo today’s check-in') : t('Mark today complete')}
                    onClick={() => onCheckin(challenge)}
                  >
                    <span className="material-symbols-rounded" aria-hidden="true">{mine.checkedInToday ? 'task_alt' : 'check'}</span>
                    {mine.checkedInToday ? t('Checked in today') : t('Check in today')}
                  </button>
                )}
              </div>

              {Array.isArray(mine.recentDays) && mine.recentDays.length > 0 && (
                <div className="challenge-backfill">
                  <div className="backfill-head">
                    <span className="backfill-title">{t('Catch up on the week')}</span>
                    <span className="backfill-hint">{t('Tap a day to log or undo · last 7 days')}</span>
                  </div>
                  <div className="backfill-days">
                    {mine.recentDays.map((day) => (
                      <button
                        key={day.key}
                        type="button"
                        className={`backfill-day${day.checked ? ' is-done' : ''}`}
                        aria-pressed={day.checked}
                        aria-label={`${day.checked ? 'Remove' : 'Log'} check-in for ${dayFull(day.key)}`}
                        title={dayFull(day.key)}
                        disabled={busy}
                        onClick={() => onCheckin(challenge, day.key)}
                      >
                        <span className="backfill-weekday">{shortDay(day.key)}</span>
                        <span className="backfill-date">
                          {dayNumber(day.key)}
                          {day.checked && (
                            <span className="material-symbols-rounded" aria-hidden="true">check</span>
                          )}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          <ChallengeLeaderboard entries={challenge.leaderboard} kind={challenge.kind} />

          {challenge.invited.length > 0 && (
            <p className="friend-challenge-invited">
              Waiting on{' '}
              {challenge.invited.map((entry, index) => (
                <span key={entry.id}>
                  <Link to={`/u/${entry.username}`}>{personName(entry)}</Link>
                  {personHandle(entry) ? ` ${personHandle(entry)}` : ''}
                  {index < challenge.invited.length - 1 ? ', ' : '.'}
                </span>
              ))}
            </p>
          )}
        </>
      )}
    </article>
  );
}

// Top three stand on pedestals: first in the middle, second to its right, third
// to its left, each profile above its place. Ranks 4+ keep the compact list so
// a large challenge still reads at a glance.
function ChallengeLeaderboard({ entries, kind }) {
  if (!entries || entries.length === 0) return null;
  const podium = entries.slice(0, 3);
  const rest = entries.slice(3);

  return (
    <div className="leaderboard-shell">
      <div className="leaderboard-head">
        <span>{t('Leaderboard')}</span>
        <span>{kind === 'quran' ? t('Streak · today') : t('Current streak')}</span>
      </div>

      <ol className="podium-list" aria-label={t('Top three')}>
        {podium.map((entry) => (
          <li
            key={entry.id}
            className={`podium-slot is-rank-${entry.rank}${entry.isYou ? ' is-you' : ''}`}
            style={{ '--podium-delay': `${(entry.rank - 1) * 110}ms` }}
          >
            <div className="podium-profile">
              {entry.rank === 1 && (
                <span className="podium-crown material-symbols-rounded" aria-hidden="true">
                  emoji_events
                </span>
              )}
              <Link
                to={`/u/${entry.username}`}
                className="podium-avatar"
                aria-label={t('Open {personName} ({username})\'s profile', { personName: personName(entry), username: entry.username })}
              >
                <Avatar className="avatar-fill" src={entry.avatarUrl} name={personName(entry)} />
              </Link>
              <Link
                to={`/u/${entry.username}`}
                className="podium-name"
                title={personHandle(entry) || entry.username}
              >
                <span className="podium-name-text">{personName(entry)}</span>
                {entry.isYou && <span className="podium-you">{t('You')}</span>}
              </Link>
              <span className="podium-streak">
                {txn(entry.currentStreak, '{n} day', '{n} days', {
                  n: <strong>{entry.currentStreak}</strong>,
                })}
              </span>
              {kind === 'quran' && (
                <span className="podium-today">{tx('{todayAyahs} today', {
  todayAyahs: entry.todayAyahs,
})}</span>
              )}
            </div>
            <div className="podium-base" aria-hidden="true">
              <span className="podium-place">{entry.rank}</span>
            </div>
          </li>
        ))}
      </ol>

      {rest.length > 0 && (
        <div className="leaderboard leaderboard-rest" aria-label={t('Ranks four and below')}>
          {rest.map((entry) => (
            <div className={`leaderboard-row${entry.isYou ? ' is-you' : ''}`} key={entry.id}>
              <span className="leaderboard-rank">{entry.rank}</span>
              <Link
                to={`/u/${entry.username}`}
                className="leaderboard-player"
                aria-label={t('Open {username}\'s profile', { username: entry.username })}
              >
                <Avatar className="friend-avatar" src={entry.avatarUrl} name={personName(entry)} />
                <span className="leaderboard-name">
                  <span className="leaderboard-name-text">{personName(entry)}</span>
                  {personHandle(entry) && (
                    <span className="leaderboard-handle">{personHandle(entry)}</span>
                  )}
                  {entry.isYou && <span className="leaderboard-you">{t('You')}</span>}
                </span>
              </Link>
              <span className="leaderboard-streak">
                {entry.currentStreak}<span className="leaderboard-unit">d</span>
                {kind === 'quran' && (
                  <span className="leaderboard-today">{tx('{todayAyahs} today', {
  todayAyahs: entry.todayAyahs,
})}</span>
                )}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
