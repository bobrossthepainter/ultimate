Hands-free: talk to the shown conversation without touching the keyboard; pauses keep listening, a spoken hand-over ("send it", "your turn") sends, and you can keep talking while the agent works.

A fork-only extension (`.ultimate/FORK.md`), on with `dictation` and `read-aloud`, which it requires.

## How it works

- **Start:** a small icon beside dictation's mic in the prompt box of @ultimate, a branch or an open thread (it wraps
  dictation's `Dictation` control; a redirected draft composer gets none). Only one conversation runs it at a time.
  While it runs, a one-line pill above the composer says `listening`, `sending`, `thinking` or `speaking` with the
  words heard so far or the last error, **send**, **talk** and stop; the screen is kept awake (Screen Wake Lock, taken
  again when the tab is shown), and the page stays on its web bundle until the loop ends, so a landing elsewhere does
  not reload it mid-sentence.
- **Listening** records with dictation's page-wide microphone (`capture` from `dictation/ui.solid.tsx`). The room
  level follows dips quickly (100 ms) and rises slowly (1 s). Voice must be 25% above the room and clear a tiny
  guard against silence and mic hiss (0.01 on the meter, also the initial room estimate). After 120 ms of voice
  the gate also rises a fifth of the way from the room to recent speech peaks. Those peaks fade over a couple of
  seconds so a loud word doesn't mask a softer voice for long. The same gate works with headphones and can qualify
  quiet takes that dictation alone would discard. A steady room level above 0.2 briefly shows `noisy room`; this
  warning never sets the gate. This measures loudness, not who is talking.
- After at least 0.4 s of voice and a 1.2 s pause, or after 20 s even without a pause, the next take starts at
  once. Dictation's `transcribe` action (using `voice-chatgpt`'s ChatGPT login or `OPENAI_API_KEY`) processes the
  takes in order, even during a send or while the agent works. Silence isn't uploaded. A cut never sends on its
  own. The two-minute idle timeout runs only between turns.
- **Hand-over:** after each stretch, the `handover` action asks classify (Jev) whether it ends the message by handing
  the turn over: a send command ("send it", "go", "I'm done", "your turn") or a request to the agent ("what do you
  think?", "work on that"). At confidence 0.6 or more the words heard so far go to the conversation as the person's
  input. While the agent works this steers it after the current tool round. **send** sends without asking Jev.
  End with **“queue it”** or **“after your answer”** to send a follow-up instead, without the command itself.
  These explicit follow-ups and the button work even without classify or its key.
- **Headphones:** turn on the headphone icon for this session to keep listening during playback. Use it **only with
  headphones**: on speakers the mic may hear the answer and send it as your words. Playback continues through noise and
  transcription. During reading, only takes with at least 120 ms above the adaptive gate are eligible for upload.
  Say **“stop”** or **“halt”** to end just the reading, **“next”** to skip a paragraph, **“wait”**, **“pause”** or
  **“warte”** to pause, **“resume”**, **“continue”** or **“weiter”** to pick up where it paused. Use these commands
  on their own. A hand-over ends the reading and sends; a queued follow-up lets the reading continue. Other words
  during playback are ignored, not added to your next message.
- **The answer:** each completed answer is read in order, waiting if you are talking, as if its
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
suspends a hidden tab or a locked screen, which ends the loop; keep the screen on and the page in front. By default the mic is
released during playback. Headphones mode is manual: switch it off before disconnecting headphones.

## Contract

`refs.ts`: `HandoverAction` (`{ said, latest }` → `{ send }`).
