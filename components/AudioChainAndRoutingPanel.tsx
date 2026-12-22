import { memo, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  Lock,
  Plus,
  Sliders,
  Trash2,
  Unlock,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  addAudioBusToProject,
  addAudioEffectToBus,
  addAudioEffectToTrack,
  addTrackToProject,
  AUDIO_EFFECT_CATALOG,
  deleteAudioBusFromProject,
  deleteAudioEffectFromBus,
  deleteAudioEffectFromTrack,
  deleteTrackFromProject,
  duplicateTrackInProject,
  EDIT_AUDIO_TRACK_ROLES,
  ensureProjectAudioBuses,
  reorderAudioEffectInBus,
  reorderAudioEffectInTrack,
  TRACK_ROLE_META,
  updateAudioBusInProject,
  updateAudioEffectInTrack,
} from '../engine/crossWorkspaceLayers';
import type {
  AudioBus,
  AudioEffectSlot,
  AudioEffectType,
  ProjectState,
  Track,
  TrackRole,
} from '../engine/types';
import { WorkspaceContextMenu } from './WorkspaceContextMenu';

interface AudioChainAndRoutingPanelProps {
  project: ProjectState;
  onCommitProject: (updater: (prev: ProjectState) => ProjectState) => void;
  onUpdateTrack: (trackId: string, patch: Partial<Track>) => void;
}

export const AudioChainAndRoutingPanel = memo(function AudioChainAndRoutingPanel({
  project,
  onCommitProject,
  onUpdateTrack,
}: AudioChainAndRoutingPanelProps) {
  const [activeTab, setActiveTab] = useState<'tracks' | 'buses' | 'chain'>('tracks');
  const [selectedTarget, setSelectedTarget] = useState<{ kind: 'track' | 'bus'; id: string } | null>(null);
  const [addTrackMenu, setAddTrackMenu] = useState<{ x: number; y: number } | null>(null);
  const [addEffectMenu, setAddEffectMenu] = useState<{ x: number; y: number } | null>(null);
  const [trackMenu, setTrackMenu] = useState<{ x: number; y: number; track: Track } | null>(null);
  const [renamingTrackId, setRenamingTrackId] = useState<string | null>(null);
  const [trackNameDraft, setTrackNameDraft] = useState('');

  const audioTracks = useMemo(
    () => project.tracks.filter((t) => t.kind === 'audio'),
    [project.tracks]
  );
  const buses = useMemo(() => ensureProjectAudioBuses(project), [project]);

  const resolvedTarget = useMemo(() => {
    if (selectedTarget) {
      if (selectedTarget.kind === 'track' && audioTracks.some((t) => t.id === selectedTarget.id)) {
        return selectedTarget;
      }
      if (selectedTarget.kind === 'bus' && buses.some((b) => b.id === selectedTarget.id)) {
        return selectedTarget;
      }
    }
    if (audioTracks[0]) return { kind: 'track' as const, id: audioTracks[0].id };
    if (buses[0]) return { kind: 'bus' as const, id: buses[0].id };
    return null;
  }, [selectedTarget, audioTracks, buses]);

  const activeTrack =
    resolvedTarget?.kind === 'track'
      ? audioTracks.find((t) => t.id === resolvedTarget.id) ?? null
      : null;
  const activeBus =
    resolvedTarget?.kind === 'bus'
      ? buses.find((b) => b.id === resolvedTarget.id) ?? null
      : null;

  const activeChain: AudioEffectSlot[] = activeTrack
    ? activeTrack.effectChain ?? []
    : activeBus
      ? activeBus.effectChain
      : [];

  const handleAddAudioRoleTrack = (role: TrackRole) => {
    onCommitProject((prev) => addTrackToProject(prev, role).project);
  };

  const handleAddEffect = (effectType: AudioEffectType) => {
    if (!resolvedTarget) return;
    onCommitProject((prev) =>
      resolvedTarget.kind === 'track'
        ? addAudioEffectToTrack(prev, resolvedTarget.id, effectType).project
        : addAudioEffectToBus(prev, resolvedTarget.id, effectType).project
    );
  };

  const handleReorderEffect = (effectId: string, toIndex: number) => {
    if (!resolvedTarget) return;
    onCommitProject((prev) => {
      if (resolvedTarget.kind === 'track') {
        const track = prev.tracks.find((t) => t.id === resolvedTarget.id);
        const fromIndex = (track?.effectChain ?? []).findIndex((s) => s.id === effectId);
        if (fromIndex < 0) return prev;
        return reorderAudioEffectInTrack(prev, resolvedTarget.id, fromIndex, toIndex);
      }
      const bus = ensureProjectAudioBuses(prev).find((b) => b.id === resolvedTarget.id);
      const fromIndex = (bus?.effectChain ?? []).findIndex((s) => s.id === effectId);
      if (fromIndex < 0) return prev;
      return reorderAudioEffectInBus(prev, resolvedTarget.id, fromIndex, toIndex);
    });
  };

  const handleToggleEffectEnabled = (slot: AudioEffectSlot) => {
    if (!resolvedTarget) return;
    if (resolvedTarget.kind === 'track') {
      onCommitProject((prev) =>
        updateAudioEffectInTrack(prev, resolvedTarget.id, slot.id, (s) => ({ ...s, enabled: !s.enabled }))
      );
    } else {
      onCommitProject((prev) => {
        const list = ensureProjectAudioBuses(prev);
        return {
          ...prev,
          updatedAt: Date.now(),
          audioBuses: list.map((b) =>
            b.id === resolvedTarget.id
              ? {
                  ...b,
                  effectChain: b.effectChain.map((s) =>
                    s.id === slot.id ? { ...s, enabled: !s.enabled } : s
                  ),
                }
              : b
          ),
        };
      });
    }
  };

  const handleUpdateEffectParam = (slot: AudioEffectSlot, key: string, value: number) => {
    if (!resolvedTarget) return;
    if (resolvedTarget.kind === 'track') {
      onCommitProject((prev) =>
        updateAudioEffectInTrack(prev, resolvedTarget.id, slot.id, (s) => ({
          ...s,
          params: { ...s.params, [key]: value },
        }))
      );
    } else {
      onCommitProject((prev) => {
        const list = ensureProjectAudioBuses(prev);
        return {
          ...prev,
          updatedAt: Date.now(),
          audioBuses: list.map((b) =>
            b.id === resolvedTarget.id
              ? {
                  ...b,
                  effectChain: b.effectChain.map((s) =>
                    s.id === slot.id ? { ...s, params: { ...s.params, [key]: value } } : s
                  ),
                }
              : b
          ),
        };
      });
    }
  };

  const handleDeleteEffect = (effectId: string) => {
    if (!resolvedTarget) return;
    onCommitProject((prev) =>
      resolvedTarget.kind === 'track'
        ? deleteAudioEffectFromTrack(prev, resolvedTarget.id, effectId)
        : deleteAudioEffectFromBus(prev, resolvedTarget.id, effectId)
    );
  };

  return (
    <div data-testid="audio-3level-panel" className="flex flex-col h-full min-h-0 space-y-2">
      {/* 3-Level Selector: 1. Tracks · 2. Buses · 3. Chain */}
      <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-[#111316] border border-[#262B33]">
        {(
          [
            ['tracks', `Tracks (${audioTracks.length})`],
            ['buses', `Buses (${buses.length})`],
            ['chain', `Chain (${activeChain.length})`],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            data-testid={`audio-level-tab-${id}`}
            onClick={() => setActiveTab(id)}
            className={`h-6 rounded-md text-[9.5px] font-medium cursor-pointer transition-colors ${
              activeTab === id
                ? 'bg-[#252B34] text-white border border-[#3A424E]'
                : 'text-[#9BA3AE] hover:text-white'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* LEVEL 1: Audio Tracks Panel */}
      {activeTab === 'tracks' && (
        <div
          className="flex-1 min-h-0 flex flex-col space-y-1.5 overflow-hidden"
          onContextMenu={(e) => {
            e.preventDefault();
            setTrackMenu(null);
            setAddTrackMenu({ x: e.clientX, y: e.clientY });
          }}
        >
          <div className="flex items-center justify-between px-0.5">
            <span className="text-[10px] font-semibold text-[#A8AFB8]">Audio Tracks</span>
            <button
              type="button"
              data-testid="audio-add-track-role-btn"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setAddTrackMenu({ x: r.left, y: r.bottom + 6 });
              }}
              className="h-5 px-2 rounded bg-[#242931] hover:bg-[#2F3641] border border-[#343B43] text-[9.5px] text-[#F1F2F4] flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-2.5 h-2.5" />
              <span>Track</span>
            </button>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto space-y-1.5">
            {audioTracks.map((track) => {
              const isSelected = resolvedTarget?.kind === 'track' && resolvedTarget.id === track.id;
              const roleMeta = track.role ? TRACK_ROLE_META[track.role] : TRACK_ROLE_META.dialogue;
              const chainCount = track.effectChain?.length ?? 0;
              return (
                <div
                  key={track.id}
                  data-testid={`audio-track-row-${track.id}`}
                  onClick={() => setSelectedTarget({ kind: 'track', id: track.id })}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setSelectedTarget({ kind: 'track', id: track.id });
                    setAddTrackMenu(null);
                    setTrackMenu({ x: e.clientX, y: e.clientY, track });
                  }}
                  className={`rounded-lg p-2 border space-y-1.5 cursor-pointer transition-colors ${
                    isSelected
                      ? 'bg-[#232830] border-[#4B5563]'
                      : 'bg-[#171A20] border-[#262B33] hover:border-[#343B43]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <div className="flex items-center gap-1.5 min-w-0 flex-1">
                      <span
                        style={{ backgroundColor: track.colorLabel || roleMeta.color }}
                        className="w-2 h-2 rounded-full shrink-0"
                      />
                      <span className="px-1 py-0.5 rounded bg-[#101216] border border-[#2C323B] text-[8.5px] font-mono text-[#A8AFB8] shrink-0">
                        {roleMeta.shortLabel}
                      </span>
                      {renamingTrackId === track.id ? (
                        <input
                          type="text"
                          autoFocus
                          value={trackNameDraft}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => setTrackNameDraft(e.target.value)}
                          onBlur={() => {
                            if (trackNameDraft.trim()) onUpdateTrack(track.id, { name: trackNameDraft.trim() });
                            setRenamingTrackId(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              if (trackNameDraft.trim()) onUpdateTrack(track.id, { name: trackNameDraft.trim() });
                              setRenamingTrackId(null);
                            } else if (e.key === 'Escape') {
                              setRenamingTrackId(null);
                            }
                          }}
                          className="h-5 px-1 rounded bg-[#101216] border border-white/30 text-[10.5px] text-white min-w-0 flex-1"
                        />
                      ) : (
                        <span className="text-[11px] font-medium text-[#F1F2F4] truncate">
                          {track.name}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onUpdateTrack(track.id, { muted: !track.muted });
                        }}
                        className={`w-5 h-5 rounded flex items-center justify-center cursor-pointer ${
                          track.muted ? 'bg-red-500/30 text-red-200' : 'text-[#9BA3AE] hover:text-white'
                        }`}
                      >
                        {track.muted ? <VolumeX className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onUpdateTrack(track.id, { solo: !track.solo });
                        }}
                        className={`w-5 h-5 rounded text-[9px] font-mono font-bold cursor-pointer ${
                          track.solo ? 'bg-[#8298B0]/40 text-white' : 'text-[#7c8591] hover:text-white'
                        }`}
                      >
                        S
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onUpdateTrack(track.id, { locked: !track.locked });
                        }}
                        className="w-5 h-5 rounded flex items-center justify-center text-[#7c8591] hover:text-white cursor-pointer"
                      >
                        {track.locked ? <Lock className="w-2.5 h-2.5 text-white" /> : <Unlock className="w-2.5 h-2.5" />}
                      </button>
                    </div>
                  </div>

                  {/* Bus Assignment + Chain button */}
                  <div className="flex items-center justify-between gap-1.5 text-[9.5px]">
                    <select
                      aria-label={`Bus routing for ${track.name}`}
                      value={track.busRouting ?? 'master'}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => onUpdateTrack(track.id, { busRouting: e.target.value })}
                      className="h-5 px-1 rounded bg-[#101216] border border-[#2C323B] text-[9.5px] text-[#C5CCD6] flex-1"
                    >
                      {buses.map((b) => (
                        <option key={b.id} value={b.id}>
                          → {b.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedTarget({ kind: 'track', id: track.id });
                        setActiveTab('chain');
                      }}
                      className="h-5 px-1.5 rounded bg-[#14171D] hover:bg-[#272E38] border border-[#2D343F] text-[9.5px] text-[#D7DCE3] flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      <Sliders className="w-2.5 h-2.5" />
                      <span>FX ({chainCount})</span>
                    </button>
                  </div>
                  {buses.filter((b) => b.id !== 'master').length > 0 && (() => {
                    const auxBus = buses.find((b) => b.id !== 'master')!;
                    const existingSend = track.sends?.find((s) => s.busId === auxBus.id);
                    const level = existingSend ? existingSend.level : 0;
                    return (
                      <div
                        className="flex items-center gap-1.5 text-[9px] text-[#8B93A0] pt-0.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <span className="truncate max-w-[78px]" title={`Aux send to ${auxBus.name}`}>
                          Send → {auxBus.name}
                        </span>
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.05}
                          value={level}
                          onChange={(e) => {
                            const nextLvl = parseFloat(e.target.value);
                            const rest = (track.sends ?? []).filter((s) => s.busId !== auxBus.id);
                            onUpdateTrack(track.id, {
                              sends: [...rest, { busId: auxBus.id, level: nextLvl, preFader: false }],
                            });
                          }}
                          className="lookout-slider flex-1"
                        />
                        <span className="font-mono text-[#C5CCD6] w-7 text-right">
                          {Math.round(level * 100)}%
                        </span>
                      </div>
                    );
                  })()}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* LEVEL 2: Bus & Master Routing Panel */}
      {activeTab === 'buses' && (
        <div className="flex-1 min-h-0 flex flex-col space-y-1.5 overflow-hidden">
          <div className="flex items-center justify-between px-0.5">
            <span className="text-[10px] font-semibold text-[#A8AFB8]">Buses & Master Routing</span>
            <button
              type="button"
              data-testid="audio-add-bus-btn"
              onClick={() =>
                onCommitProject((prev) =>
                  addAudioBusToProject(prev, `Subgroup ${ensureProjectAudioBuses(prev).length}`, 'subgroup').project
                )
              }
              className="h-5 px-2 rounded bg-[#242931] hover:bg-[#2F3641] border border-[#343B43] text-[9.5px] text-[#F1F2F4] flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-2.5 h-2.5" />
              <span>Subgroup</span>
            </button>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto space-y-1.5">
            {buses.map((bus: AudioBus) => {
              const isSelected = resolvedTarget?.kind === 'bus' && resolvedTarget.id === bus.id;
              const routedCount = audioTracks.filter(
                (t) => (t.busRouting ?? 'master') === bus.id
              ).length;
              return (
                <div
                  key={bus.id}
                  data-testid={`audio-bus-row-${bus.id}`}
                  onClick={() => setSelectedTarget({ kind: 'bus', id: bus.id })}
                  className={`rounded-lg p-2 border space-y-1.5 cursor-pointer transition-colors ${
                    isSelected
                      ? 'bg-[#232830] border-[#4B5563]'
                      : 'bg-[#171A20] border-[#262B33] hover:border-[#343B43]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        style={{ backgroundColor: bus.colorLabel ?? '#60A5FA' }}
                        className="w-2 h-2 rounded-full shrink-0"
                      />
                      <span className="text-[11px] font-medium text-[#F1F2F4] truncate">
                        {bus.name}
                      </span>
                      <span className="text-[9px] font-mono text-[#7c8591]">
                        ({routedCount} trk)
                      </span>
                    </div>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onCommitProject((prev) =>
                            updateAudioBusInProject(prev, bus.id, (b) => ({ ...b, muted: !b.muted }))
                          );
                        }}
                        className={`w-5 h-5 rounded flex items-center justify-center cursor-pointer ${
                          bus.muted ? 'bg-red-500/30 text-red-200' : 'text-[#9BA3AE] hover:text-white'
                        }`}
                      >
                        {bus.muted ? <VolumeX className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onCommitProject((prev) =>
                            updateAudioBusInProject(prev, bus.id, (b) => ({ ...b, solo: !b.solo }))
                          );
                        }}
                        className={`w-5 h-5 rounded text-[9px] font-mono font-bold cursor-pointer ${
                          bus.solo ? 'bg-[#8298B0]/40 text-white' : 'text-[#7c8591] hover:text-white'
                        }`}
                      >
                        S
                      </button>
                      {bus.role !== 'master' && (
                        <button
                          type="button"
                          title="Delete Bus"
                          onClick={(e) => {
                            e.stopPropagation();
                            onCommitProject((prev) => deleteAudioBusFromProject(prev, bus.id));
                          }}
                          className="w-5 h-5 rounded flex items-center justify-center text-[#7c8591] hover:text-red-300 cursor-pointer"
                        >
                          <Trash2 className="w-2.5 h-2.5" />
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 text-[9.5px]">
                    <span className="text-[#8B93A0]">Gain</span>
                    <input
                      type="range"
                      min={0}
                      max={1.5}
                      step={0.02}
                      value={bus.volume}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => {
                        const nextVol = parseFloat(e.target.value);
                        onCommitProject((prev) =>
                          updateAudioBusInProject(prev, bus.id, (b) => ({ ...b, volume: nextVol }))
                        );
                      }}
                      className="lookout-slider flex-1"
                    />
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedTarget({ kind: 'bus', id: bus.id });
                        setActiveTab('chain');
                      }}
                      className="h-5 px-1.5 rounded bg-[#14171D] hover:bg-[#272E38] border border-[#2D343F] text-[9.5px] text-[#D7DCE3] cursor-pointer"
                    >
                      Chain ({bus.effectChain.length})
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* LEVEL 3: Reorderable Processing Chain */}
      {activeTab === 'chain' && (
        <div
          className="flex-1 min-h-0 flex flex-col space-y-1.5 overflow-hidden"
          onContextMenu={(e) => {
            e.preventDefault();
            setAddEffectMenu({ x: e.clientX, y: e.clientY });
          }}
        >
          <div className="flex items-center justify-between gap-1 px-0.5">
            <span className="text-[10px] font-semibold text-[#F1F2F4] truncate">
              {activeTrack ? `Track: ${activeTrack.name}` : activeBus ? `Bus: ${activeBus.name}` : 'No Target'}
            </span>
            <button
              type="button"
              data-testid="audio-add-chain-effect-btn"
              disabled={!resolvedTarget}
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setAddEffectMenu({ x: r.left, y: r.bottom + 6 });
              }}
              className="h-5 px-2 rounded bg-[#242931] hover:bg-[#2F3641] border border-[#343B43] text-[9.5px] text-[#F1F2F4] flex items-center gap-1 cursor-pointer disabled:opacity-40"
            >
              <Plus className="w-2.5 h-2.5" />
              <span>Effect</span>
            </button>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto space-y-1.5">
            {activeChain.length === 0 ? (
              <div className="p-3 rounded-lg bg-[#141619] border border-[#252A31] text-[10px] text-[#7c8591] text-center space-y-1">
                <p>No insert effects in this signal chain.</p>
                <p className="text-[9.5px] text-[#5e6673]">
                  Add EQ, Compressor, Limiter, Gate, Reverb, Delay, Chorus, Flanger, De-Esser, Restoration or Saturation. Order directly changes DSP signal flow.
                </p>
              </div>
            ) : (
              activeChain.map((slot, idx) => (
                <div
                  key={slot.id}
                  data-testid={`audio-chain-slot-${slot.id}`}
                  className={`rounded-lg p-2 border bg-[#171A20] border-[#262B33] space-y-1.5 ${
                    !slot.enabled || slot.bypassed ? 'opacity-50' : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-[8.5px] font-mono text-[#7c8591]">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      <span className="text-[10.5px] font-medium text-[#F1F2F4] truncate">
                        {slot.name}
                      </span>
                    </div>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        title={slot.enabled ? 'Bypass Effect' : 'Enable Effect'}
                        onClick={() => handleToggleEffectEnabled(slot)}
                        className="w-5 h-5 rounded hover:bg-white/10 flex items-center justify-center text-[#9BA3AE] hover:text-white cursor-pointer"
                      >
                        {slot.enabled ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                      </button>
                      <button
                        type="button"
                        disabled={idx === 0}
                        title="Move Earlier in Signal Chain"
                        onClick={() => handleReorderEffect(slot.id, idx - 1)}
                        className="w-4 h-5 rounded hover:bg-white/10 flex items-center justify-center text-[#7c8591] hover:text-white disabled:opacity-25 cursor-pointer"
                      >
                        <ArrowUp className="w-2.5 h-2.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === activeChain.length - 1}
                        title="Move Later in Signal Chain"
                        onClick={() => handleReorderEffect(slot.id, idx + 1)}
                        className="w-4 h-5 rounded hover:bg-white/10 flex items-center justify-center text-[#7c8591] hover:text-white disabled:opacity-25 cursor-pointer"
                      >
                        <ArrowDown className="w-2.5 h-2.5" />
                      </button>
                      <button
                        type="button"
                        title="Remove Effect"
                        onClick={() => handleDeleteEffect(slot.id)}
                        className="w-5 h-5 rounded hover:bg-red-500/20 flex items-center justify-center text-[#7c8591] hover:text-red-300 cursor-pointer"
                      >
                        <Trash2 className="w-2.5 h-2.5" />
                      </button>
                    </div>
                  </div>

                  {/* Key DSP Parameters */}
                  <div className="space-y-1 text-[9.5px]">
                    {Object.entries(slot.params)
                      .slice(0, 3)
                      .map(([k, val]) => {
                        const isDb = k.toLowerCase().includes('db');
                        const isHz = k.toLowerCase().includes('hz');
                        const isMs = k.toLowerCase().includes('ms');
                        const min = isDb ? -24 : isHz ? 40 : isMs ? 10 : 0;
                        const max = isDb ? 18 : isHz ? 10000 : isMs ? 800 : k === 'ratio' ? 12 : 1;
                        const step = isHz || isMs ? 10 : isDb ? 0.5 : 0.05;
                        return (
                          <label key={k} className="flex items-center justify-between gap-2">
                            <span className="text-[#8B93A0] w-16 truncate">{k}</span>
                            <input
                              type="range"
                              min={min}
                              max={max}
                              step={step}
                              value={val}
                              onChange={(e) => handleUpdateEffectParam(slot, k, parseFloat(e.target.value))}
                              className="lookout-slider flex-1"
                            />
                            <span className="font-mono text-[#D7DCE3] w-9 text-right">
                              {isHz || isMs ? Math.round(val) : val.toFixed(1)}
                            </span>
                          </label>
                        );
                      })}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Right-Click Add Audio Track Menu */}
      {addTrackMenu && (
        <WorkspaceContextMenu
          x={addTrackMenu.x}
          y={addTrackMenu.y}
          title="Add Audio Track"
          items={EDIT_AUDIO_TRACK_ROLES.map((role) => ({
            label: `Add ${TRACK_ROLE_META[role].label}`,
            icon: <Plus className="w-3.5 h-3.5" />,
            onClick: () => handleAddAudioRoleTrack(role),
          }))}
          testId="audio-add-track-menu"
          onClose={() => setAddTrackMenu(null)}
        />
      )}

      {/* Right-Click Audio Track Row Menu */}
      {trackMenu && (
        <WorkspaceContextMenu
          x={trackMenu.x}
          y={trackMenu.y}
          title={trackMenu.track.name}
          items={[
            {
              label: 'Rename Audio Track',
              icon: <Edit3 className="w-3.5 h-3.5" />,
              onClick: () => {
                setRenamingTrackId(trackMenu.track.id);
                setTrackNameDraft(trackMenu.track.name);
              },
            },
            {
              label: 'Duplicate Audio Track',
              icon: <Copy className="w-3.5 h-3.5" />,
              onClick: () =>
                onCommitProject((prev) => duplicateTrackInProject(prev, trackMenu.track.id).project),
            },
            {
              label: 'Open Processing Chain',
              icon: <Sliders className="w-3.5 h-3.5" />,
              onClick: () => {
                setSelectedTarget({ kind: 'track', id: trackMenu.track.id });
                setActiveTab('chain');
              },
            },
            { type: 'divider' },
            {
              label: trackMenu.track.muted ? 'Unmute Track' : 'Mute Track',
              onClick: () => onUpdateTrack(trackMenu.track.id, { muted: !trackMenu.track.muted }),
            },
            {
              label: trackMenu.track.solo ? 'Unsolo Track' : 'Solo Track',
              onClick: () => onUpdateTrack(trackMenu.track.id, { solo: !trackMenu.track.solo }),
            },
            { type: 'divider' },
            {
              label: 'Delete Audio Track',
              icon: <Trash2 className="w-3.5 h-3.5" />,
              danger: true,
              disabled: audioTracks.length <= 1,
              onClick: () => onCommitProject((prev) => deleteTrackFromProject(prev, trackMenu.track.id)),
            },
          ]}
          testId="audio-track-row-menu"
          onClose={() => setTrackMenu(null)}
        />
      )}

      {/* Right-Click Add DSP Effect Menu */}
      {addEffectMenu && (
        <WorkspaceContextMenu
          x={addEffectMenu.x}
          y={addEffectMenu.y}
          title="Add Audio Effect to Chain"
          items={AUDIO_EFFECT_CATALOG.map((eff) => ({
            label: eff.label,
            icon: <Plus className="w-3.5 h-3.5" />,
            onClick: () => handleAddEffect(eff.type),
          }))}
          testId="audio-add-effect-menu"
          onClose={() => setAddEffectMenu(null)}
        />
      )}
    </div>
  );
});
