import { AIEditPlan, AIEditPlanSchema, AIToolAction } from '@framenex/shared';

export interface LLMProviderStatus {
  activeProvider: 'groq' | 'openai' | 'ollama' | 'heuristic';
  configuredProviders: string[];
  model: string;
}

export function getLLMProviderStatus(): LLMProviderStatus {
  const configured: string[] = [];
  if (process.env.GROQ_API_KEY) configured.push('groq');
  if (process.env.OPENAI_API_KEY) configured.push('openai');
  if (process.env.OLLAMA_BASE_URL) configured.push('ollama');

  const pref = process.env.AI_LLM_PROVIDER || 'auto';
  if (pref === 'groq' && process.env.GROQ_API_KEY) {
    return { activeProvider: 'groq', configuredProviders: configured, model: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile' };
  }
  if (pref === 'openai' && process.env.OPENAI_API_KEY) {
    return { activeProvider: 'openai', configuredProviders: configured, model: process.env.OPENAI_MODEL || 'gpt-4o-mini' };
  }
  if (pref === 'auto') {
    if (process.env.GROQ_API_KEY) {
      return { activeProvider: 'groq', configuredProviders: configured, model: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile' };
    }
    if (process.env.OPENAI_API_KEY) {
      return { activeProvider: 'openai', configuredProviders: configured, model: process.env.OPENAI_MODEL || 'gpt-4o-mini' };
    }
  }
  return { activeProvider: 'heuristic', configuredProviders: configured, model: 'framenex-deterministic-planner-v1' };
}

export async function callStructuredLLM<T>(
  systemPrompt: string,
  userPrompt: string,
  schema: { parse: (val: unknown) => T }
): Promise<{ data: T; providerUsed: string } | null> {
  const status = getLLMProviderStatus();
  if (status.activeProvider === 'heuristic') return null;

  const isGroq = status.activeProvider === 'groq';
  const endpoint = isGroq
    ? 'https://api.groq.com/openai/v1/chat/completions'
    : 'https://api.openai.com/v1/chat/completions';
  const apiKey = isGroq ? process.env.GROQ_API_KEY : process.env.OPENAI_API_KEY;

  if (!apiKey) return null;

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: status.model,
        temperature: 0.2,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
      signal: AbortSignal.timeout(25_000),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const raw = json.choices?.[0]?.message?.content;
    if (!raw) return null;
    const parsed = schema.parse(JSON.parse(raw));
    return { data: parsed, providerUsed: status.activeProvider };
  } catch {
    return null;
  }
}

const COLOR_NAME_MAP: Record<string, string> = {
  yellow: '#FACC15',
  peela: '#FACC15',
  pila: '#FACC15',
  white: '#FFFFFF',
  safed: '#FFFFFF',
  blue: '#38BDF8',
  neela: '#38BDF8',
  green: '#4ADE80',
  hara: '#4ADE80',
  red: '#F87171',
  laal: '#F87171',
  violet: '#A78BFA',
  purple: '#A78BFA',
  cyan: '#22D3EE',
  gold: '#F59E0B',
};

/**
 * Deterministic multilingual (English / Hindi / Hinglish) rule planner that converts
 * real editing instructions into validated AIToolActions without fake responses.
 */
export function runHeuristicEditPlanner(
  instruction: string,
  context: {
    hasCaptions: boolean;
    hasMusic: boolean;
    clipIds: string[];
    previousVersionNumber?: number;
  }
): AIEditPlan {
  const text = instruction.toLowerCase();
  const actions: AIToolAction[] = [];
  const reasons: string[] = [];

  // Language detection (English / Hinglish / Hindi)
  const isHindiScript = /[\u0900-\u097F]/.test(instruction);
  const isHinglish = /\b(karo|kardo|kar do|banao|hatao|hatado|awaaz|awaz|peela|safed|beech|pahele|pehle|kam|zyada)\b/.test(text);
  const language: 'en' | 'hi' | 'hinglish' = isHindiScript ? 'hi' : isHinglish ? 'hinglish' : 'en';

  // 1. Silence / pause removal
  if (/\b(pause|pauses|silence|silent|boring|dead air|filler|hatao|hatado|cut gaps|trim gaps)\b/.test(text)) {
    actions.push({ tool: 'remove_silence', minSilenceMs: 550, paddingMs: 120 });
    reasons.push('Detected pause/silence removal request -> scheduled silence detection & ripple cut.');
  }

  // 2. Voice / Audio enhancement
  if (/\b(audio|voice|sound|noise|clean|clear|mic|awaaz|awaz|improve|enhance|loudness|normalize)\b/.test(text) && !/\b(music|bgm|background music)\b/.test(text)) {
    actions.push({ tool: 'enhance_audio', normalizeLoudness: true, denoise: true });
    reasons.push('Scheduled FFmpeg noise reduction (afftdn) and broadcast loudness normalization (-16 LUFS).');
  } else if (/\b(improve my voice|remove background noise|clean audio)\b/.test(text)) {
    actions.push({ tool: 'enhance_audio', normalizeLoudness: true, denoise: true });
    reasons.push('Scheduled voice cleanup and loudness normalization.');
  }

  // 3. Music & music volume
  const pctMatch = text.match(/(\d{1,3})\s*(%|percent|pratishat)/);
  if (/\b(music|bgm|background music|song|track)\b/.test(text)) {
    const requestedPct = pctMatch ? Math.min(100, Math.max(0, Number(pctMatch[1]))) : null;
    if (requestedPct !== null && context.hasMusic) {
      actions.push({ tool: 'adjust_volume', target: 'music', volume: requestedPct / 100 });
      reasons.push(`Adjusted background music track volume to ${requestedPct}%.`);
    } else {
      const mood = /\b(motivational|inspire)\b/.test(text)
        ? 'motivational'
        : /\b(upbeat|energetic|fast)\b/.test(text)
          ? 'upbeat'
          : /\b(corporate|business)\b/.test(text)
            ? 'corporate'
            : 'cinematic';
      actions.push({
        tool: 'add_music',
        mood,
        volume: requestedPct !== null ? requestedPct / 100 : 0.2,
      });
      reasons.push(`Added ${mood} background music bed at ${requestedPct ?? 20}% volume.`);
    }
  } else if (pctMatch && context.hasMusic) {
    const pct = Math.min(100, Math.max(0, Number(pctMatch[1])));
    actions.push({ tool: 'adjust_volume', target: 'music', volume: pct / 100 });
    reasons.push(`Adjusted music volume to ${pct}%.`);
  }

  // 4. Captions / Subtitles
  let captionColor: string | undefined;
  for (const [name, hex] of Object.entries(COLOR_NAME_MAP)) {
    if (new RegExp(`\\b${name}\\b`).test(text)) {
      captionColor = hex;
      break;
    }
  }

  if (/\b(subtitle|subtitles|caption|captions|text|karaoke|animated subtitles)\b/.test(text)) {
    if (!context.hasCaptions || /\b(add|generate|create|banao|lagao)\b/.test(text)) {
      actions.push({
        tool: 'generate_captions',
        language: language === 'hi' ? 'hi' : language === 'hinglish' ? 'hinglish' : 'auto',
        style: captionColor ? { color: captionColor, highlightColor: captionColor } : undefined,
      });
      reasons.push(
        `Generated synchronized captions${captionColor ? ` in ${captionColor}` : ''}.`
      );
    } else if (captionColor) {
      actions.push({
        tool: 'style_captions',
        style: { color: captionColor, highlightColor: captionColor },
      });
      reasons.push(`Updated existing caption styling to ${captionColor}.`);
    }
  } else if (captionColor && context.hasCaptions) {
    actions.push({
      tool: 'style_captions',
      style: { color: captionColor, highlightColor: captionColor },
    });
    reasons.push(`Updated existing caption color to ${captionColor}.`);
  }

  // 5. Color grade / visual style
  if (/\b(cinematic|film|movie|teal)\b/.test(text)) {
    actions.push({ tool: 'apply_color_grade', preset: 'cinematic' });
    actions.push({ tool: 'add_transition', transitionType: 'fade_black', durationMs: 400 });
    reasons.push('Applied Cinematic Teal & Amber color grade and smooth fade transitions.');
  } else if (/\b(motivational|energetic|punchy)\b/.test(text)) {
    actions.push({ tool: 'apply_color_grade', preset: 'vibrant' });
    reasons.push('Applied Creator Vibrant color grade for motivational contrast.');
  } else if (/\b(moody|dark|noir)\b/.test(text)) {
    actions.push({ tool: 'apply_color_grade', preset: 'moody' });
    reasons.push('Applied Moody Noir color grade.');
  } else if (/\b(documentary|clean|youtube|professional)\b/.test(text)) {
    actions.push({ tool: 'apply_color_grade', preset: 'documentary' });
    if (!actions.some((a) => a.tool === 'enhance_audio')) {
      actions.push({ tool: 'enhance_audio', normalizeLoudness: true, denoise: true });
    }
    reasons.push('Applied Clean Documentary grade and broadcast voice normalization.');
  }

  // 6. Aspect ratio / Shorts / Reels
  if (/\b(vertical|9:16|reel|reels|short|shorts|tiktok)\b/.test(text)) {
    actions.push({ tool: 'resize_video', aspectRatio: '9:16' });
    reasons.push('Reframed sequence aspect ratio to 9:16 vertical (1080x1920).');
  } else if (/\b(square|1:1)\b/.test(text)) {
    actions.push({ tool: 'resize_video', aspectRatio: '1:1' });
    reasons.push('Reframed sequence aspect ratio to 1:1 square.');
  }

  // 7. Restore version
  const versionMatch = text.match(/\bversion\s*(\d+)\b/);
  if (/\b(restore|undo|revert|previous)\b/.test(text) && (versionMatch || context.previousVersionNumber)) {
    const vNum = versionMatch ? Number(versionMatch[1]) : context.previousVersionNumber!;
    actions.push({ tool: 'restore_version', versionNumber: vNum });
    reasons.push(`Restoring timeline state to version #${vNum}.`);
  }

  // Fallback if instruction was general ("edit this", "make it better")
  if (actions.length === 0) {
    actions.push({ tool: 'remove_silence', minSilenceMs: 650, paddingMs: 120 });
    actions.push({ tool: 'enhance_audio', normalizeLoudness: true, denoise: true });
    actions.push({ tool: 'apply_color_grade', preset: 'cinematic' });
    if (!context.hasCaptions) {
      actions.push({ tool: 'generate_captions', language: 'auto' });
    }
    reasons.push('Applied balanced Autopilot polish: silence removal, voice cleanup, cinematic grade, and captions.');
  }

  return AIEditPlanSchema.parse({
    summary: reasons.join(' '),
    reasoning: `AI Director analyzed "${instruction.slice(0, 120)}" across ${context.clipIds.length} active clip(s) and built a non-destructive edit plan of ${actions.length} validated tool operation(s).`,
    language,
    actions,
    operations: [],
  });
}
