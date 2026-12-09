Review a written plan with the user in [Lavish](https://github.com/kunchenguid/lavish-axi): an agent opens an HTML artifact, the user annotates it in the browser, and each batch of notes comes back to that conversation as their input.

Off by default; enable `lavish` in `extensions.enable`. A fork-only extension (`.ultimate/FORK.md`).

## Install

Nothing to install: `lavish-axi` is a pinned dependency of the clone (`package.json`, exact version, in the lockfile),
run with Ultimate's own Node. A new version means a new pin; check its HTTP API (`/api/sessions`, `/api/poll`,
`/api/<key>/agent-reply`) and its environment variables against its README first, since this extension talks to the
server directly.

## Starting a review

The `review_with_lavish` tool takes `{ file, title?, reply? }`. `file` is one HTML file (absolute, or relative to the
conversation's working directory). It starts a session and returns at once with its address; the user opens it from
the card. With `reply`, for a file whose review runs, it answers in Lavish's conversation panel instead (and marks the
delivered notes done there). The file can be edited meanwhile: Lavish reloads it live.

The tool's description is the whole lesson for agents, so it exists only while the extension is on: use it for a
written plan worth reviewing visually (diagrams, options, comparisons), author it with Lavish's own guide
(`lavish-axi design`, `lavish-axi playbook <id>`; the description gives the full command), and still ask decisions
with question cards.

Each session is its own `lavish-axi server` on loopback, one of ports 19436–19439, so at most four run at once. Its
state lives in `~/.ultimate/lavish/sessions/<server>/<session>/` (not `~/.lavish-axi`), and it runs with:

- `LAVISH_AXI_NO_OPEN=1` and `BROWSER=none`: no browser window.
- `LAVISH_AXI_HOST=127.0.0.1`: never its automatic Tailscale binding.
- `LAVISH_AXI_TELEMETRY=0`: no usage telemetry.
- `LAVISH_AXI_HTML_APP_API_URL` pointed at a closed local port: its **Publish link** (ht-ml.app upload) fails instead
  of uploading.
- `LAVISH_AXI_DISCONNECT_GRACE_MS=off`: a locked phone or closed tab never ends the watch.
- `LAVISH_AXI_IDLE_TIMEOUT_MS=off`: the session ends when the user ends it or Ultimate stops it.

Its session hooks and agent plugins are never installed. It runs on this machine, like Caddy and Plannotator.

## Reaching it

While this project is served by Caddy (Hosting panel), each session is also published through `CaddyApi.publish` at
`https://<domain>:<9484 + n>`, and Lavish gets that origin as `LAVISH_AXI_PUBLIC_URL`, so its links use it and it
answers that `Host`. There is no login, as for the Ultimates behind Caddy: publish the domain only on the LAN. Without
Caddy, the card links the loopback address, which only this machine opens.

## The notes

A watcher long-polls the session's server while it runs. Each batch the user sends (**Send to Agent**) becomes a
`lavish.notes` input of the conversation that started the review, steering it when busy: every note with the element
or text it is attached to, and the paths of attached images. **Send & End** or **End session** sends a last
`lavish.notes` with `ended` and stops the session. **Stop** on the card ends it without sending anything. Sessions end
with the server; a session of a server that restarted shows as stopped.

## Actions

- `overview` → `{ version, sessions }`.
- `stop { id }` → `{ stopped }`.
