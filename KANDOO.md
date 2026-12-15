# Kandoo fork of Paperclip

This is [paperclipai/paperclip](https://github.com/paperclipai/paperclip) (MIT), forked as Kandoo's
control plane. Upstream code is kept as is; Kandoo's additions live in:

- `packages/adapters/rakazo/`: the Rakazo adapter, so Paperclip agents run as Rakazo bots.
- `kandoo/`: compose file, adapter registration and admin bootstrap for running it next to Kandoo.

## Run

```sh
# 1. Kandoo + Rakazo up first (in the kandoo repo): docker compose up -d
# 2. Add to Kandoo's .env:  PAPERCLIP_AUTH_SECRET=$(openssl rand -hex 32)
cd kandoo
docker compose --env-file ../../kandoo/.env up -d   # http://localhost:3200
# 3. Sign up at http://localhost:3200, then:
./bootstrap-admin.sh                                  # open the printed invite link
```

Then build a brand's team from its Rakazo Space in one command (company, one agent per bot with
the lead bot on top, and a starter task for the lead):

```sh
docker compose exec -e BOARD_EMAIL=you@example.com -e BOARD_PASSWORD=... paperclip \
  node /opt/kandoo/pilot-brand.mjs Mayava
```

Or by hand: create a company per brand (e.g. Mayava), add an agent with adapter **Rakazo bot**, pick the
Space and bot, and assign it an issue. The bot's answer comes back as a comment and the issue moves
to the status the bot asked for.

The compose file uses the upstream image (`ghcr.io/paperclipai/paperclip`) and mounts the adapter,
so upgrading Paperclip is a tag change. To run this fork's own server code, build
`docker/docker-compose.yml`.
