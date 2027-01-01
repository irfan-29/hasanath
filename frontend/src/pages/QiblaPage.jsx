import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../services/api';
import Loader from '../components/Loader';
import PlaceEmpty from '../components/PlaceEmpty';
import { useToast } from '../components/ToastProvider';
import { t, tx } from '../i18n';
import useFillScreen from '../hooks/useFillScreen';

// The Kaaba's coordinates - every Qibla bearing is the initial great-circle
// bearing from the reader's spot to this point.
const KAABA = { lat: 21.4224779, lng: 39.8261837 };

const rad = (deg) => (deg * Math.PI) / 180;
const normalize = (deg) => ((deg % 360) + 360) % 360;

// Initial bearing on the great circle from (lat, lng) to the Kaaba.
function qiblaFrom(lat, lng) {
  const f1 = rad(lat);
  const f2 = rad(KAABA.lat);
  const dl = rad(KAABA.lng - lng);
  const y = Math.sin(dl);
  const x = Math.cos(f1) * Math.tan(f2) - Math.sin(f1) * Math.cos(dl);
  return normalize((Math.atan2(y, x) * 180) / Math.PI);
}

function distanceToKaaba(lat, lng) {
  const f1 = rad(lat);
  const f2 = rad(KAABA.lat);
  const df = rad(KAABA.lat - lat);
  const dl = rad(KAABA.lng - lng);
  const a = Math.sin(df / 2) ** 2 + Math.cos(f1) * Math.cos(f2) * Math.sin(dl / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// A real compass rose: 72 ticks, the principal eight longer.
const TICKS = Array.from({ length: 72 }, (_, i) => i * 5);
const CARDINALS = [
  { label: 'N', deg: 0 },
  { label: 'E', deg: 90 },
  { label: 'S', deg: 180 },
  { label: 'W', deg: 270 },
];

export default function QiblaPage() {
  const [state, setState] = useState({ status: 'locating' });
  const fill = useFillScreen();
  const [heading, setHeading] = useState(0);
  const [live, setLive] = useState(false);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const toast = useToast();
  // Tracks when the absolute event last fired so the generic handler can step
  // aside instead of double-applying a different convention to the heading.
  const lastAbsolute = useRef(0);

  // Where the reader is decides the bearing. The phone's own position comes
  // first, so the compass is right wherever they have travelled to; the place
  // saved for Salah Timings is the fallback when the phone will not say.
  // `fresh` is the reader asking again: take a new fix, not a remembered one.
  const locate = useCallback(async (fresh = false) => {
    setState((prev) => (prev.status === 'ready' ? { ...prev, locating: true } : { status: 'locating' }));
    const apply = (lat, lng, source, place = '') => setState({
      status: 'ready',
      lat,
      lng,
      source,
      place,
      bearing: qiblaFrom(lat, lng),
      distanceKm: distanceToKaaba(lat, lng),
    });
    // GPS first: the bearing is only as good as the coordinate it starts from.
    try {
      const pos = await new Promise((resolve, reject) => {
        if (!navigator.geolocation) return reject(new Error('no geolocation'));
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          timeout: fresh ? 12000 : 8000,
          maximumAge: fresh ? 0 : 600000,
        });
      });
      setNote('');
      return apply(pos.coords.latitude, pos.coords.longitude, 'gps');
    } catch {
      if (fresh) {
        setNote(t('Couldn\'t get your current location. Allow location access for Hasanath and try again.'));
      }
    }
    try {
      const data = await api.get('/salah-timings');
      // The saved place now arrives as coordinates, so the compass works for
      // anywhere on earth rather than only the five old city names. A new
      // account has none, and null must not become 0,0.
      const lat = data.latitude === null || data.latitude === undefined ? NaN : Number(data.latitude);
      const lng = data.longitude === null || data.longitude === undefined ? NaN : Number(data.longitude);
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        return apply(lat, lng, 'saved', data.location || '');
      }
    } catch { /* the times could not be read; the place may still be saved */ }
    // That answer comes with the day's prayer times, so it fails whenever the
    // times service is out of reach, and the page then asked for a place the
    // reader had already chosen. The settings hold the same coordinates and
    // need nothing from outside.
    try {
      const data = await api.get('/settings');
      const saved = data && data.settings ? data.settings : {};
      const number = (value) => (value === null || value === undefined || value === '' ? NaN : Number(value));
      const lat = number(saved.locationLat);
      const lng = number(saved.locationLng);
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        return apply(lat, lng, 'saved', saved.location || '');
      }
    } catch { /* no saved place to fall back to */ }
    // No GPS and no saved place: ask for one instead of aiming at a city the
    // reader never chose.
    setState({ status: 'needs-location' });
  }, []);

  useEffect(() => { locate(); }, [locate]);

  // A place chosen here is saved as the reader's location, exactly as on
  // Salah Timings and Masjids Nearby, and the bearing is worked out from it.
  const choosePlace = async (place) => {
    setSaving(true);
    try {
      await api.post('/settings', {
        location: place.label,
        locationLat: place.latitude,
        locationLng: place.longitude,
        locationTimezone: place.timezone,
      });
      toast(t('Location updated'));
      await locate();
    } catch {
      toast(t('Could not save that location.'), { kind: 'error' });
    } finally {
      setSaving(false);
    }
  };

  // Android exposes absolute orientation; iOS only the webkitCompassHeading
  // flavour. Both land on the same heading number: degrees clockwise from
  // true north that the top of the phone is facing.
  const onOrientation = useCallback((event) => {
    let h = null;
    if (event.absolute && event.alpha != null) {
      h = 360 - event.alpha;
      lastAbsolute.current = Date.now();
    } else if (event.webkitCompassHeading != null) {
      h = event.webkitCompassHeading;
    } else if (Date.now() - lastAbsolute.current > 1500 && event.alpha != null) {
      h = 360 - event.alpha;
    }
    if (h != null && !Number.isNaN(h)) setHeading(normalize(h));
  }, []);

  useEffect(() => () => {
    window.removeEventListener('deviceorientationabsolute', onOrientation);
    window.removeEventListener('deviceorientation', onOrientation);
  }, [onOrientation]);

  async function enableCompass() {
    try {
      // iOS gates the sensor behind a user gesture - this button is it.
      if (window.DeviceOrientationEvent?.requestPermission) {
        const res = await window.DeviceOrientationEvent.requestPermission();
        if (res !== 'granted') {
          setNote(t('Compass permission was declined. Allow motion access for this site in your browser settings - until then the dial keeps north up.'));
          return;
        }
      }
      window.addEventListener('deviceorientationabsolute', onOrientation);
      window.addEventListener('deviceorientation', onOrientation);
      setLive(true);
      setNote('');
    } catch {
      setNote(t('This device has no compass - the dial keeps north up.'));
    }
  }

  const ready = state.status === 'ready';
  // Within ~4 degrees of dead-on the needle lights up: put the phone flat,
  // turn until the Kaaba mark glows, and that edge is the Qibla.
  const aligned = ready && live && Math.abs(normalize(state.bearing - heading + 180) - 180) < 4;
  const sourceNote = state.source === 'gps'
    ? t('Using your current location')
    : t('Using your saved location{text}', { text: state.place ? `: ${state.place}` : '' });
  const onPhone = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;

  return (
    <>
      <div className="page-header">
        <h1>{t('Qibla Direction')}</h1>
      </div>
      {state.status === 'locating' && (
        <div className="qibla-card">
          <Loader variant="inline" label={t('Finding your location')} />
        </div>
      )}
      {state.status === 'needs-location' && (
        /* The same card, and the same place search, as Salah Timings and
           Masjids Nearby; this used to be a link that sent the reader to
           Salah Timings to choose a place there and come back. */
        <PlaceEmpty
          text={t('Choose a location to see the Qibla direction from where you are.')}
          disabled={saving}
          onSelect={choosePlace}
        />
      )}
      {ready && (
        /* On a phone the card runs to the foot of the screen and the compass
           takes the height that leaves (see useFillScreen). */
        <div ref={fill} className="qibla-card is-ready">
          <div className="qibla-compass">
            <div className={`qibla-dial${aligned ? ' is-aligned' : ''}`} style={{ transform: `rotate(${-heading}deg)` }}>
              {TICKS.map((deg) => (
                <span
                  key={deg}
                  className={`qibla-tick${deg % 45 === 0 ? ' is-major' : ''}`}
                  style={{ transform: `rotate(${deg}deg)` }}
                  aria-hidden="true"
                />
              ))}
              {CARDINALS.map((c) => (
                <span
                  key={c.label}
                  className={`qibla-cardinal${c.label === 'N' ? ' is-north' : ''}`}
                  style={{ transform: `rotate(${c.deg}deg) translateY(-33%)` }}
                  aria-hidden="true"
                >
                  {c.label}
                </span>
              ))}
              <span
                className={`qibla-needle${aligned ? ' is-aligned' : ''}`}
                style={{ transform: `rotate(${state.bearing}deg)` }}
                aria-hidden="true"
              >
                <span className="qibla-kaaba" />
              </span>
            </div>
            <div className="qibla-hub" aria-hidden="true" />
          </div>
          <div className="qibla-readout">
            <div className="qibla-bearing">
              {Math.round(state.bearing)}
              <span className="qibla-degree">&deg;</span>
            </div>
            <div className="qibla-meta">
              {tx('from true north · {distanceKm} km to the Kaaba', {
  distanceKm: Math.round(state.distanceKm).toLocaleString(),
})}
            </div>
            <div className="qibla-source">{sourceNote}</div>
            {/* Travelled since? One tap takes a new position. */}
            <button type="button" className="qibla-relocate" disabled={Boolean(state.locating)} onClick={() => locate(true)}>
              <span className="material-symbols-rounded" aria-hidden="true">my_location</span>
              {state.locating ? t('Finding you…') : state.source === 'gps' ? t('Update my location') : t('Use my current location')}
            </button>
          </div>
          {!live && onPhone && (
            <button type="button" className="btn qibla-compass-btn" onClick={enableCompass}>
              <span className="material-symbols-rounded" aria-hidden="true">explore</span>
              {t('Enable live compass')}
            </button>
          )}
          {live && (
            <p className={`qibla-note${aligned ? ' is-aligned' : ''}`}>
              {aligned
                ? t('Facing the Kaaba mark - this edge is the Qibla.')
                : t('Hold the phone flat and turn slowly until the mark glows.')}
            </p>
          )}
          {note && <p className="qibla-note">{note}</p>}
        </div>
      )}
    </>
  );
}
