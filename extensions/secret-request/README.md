Request project credentials in a private card, without pasting them into chat.

`request_secrets({ names, purpose, describe?, writeEnv })` opens one card per conversation in the transcript and
Inbox. `describe` maps variable names to short hints. Ask for the names together, never the values. The tool returns
immediately; finish the turn. Saving wakes the requester with the path, names and added, updated and unchanged
counts; cancelling sends a cancellation. A pending card survives a restart, but typed values do not. Concluding a
conversation closes its request. For Ultimate's own keys use Settings → Secrets instead.

- Check the machine and absolute path on the card. `writeEnv` is relative to the **persistent project root**, not
  the branch's disposable checkout. A branch doesn't get a copy. Use `.env` or `.env.*` inside the project, without
  symlinks. In Git it must be untracked and ignored. Only Exec targets with shared files are supported (local or
  shared-volume SSH). Git checks follow Exec; the server writes the shared path directly, never through a command.
- Open Ultimate via HTTPS or localhost. Each value is one nonempty line of at most 16 KiB, without NUL. The
  `answer` action takes `{ id, values }` on the requesting conversation (`null` values cancel). It accepts only
  person-attributed calls and is trace-sealed. No value goes into a draft, request document, receipt or model input.
- The writer targets Node's dotenv syntax, not shell scripts. It refuses duplicate requested assignments,
  multiline quoted values and values that cannot round-trip. It locks by path, compares SHA-256 against preflight,
  retries one conflicting edit and replaces the file atomically at `0600`. Editors that ignore the lock can still
  race the final check. A crash can leave a private temporary file or a saved file without a receipt; if the card
  is still open, submit again to reconcile with the file on disk.

This keeps credentials out of the conversation, not out of reach of code running as the same user. The file is
plaintext. Don't print it, dump the environment or verify by reading values back. Trust the receipt.
