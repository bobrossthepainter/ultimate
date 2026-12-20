# SSH execution

Enable `ssh-exec` to work in a remote conversation (`files: "remote"`) or route a shared volume's commands through
another machine (`files: "shared"`). Both use the `ssh` protocol of [exec](../exec/README.md). Off by default.
Only **user** settings (`~/.ultimate/settings.json`) can name targets.

**Access warning:** anyone who can send commands to this Ultimate can now run commands as the remote login on a
trusted target. [Caddy](../caddy/README.md) provides no login. Restrict access to Ultimate before enabling SSH.
Use a dedicated, unprivileged account and a dedicated private key readable only on the host. A folder is a starting
directory, not a sandbox: SSH account permissions determine what the agent can reach.

## Remote conversations

```json
{
  "extensions": { "enable": ["ssh-exec"] },
  "ssh-exec": {
    "targets": [
      {
        "id": "build-box",
        "root": "/srv/app",
        "files": "remote",
        "host": "build.example.org",
        "port": 22,
        "user": "dev",
        "identityFile": "/home/me/.ssh/ultimate_build"
      }
    ]
  }
}
```

Use a unique id (letters, digits, `-`, `_`, starting with a letter or digit), an existing absolute folder and a
hostname or IP address, not an SSH config alias. Port defaults to 22. The host needs OpenSSH and `ssh-keygen`;
the Unix target needs Bash, a writable home and permission to run the SHA-checked `pi-env` helper Ultimate deploys
over SSH. No Ultimate installation or shared folder is needed. There is no SSH config, agent forwarding, interactive
password prompt or copying of the host environment. Set up Git credentials on the target itself.

- **First contact:** select **New remote conversation** in the sidebar or command palette. Compare the SHA256
  fingerprint with the server administrator's value from a separate trusted channel, then choose **Trust and open** or **Trust and browse**.
  The agent can't confirm. Ultimate rechecks the fingerprint and pins it under a host-and-port alias in
  `~/.ultimate/ssh/`. A changed key blocks new connections. For an intentional rotation, verify the replacement
  independently, remove the old pin file named in the error, and repeat first contact.
- **Choose a folder:** select the machine to start at `root`, or **Choose folder…** to browse or paste a path.
  Relative paths start at `root`; absolute paths must also be inside it. The folder must exist and resolve inside
  `root` on the target. Select **Start conversation**. From an SSH chat, select the path above the composer to start
  another conversation. The current conversation and its jobs stay put.
- **From chat:** ask @ultimate “On build-box, run the tests in services/api.” Both `branch` and `subagent start`
  take `remote: "build-box:services/api"` (`/srv/app/services/api` here) or `remote: "build-box"` for the root.
  Omit `remote` to inherit a remote parent's exact folder. Removing or changing the destination, including its
  configured root, blocks old routes even across a restart. Restore the original settings to reach them again.
- **On the target:** `read`, `write`, `edit`, `listFiles` and `bash` use the selected folder; its `AGENTS.md` is read
  for the prompt. No remote extensions load. Edits are direct: don't run overlapping edits. Use `git diff` and Git
  from Bash instead of the Diff tab, worktree isolation or landing. Host commit hooks and events don't apply.
  Run tests in Bash with `testReason: "SSH location"`, and use a client on the target for its localhost. Previews,
  Caddy routes, browser tools, secret requests, uploads and live reviews belong in a local conversation. Conversations,
  model access and credentials stay on the host; tool results and remote instructions enter the model's context.
- **Background Bash:** `background: true` runs in a kept Unix terminal. Use `server: true` for a service that should
  allow idle suspension. Builds keep Ultimate active. Output merges stdout and stderr and may include terminal colours
  and CRLF. Raw logs are host-only (`<home>/ssh-background`); the conversation gets a cleaned tail and exit status.
  Use the returned group stop command **on the target**. Conclusion closes the terminal. If disconnected, restore
  access to let Ultimate reconnect and finish cleanup. SSH loss or a host restart doesn't relaunch the command.
  Reconnection replays from the log offset and flags output lost beyond the 4 MiB ring. Exit status is retained up
  to 24 hours; loss of the holder (for example target reboot) can leave the outcome unknown. Check before retrying.

## Shared volumes

Use this mode for a toolchain container beside Ultimate with files at the same paths. Project work, worktree setup,
lander checks and `bash` run in the container; file tools use this machine's view of the shared files.

```json
{
  "extensions": { "enable": ["ssh-exec"] },
  "ssh-exec": {
    "targets": [
      {
        "id": "toolchain",
        "root": "/workspace",
        "files": "shared",
        "host": "127.0.0.1",
        "port": 2222,
        "user": "dev",
        "identityFile": "/home/node/.ssh/exec_ed25519",
        "knownHostsFile": "/home/node/.ssh/exec_known_hosts"
      }
    ]
  }
}
```

- Every directory at or below `root` runs on the target; everything else runs here. Put Ultimate's work home under the
  root (`ULTIMATE_WORK_HOME`, `docs/running.md`) when worktrees, the lander's checkout, uploads and background logs
  should be on the target too; background `bash` on a target refuses while its work home is elsewhere.
- The host key is pinned: `knownHostsFile` alone decides, with `StrictHostKeyChecking=yes`. An unknown or changed key
  is refused, never learned, and nothing is written back to the file.
- A settings change reloads the extension; the next command or tool call under a changed root uses the new target. A
  removed target's root does not fall back to this machine: its commands fail until the target is restored or Ultimate
  restarts.

### How shared commands run

The system `ssh` client, with no config file (`-F /dev/null`), `BatchMode` and one multiplexed connection per target
(`ControlMaster=auto`, `ControlPersist` 10 minutes, the socket in a private temp directory). A command becomes one
remote command line in which every word is single-quoted, so no path, argument or value is interpreted by the remote
shell. Variables the caller sets beyond this process's own reach the command (through `env`, so the wrapper keeps the
target's PATH); the rest of this machine's environment does not replace the target's, and removing a variable is not
passed on. The remote login shell must be POSIX.

On the target a small wrapper changes to the directory (exit 126 when it does not exist), starts the command as its own
session and process group with `setsid`, and watches the SSH channel. Locally `ssh` runs in its own session behind a
shell that holds the channel's input: a TERM, INT or HUP to that shell (an abort, a timeout, a stopped group), or its
death by KILL, closes the input, and the whole remote group gets TERM, then KILL a second later. A group the command
leaves behind when it exits is stopped the same way. The wrapper exits only once its group is gone, and the local
shell waits for `ssh`, so a stop that returns means the remote work has ended (except after a local KILL).

- `run`: execFile semantics, with the remote exit code, stdout, stderr, `signal`, `timeout` and `maxBuffer`.
- `start`: a local `spawnGroup` around `ssh`, streamed; stopping it stops the remote group.
- `env`: Pi's Node environment with the local file system and a `spawn` that runs each shell command over SSH.
- `describe`: `user@host:port`, which exec's `target` action returns for a directory under the root.

### Shared target status

`SshExecApi` (`api.ts`) reports each target as `unchecked`, `ready` or `unreachable` with ssh's reason. The extension
connects to every target when it loads, and again after any command exits 255 (ssh's own failure code). A `run` that
fails because the target is unreachable rejects with `ssh-exec target <id> (<user@host:port>) is unreachable: <reason>`;
the agent's `bash` shows ssh's message with exit 255. While a target is unreachable the setup item warns (`SSH exec`)
with what fails; work outside its root is not affected.

`test/e2e/ssh-exec.test.ts` runs the protocol against an sshd of the current user on a loopback port.
