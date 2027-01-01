import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Image as ImageIcon,
  Link2,
  Loader2,
  Music2,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { INITIAL_CATALOG } from '../data/catalog';
import { resolveTrackUrlApi } from '../services/api';
import { saveLinkCustomTrack, saveLocalCustomTrack } from '../services/customTracksDb';
import type { Track } from '../types/music';
import { extractAudioFileMetadata } from '../utils/audioMetadata';

interface AddSongModalProps {
  open: boolean;
  onClose: () => void;
  onTracksAdded: (tracks: Track[], playFirst: boolean) => void;
}

interface PendingFileItem {
  key: string;
  file: File;
  title: string;
  artist: string;
  duration: number;
  coverFile: File | null;
  coverPreview: string | null;
}

const DIRECT_AUDIO_RE = /\.(?:mp3|m4a|wav|ogg|flac|aac|opus|mp4|webm)(?:[?#].*)?$/i;

export const AddSongModal: React.FC<AddSongModalProps> = ({ open, onClose, onTracksAdded }) => {
  const [tab, setTab] = useState<'file' | 'link'>('file');
  const [pendingFiles, setPendingFiles] = useState<PendingFileItem[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [playImmediately, setPlayImmediately] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Link tab state
  const [linkUrl, setLinkUrl] = useState('');
  const [linkTitle, setLinkTitle] = useState('');
  const [linkArtist, setLinkArtist] = useState('');

  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const coverInputRef = useRef<HTMLInputElement | null>(null);
  const coverTargetKeyRef = useRef<string | null>(null);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSaving) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, isSaving, onClose]);

  // Clean up temporary cover preview URLs when closing
  useEffect(() => {
    if (!open) {
      pendingFiles.forEach((f) => {
        if (f.coverPreview) URL.revokeObjectURL(f.coverPreview);
      });
      setPendingFiles([]);
      setLinkUrl('');
      setLinkTitle('');
      setLinkArtist('');
      setErrorMsg(null);
      setIsDragging(false);
    }
  }, [open]);

  if (!open) return null;

  const ingestFiles = async (fileList: FileList | File[]) => {
    setErrorMsg(null);
    const files = Array.from(fileList).filter(
      (f) => f.type.startsWith('audio/') || DIRECT_AUDIO_RE.test(f.name)
    );
    if (files.length === 0) {
      setErrorMsg('Please choose audio files (.mp3, .m4a, .wav, .ogg, .flac, .aac).');
      return;
    }

    const parsed = await Promise.all(
      files.map(async (file, idx) => {
        const meta = await extractAudioFileMetadata(file);
        return {
          key: `${Date.now()}-${idx}-${file.name}`,
          file,
          title: meta.title,
          artist: meta.artist,
          duration: meta.duration,
          coverFile: null,
          coverPreview: null,
        } as PendingFileItem;
      })
    );

    setPendingFiles((prev) => [...prev, ...parsed]);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files?.length) {
      void ingestFiles(e.dataTransfer.files);
    }
  };

  const updatePendingItem = (key: string, patch: Partial<PendingFileItem>) => {
    setPendingFiles((prev) => prev.map((item) => (item.key === key ? { ...item, ...patch } : item)));
  };

  const removePendingItem = (key: string) => {
    setPendingFiles((prev) => {
      const target = prev.find((i) => i.key === key);
      if (target?.coverPreview) URL.revokeObjectURL(target.coverPreview);
      return prev.filter((i) => i.key !== key);
    });
  };

  const handleCoverPicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const targetKey = coverTargetKeyRef.current;
    e.target.value = '';
    if (!file || !targetKey) return;
    const preview = URL.createObjectURL(file);
    setPendingFiles((prev) =>
      prev.map((item) => {
        if (item.key !== targetKey) return item;
        if (item.coverPreview) URL.revokeObjectURL(item.coverPreview);
        return { ...item, coverFile: file, coverPreview: preview };
      })
    );
  };

  const handleSaveFiles = async () => {
    if (pendingFiles.length === 0 || isSaving) return;
    setIsSaving(true);
    setErrorMsg(null);
    try {
      const saved: Track[] = [];
      for (const item of pendingFiles) {
        const track = await saveLocalCustomTrack({
          file: item.file,
          title: item.title,
          artist: item.artist,
          coverFile: item.coverFile,
          duration: item.duration,
        });
        saved.push(track);
      }
      onTracksAdded(saved, playImmediately);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save audio files offline.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleAddByLink = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = linkUrl.trim();
    if (!trimmed || isSaving) return;
    if (!/^https?:\/\//i.test(trimmed)) {
      setErrorMsg('Please paste a full https:// YouTube, SoundCloud, or direct audio URL.');
      return;
    }

    setIsSaving(true);
    setErrorMsg(null);

    try {
      // Direct .mp3/.m4a/.wav/.ogg/.flac links save & play immediately without backend round-trip
      const isDirectAudio =
        DIRECT_AUDIO_RE.test(trimmed) &&
        !/youtube\.com|youtu\.be|soundcloud\.com/i.test(trimmed);

      let track: Track;
      if (isDirectAudio) {
        let fallbackName = 'Direct Audio';
        try {
          const u = new URL(trimmed);
          const stem = u.pathname.split('/').pop()?.replace(/\.[^/.]+$/, '') || 'Direct Audio';
          fallbackName = decodeURIComponent(stem).replace(/[_+]+/g, ' ').trim() || 'Direct Audio';
        } catch {
          // Ignore URL parse issues
        }
        track = await saveLinkCustomTrack({
          id: `url-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          title: linkTitle.trim() || fallbackName,
          artist: linkArtist.trim() || 'Direct Audio',
          duration: 0,
          coverUrl: INITIAL_CATALOG[0].coverUrl,
          streamUrl: trimmed,
          sourceUrl: trimmed,
          bitrate: 'DIRECT',
        });
      } else {
        const resolved = await resolveTrackUrlApi(trimmed, linkTitle, linkArtist);
        track = await saveLinkCustomTrack({
          id: resolved.id,
          title: linkTitle.trim() || resolved.title,
          artist: linkArtist.trim() || resolved.artist,
          duration: resolved.duration,
          coverUrl: resolved.thumbnail || INITIAL_CATALOG[0].coverUrl,
          streamUrl: resolved.stream_url,
          sourceUrl: resolved.source_url,
          bitrate: resolved.kind.toUpperCase(),
        });
      }

      onTracksAdded([track], playImmediately);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not resolve that link.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Add Song to Sonix"
      onClick={() => !isSaving && onClose()}
      className="fixed inset-0 z-[80] bg-black/75 backdrop-blur-md flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg max-h-[88dvh] flex flex-col rounded-3xl bg-[#0B0D18]/92 backdrop-blur-2xl border border-cyan-300/20 shadow-[0_28px_90px_rgba(0,0,0,0.85),0_0_40px_-14px_rgba(34,211,238,0.28),0_0_40px_-16px_rgba(168,85,247,0.28)] overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 pt-5 pb-4 border-b border-white/[0.08] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-2xl bg-gradient-to-br from-cyan-400/25 via-purple-500/25 to-rose-500/25 border border-white/15 flex items-center justify-center">
              <Plus className="w-4 h-4 text-cyan-200" />
            </span>
            <div>
              <h2 className="text-base font-bold text-white tracking-tight">Add Song</h2>
              <p className="text-xs text-zinc-400">
                Save local audio offline or paste a YouTube / SoundCloud / audio link
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            className="min-w-[40px] min-h-[40px] rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-zinc-300 hover:text-white flex items-center justify-center cursor-pointer"
            aria-label="Close Add Song modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tab Switcher */}
        <div className="px-5 pt-4">
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-white/[0.04] border border-white/[0.08]">
            <button
              type="button"
              onClick={() => {
                setTab('file');
                setErrorMsg(null);
              }}
              className={`min-h-[40px] rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-2 transition-all cursor-pointer ${
                tab === 'file'
                  ? 'bg-gradient-to-r from-cyan-400/25 to-purple-500/30 border border-cyan-300/35 text-white shadow-[0_0_20px_-8px_rgba(34,211,238,0.6)]'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Import Audio File</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('link');
                setErrorMsg(null);
              }}
              className={`min-h-[40px] rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-2 transition-all cursor-pointer ${
                tab === 'link'
                  ? 'bg-gradient-to-r from-cyan-400/25 to-purple-500/30 border border-purple-300/35 text-white shadow-[0_0_20px_-8px_rgba(168,85,247,0.6)]'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Link2 className="w-3.5 h-3.5" />
              <span>Add by Link</span>
            </button>
          </div>
        </div>

        {/* Hidden Inputs */}
        <input
          ref={audioInputRef}
          type="file"
          accept="audio/*,.mp3,.m4a,.wav,.ogg,.flac,.aac"
          multiple
          onChange={(e) => {
            if (e.target.files?.length) void ingestFiles(e.target.files);
            e.target.value = '';
          }}
          className="hidden"
        />
        <input
          ref={coverInputRef}
          type="file"
          accept="image/*"
          onChange={handleCoverPicked}
          className="hidden"
        />

        {/* Body */}
        <div className="p-5 overflow-y-auto pulse-scroll space-y-4">
          {errorMsg && (
            <div className="rounded-xl bg-rose-500/15 border border-rose-400/30 px-3.5 py-2.5 text-xs text-rose-200">
              {errorMsg}
            </div>
          )}

          {tab === 'file' ? (
            <>
              {/* Dropzone / Picker */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                onClick={() => audioInputRef.current?.click()}
                className={`rounded-2xl border-2 border-dashed p-6 text-center transition-colors cursor-pointer ${
                  isDragging
                    ? 'border-cyan-400 bg-cyan-400/10'
                    : 'border-white/[0.14] bg-white/[0.025] hover:border-cyan-300/40 hover:bg-white/[0.04]'
                }`}
              >
                <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-cyan-400/20 to-purple-500/25 border border-white/15 mx-auto flex items-center justify-center mb-2.5">
                  <Music2 className="w-5 h-5 text-cyan-200" />
                </div>
                <p className="text-sm font-semibold text-white">
                  Drop audio files here or tap to browse
                </p>
                <p className="mt-1 text-xs text-zinc-400">
                  MP3, M4A, WAV, OGG, FLAC, AAC · Saved locally in IndexedDB (100% offline)
                </p>
              </div>

              {/* Editable Queue of Selected Files */}
              {pendingFiles.length > 0 && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs text-zinc-400">
                    <span className="font-semibold text-zinc-200">
                      Ready to save ({pendingFiles.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => audioInputRef.current?.click()}
                      className="text-cyan-300 hover:text-cyan-200 font-medium cursor-pointer"
                    >
                      + Add more files
                    </button>
                  </div>

                  {pendingFiles.map((item) => (
                    <div
                      key={item.key}
                      className="rounded-2xl bg-white/[0.04] border border-white/[0.09] p-3 space-y-2.5"
                    >
                      <div className="flex items-start gap-3">
                        <button
                          type="button"
                          onClick={() => {
                            coverTargetKeyRef.current = item.key;
                            coverInputRef.current?.click();
                          }}
                          className="relative w-14 h-14 rounded-xl bg-white/[0.06] border border-white/[0.12] overflow-hidden shrink-0 flex flex-col items-center justify-center text-zinc-400 hover:text-cyan-200 hover:border-cyan-300/40 transition-colors cursor-pointer"
                          title="Choose optional cover image"
                        >
                          {item.coverPreview ? (
                            <img
                              src={item.coverPreview}
                              alt="Cover preview"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <>
                              <ImageIcon className="w-4 h-4" />
                              <span className="text-[9px] mt-0.5">Cover</span>
                            </>
                          )}
                        </button>

                        <div className="flex-1 min-w-0 space-y-1.5">
                          <input
                            type="text"
                            value={item.title}
                            onChange={(e) => updatePendingItem(item.key, { title: e.target.value })}
                            placeholder="Track title"
                            className="w-full px-3 py-1.5 rounded-lg bg-black/40 border border-white/[0.12] text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-cyan-400/60"
                          />
                          <input
                            type="text"
                            value={item.artist}
                            onChange={(e) => updatePendingItem(item.key, { artist: e.target.value })}
                            placeholder="Artist name"
                            className="w-full px-3 py-1.5 rounded-lg bg-black/40 border border-white/[0.12] text-xs text-zinc-200 placeholder:text-zinc-500 focus:outline-none focus:border-purple-400/60"
                          />
                        </div>

                        <button
                          type="button"
                          onClick={() => removePendingItem(item.key)}
                          className="min-w-[36px] min-h-[36px] rounded-lg text-zinc-500 hover:text-rose-400 flex items-center justify-center cursor-pointer"
                          aria-label="Remove file"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={playImmediately}
                  onChange={(e) => setPlayImmediately(e.target.checked)}
                  className="accent-cyan-400 rounded"
                />
                <span>Start playing right after saving</span>
              </label>

              <button
                type="button"
                disabled={pendingFiles.length === 0 || isSaving}
                onClick={handleSaveFiles}
                className="w-full min-h-[46px] rounded-2xl bg-gradient-to-r from-cyan-500/80 via-blue-500/80 to-purple-600/85 hover:from-cyan-400 hover:to-purple-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-all cursor-pointer shadow-[0_8px_28px_-8px_rgba(34,211,238,0.55)]"
              >
                {isSaving ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Saving to device...</span>
                  </>
                ) : (
                  <>
                    <Check className="w-4 h-4" />
                    <span>
                      Save {pendingFiles.length || ''}{' '}
                      {pendingFiles.length === 1 ? 'Song' : 'Songs'} Offline
                    </span>
                  </>
                )}
              </button>
            </>
          ) : (
            <form onSubmit={handleAddByLink} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  YouTube, SoundCloud, or Direct Audio URL
                </label>
                <input
                  type="url"
                  required
                  value={linkUrl}
                  onChange={(e) => setLinkUrl(e.target.value)}
                  placeholder="https://soundcloud.com/... or https://youtu.be/... or .mp3"
                  className="w-full min-h-[46px] px-3.5 rounded-xl bg-black/45 border border-white/[0.14] text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-cyan-400/70"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-zinc-400 mb-1">
                    Custom Title (optional)
                  </label>
                  <input
                    type="text"
                    value={linkTitle}
                    onChange={(e) => setLinkTitle(e.target.value)}
                    placeholder="Auto-detected if blank"
                    className="w-full min-h-[42px] px-3 rounded-xl bg-black/45 border border-white/[0.12] text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-purple-400/60"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-400 mb-1">
                    Custom Artist (optional)
                  </label>
                  <input
                    type="text"
                    value={linkArtist}
                    onChange={(e) => setLinkArtist(e.target.value)}
                    placeholder="Auto-detected if blank"
                    className="w-full min-h-[42px] px-3 rounded-xl bg-black/45 border border-white/[0.12] text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-purple-400/60"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={playImmediately}
                  onChange={(e) => setPlayImmediately(e.target.checked)}
                  className="accent-cyan-400 rounded"
                />
                <span>Start playing right after adding</span>
              </label>

              <button
                type="submit"
                disabled={!linkUrl.trim() || isSaving}
                className="w-full min-h-[46px] rounded-2xl bg-gradient-to-r from-cyan-500/80 via-blue-500/80 to-purple-600/85 hover:from-cyan-400 hover:to-purple-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-all cursor-pointer shadow-[0_8px_28px_-8px_rgba(168,85,247,0.55)]"
              >
                {isSaving ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Resolving link...</span>
                  </>
                ) : (
                  <>
                    <Link2 className="w-4 h-4" />
                    <span>Add &amp; Save Song</span>
                  </>
                )}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
