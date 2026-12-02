'use client';

import { useEffect, useRef, useState } from 'react';

const maxBytes = 256 * 1024 * 1024;

type Session = {
  recorder: MediaRecorder;
  close: () => void;
};

export function ScreenRecorder({ onImport }: { onImport: (file: File) => Promise<void> }) {
  const [includeMicrophone, setIncludeMicrophone] = useState(false);
  const [status, setStatus] = useState<'idle' | 'requesting' | 'recording' | 'paused' | 'stopping'>('idle');
  const [preview, setPreview] = useState<{ file: File; url: string } | null>(null);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState('');
  const session = useRef<Session | null>(null);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const current = session.current;
      if (current?.recorder.state !== 'inactive') current?.recorder.stop();
      current?.close();
    };
  }, []);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url); }, [preview]);

  async function start() {
    if (!navigator.mediaDevices?.getDisplayMedia || typeof MediaRecorder === 'undefined') {
      setError('Screen recording requires a supported desktop browser and a secure connection.');
      return;
    }
    setError('');
    setStatus('requesting');
    const sources: MediaStream[] = [];
    let audioContext: AudioContext | undefined;
    const close = () => {
      for (const stream of sources) for (const track of stream.getTracks()) track.stop();
      if (audioContext && audioContext.state !== 'closed') void audioContext.close().catch(() => undefined);
    };
    try {
      const display = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
      sources.push(display);
      if (!mounted.current) { close(); return; }
      if (includeMicrophone) {
        sources.push(await navigator.mediaDevices.getUserMedia({ audio: true }));
        if (!mounted.current) { close(); return; }
      }
      const audioInputs = sources.filter((stream) => stream.getAudioTracks().length > 0);
      let audio = audioInputs[0]?.getAudioTracks() ?? [];
      if (audioInputs.length > 1) {
        audioContext = new AudioContext();
        const output = audioContext.createMediaStreamDestination();
        sources.push(output.stream);
        for (const input of audioInputs) {
          audioContext.createMediaStreamSource(input).connect(output);
        }
        await audioContext.resume();
        if (!mounted.current) { close(); return; }
        audio = output.stream.getAudioTracks();
      }
      const mimeType = ['video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'].find((value) => MediaRecorder.isTypeSupported(value));
      if (!mimeType) throw new Error('This browser cannot record an importable MP4 or WebM.');
      const recorder = new MediaRecorder(new MediaStream([...display.getVideoTracks(), ...audio]), {
        mimeType, videoBitsPerSecond: 4_000_000,
      });
      const chunks: Blob[] = [];
      let size = 0;
      let overflow = false;
      let failed = false;
      const stop = () => {
        if (recorder.state === 'inactive') return;
        if (mounted.current) setStatus('stopping');
        recorder.stop();
      };
      recorder.ondataavailable = (event) => {
        if (!event.data.size || failed || overflow) return;
        size += event.data.size;
        if (size > maxBytes) {
          overflow = true;
          stop();
          return;
        }
        chunks.push(event.data);
      };
      recorder.onerror = () => {
        failed = true;
        if (mounted.current) setError('The browser could not finish the recording.');
        stop();
      };
      recorder.onstop = () => {
        close();
        session.current = null;
        if (!mounted.current) return;
        setStatus('idle');
        if (failed) return;
        if (overflow) setError('Recording stopped at the 256 MiB limit. The earlier captured portion is available.');
        if (chunks.length === 0) {
          setError('No recorded video was captured.');
          return;
        }
        const extension = recorder.mimeType.startsWith('video/mp4') ? 'mp4' : 'webm';
        const type = extension === 'mp4' ? 'video/mp4' : 'video/webm';
        const file = new File(chunks, `screen-${new Date().toISOString().replace(/[:.]/g, '-')}`.concat('.' + extension), { type });
        setPreview({ file, url: URL.createObjectURL(file) });
      };
      for (const track of display.getVideoTracks()) track.addEventListener('ended', stop, { once: true });
      recorder.start(1000);
      session.current = { recorder, close };
      setStatus('recording');
    } catch (cause) {
      close();
      if (mounted.current) {
        setStatus('idle');
        setError(cause instanceof Error ? cause.message : 'Screen capture was unavailable.');
      }
    }
  }

  return (
    <details className="space-y-2 rounded-lg border border-[var(--border-subtle)] p-2 text-xs">
      <summary className="cursor-pointer font-semibold">Screen Recording</summary>
      <p className="text-[var(--text-muted)]">Choose a screen, window, or tab in your browser's capture dialog.</p>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={includeMicrophone} disabled={status !== 'idle'}
          onChange={(event) => setIncludeMicrophone(event.target.checked)} />
        Include microphone
      </label>
      <div className="flex flex-wrap gap-2">
        {status === 'idle' && <button type="button" className="underline" disabled={importing} onClick={() => void start()}>Start recording</button>}
        {status === 'requesting' && <span role="status">Waiting for browser permission…</span>}
        {status === 'stopping' && <span role="status">Preparing preview…</span>}
        {(status === 'recording' || status === 'paused') && <>
          <button type="button" className="underline" onClick={() => {
            const recorder = session.current?.recorder;
            if (recorder?.state === 'paused') { recorder.resume(); setStatus('recording'); }
            else if (recorder?.state === 'recording') { recorder.pause(); setStatus('paused'); }
          }}>{status === 'paused' ? 'Resume' : 'Pause'}</button>
          <button type="button" className="underline" onClick={() => {
            const recorder = session.current?.recorder;
            if (recorder && recorder.state !== 'inactive') { setStatus('stopping'); recorder.stop(); }
          }}>Stop</button>
        </>}
      </div>
      {error && <p role="alert">{error}</p>}
      {status === 'idle' && preview && (
        <div className="space-y-1">
          <video src={preview.url} controls playsInline className="w-full rounded" />
          <button type="button" disabled={importing} className="underline" onClick={async () => {
            setImporting(true);
            setError('');
            try {
              await onImport(preview.file);
              setPreview(null);
            } catch (cause) {
              setError(cause instanceof Error ? cause.message : 'Import failed');
            } finally {
              setImporting(false);
            }
          }}>{importing ? 'Importing…' : 'Import into project'}</button>
        </div>
      )}
    </details>
  );
}
