# Deployment

A world advances only while some computer is simulating it. There are two places that can happen.

| | Browser world | Always-on world |
|---|---|---|
| Where it runs | a Web Worker in your tab | a Node process on a machine you control |
| When the tab closes | **the world stops** | the world carries on |
| Stored in | that browser's IndexedDB | files in `DATA_DIR` |
| Who sees it | you | anyone you let connect |
| Needs | any static host, e.g. GitHub Pages | a VPS, a home machine or a small VM |

GitHub Pages serves files. It cannot run a background process, so a page there can never keep a world alive while nobody has it open. The interface always shows which of the two you are looking at.

## 1. Interface on GitHub Pages (browser world)

1. In the repository: **Settings → Pages → Source: GitHub Actions**.
2. Push to `main`, or run the *Pages* workflow by hand. It installs, tests, builds and publishes `dist/`.

The build uses relative URLs, so it also works from any other static host or subfolder: `npm ci && npm run build`, then copy `dist/`.

What to expect of a browser world:

- It is saved about every 20 seconds, on pause, and when the tab is hidden or closed.
- On returning after more than 30 seconds you are offered a catch-up: 10 ticks for each second that passed, really simulated, at most 500,000 ticks (about 14 hours' worth). Declining continues from where the world stopped. Shorter gaps simply continue.
- If the browser refuses storage (some private modes, sandboxed frames), the world still runs and is marked as not saved.
- Only one tab saves. A second tab opened at the same time gets its own unsaved copy.
- Browsers may delete site data. Export a world you care about.

## 2. Always-on server

Node 22.18 or newer. There are no external services; everything is in one directory.

### Docker

```sh
docker build -t digital-soul .
docker run -d --name digital-soul --init --restart unless-stopped \
  -p 127.0.0.1:8787:8787 -v digital-soul:/data \
  -e OPERATOR_TOKEN="$(openssl rand -hex 24)" \
  digital-soul
docker exec digital-soul printenv OPERATOR_TOKEN   # read the token back
```

Open `http://127.0.0.1:8787/?token=<token>` on that machine. Stopping the container saves first (`docker stop -t 60 digital-soul` allows time for a very large world).

If you mount a host directory instead of a named volume, it must be writable by uid 1000.

### systemd

```sh
sudo useradd --system --home /opt/digital-soul soul
sudo git clone <this repository> /opt/digital-soul && cd /opt/digital-soul
sudo npm ci && sudo npm run build
```

`/etc/digital-soul.env`, readable by root only (`chmod 600`):

```
OPERATOR_TOKEN=<openssl rand -hex 24>
```

`/etc/systemd/system/digital-soul.service`:

```ini
[Unit]
Description=Digital Soul
After=network.target

[Service]
User=soul
WorkingDirectory=/opt/digital-soul
EnvironmentFile=/etc/digital-soul.env
Environment=NODE_ENV=production DATA_DIR=/var/lib/digital-soul
StateDirectory=digital-soul
ExecStart=/usr/bin/node src/server/main.ts
Restart=always
RestartSec=5
TimeoutStopSec=60
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

```sh
sudo systemctl enable --now digital-soul
curl http://127.0.0.1:8787/health
```

Any small VM will do, including the free tiers some cloud providers offer. Avoid hosts that put idle services to sleep: a sleeping server is a stopped world. The simulation uses one CPU core; if that cannot keep the requested pace, the world runs slower and the true speed is reported.

### Settings

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `8787` | |
| `HOST` | `127.0.0.1` (Docker: `0.0.0.0`) | address to listen on |
| `DATA_DIR` | `./data` (Docker: `/data`) | worlds; one server process per directory |
| `SEED` | random | seed of the first world; ignored once a world exists |
| `SPEED` | `10` | ticks per second, `0` = as fast as possible. If set, overrides the stored speed at each start |
| `CATCHUP` | off | `1` = after a restart, simulate the time the server was down (same rate and cap as above). Otherwise the world continues from where it stopped |
| `OPERATOR_TOKEN` | none | at least 16 characters. If set, only connections with a matching `?token=` may change anything; everyone else watches. **If not set, everyone who can connect is an operator** |
| `ALLOWED_ORIGINS` | see below | comma-separated page origins that may connect, or `*` |
| `MAX_VIEWERS` | `100` | |

Without `ALLOWED_ORIGINS`: when a token is set, pages from anywhere may connect as viewers; when none is set, only pages from `localhost`, or served by this server under an IP address or a local name (`nas`, `nas.local`), may. A server without a token that is reached through a public domain name must list that origin, e.g. `ALLOWED_ORIGINS=https://soul.example.org`: otherwise any website could point its own domain at your machine and take control of the world.

### TLS

Browsers refuse `ws://` connections from an `https://` page (such as GitHub Pages), so a public server needs `wss://`. Put a reverse proxy in front and keep port 8787 private. Caddy obtains the certificate and passes WebSockets through by itself:

```
soul.example.org {
  reverse_proxy 127.0.0.1:8787
}
```

nginx needs the upgrade headers and a read timeout above 15 seconds:

```nginx
location / {
  proxy_pass http://127.0.0.1:8787;
  proxy_http_version 1.1;
  proxy_set_header Host $host;
  proxy_set_header Upgrade $http_upgrade;
  proxy_set_header Connection "upgrade";
  proxy_read_timeout 60s;
  client_max_body_size 0;
}
```

The token travels in the address, so proxies may write it to their access logs. Turn that logging off for `/ws`, or treat those logs as secret.

### Connecting the interface

- The server serves the interface itself at `/` when `dist/` has been built.
- Any other copy, such as the one on GitHub Pages, connects with `?server=`:
  `https://<you>.github.io/<repo>/?server=wss://soul.example.org/ws`
- Operators add `&token=<token>`. Do not share that link.

### Data and recovery

`DATA_DIR` holds `<world>.dsoul` (latest snapshot), `<world>.dsoul.bak` (the one before), `<world>.json` (description) and `last` (which world to resume). Snapshots are written to a temporary file, flushed and renamed, so a crash cannot leave a half-written one in place. If the latest is unreadable, the previous one is used and this is logged. If neither is readable, their files are left untouched and a new world begins. If only the observer's record is unreadable (for example after an update changed its format), the world itself continues under a new id with observation starting afresh, and the earlier files are kept.

A crash or power cut loses at most the time since the last save, normally 20 seconds. Back up by copying the directory, or with *Export* in the interface.

`GET /health` returns the phase, tick, population, target and actual speed and last save as JSON, with status 503 if the simulation has stopped on an internal error.
