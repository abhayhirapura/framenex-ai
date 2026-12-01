import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  detectMediaCapabilities,
  generateMacOSTTS,
  probeMediaFile,
} from '@framenex/media-engine';

export interface TTSResult {
  filePath: string;
  durationMs: number;
  provider: 'elevenlabs' | 'openai' | 'macos_say' | 'none';
}

export async function synthesizeSpeech(
  text: string,
  outputPath: string,
  language: 'en' | 'hi' | 'hinglish' = 'en'
): Promise<TTSResult> {
  const pref = process.env.AI_TTS_PROVIDER || 'auto';
  await fs.mkdir(path.dirname(outputPath), { recursive: true });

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
        const meta = await probeMediaFile(mp3Path);
        return { filePath: mp3Path, durationMs: meta.durationMs, provider: 'elevenlabs' };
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
        const meta = await probeMediaFile(outputPath);
        return { filePath: outputPath, durationMs: meta.durationMs, provider: 'openai' };
      }
    } catch {
      // fall back
    }
  }

  const caps = await detectMediaCapabilities();
  if ((pref === 'auto' || pref === 'macos_say') && caps.hasMacOSSay) {
    const voice = language === 'hi' ? 'Lekha' : 'Samantha';
    try {
      const res = await generateMacOSTTS(text, outputPath, voice, 175);
      return { filePath: outputPath, durationMs: res.durationMs, provider: 'macos_say' };
    } catch {
      const fallbackRes = await generateMacOSTTS(text, outputPath, 'Samantha', 175);
      return { filePath: outputPath, durationMs: fallbackRes.durationMs, provider: 'macos_say' };
    }
  }

  return { filePath: '', durationMs: 0, provider: 'none' };
}
