// The welcome tab opened on first install. The hotkey is read from storage
// rather than assumed: settings sync, so installing on a second browser picks
// up whatever was chosen on the first.
(() => {
  'use strict';

  const DEFAULT_HOTKEY = 'Shift+F';

  chrome.storage.sync.get({ hotkey: DEFAULT_HOTKEY }, (settings) => {
    const hotkey = settings.hotkey || DEFAULT_HOTKEY;
    for (const el of document.querySelectorAll('.hotkey')) el.textContent = hotkey;
  });
})();
