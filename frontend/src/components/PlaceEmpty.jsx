import { useState } from 'react';
import LocationPicker from './LocationPicker';
import { t } from '../i18n';

/*
  How a screen asks for a place when none is saved.

  Salah Timings, Qibla Direction and Masjids Nearby all need one, and each
  used to ask in its own way: a card with a button, a link that sent the
  reader to another page, a bare field under a sentence. This is the card
  from Salah Timings, for the other two: the pin, what the place is for, and
  one button that opens the same place search the rest of the app uses.

  `onSelect(place)` saves it; `children` is for a line under the button.
*/
export default function PlaceEmpty({ text, onSelect, disabled = false, children }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="timings-empty">
      <span className="material-symbols-rounded timings-empty-icon" aria-hidden="true">location_on</span>
      <h2 className="timings-empty-title">{t('Choose your location')}</h2>
      <p className="timings-empty-text">{text}</p>
      <button
        type="button"
        className="btn btn-primary timings-empty-action"
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        <span className="material-symbols-rounded" aria-hidden="true">location_on</span>
        {t('Choose location')}
      </button>
      {/* The search itself. Its own field is not shown here: the button above
          opens it (a sheet on a phone, a panel under the button elsewhere). */}
      <LocationPicker
        className="place-empty-picker"
        value=""
        disabled={disabled}
        open={open}
        onOpenChange={setOpen}
        onSelect={onSelect}
      />
      {children}
    </div>
  );
}
