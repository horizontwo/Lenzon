// @ts-check

// Renders each scene's narration to an MP3, ahead of time, with a voice
// service the person has a key for. `lenzon-player play --voice google`
// uses it.
//
// The key is the reason this file is separate. Everything that touches a
// key lives here, so it can be read in one sitting. The rules it keeps:
//
// - The key is read from the environment, or from a .env file. Never from
//   a flag, because flags land in shell history and process lists.
// - From a .env file, only the one variable asked for is read. The rest of
//   the file is never parsed into anything, or put in process.env.
// - The key goes to the service in a header, never in a URL, so it cannot
//   turn up in an error message that quotes the address.
// - The key never reaches the page. The browser gets finished MP3 files
//   from the local server, and nothing else.
//
// MP3s are cached in .lenzon-audio/ beside the script, named by a hash of
// the provider, the voice and the words. A scene re-renders only when one of
// those changes, so an edit costs one scene, not the whole script.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { rename } from 'node:fs/promises';
import path from 'node:path';

/**
 * @typedef {object} Provider
 * @property {string} name what the person types after --voice
 * @property {string[]} envNames where the key may live, in the order tried
 * @property {string} defaultVoice used when the script names no voice for this provider
 * @property {(voiceId: string) => boolean} accepts whether a script's voiceId belongs to this provider
 * @property {(text: string, voice: string, key: string) => Promise<Buffer>} synthesize
 */

/** @type {Record<string, Provider>} */
export const PROVIDERS = {
  google: {
    name: 'google',
    envNames: ['GOOGLE_TTS_API_KEY', 'GOOGLE_API_KEY'],
    // The same voice Lenzon's own pipeline defaults to.
    defaultVoice: 'en-US-Chirp3-HD-Erinome',
    // Google voice names start with a language code, like en-US-Neural2-F.
    accepts: (id) => /^[a-z]{2,3}-[A-Z]{2}-/.test(id),
    async synthesize(text, voice, key) {
      // The language code is the first two parts of the voice name.
      const languageCode = voice.split('-').slice(0, 2).join('-');
      const res = await fetch('https://texttospeech.googleapis.com/v1/text:synthesize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key },
        body: JSON.stringify({
          input: { text },
          voice: { languageCode, name: voice },
          // Rendered at normal speed. The player applies the script's speed
          // at playback, as it does for the pipeline's MP3s.
          audioConfig: { audioEncoding: 'MP3' },
        }),
      });
      if (!res.ok) throw new Error(`Google said ${res.status}: ${await errorText(res)}`);
      const body = /** @type {{ audioContent?: string }} */ (await res.json());
      if (!body.audioContent) throw new Error('Google returned no audio');
      return Buffer.from(body.audioContent, 'base64');
    },
  },
  elevenlabs: {
    name: 'elevenlabs',
    envNames: ['ELEVENLABS_API_KEY'],
    // "Rachel", one of the voices every ElevenLabs account has.
    defaultVoice: '21m00Tcm4TlvDq8ikWAM',
    // ElevenLabs voice ids are 20 letters and digits.
    accepts: (id) => /^[A-Za-z0-9]{20}$/.test(id),
    async synthesize(text, voice, key) {
      const url = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_128`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'xi-api-key': key, Accept: 'audio/mpeg' },
        body: JSON.stringify({ text, model_id: 'eleven_multilingual_v2' }),
      });
      if (!res.ok) throw new Error(`ElevenLabs said ${res.status}: ${await errorText(res)}`);
      return Buffer.from(await res.arrayBuffer());
    },
  },
};

/**
 * The service's own words about a failure, cut short. A bad key or a
 * disabled API is explained in the body, and the person needs to see it.
 *
 * @param {Response} res
 */
async function errorText(res) {
  const text = await res.text().catch(() => '');
  try {
    const body = JSON.parse(text);
    const message = body?.error?.message ?? body?.detail?.message ?? body?.detail;
    if (typeof message === 'string') return message.slice(0, 300);
  } catch {
    // Not JSON. Fall through to the raw text.
  }
  return text.slice(0, 300) || res.statusText;
}

/**
 * Reads one variable from a .env file, without loading the rest.
 * Understands `NAME=value`, `export NAME=value`, and quoted values.
 *
 * @param {string} file
 * @param {string} name
 * @returns {string | undefined}
 */
function readEnvFile(file, name) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!match || match[1] !== name) continue;
    let value = match[2];
    const quoted = /^(['"])(.*?)\1(?:\s+#.*)?$/.exec(value);
    if (quoted) value = quoted[2];
    else value = value.replace(/\s+#.*$/, '');
    return value || undefined;
  }
  return undefined;
}

/**
 * Finds the provider's key. The environment wins. Then a .env file beside
 * the script, then one in the folder the command was run from.
 *
 * Returns where it was found, for the startup message. Never the key.
 *
 * @param {Provider} provider
 * @param {string} scriptDir
 * @returns {{ key: string, from: string } | null}
 */
export function findKey(provider, scriptDir) {
  for (const name of provider.envNames) {
    const value = process.env[name];
    if (value) return { key: value, from: `$${name}` };
  }
  const files = [...new Set([path.join(scriptDir, '.env'), path.resolve('.env')])];
  for (const file of files) {
    if (!existsSync(file)) continue;
    for (const name of provider.envNames) {
      const value = readEnvFile(file, name);
      if (value) return { key: value, from: `${name} in ${path.relative(process.cwd(), file) || file}` };
    }
  }
  return null;
}

/**
 * Picks the voice. A --voice-id flag wins. Then the script's own
 * defaults.voice.voiceId, but only if it looks like this provider's. A
 * script written for the browser says "default", which no service knows.
 *
 * @param {Provider} provider
 * @param {any} script
 * @param {string | undefined} flagVoice
 */
export function pickVoice(provider, script, flagVoice) {
  if (flagVoice) return flagVoice;
  const fromScript = script?.defaults?.voice?.voiceId;
  if (typeof fromScript === 'string' && provider.accepts(fromScript)) return fromScript;
  return provider.defaultVoice;
}

/**
 * Renders and caches narration for one script, and adds the audio to a
 * served copy of it. One per `play` run. The script is read fresh on every
 * page load, so this is asked again each time, and only new words cost.
 */
export class Narrator {
  /**
   * @param {object} opts
   * @param {Provider} opts.provider
   * @param {string} opts.key
   * @param {string | undefined} opts.voiceFlag
   * @param {string} opts.scriptDir
   */
  constructor({ provider, key, voiceFlag, scriptDir }) {
    this.provider = provider;
    this.key = key;
    this.voiceFlag = voiceFlag;
    this.dir = path.join(scriptDir, '.lenzon-audio');
    /** Renders in flight, by file name, so a quick reload does not pay twice. @type {Map<string, Promise<void>>} */
    this.pending = new Map();
    /** How the last narrate() went, so play can stop on a key that renders nothing. */
    this.lastRun = { tried: 0, failed: 0 };
  }

  /**
   * The cache file for one narration. The hash covers everything that
   * changes the sound, and nothing secret.
   *
   * @param {string} text
   * @param {string} voice
   */
  fileFor(text, voice) {
    const hash = createHash('sha256').update(`${this.provider.name}\n${voice}\n${text}`).digest('hex').slice(0, 20);
    return `${this.provider.name}-${hash}.mp3`;
  }

  /**
   * Renders whatever is not cached yet, then returns the script with each
   * scene's narrationAudioUrl and narrationDurationMs filled in. A scene
   * that already names its own audio is left alone. A scene that fails to
   * render is left without audio, and the page falls back for that one.
   *
   * @param {any} script parsed script; not changed
   * @param {(line: string) => void} log
   * @returns {Promise<any>}
   */
  async narrate(script, log) {
    const voice = pickVoice(this.provider, script, this.voiceFlag);
    const scenes = Array.isArray(script?.scenes) ? script.scenes : [];
    /** @typedef {{ scene: any, text: string, file: string }} Job */
    /** @type {(Job | null)[]} */
    const jobs = scenes.map((/** @type {any} */ scene) => {
      if (!scene || typeof scene.narration !== 'string' || !scene.narration.trim() || scene.narrationAudioUrl) return null;
      const text = scene.narration.trim();
      return { scene, text, file: this.fileFor(text, voice) };
    });

    /** @type {Job[]} */
    const missing = /** @type {Job[]} */ (jobs.filter((j) => j !== null && !existsSync(path.join(this.dir, j.file))));
    if (missing.length) {
      this.ensureDir();
      const chars = missing.reduce((n, j) => n + j.text.length, 0);
      log(`Rendering ${missing.length} scene(s) with ${this.provider.name} voice ${voice}, ${chars} characters...`);
    }

    // A few at a time. Enough to be quick, few enough not to trip a
    // service's rate limit on a long script.
    /** @type {Map<string, string>} */
    const failures = new Map();
    const queue = [...missing];
    const worker = async () => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        try {
          await this.render(job.text, voice, job.file);
        } catch (err) {
          failures.set(job.file, /** @type {Error} */ (err).message);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, queue.length) }, worker));

    let failed = 0;
    const out = { ...script, scenes: scenes.map((/** @type {any} */ scene, /** @type {number} */ i) => {
      const job = jobs[i];
      if (!job) return scene;
      const error = failures.get(job.file);
      if (error) {
        failed++;
        log(`scene "${scene.id ?? i + 1}" has no voice: ${error}`);
        return scene;
      }
      const mp3 = readFileSync(path.join(this.dir, job.file));
      let narrationDurationMs;
      try {
        narrationDurationMs = measureMp3DurationMs(mp3);
      } catch {
        // The page measures it when the audio loads. Only the first
        // moment of the scene's timing is a guess without it.
      }
      return { ...scene, narrationAudioUrl: `.lenzon-audio/${job.file}`, narrationDurationMs };
    }) };
    this.lastRun = { tried: missing.length, failed };
    if (missing.length) log(failed ? `Done, with ${failed} scene(s) not rendered.` : 'Done.');
    return out;
  }

  /**
   * Renders one narration to its cache file. Writes to a temporary name
   * first, so a stopped run never leaves half an MP3 that looks cached.
   *
   * @param {string} text
   * @param {string} voice
   * @param {string} file
   */
  render(text, voice, file) {
    let job = this.pending.get(file);
    if (!job) {
      job = (async () => {
        const mp3 = await this.provider.synthesize(text, voice, this.key);
        if (!mp3.length) throw new Error('the service returned an empty file');
        const target = path.join(this.dir, file);
        const temp = `${target}.${process.pid}.part`;
        writeFileSync(temp, mp3);
        await rename(temp, target);
      })().finally(() => this.pending.delete(file));
      this.pending.set(file, job);
    }
    return job;
  }

  /**
   * Makes the cache folder. It carries its own .gitignore, so the MP3s
   * stay out of a commit without anyone editing theirs.
   */
  ensureDir() {
    mkdirSync(this.dir, { recursive: true });
    const ignore = path.join(this.dir, '.gitignore');
    if (!existsSync(ignore)) writeFileSync(ignore, '# Narration rendered by lenzon-player. Safe to delete.\n*\n');
  }
}

// MP3 length, read from the first frame header. A copy of
// apps/server/lib/audio/mp3-duration.ts, because this file runs in plain
// Node and cannot import the server. Both services send constant-bitrate
// MP3, where bytes over bitrate is exact.

/** Layer III bitrates in kbps, by version bits then bitrate bits. 3 is MPEG1. */
const BITRATES = {
  3: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, -1],
  2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, -1],
  0: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, -1],
};

/** @param {Uint8Array} mp3 */
export function measureMp3DurationMs(mp3) {
  let start = 0;
  if (mp3.length >= 10 && mp3[0] === 0x49 && mp3[1] === 0x44 && mp3[2] === 0x33) {
    start = 10 + (((mp3[6] & 0x7f) << 21) | ((mp3[7] & 0x7f) << 14) | ((mp3[8] & 0x7f) << 7) | (mp3[9] & 0x7f));
  }
  const end = Math.min(mp3.length - 4, start + 65536);
  for (let i = start; i < end; i++) {
    if (mp3[i] !== 0xff || (mp3[i + 1] & 0xe0) !== 0xe0) continue;
    const version = (mp3[i + 1] >> 3) & 0x03;
    if (((mp3[i + 1] >> 1) & 0x03) !== 0x01 || version === 0x01) continue;
    const bitrateIdx = (mp3[i + 2] >> 4) & 0x0f;
    if (bitrateIdx === 0 || bitrateIdx === 15 || ((mp3[i + 2] >> 2) & 0x03) === 3) continue;
    const kbps = BITRATES[/** @type {0 | 2 | 3} */ (version)][bitrateIdx];
    return Math.round(((mp3.length - i) * 8) / kbps);
  }
  throw new Error('no MP3 frame found');
}
