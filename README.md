# @lenzon/player

A React runtime that plays a `PresentationScript` as an animated, narrated
explainer.

The script format is its own package, `@lenzon/explainer-format`. Lenzon's
[pipeline](#automate-it) is one thing that writes scripts. You can write one by hand, or
ask an agent to, or build a tool that does.

## What this is useful for

- Having your coding agent quickly explain a plan or a concept to you as a
  presentation.
- Having AI explain your own code, or someone else's, with ready-made
  diagrams in tried and true formats.
- Reducing reading fatigue, by narrating and illustrating complex concepts
  instead of handing you another wall of text.

## Write and play a script

You need nothing installed but Node. `npx` fetches the player when you run it.

```bash
npx @lenzon/player new my-idea.json
npx @lenzon/player play my-idea.json
```

`new` writes a short script that already plays.
`play` opens it in your browser, served from your own machine.
Press Play to start, since browsers will not speak until you click.
Change the script's words and reload the page to see the change.

`npx @lenzon/player check my-idea.json` lists what is wrong with a
script, in the terminal.
If a scene names a template the player does not have, the page lists it
and does not play.

### Options for `play`

- `--voice google` or `--voice elevenlabs` narrates with that service.
  See "Voice" below.
- `--voice-id <id>` picks which of that service's voices to use.
- `--silent` plays with no voice, on a timer.
- `--no-link` leaves out the page's link to lenzon.ai.
- `--no-open` prints the address without opening a browser.
- `--port <n>` picks the port.

### Voice

Without `--voice`, scenes use the browser's own voice.
It is free, but it sounds robotic.
With a key for a voice service, `play` narrates with that service instead:

```bash
npx @lenzon/player play my-idea.json --voice google
npx @lenzon/player play my-idea.json --voice elevenlabs --voice-id <id>
```

Before the page opens, each scene is rendered to an MP3.
The MP3s are kept in `.lenzon-audio/` beside the script.
After an edit, only the changed scenes render again, so you pay only for
new words.
Your script file is not changed.

The key is read from the environment, or from a `.env` file beside the
script or in the current folder.
It is never an option on the command line, which would leave it in your
shell history.
Only that one variable is read from a `.env` file.
The key goes to the service and nowhere else.
The page in your browser never sees it.

| Service | Key variable | Default voice |
|---|---|---|
| `google` | `GOOGLE_TTS_API_KEY`, or `GOOGLE_API_KEY` | `en-US-Chirp3-HD-Erinome` |
| `elevenlabs` | `ELEVENLABS_API_KEY` | Rachel |

A Google key needs the Cloud Text-to-Speech API turned on in its project.
If the script's `defaults.voice.voiceId` looks like the service's own voice
name, that voice is used.
`--voice-id` overrides both.

A scene can also carry its own recording.
A scene with a `narrationAudioUrl` plays that file, with or without
`--voice`.
A relative URL is read from beside the script.

### Guides

Two guides ship in this package, beside this README.

- `WRITING-SCRIPTS.md` goes from an empty file to a good script. It
  covers story, narration, timing and beats, and ends with a worked
  example that is not about code.
- `TEMPLATES.md` lists every template, its slots, and an example of each.
  The ones that suit any idea come first.

An agent asked to write a script should read both first. For Claude
Code, `npx @lenzon/player skill` installs two skills into this
project's `.claude/skills/`. Run it again after upgrading the player, to
refresh them.

- `lenzon-explainer` writes a script for any idea, with both guides
  beside it. Ask for an explainer, and it is used.
- `explain` turns one markdown doc into an explainer and plays it. Say
  `explain docs/ROADMAP.md`. It writes the script and a small build file
  to `docs/explainers/`, checks it, and opens it in the browser. If a
  Google key is set up, the narration uses Google's voice. Put the key
  in `docs/explainers/.env` as `GOOGLE_TTS_API_KEY=...`. The skill keeps
  that file out of git.

The play page has Back, Play and Next buttons. The left and right arrow
keys step between scenes, and Space pauses.

## Automate it

Everything above makes one explainer at a time, when you ask for it.
Lenzon's hosted pipeline makes one for every pull request, and links it in
a comment on the pull request. It needs a Lenzon account, and
[lenzon.ai/automate](https://lenzon.ai/automate) says how to turn it on and
what it costs.

## Put the player in your own app

The commands above all run through `npx`. Install the packages only when
you want the player inside a React app of your own:

```bash
npm i @lenzon/player @lenzon/explainer-format react react-dom
```

React 18 and React 19 both work.

### Play a script

```tsx
import { Presentation, ScriptPlayer, WebSpeechVoicePlayer } from '@lenzon/player';
import type { PresentationScript } from '@lenzon/explainer-format';
import '@lenzon/player/styles.css';

const script: PresentationScript = {
  meta: { title: 'Hello', generatedAt: '2026-11-08', persona: 'friendly', estimatedDuration: 6 },
  defaults: {
    palette: { primary: '#3b82f6', secondary: '#a855f7', accent: '#f59e0b', background: '#0f172a', text: '#f8fafc', code: '#94a3b8' },
    transition: { type: 'fade', durationMs: 400 },
    voice: { provider: 'stub', voiceId: 'browser', speed: 1 },
  },
  scenes: [{
    id: 'hello', holdSeconds: 6,
    narration: 'This explainer was written by hand.',
    primitive: { template: 'title-bullets', content: { title: 'Hello', bullets: ['Written by hand', 'Played by @lenzon/player'] } },
  }],
};

export function Explainer() {
  return (
    <div style={{ width: 960, height: 540 }}>
      <Presentation onReady={(presenter) => new ScriptPlayer(script, presenter, new WebSpeechVoicePlayer()).play()} />
    </div>
  );
}
```

`WebSpeechVoicePlayer` reads the narration with the browser's own voice.
`StubVoicePlayer` plays silently on a timer.

The stylesheet brings its own fonts. They sit beside it in the package,
and your bundler picks them up from the import. You serve nothing.

### Intro and outro

A script plays with no intro or outro by default. To add one, pass a
Lottie animation's URL as the fifth argument:

```tsx
new ScriptPlayer(script, presenter, voice, {}, { chrome: { intro: '/my-intro.lottie' } });
```

`intro: true` plays the animation bundled with the player, which is
Lenzon's logo.

### What is in the package

| Import | What it is |
| --- | --- |
| `@lenzon/player` | `Presentation`, `ScriptPlayer`, the voice players, `Presenter` and the template registry. |
| `@lenzon/player/styles.css` | The player's stylesheet. Import it once. |
| `@lenzon/player/templates` | The built-in templates. Importing the root registers them already. |
| `@lenzon/player/templates/registry` | `registerTemplate`, for adding your own. |
| `@lenzon/player/capture` | Deterministic frame stepping, for recording a script to video. |
| `@lenzon/player/samples` | Four sample scripts, as plain data. Safe to import on a server. `sampleScripts.idea` is the guide's worked example. |

Each template's content slots are listed in `TEMPLATES.md`. The same
text is on each template in the registry, as `slots`, for a tool that
wants to read it.

## Where this comes from

This branch is mirrored from Lenzon's private monorepo on each release.
Issues and pull requests are welcome here. A change merged here is ported
back by hand before the next release, so expect a short delay.

Licensed under Apache-2.0.
