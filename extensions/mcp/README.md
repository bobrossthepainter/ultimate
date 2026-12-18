Connects the MCP servers in `mcpServers` and lets agents use their tools through one `mcp` tool; the status line shows how many are connected.

## Settings

`mcpServers` takes the same shape as Claude Desktop and Cursor, so a server's config pastes in. Put it in `~/.ultimate/settings.json`, or in a project's `.ultimate/settings.json`:

```json
{
  "mcpServers": {
    "files": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem", "/path/to/folder"]
    },
    "my-server": {
      "type": "http",
      "url": "https://example.com/mcp",
      "headers": { "Authorization": "Bearer ${MY_SERVER_TOKEN}" }
    }
  }
}
```

- **stdio:** `command`, optional `args`, `env` and `cwd` (default: the project root). The server inherits Ultimate's environment plus `env`.
- **Streamable HTTP:** `url` and optional `headers`. The legacy SSE transport is not supported.
- **Secrets:** `${NAME}` in `args`, `env`, `url` or `headers` is replaced by the secret `NAME` from the Secrets panel (⌘K → Secrets). Never write a token inline. Each such name is declared as a secret, so the Secrets panel lists it, set or missing, with the servers using it. A missing secret fails that server with its name and an Add button; saving it there connects the server again.
- **Precedence:** user and project servers merge by name; a project entry replaces a user entry of the same name. Project servers run commands, so they load only once the project's setup is trusted (`host.projectSettings()` is empty before).
- `"disabled": true` leaves a server out.

Saving either settings file reconnects every server.

## OAuth

For most OAuth servers, add just the URL: `"calendar": { "url": "https://example.com/mcp" }`. If the server asks for authorization, open **MCP servers** in the status line or **Extensions → mcp**, choose **Sign in**, then **Continue in browser**. Review the site and approve access. Ultimate reconnects that server; it does not repeat a tool call after interactive sign-in. An explicit `Authorization` header always takes precedence over OAuth. Use HTTPS for OAuth servers (HTTP is allowed on loopback only).

Over HTTPS the browser returns to `https://<your-ultimate-host>:<port>/?mcp=oauth` on the same origin. On a local HTTP page, or if you choose **Use loopback** for a provider that rejects the HTTPS return, Pi listens on the Ultimate machine. If your browser is elsewhere, paste the **entire** address it ended on into the private return field, never into chat. A pending sign-in expires after five minutes or on extension reload.

Pi discovers the authorization server and dynamically registers Ultimate. For a pre-registered client, set `oauth.clientId` and, if required, `oauth.clientSecret` as a Secrets reference, for example:

```json
{
  "url": "https://example.com/mcp",
  "oauth": { "clientId": "my-app", "clientSecret": "${CALENDAR_SECRET}", "scope": "read" }
}
```

`scope` is optional (space-separated). For a fixed loopback redirect register `http://127.0.0.1:8765/callback` and set `oauth.callbackPort` to `8765`, or set `oauth.callbackUrl` to the registered HTTP loopback URI. These force loopback even from HTTPS. Ultimate does not publish a Client ID Metadata Document.

Pi refreshes tokens automatically. A revoked grant or a request for more permissions prompts a new sign-in instead of retrying in the background. Registrations and tokens live in `~/.ultimate/mcp-auth.json` (mode `0600`), shared across projects with the same server name, URL, client ID and metadata override. **Sign out** removes that local grant and registration; revoke access at the provider to invalidate it there.

## Tool

`mcp {server}` lists a server's tools with their input schemas; when they would not fit in one tool result (50 KB or 2000 lines), it lists only the names and says to pass `match`. `mcp {server, match}` lists only the tools whose names match that regex (case-insensitive; a leading `(?i)` is ignored). `mcp {server, tool, args}` calls one and returns its text and images. A result the server marks as an error comes back as a tool error. Missing required top-level arguments return the missing names and schema before a request goes out. An error the server raises for bad arguments carries the tool's input schema. A failed call to a tool the server does not list (a guessed name, a gateway backend's included) lists the server's tools again and carries their names: those sharing the guess's prefix (`gws_` for `gws_docs_get`), most shared words first, at most 30, with the `match` that lists the rest. The tool's description names the configured servers, so the prompt changes only when the configuration does, however many tools they have. In codemode, `tools.mcp(...)` runs many calls and filters their results.

Every agent that inherits tools gets `mcp`, and @ultimate lists it in `agents/ultimate.md`. Agents with an explicit `tools` list add it there.

Calls are `replay: 'unsafe'`: a call interrupted by a restart is reported as interrupted, never sent again. A call times out after 10 minutes without progress from the server. A call the server refuses with HTTP 429 (rate limited), or one the agent aborts, comes back as a tool error and keeps the connection.

## Lifecycle

Servers connect when the server opens, each on its own: a failing one never blocks another or a turn. Except while waiting for sign-in, a failure or a dropped connection retries after 5 s, doubling up to 5 minutes. The servers close (stdio: the whole process group) when the extension reloads or Ultimate stops. A server's `tools/list_changed` notification refreshes its tool list.

## UI

The status line's `mcp 2/3` chip counts connected out of configured servers, turns red while one failed, and is hidden when none is configured. Its popover lists each server with its transport, source, state or tool count, the error and the next retry, and a reconnect button. The Extensions panel's `mcp` row lists the same servers when opened.

Actions: `status` → every server's state; `reconnect {name}` → connects one again and returns the states. `login {name, origin?}` → authorization URL and whether the callback uses loopback, or `null` after a successful refresh. `finish {url, name?}` → complete the matching return and report its server name. `logout {name}` → forget the grant and reconnect. These sign-in actions are for the browser, not the transcript.
