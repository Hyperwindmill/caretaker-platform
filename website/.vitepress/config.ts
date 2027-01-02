import { defineConfig } from 'vitepress';

const BASE = '/caretaker-platform/';
const SITE = `https://hyperwindmill.github.io${BASE}`;
const REPO = 'https://github.com/Hyperwindmill/caretaker-platform';
const CARETAKER = 'https://hyperwindmill.github.io/caretaker-cli/';
const description =
  'An open-source, self-hosted team tracker where AI agents are assignees. The work runs on your machines, with your keys.';

const guide = (section: string, page: string) => `/guide/${section}/${page}`;

export default defineConfig({
  base: BASE,
  lang: 'en-US',
  title: 'Caretaker Platform',
  description,
  head: [
    ['link', { rel: 'icon', href: `${BASE}favicon.png` }],
    ['meta', { property: 'og:type', content: 'website' }],
    ['meta', { property: 'og:title', content: 'Caretaker Platform' }],
    ['meta', { property: 'og:description', content: description }],
    ['meta', { property: 'og:image', content: `${SITE}screenshots/board.png` }],
    ['meta', { name: 'twitter:card', content: 'summary_large_image' }],
  ],
  lastUpdated: true,
  srcExclude: ['scripts/**'],
  // The guide shows localhost addresses to open on the reader's own machine.
  ignoreDeadLinks: 'localhostLinks',
  sitemap: { hostname: SITE },
  themeConfig: {
    logo: '/logo.png',
    search: { provider: 'local' },
    nav: [
      { text: 'Guide', link: guide('introduction', 'getting-started') },
      { text: 'Configuration', link: guide('reference', 'configuration') },
      { text: 'caretaker', link: CARETAKER },
    ],
    socialLinks: [{ icon: 'github', link: REPO }],
    sidebar: [
      {
        text: 'Introduction',
        items: [
          { text: 'Getting started', link: guide('introduction', 'getting-started') },
          { text: 'How it works', link: guide('introduction', 'how-it-works') },
        ],
      },
      {
        text: 'Daily work',
        items: [
          { text: 'Projects & tasks', link: guide('work', 'tasks') },
          { text: 'Milestones', link: guide('work', 'milestones') },
          { text: 'Boards', link: guide('work', 'boards') },
          { text: 'Inbox', link: guide('work', 'inbox') },
          { text: 'Search', link: guide('work', 'search') },
        ],
      },
      {
        text: 'Connect',
        items: [
          { text: 'caretaker', link: guide('connect', 'caretaker') },
          { text: 'Plugin', link: guide('connect', 'plugin') },
          { text: 'MCP clients', link: guide('connect', 'mcp') },
          { text: 'YouTrack', link: guide('connect', 'youtrack') },
        ],
      },
      {
        text: 'Administration',
        items: [
          { text: 'Sign-in', link: guide('administration', 'sign-in') },
          { text: 'On Supabase', link: guide('administration', 'supabase') },
          { text: 'Users, groups & access', link: guide('administration', 'access') },
        ],
      },
      {
        text: 'Reference',
        items: [{ text: 'Configuration', link: guide('reference', 'configuration') }],
      },
    ],
    editLink: { pattern: `${REPO}/edit/main/website/:path` },
    footer: {
      message:
        'Released under the MIT license.<br>' +
        'Caretaker is an independent project, not affiliated with, endorsed or sponsored by any other company named on this site. ' +
        'YouTrack is a trademark of JetBrains s.r.o.; Supabase is a trademark of Supabase, Inc.; Claude and Claude Code are trademarks of Anthropic, PBC; all other product names and brands are the property of their respective owners.',
    },
  },
});
