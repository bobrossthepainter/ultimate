Hands-free: talk to the shown conversation without touching the keyboard; pauses keep listening, a spoken hand-over ("send it", "your turn") sends, and the answer is read aloud before it listens again.

A fork-only extension (`.ultimate/FORK.md`), on with `dictation` and `read-aloud`, which it requires.

## How it works

- **Start:** a small icon beside dictation's mic in the prompt box of @ultimate, a branch or an open thread (it wraps
  dictation's `Dictation` control; a redirected draft composer gets none). Only one conversation runs it at a time.
  While it runs, a one-line pill above the composer says `listening`, `sending`, `thinking` or `speaking` with the
  words heard so far or the last error, **send**, **talk** and stop; the screen is kept awake (Screen Wake Lock, taken
  again when the tab is shown), and the page stays on its web bundle until the loop ends, so a landing elsewhere does
  not reload it mid-sentence.
- **Listening** records with dictation's page-wide microphone (`capture` from `dictation/ui.solid.tsx`). After at
  least 0.4 s of voice and a 1.2 s pause (`PAUSE_MS` in `loop.web.ts`), the stretch is cut and transcribed with
  dictation's `transcribe` action (so `voice-chatgpt`'s ChatGPT login or `OPENAI_API_KEY`), and the next stretch
  records at once. A pause never sends on its own.
- **Hand-over:** after each stretch, the `handover` action asks classify (Jev) whether it ends the message by handing
  the turn over: a send command ("send it", "go", "I'm done", "your turn") or a request to the agent ("what do you
  think?", "work on that"). At confidence 0.6 or more the words heard so far go to the conversation as the person's
  input (`steer` while it runs). **send** next to the words sends them at once. Without classify or its key, every
  stretch shows that error and only **send** sends.
- **The answer:** once the conversation is idle again, its last assistant message since the send is read as if its
  speaker button were tapped (read-aloud's `read`): the text is highlighted as it is spoken, the button and the
  playback bar follow it, with the shared Speech setting. A final
  message with no text (a tool-only turn) plays nothing. **talk** stops it and listens again; the lock-screen or
  AirPods pause pauses it as for any read-aloud.
- **Ending:** tap the pill or the icon, or say "quit listening", "stop listening" or "hör auf zuzuhören" at the
  end of a stretch. The browser removes the command and stops before checking for a hand-over. Two minutes without
  voice or a microphone that stops on its own also ends the loop. Unsent words (including the last recording once
  transcribed) are appended to that conversation's draft and the stop says "kept in the box". Tap the icon to start again.

## Limits on phones and tablets

The page needs HTTPS for the microphone, and iOS plays sound only after a tap: the tap on the pill is that tap. iOS
suspends a hidden tab or a locked screen, which ends the loop; keep the screen on and the page in front. While the
answer plays the microphone is released, so the device's own speaker cannot trigger a send.

## Contract

`refs.ts`: `HandoverAction` (`{ said, latest }` → `{ send }`).
