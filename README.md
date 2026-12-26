<p align="center"><img src="logo.svg" alt="TGCustomBatchStore" width="128" height="128"></p>

<h1 align="center">TGCustomBatchStore</h1>

<p align="center">TGCustomBatchStore, a Telegram file store written in <a href="https://github.com/shamilhabeebnelli/moss">moss</a>. Keep a message, hand out a link that does not expire, and change every setting from inside the bot.</p>

<p align="center"><a href="https://t.me/mossstore_nelli_bot">@mossstore_nelli_bot</a></p>

## What it does

A message or a file comes in. The bot copies it into a private storage channel, and gives back a link like

```
https://t.me/YourBot?start=Y29weV8tMTAwOTk5OV8xMDFfMTAx
```

Anyone who opens that link gets the content back, and nothing else. The link carries the channel and the message ids, encoded in base64url so it survives a start parameter untouched. Batches carry a range, so one link can hold a hundred files.

Everything a file store bot normally needs a redeploy for lives in `/settings`: force subscribe channels, auto delete, protected content, the batch limit, silent delivery, the log channel, the storage channel and who counts as an admin. Change one and it is saved to disk at once.

## Commands

| Command | What it does |
| --- | --- |
| `/start` | open the bot |
| `/start <link>` | hand a visitor what the link points at |
| `/store` | keep what you send or forward, and return a link |
| `/genlink` | link for one post: reply to a message, or pass a post link |
| `/batch <first> <last>` | link for a range of posts |
| `/upload` | add a movie or a series: name, Movie or Series, language or seasons and episodes, a quality, the file, then Back for more or Finish for the link |
| `/settings` | every setting, changed in the chat |
| `/id` | your id, the chat id, a forwarded channel id |
| `/help` `/about` `/privacy` | the usual |

Sending a file or forwarding a post to the bot stores it and returns a link, so the admin never has to touch a command.

## Settings

| Setting | Default | What it changes |
| --- | --- | --- |
| Protect content | off | visitors cannot forward or save what they get |
| Silent send | off | content arrives without a notification |
| Auto delete | off | minutes until the content is deleted from the chat |
| Batch limit | 50 | the most messages one link may hold |
| Public links | off | whether anyone may create links, or only admins |
| Force subscribe | none | channels a visitor must join before a link opens |
| Log channel | none | where new links and opens are logged |
| Storage channel | none | where kept files live; private, bot is an admin |
| Qualities | 480p, 720p, 1080p | the quality choices the upload asks for and a show shows |
| Separator | none | a line sent between delivered files |
| Nav buttons | none | the row of links under every delivered file, one `Label\|https://link` per line |
| Ad line | off | a line after the files, with an optional premium button: text and link |
| Admins | `ADMIN_IDS` | who adds content and changes settings |

A link's opens are counted, and the count is kept in the same state file.

## A movie or a series

`/upload` asks the name, then Movie or Series.

A movie asks the language (send them comma separated, like `Malayalam, Tamil`), then offers 360p, 720p, 1080p and 4K. Each file is copied into the storage channel and recorded against that language and quality. Back returns to the qualities so the next one can be added; Finish hands over the movie link.

A series asks how many seasons, offers the seasons as buttons, asks how many episodes in the chosen season, offers the episodes, then the same four qualities. Each file is recorded at that season, episode and quality. Back returns to the episodes of that season so the next one can be added, and Seasons moves back up; Finish hands over the show link. No link is given before Finish.

Opening a show link works the way the reference bot does it: one message, edited in place at every step.

1. `[1-12] Season 1` and the other seasons.
2. `480p (12 Eps)`, `720p (12 Eps)`, `1080p (8 Eps)` for the season that was picked.
3. The files, one message each, in episode order, every one carrying the nav buttons, then the ad line if it is on.

The join check runs at the last step, and a pending join request counts as allowed: the bot records requests, and never approves anyone.

## Deploy on Railway

The image builds moss from GitHub at a pinned commit and runs the bot on Node 22, so nothing is vendored and no npm packages are installed.

1. Create a Railway project from this repository. `railway.json` builds the Dockerfile.
2. Add a volume mounted at `/data`. The state file lives there.
3. Set `BOT_TOKEN`, and on the first boot `ADMIN_IDS` and `STORE_CHANNEL`.
4. Deploy. The log shows `store is listening as @yourbot`, then stays quiet.

| Variable | Needed | What it is |
| --- | --- | --- |
| `BOT_TOKEN` | always | the token from @BotFather |
| `STATE_PATH` | no | where the state file goes, `/data/state.json` in the image |
| `ADMIN_IDS` | first boot | comma separated ids; after that the panel owns the list |
| `STORE_CHANNEL` | first boot | the private channel that holds the files |
| `LOG_CHANNEL` | first boot | optional log channel |
| `FSUB_CHANNELS` | first boot | optional force subscribe channels |

The variables seed the state file once. After that `/settings` is the source of truth, which is the point of the bot.

Cost: moss measured its own polling bot at 71 MB of memory and 0.04% of a vCPU, about $0.72 a month on Railway, inside the $5 free credit.

## Running it here

```
BOT_TOKEN=... STATE_PATH=./data/state.json node ../moss/bin/moss.js src/main.moss
```

## Tests

Two layers, no Telegram account needed.

```
node ../moss/bin/moss.js test test/     # 9 unit checks on links and ids
node test/run.js                        # 23 checks against a fake Telegram API
```

`test/run.js` starts a local server that speaks the Bot API, points the bot at it with `TELEGRAM_API_BASE`, then drives a whole session: an admin stores a file, a visitor is stopped by force subscribe, joins, gets the content, the admin toggles protect content from the panel and the next copy is protected, a channel is set from the panel by id, a batch over the limit is refused, a batch inside it produces the right range, a visitor cannot create links, and an unknown command is answered.

## How it is put together

| File | What it holds |
| --- | --- |
| `src/main.moss` | the polling loop and the auto delete sweep |
| `src/commands.moss` | every command, link creation and delivery |
| `src/panel.moss` | the settings panel and its callbacks |
| `src/store.moss` | settings, links and pending deletes, saved as JSON |
| `src/links.moss` | base64url tokens and post link parsing |
| `src/tg.moss` | the Bot API client |
| `src/texts.moss` | the words |

## Licence

GPL-3.0. Fork and use it, and send changes back.

Copyright, strictly prohibited.
