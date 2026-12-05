import { useEffect, useState } from 'react';
import { dropdownBottomBound } from '../utils/dropdownPlacement';

// Positions a menu that is absolutely positioned inside a
// .custom-select-wrapper. It caps the menu to the space that is actually
// visible above the bottom chrome, and flips it above the control when the
// space below is too short. The returned `bottom` is measured from the
// wrapper's bottom to just above the selector, so a wrapper that also holds a
// label and hint still opens the menu against the control itself.
export default function useDropdownPlacement(open, rootRef, maxHeight = 320) {
  const [placement, setPlacement] = useState({ up: false, maxHeight, bottom: 0 });

  useEffect(() => {
    if (!open) return undefined;
    const measure = () => {
      const root = rootRef.current;
      const selector = root?.querySelector('.custom-selector');
      if (!root || !selector) return;
      const selectorRect = selector.getBoundingClientRect();
      const rootRect = root.getBoundingClientRect();
      const bottomBound = dropdownBottomBound();
      const below = bottomBound - selectorRect.bottom - 12;
      const above = selectorRect.top - 12;
      const up = below < 200 && above > below;
      const space = up ? above : below;
      const next = {
        up,
        maxHeight: Math.max(120, Math.min(maxHeight, space)),
        bottom: Math.round(rootRect.bottom - selectorRect.top + 4),
      };
      setPlacement((current) => (
        current.up === next.up
          && current.maxHeight === next.maxHeight
          && current.bottom === next.bottom
          ? current
          : next
      ));
    };
    measure();
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, { passive: true, capture: true });
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, { capture: true });
    };
  }, [open, rootRef, maxHeight]);

  return placement;
}
