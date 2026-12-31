import { useEffect, useRef, useState } from 'react';
import { SUPPORT_EMAIL } from '../utils/contact';
import { Link } from 'react-router-dom';
import { useSession } from '../hooks/useSession';
import { api, quran } from '../services/api';
import { resolveTheme } from '../services/theme';

const PRAYERS = ['Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha'];

// Shown immediately, then replaced by the real Ayah of the Day when the public
// Qur'an index answers. A marketing page should never wait on a network round
// trip to have something beautiful in its hero.
const FALLBACK_AYAH = {
  surahNo: 13,
  ayahNo: 28,
  surahName: "Ar-Ra'd",
  surahNameArabic: 'الرعد',
  arabicText: 'أَلَا بِذِكْرِ اللَّهِ تَطْمَئِنُّ الْقُلُوبُ',
  // The words and the name are those of the translation the app opens with
  // (Abdullah Yusuf Ali, DEFAULT_EDITION in api/services/userData.js). A page
  // must not name a translation the app does not offer.
  translationText: 'For without doubt in the remembrance of Allah do hearts find satisfaction.',
  translationLabel: 'English - Abdullah Yusuf Ali',
};

// The Android app is on its way to Google Play, so the page no longer offers
// the APK: the button and the section say it is coming soon. Once the app is
// public, set PLAY_STORE_URL and the same places become a Google Play link.
// (The signed APK still ships in public/android/ for phones on 1.0, whose
// updater reads version.json.)
const PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=app.hasanath';

// The studio behind Hasanath. That site lives in its own repository and is
// deployed separately; set VITE_UMI_APPS_URL at build time if the domain moves.
const UMI_APPS = {
  name: 'UMI Apps',
  href: import.meta.env.VITE_UMI_APPS_URL || 'https://umiapps.vercel.app',
};

const NAV_LINKS = [
  { href: '#features', label: 'Features' },
  { href: '#together', label: 'Friends' },
  { href: '#quran', label: 'Qur’an' },
  { href: '#how', label: 'How it works' },
  { href: '#community', label: 'Community' },
];

// Same six ids and names the Settings picker uses. The swatch is split
// diagonally - the accent gradient on one half, that palette's chrome on the
// other - so the round button and the menu preview show both tones before the
// visitor chooses. Kept local because this is the only place outside Settings
// that needs the labels.
const ACCENT_OPTIONS = [
  { value: 'green', label: 'Emerald', from: '#0f766e', to: '#2dd4bf', chrome: '#092b27' },
  { value: 'blue', label: 'Blue', from: '#2563eb', to: '#60a5fa', chrome: '#05080f' },
  { value: 'violet', label: 'Violet', from: '#7c3aed', to: '#a78bfa', chrome: '#08050f' },
  { value: 'gold', label: 'Gold', from: '#b45309', to: '#fbbf24', chrome: '#171006' },
  { value: 'rose', label: 'Rose', from: '#be123c', to: '#fb7185', chrome: '#12050a' },
  { value: 'ocean', label: 'Ocean', from: '#0e7490', to: '#22d3ee', chrome: '#041016' },
];

function accentSwatch(option) {
  return `linear-gradient(135deg, ${option.from} 0 46%, ${option.chrome} 46% 100%)`;
}

const FEATURES = [
  {
    id: 'salah',
    icon: 'checklist_rtl',
    label: 'Salah',
    title: 'See your day take shape.',
    body: 'Log each prayer in a tap, keep a gentle streak, and notice the rhythm of your worship without turning it into a scoreboard.',
    points: ['One tap per prayer', 'A clear daily view', 'Streaks that encourage, not pressure'],
    to: '/salah',
  },
  {
    id: 'quran',
    icon: 'auto_stories',
    label: 'Qur’an',
    title: 'The Qur’an, without the noise.',
    body: 'Read all 114 surahs, switch translations, follow along with reciters, and pick up exactly where you left off.',
    points: ['114 surahs', 'Multiple translations', 'Reciter audio and bookmarks'],
    to: '/quran',
  },
  {
    id: 'challenges',
    icon: 'emoji_events',
    label: 'Challenges',
    title: 'Small goals. Real momentum.',
    body: 'Set a daily goal for yourself, or invite friends in and keep each other steady. Every check-in adds to a streak you can look back on.',
    points: ['Goals that fit your life, daily or one-off', 'Shared challenges with up to 20 friends', 'Streaks, a leaderboard and catch-up days'],
    to: '/challenges',
  },
  {
    id: 'friends',
    icon: 'group',
    label: 'Friends',
    title: 'Keep good company.',
    body: 'Find friends by username and visit their profile. No follower counts, no public metrics — just the people you actually keep company with.',
    points: ['Search friends by username', 'Public profiles, private worship logs', 'A notification for every request and invite'],
    to: '/posts',
  },
  {
    id: 'community',
    icon: 'favorite',
    label: 'Community',
    title: 'Reflections worth sharing.',
    body: 'Share a verse, a lesson, or a quiet win. Read what others are learning, without the noise of a general feed.',
    points: ['Share reflections', 'Read what others learn', 'Your account, your identity'],
    to: '/posts',
  },
];

// Everything in the app beyond the five features shown on the stage above.
// Every module here gets the same card: a small moving picture of what it
// does, then its name and a line about it. None is singled out, and the order
// is the order of a day: learn, remember, pray, find your way, give, look back.
const TOOLS = [
  {
    art: 'hadith',
    icon: 'library_books',
    title: 'Hadith',
    body: 'The sayings of the Prophet ﷺ from the major collections, searchable, with bookmarks.',
    to: '/hadith',
  },
  {
    art: 'dhikr',
    icon: 'menu_book',
    title: 'Dhikr & Dua',
    body: 'A tasbih you can use with your eyes closed, and duas for the morning, the evening and every day.',
    to: '/dhikr',
  },
  {
    art: 'timings',
    icon: 'schedule',
    title: 'Salah timings',
    body: 'Today’s prayer times for where you are, and what is next.',
    to: '/salah-timings',
  },
  {
    art: 'qibla',
    icon: 'explore',
    title: 'Qibla',
    body: 'A compass that points to the Ka’bah, wherever you happen to be.',
    to: '/qibla',
  },
  {
    art: 'masjids',
    icon: 'mosque',
    title: 'Masjids nearby',
    body: 'The masjids closest to you on a map, with the distance to each and directions.',
    to: '/masjids',
  },
  {
    art: 'calendar',
    icon: 'calendar_month',
    title: 'Islamic calendar',
    body: 'Hijri dates and months, side by side with the Gregorian day.',
    to: '/calendar',
  },
  {
    art: 'charity',
    icon: 'volunteer_activism',
    title: 'Charity',
    body: 'Set a giving goal and keep a quiet record of what you give toward it.',
    to: '/charity',
  },
  {
    art: 'stats',
    icon: 'bar_chart',
    title: 'Stats',
    body: 'Salah, challenges and giving, gathered into one monthly view.',
    to: '/stats',
  },
  {
    art: 'reminders',
    icon: 'notifications',
    title: 'Reminders',
    body: 'Prayer times and the Ayah of the Day on your phone, through the Android app or Telegram.',
    to: '/settings',
  },
];

// The moving picture at the top of each module card. Pure decoration: the
// card's words say everything, so the whole thing is hidden from screen
// readers, and it stands still for anyone who asks for less motion.
function ToolArt({ kind }) {
  if (kind === 'hadith') {
    return (
      <span className="landing-art-saying">
        <span className="landing-art-lines"><i /><i /><i /></span>
      </span>
    );
  }
  if (kind === 'dhikr') {
    return (
      <>
        <span className="landing-art-ring" />
        <span className="landing-art-ring" />
        <span className="landing-art-ring" />
        <span className="landing-art-count">33</span>
      </>
    );
  }
  if (kind === 'timings') {
    return (
      <>
        <span className="landing-art-clock">
          <i className="landing-art-hand landing-art-hand--hour" />
          <i className="landing-art-hand landing-art-hand--minute" />
        </span>
        <span className="landing-art-chip">Asr · 4:13 PM</span>
      </>
    );
  }
  if (kind === 'qibla') {
    return (
      <span className="landing-art-compass">
        <i className="landing-art-kaaba" />
        <i className="landing-art-needle" />
      </span>
    );
  }
  if (kind === 'masjids') {
    return (
      <>
        <span className="landing-art-road landing-art-road--a" />
        <span className="landing-art-road landing-art-road--b" />
        <span className="landing-art-pin landing-art-pin--1" />
        <span className="landing-art-pin landing-art-pin--2" />
        <span className="landing-art-pin landing-art-pin--3" />
        <span className="landing-art-you" />
        <span className="landing-art-chip">190 m · Directions</span>
      </>
    );
  }
  if (kind === 'calendar') {
    return (
      <>
        <span className="landing-art-moon" />
        <span className="landing-art-days">
          {Array.from({ length: 21 }, (_, index) => (
            <i key={index} className={index === 10 ? 'landing-art-today' : undefined} />
          ))}
        </span>
      </>
    );
  }
  if (kind === 'charity') {
    return (
      <span className="landing-art-goal">
        <b>Masjid fund</b>
        <span className="landing-art-track"><i /></span>
        <small>78% of this month’s goal</small>
      </span>
    );
  }
  if (kind === 'stats') {
    return (
      <span className="landing-art-bars">
        {[46, 70, 58, 88, 64, 100, 76].map((height, index) => (
          <i key={index} style={{ '--bar': `${height}%`, '--bar-delay': `${index * 0.12}s` }} />
        ))}
      </span>
    );
  }
  return (
    <>
      <span className="landing-art-note">Maghrib in 10 minutes</span>
      <span className="landing-art-bell material-symbols-rounded">notifications</span>
    </>
  );
}

// The three things that make Hasanath what it is. Each is a plain fact about
// the app today, said once, without superlatives.
const PROMISES = [
  {
    icon: 'check_circle',
    title: 'Free to use',
    body: 'Every part of Hasanath is free. There is nothing to buy, and nothing is held back behind a payment.',
  },
  {
    icon: 'block',
    title: 'No ads',
    body: 'No advertisements and no tracking. Your worship is not something to sell around.',
  },
  {
    icon: 'lock',
    title: 'No outside funding',
    body: 'Hasanath is built and paid for by its developer. No investors and no sponsors decide what it becomes.',
  },
];

const STEPS = [
  {
    icon: 'person_add',
    title: 'Begin',
    body: 'Create an account, or step in as a guest. Nothing is asked of you before you are ready.',
  },
  {
    icon: 'task_alt',
    title: 'Build',
    body: 'Log a prayer, read a page, tick a challenge. One small deed at a time is the whole method.',
  },
  {
    icon: 'trending_up',
    title: 'Grow',
    body: 'Watch your streaks and reflections become a record of effort, not a measure of worth.',
  },
];

const CHALLENGE_DEMO = [
  { icon: 'menu_book', name: 'Read one page', streak: 12 },
  { icon: 'favorite', name: 'Morning dhikr', streak: 8 },
  { icon: 'volunteer_activism', name: 'Give a little', streak: 5 },
  { icon: 'nightlight', name: 'Qiyam on Friday', streak: 3 },
];

// A shared challenge as the app shows it: each member's own streak, and
// whether they have checked in today.
const FRIEND_DEMO = [
  { initial: 'A', name: 'Amina', note: 'Checked in today', streak: 12, done: true },
  { initial: 'Y', name: 'Yusuf', note: 'Checked in today', streak: 9, done: true },
  { initial: 'S', name: 'Sara', note: 'Not yet today', streak: 4, done: false },
];

// True when the reader has asked their device for less motion. The previews
// then open in their finished state instead of playing themselves in.
function wantsLessMotion() {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function PrayerRing({ value, size = 144 }) {
  const radius = 46;
  const circumference = 2 * Math.PI * radius;
  const progress = Math.min(Math.max(value, 0), PRAYERS.length) / PRAYERS.length;

  return (
    <div
      className="landing-ring"
      style={{ '--ring-size': `${size}px` }}
      role="img"
      aria-label={`${value} of ${PRAYERS.length} prayers completed`}
    >
      <svg viewBox="0 0 120 120" aria-hidden="true" focusable="false">
        <circle className="landing-ring-track" cx="60" cy="60" r={radius} />
        <circle
          className="landing-ring-fill"
          cx="60"
          cy="60"
          r={radius}
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - progress)}
        />
      </svg>
      <div className="landing-ring-label">
        <strong>{value}<span>/{PRAYERS.length}</span></strong>
        <span>prayers</span>
      </div>
    </div>
  );
}

function PreviewFrame({ children, className = '' }) {
  return (
    <div className={`landing-preview ${className}`.trim()}>
      <div className="landing-preview-bar" aria-hidden="true">
        <span /><span /><span />
      </div>
      {children}
    </div>
  );
}

function MiniPost({ initial, name, time, text, likes = 24, cheers = 0 }) {
  // Tapping the heart likes the post, as it does in the app. `cheers` are likes
  // arriving from other people while the preview plays: each one sends a small
  // heart floating up from the button.
  const [liked, setLiked] = useState(false);
  return (
    <article className="landing-mini-post">
      <div className="landing-mini-post-head">
        <span className="landing-avatar" aria-hidden="true">{initial}</span>
        <div className="landing-post-meta">
          <strong>{name}</strong>
          <span>{time}</span>
        </div>
        <span className="material-symbols-rounded landing-post-more" aria-hidden="true">more_horiz</span>
      </div>
      <p className="landing-mini-post-text">{text}</p>
      <div className="landing-mini-post-actions">
        <button
          type="button"
          className={`landing-like${liked ? ' is-liked' : ''}`}
          onClick={() => setLiked((value) => !value)}
          aria-pressed={liked}
          aria-label={liked ? 'Unlike this post' : 'Like this post'}
        >
          <span className="material-symbols-rounded" aria-hidden="true">favorite</span>
          {likes + cheers + (liked ? 1 : 0)}
          {cheers > 0 && (
            <span key={cheers} className="landing-heart-float material-symbols-rounded" aria-hidden="true">favorite</span>
          )}
        </button>
        <span aria-hidden="true"><span className="material-symbols-rounded">chat_bubble</span>3</span>
        <span className="material-symbols-rounded" aria-hidden="true">share</span>
      </div>
    </article>
  );
}

// Each of the five previews below is a small working model of its screen. It
// plays a short scene on a loop, the way the module pictures further down the
// page do, and the parts that answer to a finger in the app answer to one
// here: prayers can be logged, the recitation paused, a challenge checked in,
// a post liked. Once the visitor taps, the scene stops and the preview is
// theirs. For readers who ask for less motion nothing loops: each preview
// simply shows its finished state.

// Runs `scene` now and again every `every` milliseconds until `stopped`.
// `scene` receives a function for scheduling its own steps; everything it
// schedules is cancelled when the loop ends or the preview is closed.
function useScene(scene, every, stopped) {
  const sceneRef = useRef(scene);
  sceneRef.current = scene;
  useEffect(() => {
    if (stopped || wantsLessMotion()) return undefined;
    let timers = [];
    const at = (ms, step) => { timers.push(window.setTimeout(step, ms)); };
    const run = () => {
      timers = [];
      sceneRef.current(at);
      at(every, run);
    };
    run();
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [every, stopped]);
}

function SalahPreview() {
  // The scene: an empty day fills in one prayer at a time, the ring closing
  // with it; at five of five the ring glows, then the day begins again.
  const [done, setDone] = useState(() => PRAYERS.map(() => wantsLessMotion()));
  const [touched, setTouched] = useState(false);
  useScene((at) => {
    setDone(PRAYERS.map(() => false));
    PRAYERS.forEach((_, index) => {
      at(600 + index * 520, () => setDone((current) => current.map((value, i) => (i <= index ? true : value))));
    });
  }, 7600, touched);

  const count = done.filter(Boolean).length;
  const toggle = (index) => {
    setTouched(true);
    setDone((current) => current.map((value, i) => (i === index ? !value : value)));
  };

  return (
    <PreviewFrame className="landing-preview--salah">
      <div className="landing-preview-head">
        <div>
          <span className="landing-preview-kicker">Salah Tracker</span>
          <h3>Today</h3>
        </div>
        <span className={`landing-badge${count === PRAYERS.length ? ' is-full' : ''}`}>{count} / {PRAYERS.length}</span>
      </div>
      <div className="landing-preview-salah">
        <div className={`landing-ring-wrap${count === PRAYERS.length ? ' is-complete' : ''}`}>
          <span className="landing-ring-pulse" aria-hidden="true" />
          <span className="landing-ring-pulse" aria-hidden="true" />
          <PrayerRing value={count} size={124} />
        </div>
        <div className="landing-preview-rows">
          {PRAYERS.map((prayer, index) => (
            <button
              type="button"
              className={`landing-preview-row${done[index] ? ' is-done' : ''}`}
              key={prayer}
              onClick={() => toggle(index)}
              aria-pressed={done[index]}
            >
              <span className="material-symbols-rounded" aria-hidden="true">
                {done[index] ? 'check_circle' : 'radio_button_unchecked'}
              </span>
              <span>{prayer}</span>
              <span className="landing-preview-time">{done[index] ? 'Logged' : 'Tap to log'}</span>
            </button>
          ))}
        </div>
      </div>
      <p className="landing-preview-note">Tap a prayer to log it. A clear picture of the day, without a scoreboard.</p>
    </PreviewFrame>
  );
}

// The ayah on the Qur'an preview, word by word, so each can light up as the
// recitation reaches it.
const PREVIEW_AYAH = ['أَلَا', 'بِذِكْرِ', 'اللَّهِ', 'تَطْمَئِنُّ', 'الْقُلُوبُ'];
// Heights of the sound bars, as a share of the row: uneven, like a voice.
const WAVE_BARS = [34, 62, 48, 86, 58, 40, 74, 96, 66, 44, 80, 54, 36, 70, 92, 60, 46, 78, 56, 38, 68, 88, 52, 42, 76, 64, 48, 58];

function QuranPreview() {
  // The scene: the recitation plays. The sound bars move, a line runs along
  // the bottom of the player, and each word of the ayah lights as it is read.
  // The button pauses all three together.
  const [playing, setPlaying] = useState(() => !wantsLessMotion());
  return (
    <PreviewFrame className={`landing-preview--quran${playing ? ' is-playing' : ''}`}>
      <div className="landing-preview-head">
        <div>
          <span className="landing-preview-kicker">Qur’an</span>
          <h3>Ar-Ra’d · 13:28</h3>
        </div>
        <span className="landing-badge">Abdullah Yusuf Ali</span>
      </div>
      <p className="landing-preview-arabic">
        {PREVIEW_AYAH.map((word, index) => (
          <span key={word} className="landing-ayah-word" style={{ '--word': index }}>{word}{' '}</span>
        ))}
      </p>
      <p className="landing-preview-translation">For without doubt in the remembrance of Allah do hearts find satisfaction.</p>
      <div className="landing-preview-audio">
        <button
          type="button"
          className="landing-preview-play material-symbols-rounded"
          onClick={() => setPlaying((value) => !value)}
          aria-label={playing ? 'Pause the recitation' : 'Play the recitation'}
          aria-pressed={playing}
        >
          {playing ? 'pause' : 'play_arrow'}
        </button>
        <div className="landing-preview-wave" aria-hidden="true">
          {WAVE_BARS.map((height, bar) => (
            <span key={bar} style={{ '--wave': bar, height: `${height}%` }} />
          ))}
        </div>
        <span className="landing-preview-duration">0:32</span>
        <i className="landing-preview-progress" aria-hidden="true" />
      </div>
    </PreviewFrame>
  );
}

function ChallengesPreview() {
  // The scene: the four challenges are checked in for the day, one after
  // another; each streak goes up and its bar grows. Then the day resets.
  const [checked, setChecked] = useState(() => CHALLENGE_DEMO.map(() => false));
  const [touched, setTouched] = useState(false);
  useScene((at) => {
    setChecked(CHALLENGE_DEMO.map(() => false));
    CHALLENGE_DEMO.forEach((_, index) => {
      at(800 + index * 650, () => setChecked((current) => current.map((value, i) => (i === index ? true : value))));
    });
  }, 8200, touched);

  const toggle = (index) => {
    setTouched(true);
    setChecked((current) => current.map((value, i) => (i === index ? !value : value)));
  };
  const today = checked.filter(Boolean).length;

  return (
    <PreviewFrame className="landing-preview--challenges">
      <div className="landing-preview-head">
        <div>
          <span className="landing-preview-kicker">Challenges</span>
          <h3>This week</h3>
        </div>
        <span className={`landing-badge${today === CHALLENGE_DEMO.length ? ' is-full' : ''}`}>{today} of {CHALLENGE_DEMO.length} today</span>
      </div>
      <div className="landing-challenge-grid">
        {CHALLENGE_DEMO.map((item, index) => {
          const streak = item.streak + (checked[index] ? 1 : 0);
          return (
            <button
              type="button"
              className={`landing-challenge${checked[index] ? ' is-checked' : ''}`}
              key={item.name}
              onClick={() => toggle(index)}
              aria-pressed={checked[index]}
              aria-label={`${item.name}: ${streak} day streak. ${checked[index] ? 'Checked in today' : 'Tap to check in'}`}
            >
              <div className="landing-challenge-top">
                <span className="material-symbols-rounded" aria-hidden="true">{checked[index] ? 'check_circle' : item.icon}</span>
                <span className="landing-challenge-streak">
                  <span className="landing-ember material-symbols-rounded" aria-hidden="true">local_fire_department</span>
                  {streak}d
                </span>
              </div>
              <strong>{item.name}</strong>
              <div className="landing-challenge-bar">
                <span style={{ width: `${Math.min(streak * 8, 100)}%` }} />
              </div>
            </button>
          );
        })}
      </div>
      <p className="landing-preview-note">Tap a challenge to check in for today.</p>
    </PreviewFrame>
  );
}

function CommunityPreview() {
  // The scene: likes arrive on the first reflection, each sending a heart
  // floating up, while someone else is writing one of their own.
  const [cheers, setCheers] = useState(0);
  useScene((at) => {
    setCheers(0);
    [1, 2, 3].forEach((count) => at(700 + count * 850, () => setCheers(count)));
  }, 8400, false);

  return (
    <PreviewFrame className="landing-preview--community">
      <div className="landing-preview-head">
        <div>
          <span className="landing-preview-kicker">Community</span>
          <h3>Reflections</h3>
        </div>
        <span className="landing-badge">Feed</span>
      </div>
      <MiniPost
        initial="A"
        name="Amina"
        time="2m"
        cheers={cheers}
        text="A small reminder: consistency matters more than intensity."
      />
      <MiniPost
        initial="Y"
        name="Yusuf"
        time="18m"
        likes={11}
        text="Finished my first full week of reading after Maghrib, alhamdulillah."
      />
      <div className="landing-typing" aria-hidden="true">
        <span className="landing-avatar">S</span>
        <span>Sara is writing a reflection</span>
        <span className="landing-typing-dots"><i /><i /><i /></span>
      </div>
    </PreviewFrame>
  );
}

function FriendsPreview() {
  // The scene: two friends have checked in; a moment later the third does.
  // Her streak ticks up with a "+1", her avatar lights, and the group's bar
  // for the day fills. Then the day begins again.
  const [arrived, setArrived] = useState(() => wantsLessMotion());
  useScene((at) => {
    setArrived(false);
    at(1600, () => setArrived(true));
  }, 7400, false);

  const inToday = FRIEND_DEMO.filter((friend) => friend.done || arrived).length;

  return (
    <PreviewFrame className="landing-preview--friends">
      <div className="landing-preview-head">
        <div>
          <span className="landing-preview-kicker">Friends’ challenge</span>
          <h3>Read after Maghrib</h3>
        </div>
        <span className="landing-badge">4 members</span>
      </div>
      <div className="landing-friends">
        {FRIEND_DEMO.map((friend) => {
          const done = friend.done || arrived;
          const justIn = !friend.done && arrived;
          return (
            <div className={`landing-friend${done ? ' is-in' : ''}${justIn ? ' is-arrived' : ''}`} key={friend.name}>
              <span className="landing-avatar" aria-hidden="true">{friend.initial}</span>
              <div className="landing-friend-meta">
                <strong>{friend.name}</strong>
                <span>{done ? 'Checked in today' : friend.note}</span>
              </div>
              <span className={`landing-friend-streak${done ? ' is-done' : ''}`}>
                <span className={`material-symbols-rounded${done ? ' landing-ember' : ''}`} aria-hidden="true">
                  {done ? 'local_fire_department' : 'schedule'}
                </span>
                {friend.streak + (justIn ? 1 : 0)}d
                {justIn && <span className="landing-plus-one" aria-hidden="true">+1</span>}
              </span>
            </div>
          );
        })}
      </div>
      <div className="landing-friends-today">
        <span>Checked in today</span>
        <div className="landing-friends-bar"><i style={{ width: `${(inToday / FRIEND_DEMO.length) * 100}%` }} /></div>
        <strong>{inToday} of {FRIEND_DEMO.length}</strong>
      </div>
      <p className="landing-preview-note">Everyone sees the streak. Nobody sees your log.</p>
    </PreviewFrame>
  );
}

// How long each feature tab stays up while the tabs are turning by themselves.
// Long enough for a preview to finish playing in and be read: every scene
// above has played its last step by about three and a half seconds. The line
// along the active tab runs for the same time (--lp-turn on the tab row).
const FEATURE_TURN_MS = 4500;

const PREVIEWS = {
  salah: SalahPreview,
  quran: QuranPreview,
  challenges: ChallengesPreview,
  friends: FriendsPreview,
  community: CommunityPreview,
};

// The app's own screens, as the Play Store listing shows them, with the
// listing's captions. The pictures are in public/images/landing/.
const SCREENS = [
  { id: 'times', title: 'Prayer times for where you are', body: 'Reminders at the exact prayer time' },
  { id: 'quran', title: 'Read the Qur’an in your language', body: 'Arabic with the translations you choose' },
  { id: 'audio', title: 'Listen to the Qur’an, even offline', body: 'Full recitations you can save to your phone' },
  { id: 'hadith', title: 'Major hadith collections', body: 'In Arabic, English, Urdu and Tamil' },
  { id: 'dhikr', title: 'Dhikr and duas', body: 'Count your dhikr with a tap' },
  { id: 'masjids', title: 'Find masjids nearby', body: 'On a map, nearest first' },
];

function screenSrc(id) {
  return `/images/landing/screen-${id}.webp`;
}

// A heading whose words rise into place one after another when its section
// is revealed. The words stay plain text, in order, so it reads the same.
function Words({ children }) {
  return String(children).split(/\s+/).filter(Boolean).flatMap((word, index) => [
    <span className="lp-word" key={`${index}-${word}`} style={{ '--w': index }}>
      <span>{word}</span>
    </span>,
    ' ',
  ]);
}

// A phone holding one of the app's screens. The frame is drawn in CSS; the
// picture is the screen alone.
function Phone({ screen, className = '', alt = '', eager = false }) {
  return (
    <div className={`lp-phone ${className}`.trim()}>
      <div className="lp-phone-body">
        <div className="lp-phone-glass">
          <img
            src={screenSrc(screen)}
            alt={alt}
            width="720"
            height="1493"
            loading={eager ? 'eager' : 'lazy'}
            decoding="async"
          />
        </div>
      </div>
    </div>
  );
}

// The app, one screen at a time. The section is several screens tall and its
// stage stays put while the visitor scrolls through it, so the phone holds
// still and its screen changes: how far the section has travelled decides
// which screen is up. Nothing here runs on a timer; it moves only when the
// page is scrolled, or when a caption is chosen, which scrolls to that screen.
function Showcase() {
  const trackRef = useRef(null);
  const activeRef = useRef(0);
  const [active, setActive] = useState(0);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return undefined;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const rect = track.getBoundingClientRect();
      const travel = Math.max(1, rect.height - window.innerHeight);
      const progress = Math.min(1, Math.max(0, -rect.top / travel));
      track.style.setProperty('--show', progress.toFixed(4));
      const next = Math.min(SCREENS.length - 1, Math.floor(progress * SCREENS.length));
      if (next !== activeRef.current) {
        activeRef.current = next;
        setActive(next);
      }
    };
    const request = () => {
      if (!frame) frame = window.requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener('scroll', request, { passive: true });
    window.addEventListener('resize', request);
    return () => {
      window.removeEventListener('scroll', request);
      window.removeEventListener('resize', request);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);

  function goTo(index) {
    const track = trackRef.current;
    if (!track) return;
    const rect = track.getBoundingClientRect();
    const travel = Math.max(1, rect.height - window.innerHeight);
    window.scrollTo({
      top: window.scrollY + rect.top + ((index + 0.5) / SCREENS.length) * travel,
      behavior: wantsLessMotion() ? 'auto' : 'smooth',
    });
  }

  return (
    <section className="lp-show" aria-labelledby="lp-show-title">
      <div className="landing-inner">
        <div className="landing-section-head landing-reveal">
          <h2 id="lp-show-title" className="landing-section-title">
            <Words>Qur’an, Salah &amp; Dua in one app</Words>
          </h2>
        </div>
      </div>
      <div className="lp-show-track" ref={trackRef} style={{ '--steps': SCREENS.length }}>
        <div className="lp-show-pin">
          <div className="landing-inner lp-show-grid">
            <ol className="lp-show-list">
              {SCREENS.map((screen, index) => (
                <li key={screen.id} className={`lp-show-item${index === active ? ' is-active' : ''}`}>
                  <button
                    type="button"
                    className="lp-show-step"
                    onClick={() => goTo(index)}
                    aria-current={index === active ? 'step' : undefined}
                  >
                    <span className="lp-show-step-title">{screen.title}</span>
                    <span className="lp-show-step-body">{screen.body}</span>
                  </button>
                </li>
              ))}
            </ol>
            <div className="lp-show-stage">
              <span className="lp-show-glow" aria-hidden="true" />
              <div className="lp-phone lp-phone--show">
                <div className="lp-phone-body">
                  <div className="lp-phone-glass">
                    {SCREENS.map((screen, index) => (
                      <img
                        key={screen.id}
                        className={`lp-show-screen${index === active ? ' is-active' : ''}${index < active ? ' is-past' : ''}`}
                        src={screenSrc(screen.id)}
                        alt={index === active ? screen.title : ''}
                        width="720"
                        height="1493"
                        loading="lazy"
                        decoding="async"
                      />
                    ))}
                  </div>
                </div>
              </div>
              <div className="lp-show-dots" aria-hidden="true">
                {SCREENS.map((screen, index) => (
                  <i key={screen.id} className={index === active ? 'is-active' : undefined} />
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export default function LandingPage() {
  const { homePath, setTheme, theme, accent, setAccent } = useSession();
  const appHref = homePath || '/quran';

  const [activeFeature, setActiveFeature] = useState('salah');
  // The feature tabs turn their own pages until the visitor takes over: they
  // advance every few seconds while the section is on screen, wait while the
  // pointer or focus is on them, and stop for good once a tab or a preview is
  // used by hand. Nothing advances for readers who ask for less motion.
  const [autoTabs, setAutoTabs] = useState(() => !wantsLessMotion());
  const [tabsHeld, setTabsHeld] = useState(false);
  const [stageInView, setStageInView] = useState(false);
  const stageWrapRef = useRef(null);
  const tabsRef = useRef(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [accentOpen, setAccentOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [ayah, setAyah] = useState(FALLBACK_AYAH);
  const [liveAyah, setLiveAyah] = useState(false);
  const [dark, setDark] = useState(
    () => document.documentElement.getAttribute('data-theme') === 'dark'
  );
  const [selectedAccent, setSelectedAccent] = useState(
    () => document.documentElement.getAttribute('data-accent') || 'green'
  );
  const rootRef = useRef(null);
  const artRef = useRef(null);
  const accentRef = useRef(null);

  const currentAccent = ACCENT_OPTIONS.find((option) => option.value === selectedAccent) || ACCENT_OPTIONS[0];

  const active = FEATURES.find((feature) => feature.id === activeFeature) || FEATURES[0];
  const ActivePreview = PREVIEWS[active.id] || SalahPreview;
  const ayahWords = String(ayah.arabicText || '').split(/\s+/).filter(Boolean);

  // The shell's theme is authoritative once meta arrives; reading the <html>
  // attribute first keeps the toggle correct even if the boot request failed.
  useEffect(() => {
    // "system" is a choice, not a colour: what counts here is what is painted.
    if (theme === 'dark' || theme === 'light' || theme === 'system') setDark(resolveTheme(theme) === 'dark');
  }, [theme]);

  // Same idea for the accent: the session value wins once it is known, and
  // falling back to the attribute covers the first paint before meta arrives.
  useEffect(() => {
    if (typeof accent === 'string' && ACCENT_OPTIONS.some((option) => option.value === accent)) {
      setSelectedAccent(accent);
    }
  }, [accent]);

  useEffect(() => {
    if (!accentOpen) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape') setAccentOpen(false);
    };
    const onPointerDown = (event) => {
      if (accentRef.current && !accentRef.current.contains(event.target)) {
        setAccentOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [accentOpen]);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  // The public Qur'an index already carries the global Ayah of the Day in the
  // reader's primary translation. Reusing it keeps one source of truth.
  useEffect(() => {
    let cancelled = false;
    quran.index()
      .then((data) => {
        const next = data && data.ayahOfTheDay;
        if (!cancelled && next && next.arabicText && next.translationText) {
          setAyah(next);
          setLiveAyah(true);
        }
      })
      .catch(() => {
        // The fallback is already on screen; a failed fetch is not something a
        // visitor needs to see on a marketing page.
      });
    return () => { cancelled = true; };
  }, []);

  // What moves with the scroll. How far down the page the visitor is fills
  // the line under the navigation and decides which of the three glows
  // behind the page shows; and a few parts of the page (the phones in the
  // hero, the ayah, the three steps, the phone in the Android card) are
  // marked data-scrub and are told how far they have come up the window. All
  // of it is written as CSS variables, once a frame, and only when the page
  // is scrolled or resized; nothing here runs on a timer.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;
    const scrubs = wantsLessMotion() ? [] : Array.from(root.querySelectorAll('[data-scrub]'));
    const clamp = (value) => Math.min(1, Math.max(0, value));
    const peak = (value, from, top, to) => {
      if (value <= from || value >= to) return 0;
      return value < top ? (value - from) / (top - from) : (to - value) / (to - top);
    };
    let frame = 0;
    const measure = () => {
      frame = 0;
      const vh = window.innerHeight;
      const y = window.scrollY;
      const page = clamp(y / Math.max(1, document.documentElement.scrollHeight - vh));
      root.style.setProperty('--lp-page', page.toFixed(4));
      root.style.setProperty('--lp-glow-1', (1 - clamp(page / 0.36)).toFixed(3));
      root.style.setProperty('--lp-glow-2', peak(page, 0.1, 0.48, 0.88).toFixed(3));
      root.style.setProperty('--lp-glow-3', clamp((page - 0.6) / 0.36).toFixed(3));
      scrubs.forEach((node) => {
        const rect = node.getBoundingClientRect();
        if (rect.bottom < -vh || rect.top > vh * 2) return;
        let progress;
        if (node.dataset.scrub === 'hero') progress = y / Math.max(1, vh * 0.9);
        else if (node.dataset.scrub === 'enter') progress = (vh * 0.9 - rect.top) / (vh * 0.5);
        else progress = (vh - rect.top) / (vh + rect.height);
        node.style.setProperty('--p', clamp(progress).toFixed(4));
      });
    };
    const request = () => {
      if (!frame) frame = window.requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener('scroll', request, { passive: true });
    window.addEventListener('resize', request);
    window.addEventListener('load', request);
    return () => {
      window.removeEventListener('scroll', request);
      window.removeEventListener('resize', request);
      window.removeEventListener('load', request);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);

  // Reveal sections as they enter the viewport. Without JS (or with reduced
  // motion) everything starts visible, so the page is never blank.
  useEffect(() => {
    const nodes = Array.from(document.querySelectorAll('.landing-reveal'));
    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced || !('IntersectionObserver' in window)) {
      nodes.forEach((node) => node.classList.add('is-visible'));
      return undefined;
    }
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('is-visible');
        observer.unobserve(entry.target);
      });
    }, { threshold: 0.15, rootMargin: '0px 0px -40px 0px' });
    nodes.forEach((node) => observer.observe(node));
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    const previous = root.style.scrollBehavior;
    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!reduced) root.style.scrollBehavior = 'smooth';
    return () => { root.style.scrollBehavior = previous; };
  }, []);

  function handleArtMove(event) {
    const node = artRef.current;
    if (!node) return;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const rect = node.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width - 0.5;
    const y = (event.clientY - rect.top) / rect.height - 0.5;
    node.style.setProperty('--mx', x.toFixed(3));
    node.style.setProperty('--my', y.toFixed(3));
  }

  function handleArtLeave() {
    const node = artRef.current;
    if (!node) return;
    node.style.setProperty('--mx', '0');
    node.style.setProperty('--my', '0');
  }

  function toggleTheme() {
    const next = dark ? 'light' : 'dark';
    setDark(!dark);
    setTheme(next);
    // /settings writes the guest store too, so a visitor's choice survives a
    // reload even before they have an account. A failure is not worth surfacing.
    api.post('/settings', { theme: next }).catch(() => {});
  }

  function chooseAccent(value) {
    setSelectedAccent(value);
    setAccent(value);
    setAccentOpen(false);
    // Same guest-store write as the theme toggle, so the palette survives a
    // reload before the visitor has an account.
    api.post('/settings', { accent: value }).catch(() => {});
  }

  useEffect(() => {
    const node = stageWrapRef.current;
    if (!node || typeof IntersectionObserver !== 'function') return undefined;
    const observer = new IntersectionObserver((entries) => {
      setStageInView(entries.some((entry) => entry.isIntersecting));
    }, { threshold: 0.35 });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const tabsTurning = autoTabs && !tabsHeld && stageInView;

  useEffect(() => {
    if (!tabsTurning) return undefined;
    const timer = window.setTimeout(() => {
      const index = FEATURES.findIndex((feature) => feature.id === activeFeature);
      setActiveFeature(FEATURES[(index + 1) % FEATURES.length].id);
    }, FEATURE_TURN_MS);
    return () => window.clearTimeout(timer);
  }, [tabsTurning, activeFeature]);

  // On a phone the tabs are a row that scrolls sideways, wider than the
  // screen. Whenever the tab that is up changes, by itself or by hand, the
  // row is moved so that tab is in view, in the middle where there is room.
  // Only the row moves: the page stays where it is.
  useEffect(() => {
    const row = tabsRef.current;
    if (!row || row.scrollWidth <= row.clientWidth) return;
    const tab = row.querySelector('.landing-tab.is-active');
    if (!tab) return;
    const rowBox = row.getBoundingClientRect();
    const tabBox = tab.getBoundingClientRect();
    const left = row.scrollLeft + (tabBox.left - rowBox.left) - (rowBox.width - tabBox.width) / 2;
    row.scrollTo({ left: Math.max(0, left), behavior: wantsLessMotion() ? 'auto' : 'smooth' });
  }, [activeFeature]);

  function handleTabKey(event) {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    const tabs = event.currentTarget.parentElement;
    const index = FEATURES.findIndex((feature) => feature.id === activeFeature);
    const step = event.key === 'ArrowRight' ? 1 : -1;
    const next = FEATURES[(index + step + FEATURES.length) % FEATURES.length];
    setAutoTabs(false);
    setActiveFeature(next.id);
    if (tabs && tabs.children[FEATURES.indexOf(next)]) {
      tabs.children[FEATURES.indexOf(next)].focus();
    }
  }

  function closeMenu() {
    setMenuOpen(false);
  }

  return (
    <div className="landing lp" ref={rootRef}>
      <a className="landing-skip" href="#landing-main">Skip to content</a>

      {/* Behind the page: three soft glows of the accent colour, which give
          way to one another as the page is scrolled, over a fine grid that
          fades out below the top. The effect above sets how much of each
          glow shows. */}
      <div className="lp-backdrop" aria-hidden="true">
        <span className="lp-glow lp-glow--one" />
        <span className="lp-glow lp-glow--two" />
        <span className="lp-glow lp-glow--three" />
        <span className="lp-backdrop-grid" />
      </div>

      <header className={`landing-nav${scrolled ? ' is-scrolled' : ''}`}>
        {/* How far down the page the visitor is: a line along the foot of
            the bar, filling from the left. */}
        <span className="lp-progress" aria-hidden="true"><i /></span>
        <div className="landing-inner landing-nav-inner">
          <Link to="/" className="landing-brand" aria-label="Hasanath home">
            <span className="landing-brand-mark material-symbols-rounded" aria-hidden="true">mosque</span>
            <span className="landing-brand-text">Hasanath</span>
          </Link>

          <nav className="landing-links" aria-label="Landing sections">
            {NAV_LINKS.map((link) => (
              <a key={link.href} href={link.href}>{link.label}</a>
            ))}
          </nav>

          <div className="landing-nav-actions">
            <div className="landing-accent" ref={accentRef}>
              <button
                type="button"
                className="landing-accent-btn"
                onClick={() => setAccentOpen((open) => !open)}
                aria-haspopup="menu"
                aria-expanded={accentOpen}
                aria-label={`Accent colour: ${currentAccent.label}`}
                title={`Accent colour: ${currentAccent.label}`}
              >
                <span
                  className="landing-accent-dot"
                  style={{ '--swatch': accentSwatch(currentAccent) }}
                  aria-hidden="true"
                />
              </button>
              {accentOpen && (
                <div className="landing-accent-menu" role="menu" aria-label="Accent colour">
                  {ACCENT_OPTIONS.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      role="menuitemradio"
                      aria-checked={option.value === selectedAccent}
                      className={`landing-accent-option${option.value === selectedAccent ? ' is-active' : ''}`}
                      onClick={() => chooseAccent(option.value)}
                    >
                      <span
                        className="landing-accent-swatch"
                        style={{ '--swatch': accentSwatch(option) }}
                        aria-hidden="true"
                      />
                      <span className="landing-accent-name">{option.label}</span>
                      {option.value === selectedAccent && (
                        <span className="material-symbols-rounded landing-accent-check" aria-hidden="true">
                          check
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button
              type="button"
              className="landing-theme"
              onClick={toggleTheme}
              aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
              title={dark ? 'Switch to light mode' : 'Switch to dark mode'}
            >
              <span className="material-symbols-rounded" aria-hidden="true">
                {dark ? 'light_mode' : 'dark_mode'}
              </span>
            </button>
            <Link to="/login" className="btn btn-outline">
              <span className="material-symbols-rounded" aria-hidden="true">login</span>
              Sign in
            </Link>
            <Link to="/register" className="btn btn-primary">
              <span className="material-symbols-rounded" aria-hidden="true">person_add</span>
              Get started
            </Link>
          </div>

          <button
            type="button"
            className="landing-menu-btn"
            onClick={() => setMenuOpen((open) => !open)}
            aria-expanded={menuOpen}
            aria-controls="landing-mobile-menu"
            aria-label={menuOpen ? 'Close menu' : 'Open menu'}
          >
            <span className="material-symbols-rounded" aria-hidden="true">
              {menuOpen ? 'close' : 'menu'}
            </span>
          </button>
        </div>

        {menuOpen && (
          <div className="landing-mobile-menu" id="landing-mobile-menu">
            <nav className="landing-mobile-links" aria-label="Landing sections">
              {NAV_LINKS.map((link) => (
                <a key={link.href} href={link.href} onClick={closeMenu}>{link.label}</a>
              ))}
            </nav>
            <div className="landing-mobile-actions">
              <Link to="/login" className="btn btn-outline" onClick={closeMenu}>
                <span className="material-symbols-rounded" aria-hidden="true">login</span>
                Sign in
              </Link>
              <Link to="/register" className="btn btn-primary" onClick={closeMenu}>
                <span className="material-symbols-rounded" aria-hidden="true">person_add</span>
                Get started
              </Link>
            </div>
          </div>
        )}
      </header>

      <main id="landing-main">
        <section className="lp-hero" aria-labelledby="landing-hero-title">
          <div className="landing-inner lp-hero-grid">
            <div className="lp-hero-copy">
              <p className="landing-eyebrow lp-rise">
                <span className="landing-eyebrow-dot" aria-hidden="true" />
                A calmer way to grow
              </p>
              <h1 id="landing-hero-title" className="lp-headline">
                <span className="lp-headline-line"><span>Every good deed,</span></span>
                <span className="lp-headline-line"><span className="landing-grad">remembered.</span></span>
              </h1>
              <p className="lp-lede lp-rise" style={{ '--rise': 2 }}>
                Track your salah, read the Qur’an, keep your dhikr, find the masjid
                nearest you, and take on challenges with friends — in one quiet,
                ad-free place.
              </p>
              {/* Three ways in, as one block: the web app and the Android app
                  side by side, and under them, as wide as the two together,
                  looking around without an account. All three are the same
                  height and shape. The middle one holds Google's own badge,
                  shown without its outline so that the button's edge is the
                  only edge. Until the app is on Google Play it is a label,
                  not a link. */}
              <div className="lp-cta lp-rise" style={{ '--rise': 3 }}>
                <Link to="/register" className="btn btn-primary lp-cta-btn">
                  Begin your journey
                </Link>
                {PLAY_STORE_URL ? (
                  <a className="btn lp-cta-btn lp-store" href={PLAY_STORE_URL} target="_blank" rel="noopener noreferrer">
                    <img src="/images/google-play-badge.png" alt="Get it on Google Play" width="478" height="142" />
                  </a>
                ) : (
                  <span className="btn btn-outline landing-android-btn is-soon" aria-disabled="true">
                    <span className="material-symbols-rounded" aria-hidden="true">android</span>
                    Android app
                    <span className="landing-android-btn-meta">Coming soon on Google Play</span>
                  </span>
                )}
                <Link to={appHref} className="btn btn-outline lp-cta-btn lp-cta-guest">
                  Explore without an account
                </Link>
              </div>
              <div className="lp-trust lp-rise" style={{ '--rise': 4 }}>
                <span className="landing-trust-item">
                  <span className="material-symbols-rounded" aria-hidden="true">check_circle</span>
                  Free to use
                </span>
                <span className="landing-trust-item">
                  <span className="material-symbols-rounded" aria-hidden="true">block</span>
                  No ads
                </span>
                <span className="landing-trust-item">
                  <span className="material-symbols-rounded" aria-hidden="true">lock</span>
                  Your data stays yours
                </span>
                {/* The app's languages: Settings > Language. */}
                <span className="landing-trust-item">
                  <span className="material-symbols-rounded" aria-hidden="true">chat_bubble</span>
                  In English, Tamil and Urdu
                </span>
              </div>
            </div>

            {/* The app itself, on three phones: real screens, not drawings.
                They lean toward the pointer and drift apart as the page
                scrolls. All of it is decoration: the same screens are shown,
                with their names, in the section below. */}
            <div
              className="lp-hero-art"
              ref={artRef}
              data-scrub="hero"
              onMouseMove={handleArtMove}
              onMouseLeave={handleArtLeave}
              aria-hidden="true"
            >
              <span className="lp-rings" />
              <Phone screen="quran" className="lp-phone--left" eager />
              <Phone screen="dhikr" className="lp-phone--right" eager />
              <Phone screen="times" className="lp-phone--main" eager />
              <span className="lp-chip lp-chip--remind">
                <span className="material-symbols-rounded">notifications</span>
                Maghrib in 10 minutes
              </span>
              <span className="lp-chip lp-chip--streak">
                <span className="material-symbols-rounded">local_fire_department</span>
                12 day streak
              </span>
              <span className="lp-chip lp-chip--private">
                <span className="material-symbols-rounded">verified</span>
                Private by design
              </span>
            </div>
          </div>
        </section>

        <div className="landing-marquee" aria-hidden="true">
          <div className="landing-marquee-track">
            {[0, 1].map((group) => (
              <div className="landing-marquee-group" key={group}>
                {['Salah', 'Qur’an', 'Dhikr & Dua', 'Masjids Nearby', 'Challenges', 'Friends', 'Hadith', 'Qibla', 'Charity', 'Community'].map((item) => (
                  <span className="landing-marquee-item" key={`${group}-${item}`}>
                    {item}
                    <span className="landing-marquee-star material-symbols-rounded">star</span>
                  </span>
                ))}
              </div>
            ))}
          </div>
        </div>

        <Showcase />

        {/* What Hasanath is, and is not, paid for by. These three are the
            reason someone can trust an app with their worship, so they get a
            section of their own near the top, and it closes with the only
            thing asked in return. */}
        <section className="landing-section landing-section--tight" aria-labelledby="promise-title">
          <div className="landing-inner">
            <div className="landing-section-head landing-reveal">
              <p className="landing-kicker">Our promise</p>
              <h2 id="promise-title" className="landing-section-title">
                <Words>Free. No ads. No outside funding.</Words>
              </h2>
            </div>
            <div className="landing-promise-grid">
              {PROMISES.map((item, index) => (
                <div
                  className="landing-promise landing-reveal"
                  key={item.title}
                  style={{ '--step-delay': `${index * 0.08}s` }}
                >
                  <span className="landing-promise-icon material-symbols-rounded" aria-hidden="true">{item.icon}</span>
                  <h3>{item.title}</h3>
                  <p>{item.body}</p>
                </div>
              ))}
            </div>
            <p className="landing-dua landing-reveal">
              <span className="material-symbols-rounded" aria-hidden="true">volunteer_activism</span>
              <span>
                If Hasanath benefits you, all we ask is that you <strong>include us in your duas</strong>.
              </span>
            </p>
          </div>
        </section>

        <section id="features" className="landing-section" aria-labelledby="features-title">
          <div className="landing-inner">
            <div className="landing-section-head landing-reveal">
              <p className="landing-kicker">One quiet place</p>
              <h2 id="features-title" className="landing-section-title">
                <Words>Everything your worship needs.</Words>
              </h2>
              <p className="landing-section-lede">
                No dashboards to manage, no streak anxiety. Just the practices you
                already care about, laid out clearly.
              </p>
            </div>

            <div
              className="landing-stage-wrap"
              ref={stageWrapRef}
              onMouseEnter={() => setTabsHeld(true)}
              onMouseLeave={() => setTabsHeld(false)}
              onFocus={() => setTabsHeld(true)}
              onBlur={() => setTabsHeld(false)}
            >
            <div
              className="landing-tabs"
              role="tablist"
              aria-label="Hasanath features"
              ref={tabsRef}
              style={{ '--lp-turn': `${FEATURE_TURN_MS}ms` }}
            >
              {FEATURES.map((feature) => (
                <button
                  key={feature.id}
                  type="button"
                  role="tab"
                  id={`landing-tab-${feature.id}`}
                  aria-selected={active.id === feature.id}
                  aria-controls="landing-feature-panel"
                  tabIndex={active.id === feature.id ? 0 : -1}
                  className={`landing-tab${active.id === feature.id ? ' is-active' : ''}${active.id === feature.id && tabsTurning ? ' is-timed' : ''}`}
                  onClick={() => { setAutoTabs(false); setActiveFeature(feature.id); }}
                  onKeyDown={handleTabKey}
                >
                  <span className="material-symbols-rounded" aria-hidden="true">{feature.icon}</span>
                  {feature.label}
                </button>
              ))}
            </div>

            <div
              className="landing-stage"
              key={active.id}
              role="tabpanel"
              id="landing-feature-panel"
              aria-labelledby={`landing-tab-${active.id}`}
            >
              {/* A tap inside the preview means the visitor is using it: the
                  tabs stop turning so it is not taken away mid-tap. */}
              <div className="landing-stage-preview" onClickCapture={() => setAutoTabs(false)}>
                <ActivePreview />
              </div>
              <div className="landing-stage-copy">
                <span
                  className="landing-stage-icon material-symbols-rounded"
                  aria-hidden="true"
                >
                  {active.icon}
                </span>
                <h3>{active.title}</h3>
                <p>{active.body}</p>
                <ul className="landing-checklist">
                  {active.points.map((point) => (
                    <li key={point}>
                      <span className="material-symbols-rounded" aria-hidden="true">check</span>
                      {point}
                    </li>
                  ))}
                </ul>
                <Link to={active.to} className="landing-text-link">
                  Explore {active.label}
                  <span className="material-symbols-rounded" aria-hidden="true">arrow_forward</span>
                </Link>
              </div>
            </div>
            </div>
          </div>
        </section>

        <section id="together" className="landing-section landing-together" aria-labelledby="together-title">
          <div className="landing-inner landing-split">
            <div className="landing-split-copy landing-reveal">
              <p className="landing-kicker">Together</p>
              <h2 id="together-title" className="landing-section-title">
                <Words>Good habits hold better with company.</Words>
              </h2>
              <p className="landing-section-lede">
                Add a friend by username, then start a challenge you all check in
                to. You see each other’s streaks and nothing else — the daily
                nudging happens without anyone reading your records.
              </p>
              <ul className="landing-checklist">
                <li>
                  <span className="material-symbols-rounded" aria-hidden="true">check</span>
                  Find friends by username, accept or decline requests
                </li>
                <li>
                  <span className="material-symbols-rounded" aria-hidden="true">check</span>
                  One shared challenge for up to 20 friends
                </li>
                <li>
                  <span className="material-symbols-rounded" aria-hidden="true">check</span>
                  Daily check-ins with a shared streak and a leaderboard
                </li>
                <li>
                  <span className="material-symbols-rounded" aria-hidden="true">check</span>
                  Catch up on a missed day from the past week
                </li>
                <li>
                  <span className="material-symbols-rounded" aria-hidden="true">check</span>
                  A notification when someone invites, accepts or checks in
                </li>
              </ul>
              <Link to="/challenges" className="btn btn-primary">
                Start a challenge with friends
                <span className="material-symbols-rounded" aria-hidden="true">arrow_forward</span>
              </Link>
            </div>

            <div className="landing-community-stack landing-reveal">
              <div className="landing-card">
                <div className="landing-card-top">
                  <span className="landing-card-eyebrow">New invitation</span>
                  <span className="landing-pill">Just now</span>
                </div>
                <p className="landing-invite-text">
                  <strong>Amina</strong> invited you to <strong>Read after Maghrib</strong>.
                </p>
                <div className="landing-invite-actions" aria-hidden="true">
                  <span className="landing-invite-btn is-accept">Accept</span>
                  <span className="landing-invite-btn">Decline</span>
                </div>
              </div>

              <div className="landing-card">
                <div className="landing-card-top">
                  <span className="landing-card-eyebrow">Shared streak</span>
                  <span className="landing-pill">7 days</span>
                </div>
                <div className="landing-streak-top">
                  <span className="landing-flame material-symbols-rounded" aria-hidden="true">
                    local_fire_department
                  </span>
                  <div>
                    <strong>7</strong>
                    <span>days together</span>
                  </div>
                </div>
                <div className="landing-friends">
                  {FRIEND_DEMO.map((friend) => (
                    <div className="landing-friend" key={`shared-${friend.name}`}>
                      <span className="landing-avatar" aria-hidden="true">{friend.initial}</span>
                      <div className="landing-friend-meta">
                        <strong>{friend.name}</strong>
                        <span>Best {friend.streak}</span>
                      </div>
                      <span className={`landing-friend-streak${friend.done ? ' is-done' : ''}`}>
                        <span className="material-symbols-rounded" aria-hidden="true">
                          {friend.done ? 'check_circle' : 'radio_button_unchecked'}
                        </span>
                        {friend.done ? 'Today' : 'Pending'}
                      </span>
                    </div>
                  ))}
                </div>
                <p className="landing-card-hint">Three of four checked in today.</p>
              </div>

              <div className="landing-community-note">
                <span className="material-symbols-rounded" aria-hidden="true">lock</span>
                Friends see the challenge you share. Your salah and reading log stay private.
              </div>
            </div>
          </div>
        </section>

        <section id="quran" className="landing-section landing-quran" aria-labelledby="quran-title">
          <div className="landing-inner landing-split">
            <div className="landing-split-copy landing-reveal">
              <p className="landing-kicker">The Qur’an</p>
              <h2 id="quran-title" className="landing-section-title">
                <Words>Open the Qur’an, without the noise.</Words>
              </h2>
              <p className="landing-section-lede">
                All 114 surahs, the translations you trust, and reciter audio in the
                same calm reader. Your place is remembered for next time.
              </p>
              <ul className="landing-checklist">
                <li>
                  <span className="material-symbols-rounded" aria-hidden="true">check</span>
                  114 surahs with Arabic and translation
                </li>
                <li>
                  <span className="material-symbols-rounded" aria-hidden="true">check</span>
                  Multiple translations and reciters
                </li>
                <li>
                  <span className="material-symbols-rounded" aria-hidden="true">check</span>
                  Ayah of the Day, in your primary translation
                </li>
                <li>
                  <span className="material-symbols-rounded" aria-hidden="true">check</span>
                  Bookmarks and last-read position
                </li>
              </ul>
              <Link to="/quran" className="btn btn-primary">
                Read the Qur’an
                <span className="material-symbols-rounded" aria-hidden="true">arrow_forward</span>
              </Link>
            </div>

            <div className="landing-ayah-live landing-reveal" data-scrub="enter">
              <div className="landing-ayah-live-head">
                <div>
                  <span className="landing-card-eyebrow">Ayah of the day</span>
                  <h3>{ayah.surahName}</h3>
                </div>
                <span className="landing-pill">{liveAyah ? 'Live' : 'Daily'}</span>
              </div>
              {/* The ayah lights up word by word as it comes up the page.
                  The words are the ayah's own, split only at its spaces. */}
              <p
                className="landing-ayah-live-arabic lp-lit"
                lang="ar"
                dir="rtl"
                style={{ '--n': ayahWords.length }}
              >
                {ayahWords.map((word, index) => (
                  <span key={`${index}-${word}`} className="lp-lit-word" style={{ '--i': index }}>{word}{' '}</span>
                ))}
              </p>
              <p className="landing-ayah-live-translation">{ayah.translationText}</p>
              <div className="landing-ayah-live-meta">
                <span>{ayah.surahName} · {ayah.surahNo}:{ayah.ayahNo}</span>
                <span>{ayah.translationLabel || 'Translation'}</span>
              </div>
              <Link
                to={`/surah/${ayah.surahNo}?ayah=${ayah.ayahNo}`}
                className="landing-text-link"
              >
                Read the full surah
                <span className="material-symbols-rounded" aria-hidden="true">arrow_forward</span>
              </Link>
            </div>
          </div>
        </section>

        <section id="how" className="landing-section" aria-labelledby="how-title">
          <div className="landing-inner">
            <div className="landing-section-head landing-reveal">
              <p className="landing-kicker">A simple rhythm</p>
              <h2 id="how-title" className="landing-section-title">
                <Words>Three steps, repeated gently.</Words>
              </h2>
              <p className="landing-section-lede">
                Hasanath is built around consistency, not perfection. Start where
                you are.
              </p>
            </div>
            {/* The three steps sit on one line, and the line fills as the
                section comes up the page: each step lights as it is reached. */}
            <div className="landing-steps" data-scrub="enter">
              <span className="lp-steps-line" aria-hidden="true"><i /></span>
              {STEPS.map((step, index) => (
                <div
                  className="landing-step landing-reveal"
                  key={step.title}
                  style={{ '--step-delay': `${index * 0.1}s`, '--at': index * 0.42 }}
                >
                  <span className="landing-step-number">
                    {String(index + 1).padStart(2, '0')}
                  </span>
                  <span className="landing-step-icon material-symbols-rounded" aria-hidden="true">
                    {step.icon}
                  </span>
                  <h3>{step.title}</h3>
                  <p>{step.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section
          id="community"
          className="landing-section landing-community"
          aria-labelledby="community-title"
        >
          <div className="landing-inner landing-split landing-split--reverse">
            <div className="landing-community-stack landing-reveal">
              <MiniPost
                initial="A"
                name="Amina"
                time="2m"
                text="A small reminder: consistency matters more than intensity. One page today is enough."
              />
              <MiniPost
                initial="Y"
                name="Yusuf"
                time="18m"
                text="Finished my first full week of reading after Maghrib, alhamdulillah. Small steps add up."
              />
              <div className="landing-community-note">
                <span className="material-symbols-rounded" aria-hidden="true">lock</span>
                You choose what to share. Your logs stay private.
              </div>
            </div>

            <div className="landing-split-copy landing-reveal">
              <p className="landing-kicker">Community</p>
              <h2 id="community-title" className="landing-section-title">
                <Words>Reflections worth sharing.</Words>
              </h2>
              <p className="landing-section-lede">
                Share a verse, a lesson, or a quiet win. Read what others are
                learning — without the noise of a general feed.
              </p>
              <ul className="landing-checklist">
                <li>
                  <span className="material-symbols-rounded" aria-hidden="true">check</span>
                  A feed built around reflection, not engagement
                </li>
                <li>
                  <span className="material-symbols-rounded" aria-hidden="true">check</span>
                  Public profiles, private worship logs
                </li>
                <li>
                  <span className="material-symbols-rounded" aria-hidden="true">check</span>
                  Share a post with a single link
                </li>
              </ul>
              <Link to="/posts" className="btn btn-primary">
                Visit the feed
                <span className="material-symbols-rounded" aria-hidden="true">arrow_forward</span>
              </Link>
            </div>
          </div>
        </section>

        <section className="landing-section" aria-labelledby="tools-title">
          <div className="landing-inner">
            <div className="landing-section-head landing-reveal">
              <p className="landing-kicker">Everything inside</p>
              <h2 id="tools-title" className="landing-section-title">
                <Words>The rest of the day, in the same place.</Words>
              </h2>
              <p className="landing-section-lede">
                Hadith, prayer times, the qiblah, the Hijri calendar, giving, dhikr
                and duas, the masjids near you and reminders — all one tap from the
                tracker.
              </p>
            </div>
            <div className="landing-tools">
              {TOOLS.map((tool, index) => (
                <Link
                  key={tool.title}
                  to={tool.to}
                  className="landing-tool landing-reveal"
                  style={{ '--step-delay': `${(index % 3) * 0.07}s` }}
                >
                  <span className={`landing-tool-art landing-tool-art--${tool.art}`} aria-hidden="true">
                    <ToolArt kind={tool.art} />
                  </span>
                  <span className="landing-tool-icon material-symbols-rounded" aria-hidden="true" data-icon={tool.icon}>
                    {tool.icon}
                  </span>
                  <h3>
                    {tool.title}
                    <span className="material-symbols-rounded" aria-hidden="true">arrow_forward</span>
                  </h3>
                  <p>{tool.body}</p>
                </Link>
              ))}
            </div>
          </div>
        </section>

        <section className="landing-section landing-android" aria-labelledby="android-title">
          <div className="landing-inner">
            <div className="landing-android-card landing-reveal" data-scrub="through">
              <div className="lp-android-main">
                <span className="landing-android-mark material-symbols-rounded" aria-hidden="true">
                  android
                </span>
                <div className="landing-android-copy">
                  <p className="landing-kicker">Also on Android</p>
                  <h2 id="android-title"><Words>{PLAY_STORE_URL ? 'Keep it on your phone.' : 'Coming soon on Google Play.'}</Words></h2>
                  <p>
                    The Hasanath Android app brings an app icon, prayer reminders and
                    the Ayah of the Day as notifications, with the same tracker and
                    your account.
                    {!PLAY_STORE_URL && ' Until it is live, everything works right here in your browser.'}
                  </p>
                </div>
                <div className="landing-android-actions">
                  {PLAY_STORE_URL ? (
                    <a className="btn lp-cta-btn lp-store" href={PLAY_STORE_URL} target="_blank" rel="noopener noreferrer">
                      <img src="/images/google-play-badge.png" alt="Get it on Google Play" width="478" height="142" />
                    </a>
                  ) : (
                    <>
                      <Link to={appHref} className="btn btn-primary">
                        <span className="material-symbols-rounded" aria-hidden="true">arrow_forward</span>
                        Open Hasanath
                      </Link>
                      <span className="landing-android-hint">
                        Launching soon on Google Play.
                      </span>
                    </>
                  )}
                </div>
              </div>
              <div className="lp-android-art" aria-hidden="true">
                <Phone screen="times" className="lp-phone--android" />
              </div>
            </div>
          </div>
        </section>

        <section className="landing-quote-section" aria-label="A reminder">
          <div className="landing-inner">
            <figure className="landing-quote landing-reveal">
              <p className="landing-quote-arabic" lang="ar" dir="rtl">
                أَحَبُّ الْأَعْمَالِ إِلَى اللَّهِ أَدْوَمُهَا وَإِنْ قَلَّ
              </p>
              <blockquote className="landing-quote-text">
                “The most beloved deeds to Allah are those that are most consistent,
                even if they are small.”
              </blockquote>
              <figcaption className="landing-quote-cite">Sahih al-Bukhari 6464</figcaption>
            </figure>
          </div>
        </section>

        <section className="landing-final-section" aria-labelledby="landing-final-title">
          <div className="landing-inner">
            <div className="landing-final landing-reveal">
              <span className="landing-final-orbit" aria-hidden="true" />
              <p className="landing-kicker">Start where you are</p>
              <h2 id="landing-final-title" className="landing-final-title">
                <Words>One prayer. One page. One day.</Words>
              </h2>
              <p className="landing-final-lede">
                You do not need a perfect week to begin. You need one small deed,
                today.
              </p>
              <div className="landing-final-actions">
                <Link to="/register" className="btn btn-primary">
                  Create your account
                  <span className="material-symbols-rounded" aria-hidden="true">arrow_forward</span>
                </Link>
                <Link to={appHref} className="btn btn-outline">
                  Try it first
                  <span className="material-symbols-rounded" aria-hidden="true">arrow_forward</span>
                </Link>
              </div>
              <p className="landing-final-note">Free to use · No ads · No subscription</p>
            </div>
          </div>
        </section>
      </main>

      <footer className="landing-footer">
        <div className="landing-inner landing-footer-grid">
          <div className="landing-footer-brand">
            <Link to="/" className="landing-brand" aria-label="Hasanath home">
              <span className="landing-brand-mark material-symbols-rounded" aria-hidden="true">
                mosque
              </span>
              <span className="landing-brand-text">Hasanath</span>
            </Link>
            <p>Every good deed, remembered.</p>
            <p className="landing-footer-note">
              A calm place for salah, Qur’an, and the small habits that add up.
            </p>
            <a
              className="landing-footer-parent"
              href={UMI_APPS.href}
              target="_blank"
              rel="noopener noreferrer"
            >
              <span className="landing-footer-parent-mark" aria-hidden="true">
                <svg viewBox="0 0 24 24" focusable="false">
                  <defs>
                    <linearGradient id="umiMiniRing" x1="0" y1="0" x2="1" y2="1">
                      <stop offset="0" stopColor="#2dd4bf" />
                      <stop offset="0.5" stopColor="#6366f1" />
                      <stop offset="1" stopColor="#ffb45c" />
                    </linearGradient>
                    <clipPath id="umiMiniClip">
                      <circle cx="12" cy="12" r="10" />
                    </clipPath>
                  </defs>
                  <g clipPath="url(#umiMiniClip)">
                    <circle cx="12" cy="12" r="10" fill="#0a1024" />
                    <circle cx="12" cy="13.6" r="9" fill="#ff8a3d" opacity="0.22" />
                    <circle cx="12" cy="12.8" r="4" fill="#ffd166" />
                    <path
                      d="M1.5 16 5.6 10.5 8 13.2 10.8 8l2.8 5.4 2.4-2.6 6.5 5.2Z"
                      fill="#2dd4bf"
                    />
                    <path
                      d="M1.5 18.2 4.8 13.6l2.6 2.6 2.8-4.2 3.2 4.6 2.9-3.4 5.2 5Z"
                      fill="#3b82f6"
                      opacity="0.9"
                    />
                    <path
                      d="M1.5 20.6 5 16.6l2.6 2.4 2.5-3.7 2.8 3.8 3.1-2.8 4.5 4.3Z"
                      fill="#22305c"
                    />
                  </g>
                  <circle
                    cx="12"
                    cy="12"
                    r="10.6"
                    fill="none"
                    stroke="url(#umiMiniRing)"
                    strokeWidth="1.2"
                  />
                </svg>
              </span>
              <span>
                A product of <strong>{UMI_APPS.name}</strong>
              </span>
              <svg
                className="landing-footer-parent-arrow"
                viewBox="0 0 24 24"
                aria-hidden="true"
                focusable="false"
              >
                <path
                  d="M8 16 16 8M9 8h7v7"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </a>
          </div>

          <div className="landing-footer-col">
            <h3>App</h3>
            <Link to="/quran">Qur’an</Link>
            <Link to="/hadith">Hadith</Link>
            <Link to="/dhikr">Dhikr &amp; Dua</Link>
            <Link to="/salah">Salah Tracker</Link>
            <Link to="/challenges">Challenges</Link>
            <Link to="/posts">Community</Link>
            <Link to="/charity">Charity</Link>
            <Link to="/stats">Stats</Link>
            {PLAY_STORE_URL ? (
              <a href={PLAY_STORE_URL} target="_blank" rel="noopener noreferrer">Android app</a>
            ) : (
              <span className="landing-footer-soon">Android app · coming soon</span>
            )}
          </div>

          <div className="landing-footer-col">
            <h3>Account</h3>
            <Link to="/login">Sign in</Link>
            <Link to="/register">Create an account</Link>
            <Link to={appHref}>Continue as guest</Link>
            <a href={`mailto:${SUPPORT_EMAIL}`}>Contact support</a>
          </div>

          <div className="landing-footer-col">
            <h3>Explore</h3>
            <Link to="/salah-timings">Salah timings</Link>
            <Link to="/qibla">Qibla</Link>
            <Link to="/masjids">Masjids nearby</Link>
            <Link to="/calendar">Islamic calendar</Link>
            <Link to="/notifications">Notifications</Link>
            <Link to="/settings">Settings</Link>
          </div>
        </div>

        <div className="landing-inner landing-footer-bottom">
          <span>© {new Date().getFullYear()} Hasanath</span>
          <span className="landing-footer-legal">
            <Link to="/privacy">Privacy</Link>
            <Link to="/terms">Terms</Link>
            <Link to="/credits">Credits</Link>
            <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>
          </span>
          <span>Pray · Track · Grow</span>
        </div>
      </footer>
    </div>
  );
}
