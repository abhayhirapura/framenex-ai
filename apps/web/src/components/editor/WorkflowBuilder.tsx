'use client';

import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';
import { compileEditWorkflow, EditWorkflowSchema, parseWorkflowPlugin, type AIEditPlan, type EditWorkflow } from '@framenex/shared';

const labels = {
  input: 'Current timeline',
  remove_silence: 'Remove silence',
  generate_captions: 'Create captions',
  enhance_audio: 'Enhance audio',
  resize_vertical: 'Resize to vertical',
} as const;
type Kind = keyof typeof labels;
const kinds = Object.keys(labels).filter((value): value is Exclude<Kind, 'input'> => value !== 'input');
const seed: EditWorkflow = { nodes: [{ id: 'input', kind: 'input', after: [] }] };
const podcastStarter: EditWorkflow = { nodes: [
  ...seed.nodes,
  { id: 'trim', kind: 'remove_silence', after: ['input'] },
  { id: 'mix', kind: 'enhance_audio', after: ['trim'] },
  { id: 'captions', kind: 'generate_captions', after: ['trim', 'mix'] },
] };

export function WorkflowBuilder({ projectId, busy, onPreview, onApply }: {
  projectId: string; busy: boolean; onPreview: (plan: AIEditPlan) => void; onApply: (plan: AIEditPlan) => void;
}) {
  const [workflow, setWorkflow] = useState<EditWorkflow>(seed);
  const [kind, setKind] = useState<Exclude<Kind, 'input'>>('remove_silence');
  const [message, setMessage] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [pluginName, setPluginName] = useState('');
  const key = `framenex:workflow-draft:${projectId}`;

  useEffect(() => {
    setWorkflow(seed);
    try {
      const saved = localStorage.getItem(key);
      if (saved) setWorkflow(EditWorkflowSchema.parse(JSON.parse(saved)));
    } catch {
      setMessage('Saved workflow could not be loaded.');
    }
  }, [key]);

  async function sync(action: 'load' | 'store') {
    setSyncing(true);
    setMessage('');
    try {
      const response = await apiFetch<{ workflow: EditWorkflow | null }>(`/api/projects/${projectId}/workflow`,
        action === 'store' ? { method: 'PUT', body: JSON.stringify(workflow) } : undefined);
      if (action === 'load' && response.workflow) setWorkflow(EditWorkflowSchema.parse(response.workflow));
      setMessage(action === 'store' ? 'Workflow saved to this project.' :
        response.workflow ? 'Project workflow loaded.' : 'This project has no saved workflow.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Project workflow unavailable.');
    } finally {
      setSyncing(false);
    }
  }

  function exportPlugin() {
    try {
      const manifest = parseWorkflowPlugin(JSON.stringify({ schemaVersion: 1, name: pluginName, workflow }));
      const url = URL.createObjectURL(new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' }));
      const download = document.createElement('a');
      download.href = url;
      download.download = 'framenex-workflow.json';
      download.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not export workflow plugin.');
    }
  }

  function handle(action: 'preview' | 'apply' | 'save') {
    setMessage('');
    try {
      const plan = compileEditWorkflow(workflow);
      if (!plan.actions.length) throw new Error('Add at least one action.');
      if (action === 'save') {
        localStorage.setItem(key, JSON.stringify(workflow));
        setMessage('Draft saved on this device.');
      } else if (action === 'preview') onPreview(plan);
      else onApply(plan);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Workflow is invalid.');
    }
  }

  return <details className="space-y-2 rounded-lg border border-[var(--border-subtle)] p-2 text-xs">
    <summary className="cursor-pointer font-semibold">Editing workflow</summary>
    <button type="button" className="underline" disabled={workflow.nodes.length > 1} onClick={() => setWorkflow(podcastStarter)}>Use podcast cleanup template</button>
    <ol className="space-y-2">
      {workflow.nodes.map((node, index) => <li key={node.id} className="rounded border border-[var(--border-subtle)] p-2">
        <p className="font-medium">{labels[node.kind]}</p>
        {node.kind !== 'input' && <>
          <fieldset className="my-1 max-h-28 overflow-auto">
            <legend>Upstream steps</legend>
            {workflow.nodes.filter((other) => other.id !== node.id).map((other) =>
              <label key={other.id} className="flex items-center gap-2 py-0.5">
                <input type="checkbox" checked={node.after.includes(other.id)}
                  disabled={node.after.length >= 8 && !node.after.includes(other.id)}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    setWorkflow(({ nodes }) => ({ nodes: nodes.map((item) => item.id === node.id
                      ? { ...item, after: checked ? [...item.after, other.id] : item.after.filter((id) => id !== other.id) }
                      : item) }));
                  }} />
                {labels[other.kind]} · {workflow.nodes.indexOf(other) + 1}
              </label>)}
          </fieldset>
          <button type="button" className="underline" onClick={() => setWorkflow(({ nodes }) => ({
            nodes: nodes.filter((_, position) => position !== index).map((item) => ({
              ...item, after: [...new Set(item.after.flatMap((parent) => parent === node.id ? node.after : [parent]))].slice(0, 8),
            })),
          }))}>Remove node</button>
        </>}
      </li>)}
    </ol>
    <div className="flex flex-wrap gap-2">
      <select aria-label="Action to add" className="rounded bg-[var(--bg-canvas)] p-1"
        value={kind} onChange={(event) => setKind(event.target.value as typeof kind)}>
        {kinds.map((value) => <option key={value} value={value}>{labels[value]}</option>)}
      </select>
      <button type="button" className="underline" disabled={workflow.nodes.length >= 25} onClick={() =>
        setWorkflow(({ nodes }) => ({ nodes: [...nodes, { id: crypto.randomUUID(), kind, after: [nodes.at(-1)!.id] }] }))
      }>Add node</button>
    </div>
    <div className="flex flex-wrap gap-2">
      <button type="button" className="underline" onClick={() => handle('save')}>Save local draft</button>
      <button type="button" className="underline" disabled={syncing} onClick={() => void sync('store')}>Save to project</button>
      <button type="button" className="underline" disabled={syncing} onClick={() => void sync('load')}>Load project workflow</button>
      <button type="button" className="underline" disabled={busy} onClick={() => handle('preview')}>Preview workflow</button>
      <button type="button" className="underline" disabled={busy} onClick={() => handle('apply')}>Apply workflow</button>
    </div>
    <details className="space-y-2">
      <summary>Workflow plugins</summary>
      <label className="block">Plugin name
        <input type="text" value={pluginName} maxLength={100} onChange={(event) => setPluginName(event.target.value)}
          className="block w-full rounded bg-[var(--bg-canvas)] p-1" />
      </label>
      <button type="button" className="underline" disabled={!pluginName.trim()} onClick={exportPlugin}>Export plugin</button>
      <label className="block">Load plugin as draft
        <input type="file" accept=".json" className="block w-full" onChange={async (event) => {
          const input = event.currentTarget;
          const file = input.files?.[0];
          input.value = '';
          if (!file) return;
          try {
            if (file.size > 64_000) throw new Error('Workflow plugin exceeds the size limit');
            const plugin = parseWorkflowPlugin(await file.text());
            setWorkflow(plugin.workflow);
            setPluginName(plugin.name);
            setMessage('Plugin loaded as a draft. Review the steps before applying.');
          } catch (error) {
            setMessage(error instanceof Error ? error.message : 'Invalid workflow plugin.');
          }
        }} />
      </label>
    </details>
    {message && <p role="status">{message}</p>}
  </details>;
}
