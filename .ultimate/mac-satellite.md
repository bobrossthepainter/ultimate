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
`~/.ssh/authorized_keys` (directory mode 700, file 600, owned by that account) contains one line:

```text
restrict,port-forwarding,permitlisten="127.0.0.1:19520" ssh-ed25519 REPLACE_WITH_PUBLIC_KEY_DATA
```

The key options alone **do not** prevent commands or local forwarding. Append this block at the end of the effective
`sshd_config` (not before global directives):

```sshconfig
Match User mac-tunnel
    AuthenticationMethods publickey
    MaxSessions 0
    AllowTcpForwarding remote
    AllowStreamLocalForwarding no
    PermitListen 127.0.0.1:19520
    PermitOpen none
    GatewayPorts no
    ClientAliveInterval 15
    ClientAliveCountMax 3
```

Run `sudo sshd -t`, check the effective match with `sudo sshd -T -C user=mac-tunnel,host=client,addr=198.51.100.2`
and reload SSH only on success. Keep the administrator session open. From the Mac run
`/usr/bin/ssh -F /dev/null -o IdentitiesOnly=yes -i ~/.ssh/ultimate-tunnel mac-tunnel@192.0.2.10 true`.
Compare the host key fingerprint with one obtained independently on the host before accepting. Verify authentication
succeeds **but the session is refused**. A different reverse listen port must also be refused.

## 3. Run the iOS checkout on the Mac

Install Xcode, Node 26, pnpm, Git 2.54+ and Chromium. Clone this fork and the iOS repository. In Mac user settings:

```json
{
  "extensions": { "enable": ["cloud"], "disable": ["tailscale"] },
  "cloud": { "url": "wss://backups.example.org", "machine": "macbook", "satellite": true },
  "remotes": { "home": { "my-app": "https://home.example.org:9443" } }
}
```

Use the home host's actual machine name and list each desired project by folder name and HTTPS URL. Start locally:

```sh
cd ~/Projects/ultimate
pnpm install --frozen-lockfile
pnpm start ~/Projects/ios-app --port 4747 --proxy-origin https://home.example.org:9520 --no-open
```

Open `http://127.0.0.1:4747`, review project trust, log in to a model provider and put `ULTIMATE_CLOUD_TOKEN` in
Secrets. Restart and confirm **satellite · no backups**. The token enables the configured machine identity and
register reads; the satellite doesn't need the backup encryption key. It never uploads backups for **any** project.
Keep the owner's backups elsewhere and push work via Git. Stop the foreground supervisor before installing the agent.

```sh
pnpm setup:machine --project ~/Projects/ios-app
app="$HOME/Library/LaunchAgents/com.ultimate.app.plist"
launchctl bootout "gui/$(id -u)/com.ultimate.app"
plutil -insert EnvironmentVariables.ULTIMATE_PORT -string 4747 "$app"
plutil -insert EnvironmentVariables.ULTIMATE_PROXY_ORIGIN -string https://home.example.org:9520 "$app"
launchctl bootstrap "gui/$(id -u)" "$app"
```

The installer manages one Mac project. Repeat the two plist additions and reload after regenerating it. Keep the
loopback listener; the exact HTTPS origin (no trailing slash) admits the proxy's Host and Origin.

## 4. Start the tunnel and publish it

Save as `~/Library/LaunchAgents/local.ultimate.tunnel.plist`. Substitute the output of `command -v autossh`,
the absolute key path and the host IP. Launchd does not expand `~`.

```xml
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>Label</key><string>local.ultimate.tunnel</string>
  <key>ProgramArguments</key><array>
    <string>/opt/homebrew/bin/autossh</string>
    <string>-M</string><string>0</string><string>-N</string><string>-T</string>
    <string>-F</string><string>/dev/null</string>
    <string>-i</string><string>/Users/me/.ssh/ultimate-tunnel</string>
    <string>-o</string><string>BatchMode=yes</string>
    <string>-o</string><string>IdentitiesOnly=yes</string>
    <string>-o</string><string>UseKeychain=yes</string>
    <string>-o</string><string>StrictHostKeyChecking=yes</string>
    <string>-o</string><string>ExitOnForwardFailure=yes</string>
    <string>-o</string><string>ConnectTimeout=10</string>
    <string>-o</string><string>ServerAliveInterval=15</string>
    <string>-o</string><string>ServerAliveCountMax=3</string>
    <string>-R</string><string>127.0.0.1:19520:127.0.0.1:4747</string>
    <string>mac-tunnel@192.0.2.10</string>
  </array>
  <key>EnvironmentVariables</key><dict>
    <key>AUTOSSH_PATH</key><string>/usr/bin/ssh</string>
    <key>AUTOSSH_GATETIME</key><string>0</string>
    <key>AUTOSSH_POLL</key><string>30</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
</dict></plist>
```

```sh
p="$HOME/Library/LaunchAgents/local.ultimate.tunnel.plist"
plutil -lint "$p" && launchctl bootstrap "gui/$(id -u)" "$p"
```

On Linux, verify `ss -ltn` shows **only** `127.0.0.1:19520` for the tunnel. Keep that port dedicated even while
the Mac sleeps: Caddy will serve whatever owns it. Merge the following on Linux, keeping `caddy.allow` and Setup:

```json
{
  "caddy": { "routes": { "macbook": { "port": 9520, "loopbackPort": 19520 } } },
  "remotes": { "macbook": { "ios-app": "https://home.example.org:9520" } }
}
```

Verify the tablet opens `:9520` and an unlisted client gets 403. Check both rails, have each @ultimate read the
other's status and exchange a message in each direction. Repeat after sleep/wake and on the hotspot. The agents
run only while logged in. Sleep can leave a stale connection briefly, then a 502 and an offline row. Failed
messages are **not queued**; check delivery before resending. The tunnel reconnects, but cannot wake the laptop.

To disconnect, remove the configured route and remotes, verify the site is gone, then run
`launchctl bootout "gui/$(id -u)/local.ultimate.tunnel"` and remove its plist and authorized key. Keep the
allowlist. If Caddy rejects a change it can retain the previous configuration; verify access before freeing a port.
