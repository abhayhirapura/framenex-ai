import { AIEditPlan, AIEditPlanSchema, AIToolAction } from '@framenex/shared';

type ProviderName = 'groq' | 'openai' | 'gemini' | 'ollama' | 'local';

export interface LLMProviderStatus {
  activeProvider: ProviderName | 'heuristic';
  configuredProviders: ProviderName[];
  model: string;
}

function localEndpoint(base: string | undefined): string | undefined {
  if (!base) return undefined;
  try {
    const url = new URL(base);
    if (!['http:', 'https:'].includes(url.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
        url.username || url.password || url.search || url.hash) return undefined;
    const prefix = url.href.replace(/\/$/, '');
    return prefix.endsWith('/v1') ? prefix + '/chat/completions' : prefix + '/v1/chat/completions';
  } catch {
    return undefined;
  }
}

function providerConfigs() {
  const ollamaEndpoint = localEndpoint(process.env.OLLAMA_BASE_URL);
  const compatibleEndpoint = localEndpoint(process.env.LOCAL_LLM_BASE_URL);
  const geminiModel = process.env.GEMINI_MODEL;
  return {
    groq: process.env.GROQ_API_KEY && {
      endpoint: 'https://api.groq.com/openai/v1/chat/completions',
      model: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
      key: process.env.GROQ_API_KEY,
    },
    openai: process.env.OPENAI_API_KEY && {
      endpoint: 'https://api.openai.com/v1/chat/completions',
      model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
      key: process.env.OPENAI_API_KEY,
    },
    gemini: process.env.GEMINI_API_KEY && geminiModel && /^[a-zA-Z0-9._-]+$/.test(geminiModel) && {
      endpoint: `https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}:generateContent`,
      model: geminiModel,
      key: process.env.GEMINI_API_KEY,
    },
    ollama: ollamaEndpoint && {
      endpoint: ollamaEndpoint,
      model: process.env.OLLAMA_MODEL || 'llama3.2',
      key: undefined,
    },
    local: compatibleEndpoint && process.env.LOCAL_LLM_MODEL && {
      endpoint: compatibleEndpoint,
      model: process.env.LOCAL_LLM_MODEL,
      key: process.env.LOCAL_LLM_API_KEY,
    },
  };
}

export function getLLMProviderStatus(): LLMProviderStatus {
  const configs = providerConfigs();
  const configuredProviders = (Object.keys(configs) as ProviderName[]).filter((provider) => Boolean(configs[provider]));
  const preference = process.env.AI_LLM_PROVIDER || 'auto';
  const provider = preference === 'auto'
    ? configuredProviders.find((name) => name === 'groq' || name === 'openai')
    : configuredProviders.find((name) => name === preference);
  const config = provider && configs[provider];
  return provider && config
    ? { activeProvider: provider, configuredProviders, model: config.model }
    : { activeProvider: 'heuristic', configuredProviders, model: 'framenex-deterministic-planner-v1' };
}

export async function callStructuredLLM<T>(
  systemPrompt: string,
  userPrompt: string,
  schema: { parse: (val: unknown) => T },
  options: { signal?: AbortSignal; repairInvalidOutput?: boolean; jsonSchema?: Record<string, unknown> } = {},
): Promise<{ data: T; providerUsed: ProviderName } | null> {
  const { activeProvider } = getLLMProviderStatus();
  if (activeProvider === 'heuristic') return null;
  const config = providerConfigs()[activeProvider];
  if (!config) return null;

  const gemini = activeProvider === 'gemini';
  const responseFormat = activeProvider === 'local' && process.env.LOCAL_LLM_JSON_SCHEMA === 'true' && options.jsonSchema
    ? { type: 'json_schema', json_schema: { name: 'framenex_result', strict: true, schema: options.jsonSchema } }
    : { type: 'json_object' };
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (config.key) {
    if (gemini) headers['x-goog-api-key'] = config.key;
    else headers.Authorization = `Bearer ${config.key}`;
  }
  const timeout = AbortSignal.timeout(25_000);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;

  for (let attempt = 0; attempt < (options.repairInvalidOutput ? 2 : 1); attempt++) {
    options.signal?.throwIfAborted();
    const system = attempt === 0 ? systemPrompt :
      systemPrompt + '\nThe previous output failed validation. Return only a JSON object using the exact declared action shapes and known IDs.';
    let raw: string | undefined;
    try {
      const response = await fetch(config.endpoint, {
        method: 'POST', headers, signal, redirect: 'error',
        body: JSON.stringify(gemini ? {
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 4096 },
        } : {
          model: config.model,
          temperature: 0.2,
          max_tokens: 4096,
          response_format: responseFormat,
          messages: [{ role: 'system', content: system }, { role: 'user', content: userPrompt }],
        }),
      });
      if (!response.ok) return null;
      const payload = await response.json() as {
        choices?: { message?: { content?: string } }[];
        candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[];
      };
      raw = gemini
        ? payload.candidates?.[0]?.content?.parts?.filter((part) => !part.thought).map((part) => part.text ?? '').join('')
        : payload.choices?.[0]?.message?.content;
    } catch {
      options.signal?.throwIfAborted();
      return null;
    }

    try {
      if (raw && raw.length <= 65536) return { data: schema.parse(JSON.parse(raw)), providerUsed: activeProvider };
    } catch {
      // A single correction is permitted for schema or semantic validation failures.
    }
  }
  return null;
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
