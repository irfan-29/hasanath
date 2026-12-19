import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import PageSettings from '../components/PageSettings';
import { Link } from 'react-router-dom';
import { api } from '../services/api';
import Loader from '../components/Loader';
import LocationPicker from '../components/LocationPicker';
import { useToast } from '../components/ToastProvider';
import { t, tx } from '../i18n';

// The map and its library load only when this page is opened. The download is
// started as soon as the page mounts (see the effect below), alongside the
// search itself, so the map is usually ready by the time there are pins to show.
const loadMap = () => import('../components/MasjidsMap');
const MasjidsMap = lazy(loadMap);

// Masjids nearby.
//
// The list comes through the app's own API (see api/services/masjids.js),
// which asks a masjid directory and OpenStreetMap and merges the two.
//
// Where "nearby" is measured from works the way it does on the prayer-times
// page: it is the reader's saved location, and the same picker changes it.
// Choosing a place here saves it, exactly as choosing one on Salah Timings or
// in Settings does, so the whole app agrees on where the reader is.
//
// The list does not wait for the map. Places that have been looked up before
// come straight from the app's own store, so the list appears at once while
// the map, which has pictures to fetch, fills in inside its frame.
//
// The masjids are shown twice: as pins on a map, and as a list, nearest first.
// Routes are not drawn here. Directions opens Google Maps, which already knows
// the roads, the traffic and how the reader likes to travel.

const RADII = [
  { metres: 2000, label: '2 km' },
  { metres: 5000, label: '5 km' },
  { metres: 10000, label: '10 km' },
];
const DEFAULT_RADIUS = 2000;

// "350 m" up close, "2.4 km" beyond; nobody needs metres at five kilometres.
function distanceLabel(metres) {
  if (metres < 950) return `${Math.max(10, Math.round(metres / 10) * 10)} m`;
  return t('{value} km', { value: (metres / 1000).toFixed(metres < 9950 ? 1 : 0) });
}

// Google Maps' own link formats: no key, and on a phone they open the Maps app.
// When the directory supplied Google's id for the place, it is passed along, so
// Maps opens that exact masjid (with its photos and reviews) rather than a bare pin.
function directionsUrl(place) {
  if (place.placeId) {
    return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(place.name || 'Masjid')}&destination_place_id=${encodeURIComponent(place.placeId)}`;
  }
  return `https://www.google.com/maps/dir/?api=1&destination=${place.latitude},${place.longitude}`;
}

function placeUrl(place) {
  if (place.placeId) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place.name || 'Masjid')}&query_place_id=${encodeURIComponent(place.placeId)}`;
  }
  return `https://www.google.com/maps/search/?api=1&query=${place.latitude},${place.longitude}`;
}

export default function MasjidsPage() {
  const [state, setState] = useState({ status: 'loading', masjids: [], label: '', center: null });
  const [radius, setRadius] = useState(DEFAULT_RADIUS);
  const [busy, setBusy] = useState(true);
  const toast = useToast();
  const [pickerOpen, setPickerOpen] = useState(false);
  // The masjid picked on the map or from the list; its pin is highlighted.
  const [selectedId, setSelectedId] = useState('');
  const mapWrapRef = useRef(null);
  // Guards against a slow answer landing after a newer request.
  const requestRef = useRef(0);

  const load = useCallback(async (metres) => {
    const request = ++requestRef.current;
    setBusy(true);
    setSelectedId('');
    try {
      const data = await api.get(`/masjids/nearby?radius=${metres}`);
      if (request !== requestRef.current) return;
      if (data.needsLocation) {
        setState({ status: 'needs-location', masjids: [], label: '', center: null });
      } else {
        setState({
          status: 'ready',
          masjids: data.masjids || [],
          label: (data.center && data.center.label) || '',
          center: data.center || null,
        });
      }
    } catch (err) {
      if (request !== requestRef.current) return;
      setState((current) => ({ ...current, status: 'error', tooMany: Boolean(err && err.status === 429) }));
    } finally {
      if (request === requestRef.current) setBusy(false);
    }
  }, []);

  // Start from the saved location, and start fetching the map's code now.
  useEffect(() => {
    load(DEFAULT_RADIUS);
    loadMap().catch(() => {});
  }, [load]);

  const chooseRadius = (metres) => {
    if (metres === radius) return;
    setRadius(metres);
    load(metres);
  };

  // A place chosen in the picker (a searched city, or the phone's position)
  // becomes the saved location, the same way it does on Salah Timings: label,
  // coordinates and time zone are saved together, then the search runs from it.
  const choosePlace = async (place) => {
    setBusy(true);
    try {
      await api.post('/settings', {
        location: place.label,
        locationLat: place.latitude,
        locationLng: place.longitude,
        locationTimezone: place.timezone,
      });
      toast(t('Location updated'));
      // A new place starts from the closest masjids again.
      setRadius(DEFAULT_RADIUS);
      await load(DEFAULT_RADIUS);
    } catch (err) {
      setBusy(false);
      toast(t('Could not save that location.'), { kind: 'error' });
    }
  };

  // "Show on map" from a card: pick the pin and bring the map into view.
  const showOnMap = (id) => {
    setSelectedId(id);
    if (mapWrapRef.current) mapWrapRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const widest = RADII[RADII.length - 1].metres;
  const radiusText = RADII.find((option) => option.metres === radius)?.label;
  // At the end of the "Location" line, as on the Quran reader.
  const preferences = (
    <PageSettings section="preferences" title={t('Masjids Nearby')} only={['location']} onClose={(changed) => { if (changed) { setRadius(DEFAULT_RADIUS); load(DEFAULT_RADIUS); } }} />
  );
  const hasPlace = state.status === 'ready' || (state.status === 'error' && Boolean(state.label));

  return (
    <>
      <div className="page-header">
        <h1>{t('Masjids Nearby')}</h1>
      </div>

      {state.status === 'needs-location' ? (
        <div className="masjid-status">
          <p className="post-empty">{t('Choose a place to see the masjids around it.')}</p>
          <div className="masjid-location">
            <LocationPicker value="" open={pickerOpen} onOpenChange={setPickerOpen} onSelect={choosePlace} />
          </div>
          <p className="masjid-hint">
            {tx('The place you choose is saved as your location, and is also used for {link}.', {
  link: <Link to="/salah-timings">{t('prayer times')}</Link>,
})}
          </p>
        </div>
      ) : (
        <div className="masjid-toolbar">
          {/* The distance and the page's preferences on the first line, as
              the Quran reader has its way back and its preferences; the place
              gets the full width below. */}
          <div className="masjid-toolbar-top">
            <div className="masjid-radii" role="group" aria-label={t('Distance')}>
              {RADII.map((option) => (
                <button
                  key={option.metres}
                  type="button"
                  className="masjid-radius"
                  aria-pressed={radius === option.metres}
                  onClick={() => chooseRadius(option.metres)}
                  disabled={busy}
                >
                  {option.label}
                </button>
              ))}
            </div>
            {preferences}
          </div>
          <div className="masjid-location">
            <span className="masjid-kicker">{t('Location')}</span>
            <LocationPicker
              value={state.label}
              disabled={busy}
              open={pickerOpen}
              onOpenChange={setPickerOpen}
              onSelect={choosePlace}
            />
          </div>
        </div>
      )}

      {busy && state.status !== 'needs-location' && (
        <div className="masjid-status">
          <Loader variant="inline" label={radius > 2000 ? t('Looking for masjids across a wider area') : t('Looking for masjids')} />
        </div>
      )}

      {!busy && state.status === 'error' && (
        <div className="masjid-status">
          <p className="post-empty">
            {state.tooMany
              ? t('That was a lot of searches in a short time. Please try again in a few minutes.')
              : t('The masjid search is not answering right now. Please try again in a moment.')}
          </p>
          <button type="button" className="btn btn-primary" onClick={() => load(radius)}>
            <span className="material-symbols-rounded" aria-hidden="true">refresh</span>
            {t('Try again')}
          </button>
        </div>
      )}

      {!busy && state.status === 'ready' && state.masjids.length === 0 && (
        <div className="masjid-status">
          <p className="post-empty">{tx('No masjids were found within {radiusText} of here.', {
  radiusText: radiusText,
})}</p>
          {radius < widest && (
            <button type="button" className="btn btn-primary" onClick={() => chooseRadius(widest)}>
              <span className="material-symbols-rounded" aria-hidden="true">search</span>
              {tx('Search {label}', {
  label: RADII[RADII.length - 1].label,
})}
            </button>
          )}
        </div>
      )}

      {!busy && state.status === 'ready' && state.masjids.length > 0 && (
        <>
          <p className="masjid-count" role="status">
            {tx('{count} {value} within {radiusText}, nearest first', {
              count: state.masjids.length,
              value: state.masjids.length === 1 ? 'masjid' : 'masjids',
              radiusText: radiusText,
            })}
          </p>
          <div className="masjid-map-wrap" ref={mapWrapRef}>
            <Suspense fallback={<div className="masjid-map masjid-map-loading"><Loader variant="inline" label={t('Loading the map')} /></div>}>
              <MasjidsMap
                center={state.center}
                masjids={state.masjids}
                selectedId={selectedId}
                onSelect={setSelectedId}
                distanceLabel={distanceLabel}
                directionsUrl={directionsUrl}
              />
            </Suspense>
          </div>
          <ul className="masjid-list">
            {state.masjids.map((place) => (
              <li className={`masjid-card${selectedId === place.id ? ' is-selected' : ''}`} key={place.id}>
                <span className="masjid-icon" aria-hidden="true">
                  <span className="material-symbols-rounded">mosque</span>
                </span>
                <div className="masjid-body">
                  <h2 className="masjid-name">{place.name || t('Masjid')}</h2>
                  <p className="masjid-meta">
                    <span className="masjid-distance">{distanceLabel(place.distance)}</span>
                    {place.address ? ` · ${place.address}` : (!place.name ? t(' · Name not on the map yet') : '')}
                  </p>
                  {place.jumuah && <p className="masjid-meta">{tx('Jumu’ah: {jumuah}', {
  jumuah: place.jumuah,
})}</p>}
                  <div className="masjid-actions">
                    <a className="btn btn-primary btn-sm" href={directionsUrl(place)} target="_blank" rel="noopener noreferrer">
                      <span className="material-symbols-rounded" aria-hidden="true">directions</span>
                      {t('Directions')}
                    </a>
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => showOnMap(place.id)}>
                      <span className="material-symbols-rounded" aria-hidden="true">location_on</span>
                      {t('Show on map')}
                    </button>
                    <a className="btn btn-outline btn-sm" href={placeUrl(place)} target="_blank" rel="noopener noreferrer">
                      <span className="material-symbols-rounded" aria-hidden="true">open_in_new</span>
                      {t('Open in Google Maps')}
                    </a>
                    {place.phone && (
                      <a className="btn btn-outline btn-sm" href={`tel:${place.phone.replace(/[^\d+]/g, '')}`}>
                        <span className="material-symbols-rounded" aria-hidden="true">call</span>
                        {t('Call')}
                      </a>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      {hasPlace && (
        <p className="masjid-note">
          {tx('Places come from {link} and {link2}, and the map is drawn by OpenStreetMap. If a masjid is missing or its name is wrong, you can {link3}, and it will appear here for everyone.', {
  link: <a href="https://masjidnear.me" target="_blank" rel="noopener noreferrer">masjidnear.me</a>,
  link2: <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>,
  link3: <a
            href={state.center ? `https://www.openstreetmap.org/edit#map=17/${state.center.latitude}/${state.center.longitude}` : 'https://www.openstreetmap.org/'}
            target="_blank"
            rel="noopener noreferrer"
          >
            {t('add or correct it on OpenStreetMap')}
          </a>,
})}
        </p>
      )}
    </>
  );
}
