# Kandoo fork of Paperclip

This is [paperclipai/paperclip](https://github.com/paperclipai/paperclip) (MIT), forked as Kandoo's
control plane. Upstream code is kept as is; Kandoo's additions live in:

- `packages/adapters/rakazo/`: the Rakazo adapter, so Paperclip agents run as Rakazo bots.
- `kandoo/`: compose file, `setup.sh`, adapter registration and the brand builder.

Rakazo stays the brain (chat, one Space per brand, tools, bot runs). Paperclip holds the tasks,
org chart and approvals and wakes the bots.

## Deploy

Kandoo and this repo side by side (`…/kandoo` and `…/kandoo-paperclip`), Kandoo running
(`scripts/setup-env.sh`, `docker compose up -d`, `scripts/rakazo-owner.sh`), then:

```sh
cd kandoo-paperclip/kandoo
./setup.sh                     # or: KANDOO_DIR=/path/to/kandoo ./setup.sh
```

It adds the missing Paperclip keys to Kandoo's `.env` (never rotates existing ones), starts
Paperclip on port 3200 inside Kandoo's Rakazo network, creates the admin (email =
`RAKAZO_OWNER_EMAIL`, password = `PAPERCLIP_ADMIN_PASSWORD` in `.env`), turns public sign-up off,
and builds every brand from its Rakazo Space: one company, one agent per bot (the lead bot on top,
the rest reporting to it) and a starter task for the lead. Run it again after adding bots or brands
in Rakazo; only the new ones are added.

To reach it from another machine, set `RAKAZO_HOST` (or `PAPERCLIP_PUBLIC_URL`) in `.env` and
`PAPERCLIP_BIND=0.0.0.0`, behind HTTPS.

## What a run does

Issue assigned to an agent → the issue goes to the bot in its brand's Space → the bot works with its
own tools → its answer comes back as a comment and the issue moves to `done`, `blocked`, stays
`in_progress`, or goes to review with an Accept / Needs changes card. Details in
`packages/adapters/rakazo/README.md`.

## Limits

- Persian panel: upstream's `fa` locale has 3 strings and no switch, so `kandoo/ui-fa/` adds a layer
  at container start (`install.mjs` patches the image's built `index.html`): about 850 UI strings plus
  patterns for dynamic labels ("5m ago", "Chat with X"), Vazirmatn font, right-to-left. Text people and
  bots write is never touched. Admin-only pages (experimental flags, the app/connector catalogue,
  skill descriptions) stay partly English. `PAPERCLIP_UI_LOCALE=en` turns it off,
  `PAPERCLIP_UI_DIR=ltr` keeps Persian text in a left-to-right layout. To add a translation, put the
  exact English text in `kandoo/ui-fa/fa.json` and restart the container.
  Content (tasks, bot answers, review cards) is Persian.
- Paperclip budgets see no spend: Rakazo does not report per-run cost. Spend limits and the kill
  switch stay in Kandoo's gateway.
- The image is upstream `ghcr.io/paperclipai/paperclip`, pinned by `PAPERCLIP_IMAGE_TAG`
  (about 16 GB). To run this fork's own server code, build `docker/docker-compose.yml`.
