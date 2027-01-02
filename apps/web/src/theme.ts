/**
 * Light, dark, or like the system. The choice stays in this browser;
 * `data-theme` on the root says the one on show. index.html sets it first,
 * before the page is drawn.
 */
export const THEMES = ['auto', 'light', 'dark'] as const;
export type ThemeChoice = (typeof THEMES)[number];
type Theme = Exclude<ThemeChoice, 'auto'>;

const KEY = 'theme';
const system = window.matchMedia('(prefers-color-scheme: light)');

/** Storage can be refused to a page, as private windows and frames do. */
function read(storage: () => Storage): Theme | null {
  try {
    const value = storage().getItem(KEY);
    return value === 'light' || value === 'dark' ? value : null;
  } catch {
    return null;
  }
}

/** The theme caretaker gave this frame when it opened it: it wins over the choice. */
export const givenTheme = () => read(() => sessionStorage);

export const savedTheme = (): ThemeChoice => read(() => localStorage) ?? 'auto';

function show(choice: ThemeChoice) {
  document.documentElement.dataset.theme = choice === 'auto' ? (system.matches ? 'light' : 'dark') : choice;
}

export function setTheme(choice: ThemeChoice) {
  try {
    if (choice === 'auto') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, choice);
  } catch {
    // It holds until the page is loaded again.
  }
  show(choice);
}

/** Follows the system while nothing else was chosen, also when it changes at sunset. */
export function watchSystemTheme() {
  system.addEventListener('change', () => {
    if (!givenTheme() && savedTheme() === 'auto') show('auto');
  });
}
