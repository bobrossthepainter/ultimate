# Reach a Mac satellite through a home Ultimate

The Mac initiates SSH to a Linux host over the LAN or a private VPN. The host's existing Caddy serves the Mac at
`https://home.example.org:9520` via `127.0.0.1:19520` on Linux → `127.0.0.1:4747` on the Mac. Only SSH crosses the
network for that hop. In the other direction the Mac uses the host's normal HTTPS project addresses. No Tailscale
Serve mapping or inbound port on the Mac is needed.

Replace the example names and addresses throughout. Here `192.0.2.10` is the Linux host, `.11` and `.12` are
trusted LAN clients, and `198.51.100.2` is a private VPN peer. Keep the domain and ports private. Merge settings
into `~/.ultimate/settings.json` on the indicated machine, preserving other fields. Use the same updated fork on
both machines and for **every** Ultimate writing the shared Caddyfile.

## 1. Secure the home host first

**No login.** Anyone who can steer a home Ultimate can act from the trusted host, including reaching the Mac.
Use only permitted networks and a dedicated non-admin development account without company credentials. A separate
account does not isolate network access. Don't proceed if you cannot trust every allowed source.

- Reserve each device's LAN IP in DHCP. From home and a hotspot verify the Mac routes the home address over the
  intended interface (`route -n get 192.0.2.10`), resolves the domain to that address and can open `:9443`. Use
  private DNS or a hosts entry. Check the source IP the host actually sees for each VPN peer. If an untrusted
  client shares a trusted source through NAT, stop: use authenticated access instead.
- Keep a local shell open for recovery. Back up the settings. Add **only** `allow` under the existing `caddy`
  object first. Include the host's own source IP for its HTTPS domain, trusted devices and individual VPN peers:

```json
{
  "caddy": {
    "allow": ["127.0.0.1", "::1", "192.0.2.10", "192.0.2.11", "192.0.2.12", "198.51.100.2"]
  }
}
```

Verify the host and trusted devices still reach the existing projects, and an unlisted device gets HTTP 403.
This policy covers **all** Caddy sites, including previews and reviews. Fix mistakes locally before continuing.

## 2. Restrict SSH

On the Mac install `autossh` (`brew install autossh`). Generate a dedicated key, add its passphrase to the login
keychain and copy only the public key to the administrator of the Linux host:

```sh
ssh-keygen -t ed25519 -f ~/.ssh/ultimate-tunnel
/usr/bin/ssh-add --apple-use-keychain ~/.ssh/ultimate-tunnel
```

On Linux create a dedicated unprivileged `mac-tunnel` account with no password login, sudo or other keys. Its
`~/.ssh/authorized_keys` (directory mode 700, file 600, owned by that account) contains one line. Reserve a small
set of unused ports in **both** restrictions: here HTTPS 9520 and 9521, with SSH listeners 19520 and 19521.
Add only the listeners you need; the installer always adds 10000 to the HTTPS port.

```text
restrict,port-forwarding,permitlisten="127.0.0.1:19520",permitlisten="127.0.0.1:19521" ssh-ed25519 REPLACE_WITH_PUBLIC_KEY_DATA
```

The key options alone **do not** prevent commands or local forwarding. Append this block at the end of the effective
`sshd_config` (not before global directives):

```sshconfig
Match User mac-tunnel
    AuthenticationMethods publickey
    MaxSessions 0
    AllowTcpForwarding remote
    AllowStreamLocalForwarding no
    PermitListen 127.0.0.1:19520 127.0.0.1:19521
    PermitOpen none
    GatewayPorts no
    ClientAliveInterval 15
    ClientAliveCountMax 3
```

Run `sudo sshd -t`, check the effective match with `sudo sshd -T -C user=mac-tunnel,host=client,addr=198.51.100.2`
and reload SSH only on success. Keep the administrator session open. From the Mac run
`/usr/bin/ssh -F /dev/null -o IdentitiesOnly=yes -i ~/.ssh/ultimate-tunnel mac-tunnel@192.0.2.10 true`.
Compare the host key fingerprint with one obtained independently on the host before accepting. Verify authentication
succeeds **but the session is refused**. An unlisted reverse listen port must also be refused.

## 3. Configure the Mac once

Install Xcode, Node 26, pnpm, Git 2.54+ and Chromium. Clone this fork and your projects. Merge into Mac user
settings (`~/.ultimate/settings.json`):

```json
{
  "extensions": { "disable": ["tailscale"] },
  "macTunnel": { "domain": "home.example.org", "destination": "mac-tunnel@192.0.2.10" },
  "remotes": { "home": { "my-app": "https://home.example.org:9443" } }
}
```

Use the host's HTTPS domain without scheme or port and its actual SSH destination (`user@host`, port 22, no
SSH config aliases). Use the home host's machine and project names for `remotes`. Each tunnel uses `/usr/bin/ssh`
with only the dedicated identity, strict host key checking, no sessions and no interactive prompts. No SSH command
or plist to maintain per project.

**Cloud is optional.** Without it, the machine name is normally `scutil --get LocalHostName`. If using cloud,
set `"cloud": { "url": "wss://backups.example.org", "machine": "macbook", "satellite": true }` before enabling
`cloud`, put `ULTIMATE_CLOUD_TOKEN` in Secrets and verify **satellite · no backups**. The token enables the
configured identity and register reads. Keep backups on the owner and push work via Git.

**Upgrading from the old single agent?** From a separate Mac terminal, note the old project's `WorkingDirectory`
and HTTPS port. For each existing old job (`local.ultimate.tunnel` first, then `com.ultimate.app`), run
`launchctl bootout "gui/$(id -u)/LABEL"` if loaded, then move `~/Library/LaunchAgents/LABEL.plist` outside
LaunchAgents, substituting the label. The installer refuses to overwrite these jobs. Reinstall that project first.
Keep its existing host route if the port pair is unchanged; don't add a second route for the same port.

## 4. Install each project

From the Mac's Ultimate clone run `pnpm install --frozen-lockfile`. Start each project locally once with
`pnpm start ~/Projects/ios-app`, review trust and log in to a model provider. Stop the foreground supervisor
before installation. Use distinct project names for the remote list (by default the folder names).

```sh
pnpm setup:machine --project ~/Projects/ios-app --publish 9520
pnpm setup:machine --project ~/Projects/ios-library --publish 9521
```

Add `--dry-run` to preview. Without `--publish` a new project is local only. Each project gets a stable free port
starting at 4747, a `com.ultimate.app.<id>` LaunchAgent and, if published, `com.ultimate.tunnel.<id>`. The
app stays on loopback with `ULTIMATE_PROXY_ORIGIN` set to the exact HTTPS origin. The tunnel forwards just its
own port. Files are in `~/Library/LaunchAgents/`, logs in `~/Library/Logs/ultimate/`, named after the labels.
Repeat the same command to refresh a project; other jobs and unchanged loaded jobs stay up. To apply a changed
plist from inside that same Ultimate, reload it from another terminal with `launchctl bootout "gui/$(id -u)/LABEL"`
then `launchctl bootstrap "gui/$(id -u)" "$HOME/Library/LaunchAgents/LABEL.plist"`.

On Linux check `ss -ltn` for each listener, **only** on `127.0.0.1`. Keep these ports dedicated even while the
Mac sleeps: Caddy serves whatever owns them. The installer never edits Linux. Merge the printed entries into
Linux user settings, preserving `caddy.allow`, other routes and other projects under the same machine. Example:

```json
{
  "caddy": {
    "routes": {
      "macbook-ios-app-1a2b3c4d": { "port": 9520, "loopbackPort": 19520 },
      "macbook-ios-library-5e6f7890": { "port": 9521, "loopbackPort": 19521 }
    }
  },
  "remotes": {
    "macbook": {
      "ios-app": "https://home.example.org:9520",
      "ios-library": "https://home.example.org:9521"
    }
  }
}
```

Verify the tablet opens both sites and an unlisted client gets 403. Check both rails, have each @ultimate read
the other's status and exchange a message in each direction. Repeat after sleep/wake and on the hotspot. Agents
run only while logged in. Sleep can leave a stale connection briefly, then a 502 and an offline row. Failed
messages are **not queued**; check delivery before resending. The tunnel reconnects but cannot wake the laptop.

To unpublish one project, first remove its route and remote entry and verify the site is gone. Keep the allowlist.
If Caddy rejects a change it can retain the previous configuration. On the Mac boot out just that tunnel label,
remove its plist and rerun that project's command without `--publish`. Remove retired listener permissions from
both SSH restrictions; remove the key only when retiring all tunnels.
