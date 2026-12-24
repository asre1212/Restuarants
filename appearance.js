// Apply before paint. Appearance belongs to this browser, never the notebook.
(() => {
  const key = 'restaurants.appearance.v1';
  function apply(value) {
    const light = value === 'parchment';
    document.documentElement.dataset.theme = light ? 'parchment' : 'ink';
    document.querySelector('meta[name="theme-color"]').content = light ? '#fffaf1' : '#181917';
    for (const input of document.querySelectorAll('input[name="appearance"]')) {
      input.checked = input.value === document.documentElement.dataset.theme;
    }
  }
  try { apply(localStorage.getItem(key)); } catch { apply('ink'); }
  document.addEventListener('DOMContentLoaded', () => {
    apply(document.documentElement.dataset.theme);
    document.querySelector('.settings').addEventListener('change', event => {
      apply(event.target.value);
      const message = document.getElementById('appearance-status');
      try {
        localStorage.setItem(key, event.target.value);
        message.textContent = 'Appearance saved on this device.';
      } catch {
        message.textContent = 'Storage unavailable. Appearance applies to this session only.';
      }
    });
  });
  window.addEventListener('storage', event => {
    if (event.key === key) apply(event.newValue);
  });
})();
