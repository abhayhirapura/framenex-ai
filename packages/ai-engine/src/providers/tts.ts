import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  detectMediaCapabilities,
  generateMacOSTTS,
  generateEspeakTTS,
  probeMediaFile,
} from '@framenex/media-engine';

export interface TTSResult {
  filePath: string;
  durationMs: number;
  provider: 'elevenlabs' | 'openai' | 'macos_say' | 'espeak_ng' | 'none';
}

export async function synthesizeSpeech(
  text: string,
  outputPath: string,
  language: 'en' | 'hi' | 'hinglish' = 'en',
  options: { localOnly?: boolean } = {},
): Promise<TTSResult> {
  const configured = process.env.AI_TTS_PROVIDER || 'auto';
  const pref = options.localOnly && !['macos_say', 'espeak_ng'].includes(configured) ? 'local' : configured;
  await fs.mkdir(path.dirname(outputPath), { recursive: true });

  async function verifySpeech(filePath: string, provider: Exclude<TTSResult['provider'], 'none'>): Promise<TTSResult> {
    try {
      const meta = await probeMediaFile(filePath);
      if (meta.hasAudio && meta.durationMs > 0) return { filePath, durationMs: meta.durationMs, provider };
    } catch {
      // An unreadable response is eligible for the configured fallback.
    }
    await fs.rm(filePath, { force: true });
    throw new Error('Speech provider produced no playable audio');
  }

  if ((pref === 'auto' || pref === 'elevenlabs') && process.env.ELEVENLABS_API_KEY && process.env.ELEVENLABS_VOICE_ID) {
    try {
      const res = await fetch(
        `https://api.elevenlabs.io/v1/text-to-speech/${process.env.ELEVENLABS_VOICE_ID}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'xi-api-key': process.env.ELEVENLABS_API_KEY,
          },
          body: JSON.stringify({
            text,
            model_id: 'eleven_multilingual_v2',
          }),
          signal: AbortSignal.timeout(30_000),
        }
      );
      if (res.ok) {
        const mp3Path = outputPath.replace(/\.wav$/i, '.mp3');
        await fs.writeFile(mp3Path, Buffer.from(await res.arrayBuffer()));
        return await verifySpeech(mp3Path, 'elevenlabs');
      }
    } catch {
      // fall back
    }
  }

  if ((pref === 'auto' || pref === 'openai') && process.env.OPENAI_API_KEY) {
    try {
      const res = await fetch('https://api.openai.com/v1/audio/speech', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        },
        body: JSON.stringify({
          model: 'tts-1',
          voice: 'onyx',
          input: text,
          response_format: 'wav',
        }),
        signal: AbortSignal.timeout(30_000),
      });
      if (res.ok) {
        await fs.writeFile(outputPath, Buffer.from(await res.arrayBuffer()));
        return await verifySpeech(outputPath, 'openai');
      }
    } catch {
      // fall back
    }
  }

  const caps = await detectMediaCapabilities();
  if ((['auto', 'local', 'macos_say'].includes(pref)) && caps.hasMacOSSay) {
    const voice = language === 'hi' ? 'Lekha' : 'Samantha';
    try {
      await generateMacOSTTS(text, outputPath, voice, 175);
      return await verifySpeech(outputPath, 'macos_say');
    } catch {
      await fs.rm(outputPath, { force: true });
    }
  }

  if (['auto', 'local', 'espeak_ng'].includes(pref)) {
    try {
      await generateEspeakTTS(text, outputPath, language === 'en' ? 'en' : 'hi');
      return await verifySpeech(outputPath, 'espeak_ng');
    } catch {
      await fs.rm(outputPath, { force: true });
    }
  }

  return { filePath: '', durationMs: 0, provider: 'none' };
}
