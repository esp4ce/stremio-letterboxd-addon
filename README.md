<div align="center">

# Stremboxd

**Bring your Letterboxd life into Stremio and Nuvio.**  
Watchlist, diary, friends, lists, ratings — all in one addon.

[![CI](https://github.com/esp4ce/stremio-letterboxd-addon/actions/workflows/ci.yml/badge.svg)](https://github.com/esp4ce/stremio-letterboxd-addon/actions/workflows/ci.yml)
[![License: PolyForm Strict](https://img.shields.io/badge/license-PolyForm%20Strict-blue?style=flat-square)](LICENSE)
[![Stremio](https://img.shields.io/badge/Stremio-addon-8A05BE?style=flat-square&logo=data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHBhdGggZmlsbD0id2hpdGUiIGQ9Ik0xMiAyQzYuNDggMiAyIDYuNDggMiAxMnM0LjQ4IDEwIDEwIDEwIDEwLTQuNDggMTAtMTBTMTcuNTIgMiAxMiAyek0xMCAxNi41di05bDYgNC41LTYgNC41eiIvPjwvc3ZnPg==)](https://stremboxd.com/configure)

[**Configure →**](https://stremboxd.com/configure) · [Website](https://stremboxd.com) · [Supporter](https://stremboxd.com/#supporter) · [FAQ](https://stremboxd.com/faq)

<br />

![Stremboxd — set up in 30 seconds](docs/preview.gif)

</div>

---

## Features

- **Watchlist** — your full Letterboxd watchlist, always in sync
- **Diary** — recently watched films, pulled straight from your diary
- **Friends activity** — see what people you follow are watching
- **Custom & private lists** — any Letterboxd list by URL or shortlink
- **Ratings on every poster** — your score displayed directly in Stremio
- **Quick actions** — rate, like, and toggle watched without leaving Stremio
- **Genre, decade & sort filters** — narrow down any catalog instantly
- **Search** — find Letterboxd films from the Stremio search bar
- **2FA support** — works with accounts that have two-factor authentication
- **All platforms** — Stremio web, desktop, Android, iOS, TV, and Nuvio

## Two modes

| | Username only | Full access |
|---|---|---|
| **Setup** | Username only, no login | Login with Letterboxd credentials |
| **Watchlist** | Public watchlist | Public + private |
| **Diary** | — | ✓ |
| **Friends** | — | ✓ |
| **Quick actions** | — | ✓ |
| **Custom lists** | ✓ | ✓ |
| **Popular / Top 250** | ✓ | ✓ |

## Supporter

Everything above is free and stays free. A supporter subscription adds four things:

| | Free | Supporter |
|---|---|---|
| **Auto-sync** | Reinstall the addon after changes | Already in Stremio and Nuvio |
| **Auto-log to Diary** | Mark films watched, no date | Films you finish land in your diary, or log them in one tap with + Diary |
| **Session** | Log in again, every time | Persistent, stays signed in |
| **Titles in your language** | English titles and synopses | Titles and synopses in French, Spanish, Portuguese, Italian, German, Dutch or Turkish |

9,99&nbsp;€ / year, or 3&nbsp;€ / month billed every 2 months. Covers hosting. [**See Supporter →**](https://stremboxd.com/#supporter)

## Get started

1. Go to [stremboxd.com/configure](https://stremboxd.com/configure)
2. Choose Username only or Full access, then pick your catalogs and preferences
3. Click **Install in Stremio**
4. _(Optional)_ Use [Unseen](https://unseen.stremboxd.com) to put Stremboxd first among your addons: arranging your addons is free

## Third-party apps

The Stremboxd backend (`api.stremboxd.com`) is not a public API.

- Addon addresses are issued on [stremboxd.com/configure](https://stremboxd.com/configure), and nowhere else.
- An address you got there can be installed in any app that supports Stremio addons.
- Everything else on the backend (signing in, creating addon addresses, accounts, preferences) is reserved for stremboxd.com and [unseen.stremboxd.com](https://unseen.stremboxd.com). Other apps must not sign users in, ask for their Letterboxd password, or build addon addresses themselves.

Building an app and want Stremboxd in it? Send your users to stremboxd.com/configure and let them paste their address into your app. Questions: [contact@stremboxd.com](mailto:contact@stremboxd.com).

## Stack

| Layer | Tech |
|---|---|
| Frontend | Next.js 16, React 19, Tailwind CSS 4 |
| Backend | Fastify 5, TypeScript, SQLite |
| Auth | JWT (Jose), AES-256-GCM encrypted tokens |
| Tests | Vitest, MSW |

## Support

Everything here stays free. Supporting pays the hosting and adds automatic diary logging, changes without reinstalling, and staying signed in.

[![Become a supporter](https://img.shields.io/badge/Stremboxd-become%20a%20supporter-white?style=flat-square)](https://stremboxd.com/#supporter)

## License

[PolyForm Strict 1.0.0](LICENSE) — source-available: the code is public to read, not to reuse.
