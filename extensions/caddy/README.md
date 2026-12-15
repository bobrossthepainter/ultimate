Serve this machine's Ultimates over HTTPS on your own domain through one Caddy, ticked per project in the Hosting panel: each project gets its own port on the one domain (`https://ultimate.example.com:9443`, `:9444`, …), with a certificate from DNS-01 or your own files.

**There is no login.** Anyone who reaches a served address can run commands. Publish `<domain>` only in LAN or VPN
DNS, never in public DNS, and keep its ports closed to the internet. For access from outside, use `tailscale`.

## Hosting panel

⌘K **Hosting (Caddy)…** opens it; the status line's `caddy` item does too while this Ultimate is served (green) or
needs a fix (amber).

- **Setup:** the domain (`ultimate.example.com`), the first HTTPS port (9443 by default, so it never competes with
  another proxy on 443; each next ticked project takes the next free one), and the certificate: **DNS-01** with a
  [caddy-dns](https://github.com/caddy-dns) provider name and its API token, or **Own files** for a certificate and
  key for the domain that you keep up to date yourself.
- **Caddy:** **Install** downloads Caddy with the provider's module from caddyserver.com into `~/.ultimate/caddy/`.
  A binary without the module shows "lacks <provider>"; install again after changing providers.
- **Ultimates on this machine:** every project with a home in `~/.ultimate/projects/` (`host.projects()`): its
  checkbox (serve by Caddy), its loopback port or "stopped", its Caddy address, and a link that opens it in a new tab:
  the Caddy address while it is served, else its tailnet address when this page came over the tailnet, else its
  loopback URL when this page is on loopback. Ultimates of another clone or another user's home are not listed.
- **Services (Linux):** each project can run in the background as the systemd user service
  `ultimate@<home folder>.service` (`pnpm setup:machine --project <dir>`). A row shows **Start** while its service is
  stopped, **Stop** while systemd runs it, and **Install as service** while it has none; this Ultimate's own row
  never offers Stop. Stop and Start queue the job (`--no-block`) and return; the overview shows the change within 5 s.
  Without a reachable user systemd, and in previews, no row offers them.

## Settings and the token

User settings only (`~/.ultimate/settings.json`), shared by every project:

```json
{
  "caddy": {
    "domain": "ultimate.example.com",
    "port": 9443,
    "dns": "cloudflare",
    "serve": { "/home/me/code/my-app": { "port": 9443 } }
  }
}
```

A ticked project keeps its port across unticking the others and Caddy restarts; unticked, it gives the port up. An
entry from before ports (`{ "subdomain": … }`) is not served until the project is ticked again.

`cert` and `key` (absolute paths) replace `dns`. The token is the `CADDY_DNS_API_TOKEN` secret (⌘K → Secrets), declared
while `dns` is set. Caddy reads it as `{env.CADDY_DNS_API_TOKEN}` from its own environment, so neither the written
Caddyfile nor Caddy's loaded config holds it, and Caddy saves no config (`persist_config off`). A changed token
restarts Caddy with the new one at the next apply (a settings change, a server start, or **Apply again**).

## Permanent loopback routes and trusted clients

For a service such as a [Mac satellite over reverse SSH](../../.ultimate/mac-satellite.md), add these fields to
`caddy` in **user settings**. Replace the example addresses with the actual client IPs, including this host's
address for its own domain. Keep a local shell for recovery and verify `allow` before adding `routes`.

```json
{
  "allow": ["127.0.0.1", "::1", "192.0.2.10", "192.0.2.11"],
  "routes": { "laptop": { "port": 9520, "loopbackPort": 19520 } }
}
```

- `allow` limits **all sites** (projects, permanent routes, previews and reviews) to those direct peer IPs via
  Caddy's `remote_ip`; others receive 403. Use individual IPv4 or IPv6 addresses, not networks or hostnames.
  This is not a login. Leave it unset only for an already trusted network without permanent routes.
- `routes` requires a nonempty `allow`. Each named entry reserves its own HTTPS `port` and proxies to
  `127.0.0.1:<loopbackPort>`. It lives in settings, not the pid registry. A normal Ultimate applies it even when
  unticked. It stays after Ultimate closes; after a reboot, start an Ultimate to restore it. Remove the entry
  and verify it is gone before reusing its target port. A rejected change can leave the last loaded sites active.

## How a tick takes effect

The extension reloads on every settings change, in every running Ultimate. Each server applies only its own
project, without a restart:

1. It claims its port in `~/.ultimate/caddy/routes.json`, under a pid-owned lock, with its loopback URL and an
   owner token. Entries of dead servers drop out; a port held by another root is refused.
2. It writes `~/.ultimate/caddy/Caddyfile` (one site `<domain>:<port>` per routed project, proxying to its
   supervisor) and loads it through Caddy's admin API on the owner-only socket `~/.ultimate/caddy/admin.sock`,
   starting Caddy in the background (`caddy start`) when none runs. Caddy outlives the Ultimates; it stops on
   reboot and the first ticked server to start brings it back.
3. It registers `https://<domain>:<port>` as an allowed origin (`host.access.allow`), the runtime form of
   `--proxy-origin`. Cloud backups register it as the project's address when Tailscale publishes none.
   `CaddyApi.served()` names the origin of every project routed now, by root; the projects rail links there from a
   page on the domain.

Unticking, or the server closing, removes its route and its origin. A server listening on every interface
(`--host 0.0.0.0`) is refused, since a LAN client could then send the proxy's `Host` directly; previews and scratch
homes never serve themselves.

## Published services

`CaddyApi.publish(port, target)` serves another loopback service of a ticked project at `https://<domain>:<port>`
while its server runs: Plannotator review sessions on 9480–9483, and previews on 9490–9499 (`instance start`, which
passes the origin to the preview as `ULTIMATE_PROXY_ORIGIN`). Such a route is owned by the publishing server's pid
and drops out when it dies. `publishRoute` and `unpublishRoute` do the same for a script outside a server (the
`preview-demo` skill), owned by the process it started.

## Actions

- `overview` → `{ config, tokenSet, caddy: { installed, version?, module?, running }, status, projects }`.
- `status` → this server's `{ state, url?, hint? }`; states `off`, `unconfigured`, `not-installed`, `missing-module`,
  `not-loopback`, `starting`, `ready`, `error`.
- `retry` → applies again and returns the status.
- User-only: `configure { domain, port?, dns? | cert, key }`, `serve { root, on }` → `{ port? }`, `install`,
  `service { root, run: 'start' | 'stop' | 'install' }`.

`CADDY_COMMAND` names another binary; tests point it at a stub.
