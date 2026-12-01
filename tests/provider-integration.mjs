import assert from 'node:assert/strict';
import { planAIEdit, executeValidatedEditPlan, getLLMProviderStatus } from '../packages/ai-engine/dist/index.js';
import { createDefaultTimeline } from '../packages/timeline-engine/dist/index.js';

if (process.env.FRAMENEX_RUN_LIVE_PROVIDER !== '1') {
  console.log('SKIPPED: set FRAMENEX_RUN_LIVE_PROVIDER=1 to submit one synthetic edit request');
} else {
  const { activeProvider } = getLLMProviderStatus();
  assert.notEqual(activeProvider, 'heuristic', 'Configure and explicitly select a real provider');
  const timeline = createDefaultTimeline();
  const result = await planAIEdit({
    instruction: 'Add a title reading FrameNex Test at 2 seconds, lasting 1 second.',
    timeline, transcripts: [], silences: [],
  });
  assert.equal(result.providerUsed, activeProvider, result.fallbackReason);
  const edited = executeValidatedEditPlan({ timeline, plan: result.plan, assetTiming: [] });
  assert.ok(edited.timeline.clips.some((clip) => clip.timelineStartTicks === 60_000 && clip.durationTicks === 30_000 &&
    clip.textOverlay?.text === 'FrameNex Test'));
  console.log(`Live structured title edit passed with ${result.providerUsed}`);
}
