Tells a process manager whether this instance may stop now and when it must run again, for one that stops idle
instances and starts them on demand (a Kubernetes operator scaling a StatefulSet to zero). Off by default: enable it
with `"extensions": { "enable": ["lifecycle"] }`.

## Action

`POST /api/extensions/lifecycle/actions/state` with `{ "args": {} }` (an `Origin` the server admits) returns:

```json
{
  "result": {
    "now": 1793890000000,
    "active": false,
    "busy": [],
    "inputAt": 1793880000000,
    "nextWake": 1793893600000,
    "wakes": [{ "at": 1793893600000, "reason": "A3 every 1h" }]
  }
}
```

- `now`: this machine's clock (ms), so the caller can correct for skew. Every time is on it.
- `active`: a task runs or can run now (`harness.wake().active`, including `test` runs, deliveries and summaries),
  or a finite background Bash job is running. `bash` with `background: true` keeps the instance active until the
  job ends, with no age limit. Add `server: true` for dev servers and watchers that may stop on idle suspension.
- `busy`: conversations with non-background work, as the sidebar shows them; a running landing counts.
- `inputAt`: the user's latest input in any conversation, from the newest `user.input` event; absent before the first.
- `wakes`: Pi's earliest sleeping task (`harness.wake().at`: a retry backoff, a schedule's sleep), plus what automations
  report (`AutomationsService.wakes`): each enabled schedule's next fire. A time already past is reported as `now`.
- `nextWake`: the earliest of `wakes`.

The instance may stop when nothing is `active` or `busy`; it must run again at `nextWake` or on the next
request. Durable work resumes on restart. Background Bash commands do not: the agent gets a notice to rerun an
interrupted command if still needed. Without the automations extension, `wakes` holds only Pi's sleeps.
