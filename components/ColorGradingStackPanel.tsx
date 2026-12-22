import { memo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  Layers,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  addGradingStackEntry,
  deleteGradingStackEntry,
  duplicateGradingStackEntry,
  GRADING_STACK_CATALOG,
  reorderGradingStackEntry,
  updateGradingStackEntry,
} from '../engine/crossWorkspaceLayers';
import { createDefaultPowerWindowMask } from '../engine/colorScience';
import type {
  Clip,
  ColorGradingState,
  GradingStackEntry,
  GradingStackEntryType,
  LUTLayer,
} from '../engine/types';
import { WorkspaceContextMenu, type ContextMenuEntry } from './WorkspaceContextMenu';

interface ColorGradingStackPanelProps {
  clip: Clip | null;
  availableLuts: LUTLayer[];
  onUpdateClip: (clipId: string, updater: (clip: Clip) => Clip) => void;
}

const SHORT_TYPE_LABELS: Record<GradingStackEntryType, string> = {
  primary: 'PRI',
  curves: 'CRV',
  wheels: 'WHL',
  hsl: 'HSL',
  lut: 'LUT',
  window: 'WIN',
  qualifier: 'QUL',
  tracking: 'TRK',
  look: 'LOK',
  adjustment: 'ADJ',
};

export const ColorGradingStackPanel = memo(function ColorGradingStackPanel({
  clip,
  availableLuts,
  onUpdateClip,
}: ColorGradingStackPanelProps) {
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [addMenu, setAddMenu] = useState<{ x: number; y: number } | null>(null);
  const [rowMenu, setRowMenu] = useState<{ x: number; y: number; entry: GradingStackEntry } | null>(null);

  const stack = clip?.grading.gradingStack ?? [];

  const commitGrading = (updater: (grading: ColorGradingState) => ColorGradingState) => {
    if (!clip) return;
    onUpdateClip(clip.id, (c) => ({
      ...c,
      grading: updater(c.grading),
    }));
  };

  const handleAddEntry = (type: GradingStackEntryType) => {
    if (!clip) return;
    const { grading: nextGrading, entry } = addGradingStackEntry(clip.grading, type);
    onUpdateClip(clip.id, (c) => ({
      ...c,
      grading: nextGrading,
    }));
    setSelectedEntryId(entry.id);
    setExpandedIds((prev) => new Set(prev).add(entry.id));
  };

  const toggleExpanded = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const updateParam = (entryId: string, key: string, value: number) => {
    commitGrading((g) =>
      updateGradingStackEntry(g, entryId, (e) => ({
        ...e,
        params: { ...e.params, [key]: value },
      }))
    );
  };

  const addMenuItems: ContextMenuEntry[] = [
    { type: 'header', label: 'Add Grading Layer' },
    ...GRADING_STACK_CATALOG.map((item) => ({
      label: item.label,
      icon: <Plus className="w-3.5 h-3.5" />,
      onClick: () => handleAddEntry(item.type),
    })),
  ];

  return (
    <div
      data-testid="color-grading-stack-panel"
      onContextMenu={(e) => {
        if (!clip) return;
        e.preventDefault();
        setRowMenu(null);
        setAddMenu({ x: e.clientX, y: e.clientY });
      }}
      className="flex flex-col h-full min-h-0 space-y-2"
    >
      <div className="flex items-center justify-between gap-1.5 px-1">
        <div className="flex items-center gap-1.5 min-w-0">
          <Layers className="w-3.5 h-3.5 text-[#A8AFB8] shrink-0" />
          <span className="text-[10.5px] font-semibold text-[#F1F2F4] truncate">
            Grading Stack ({stack.length})
          </span>
        </div>
        <button
          type="button"
          data-testid="color-add-stack-entry-btn"
          disabled={!clip}
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            setRowMenu(null);
            setAddMenu({ x: rect.left, y: rect.bottom + 6 });
          }}
          className="h-6 px-2 rounded-[7px] bg-[#242931] hover:bg-[#2F3641] border border-[#343B43] text-[10px] text-[#F1F2F4] flex items-center gap-1 cursor-pointer disabled:opacity-40"
        >
          <Plus className="w-3 h-3" />
          <span>Add</span>
        </button>
      </div>

      {/* Quick-Add Core Grading Layers */}
      <div className="flex flex-wrap gap-1 px-0.5">
        {(['primary', 'curves', 'wheels', 'hsl', 'lut', 'window', 'qualifier', 'look'] as GradingStackEntryType[]).map(
          (type) => (
            <button
              key={type}
              type="button"
              disabled={!clip}
              data-testid={`color-quick-add-${type}`}
              onClick={() => handleAddEntry(type)}
              className="h-5 px-1.5 rounded bg-[#181B21] hover:bg-[#252B34] border border-[#2C323B] text-[9.5px] text-[#C5CCD6] hover:text-white cursor-pointer disabled:opacity-40"
            >
              + {SHORT_TYPE_LABELS[type]}
            </button>
          )
        )}
      </div>

      {/* Ordered Vertical Grading Stack */}
      <div className="flex-1 min-h-0 overflow-y-auto space-y-1.5 pr-0.5">
        {!clip ? (
          <div className="p-3 rounded-lg bg-[#141619] border border-[#252A31] text-[10.5px] text-[#7c8591] text-center">
            Select a video clip to build a vertical grading stack.
          </div>
        ) : stack.length === 0 ? (
          <div className="p-3 rounded-lg bg-[#141619] border border-[#252A31] text-[10.5px] text-[#7c8591] text-center space-y-1">
            <p>No ordered grading layers yet.</p>
            <p className="text-[9.5px] text-[#5e6673]">
              Click + Add or right-click here to stack Primary, Curves, Wheels, HSL, LUT, Qualifier, Window or Look layers in order.
            </p>
          </div>
        ) : (
          stack.map((entry, idx) => {
            const isSelected = selectedEntryId === entry.id;
            const isExpanded = expandedIds.has(entry.id);
            const trackedCount = Object.keys(entry.attachedTracking?.keyframes ?? {}).length;
            return (
              <div
                key={entry.id}
                data-testid={`grading-stack-entry-${entry.id}`}
                onClick={() => setSelectedEntryId(entry.id)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setSelectedEntryId(entry.id);
                  setAddMenu(null);
                  setRowMenu({ x: e.clientX, y: e.clientY, entry });
                }}
                className={`rounded-lg border transition-colors ${
                  isSelected
                    ? 'bg-[#232830] border-[#4B5563]'
                    : 'bg-[#171A20] border-[#262B33] hover:border-[#343B43]'
                } ${!entry.enabled || entry.bypassed ? 'opacity-55' : ''}`}
              >
                <div className="px-2 py-1.5 flex items-center justify-between gap-1">
                  <div className="flex items-center gap-1 min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleExpanded(entry.id);
                      }}
                      className="w-4 h-4 flex items-center justify-center text-[#8B93A0] hover:text-white cursor-pointer shrink-0"
                    >
                      {isExpanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                    </button>
                    <span className="text-[8.5px] font-mono text-[#7c8591] w-4 shrink-0">
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                    <span className="px-1 py-0.5 rounded bg-[#101216] border border-[#2B313A] text-[8.5px] font-mono text-[#A8AFB8] shrink-0">
                      {SHORT_TYPE_LABELS[entry.type] ?? entry.type.toUpperCase()}
                    </span>
                    {renamingId === entry.id ? (
                      <input
                        type="text"
                        autoFocus
                        value={nameDraft}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => setNameDraft(e.target.value)}
                        onBlur={() => {
                          if (nameDraft.trim()) {
                            commitGrading((g) =>
                              updateGradingStackEntry(g, entry.id, (cur) => ({
                                ...cur,
                                name: nameDraft.trim(),
                              }))
                            );
                          }
                          setRenamingId(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            if (nameDraft.trim()) {
                              commitGrading((g) =>
                                updateGradingStackEntry(g, entry.id, (cur) => ({
                                  ...cur,
                                  name: nameDraft.trim(),
                                }))
                              );
                            }
                            setRenamingId(null);
                          } else if (e.key === 'Escape') {
                            setRenamingId(null);
                          }
                        }}
                        className="h-5 px-1 rounded bg-[#101216] border border-white/30 text-[10.5px] text-white min-w-0 flex-1"
                      />
                    ) : (
                      <span
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          setRenamingId(entry.id);
                          setNameDraft(entry.name);
                        }}
                        className="text-[11px] font-medium text-[#F1F2F4] truncate"
                      >
                        {entry.name}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      title={entry.enabled ? 'Disable Layer' : 'Enable Layer'}
                      onClick={(e) => {
                        e.stopPropagation();
                        commitGrading((g) =>
                          updateGradingStackEntry(g, entry.id, (cur) => ({
                            ...cur,
                            enabled: !cur.enabled,
                          }))
                        );
                      }}
                      className="w-5 h-5 rounded hover:bg-white/10 flex items-center justify-center text-[#9BA3AE] hover:text-white cursor-pointer"
                    >
                      {entry.enabled ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                    </button>
                    <button
                      type="button"
                      disabled={idx === 0}
                      title="Move Correction Up (Earlier in Pipeline)"
                      onClick={(e) => {
                        e.stopPropagation();
                        commitGrading((g) => reorderGradingStackEntry(g, idx, idx - 1));
                      }}
                      className="w-4 h-5 rounded hover:bg-white/10 flex items-center justify-center text-[#7c8591] hover:text-white disabled:opacity-25 cursor-pointer"
                    >
                      <ArrowUp className="w-2.5 h-2.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === stack.length - 1}
                      title="Move Correction Down (Later in Pipeline)"
                      onClick={(e) => {
                        e.stopPropagation();
                        commitGrading((g) => reorderGradingStackEntry(g, idx, idx + 1));
                      }}
                      className="w-4 h-5 rounded hover:bg-white/10 flex items-center justify-center text-[#7c8591] hover:text-white disabled:opacity-25 cursor-pointer"
                    >
                      <ArrowDown className="w-2.5 h-2.5" />
                    </button>
                    <button
                      type="button"
                      title="Delete Grading Layer"
                      onClick={(e) => {
                        e.stopPropagation();
                        commitGrading((g) => deleteGradingStackEntry(g, entry.id));
                      }}
                      className="w-5 h-5 rounded hover:bg-red-500/20 flex items-center justify-center text-[#7c8591] hover:text-red-300 cursor-pointer"
                    >
                      <Trash2 className="w-2.5 h-2.5" />
                    </button>
                  </div>
                </div>

                {/* Attached Window / Qualifier / Tracking Badges */}
                {(entry.attachedWindow?.enabled || entry.attachedQualifier?.enabled || entry.attachedTracking?.enabled) && (
                  <div className="px-2 pb-1.5 flex flex-wrap gap-1">
                    {entry.attachedWindow?.enabled && (
                      <span className="px-1.5 py-0.5 rounded bg-[#14171D] border border-[#2F3640] text-[8.5px] font-mono text-[#B8C0CC]">
                        Window: {entry.attachedWindow.shape}
                      </span>
                    )}
                    {entry.attachedQualifier?.enabled && (
                      <span className="px-1.5 py-0.5 rounded bg-[#14171D] border border-[#2F3640] text-[8.5px] font-mono text-[#B8C0CC]">
                        Qualifier: {Math.round(entry.attachedQualifier.hueCenter)}°
                      </span>
                    )}
                    {entry.attachedTracking?.enabled && (
                      <span className="px-1.5 py-0.5 rounded bg-[#14171D] border border-[#2F3640] text-[8.5px] font-mono text-[#B8C0CC]">
                        Tracking: {trackedCount} kf
                      </span>
                    )}
                  </div>
                )}

                {/* Expanded Inline Controls */}
                {isExpanded && (
                  <div className="px-2.5 pb-2.5 pt-1.5 border-t border-[#242932] space-y-2 text-[10px]">
                    {entry.type === 'lut' ? (
                      <div className="space-y-2">
                        <select
                          value={entry.lutId ?? ''}
                          onChange={(e) => {
                            const lutId = e.target.value || undefined;
                            const lutObj = availableLuts.find((l) => l.id === lutId);
                            commitGrading((g) =>
                              updateGradingStackEntry(g, entry.id, (cur) => ({
                                ...cur,
                                lutId,
                                lutName: lutObj?.name,
                              }))
                            );
                          }}
                          className="w-full h-6 px-1.5 rounded bg-[#101216] border border-[#2C323B] text-[10px] text-[#F1F2F4]"
                        >
                          <option value="">Select LUT...</option>
                          {availableLuts.map((lut) => (
                            <option key={lut.id} value={lut.id}>
                              {lut.name}
                            </option>
                          ))}
                        </select>
                        <label className="flex items-center justify-between gap-2">
                          <span className="text-[#9BA3AE] w-16">Intensity</span>
                          <input
                            type="range"
                            min={0}
                            max={1}
                            step={0.02}
                            value={entry.params.intensity ?? 0.85}
                            onChange={(e) =>
                              updateParam(entry.id, 'intensity', parseFloat(e.target.value))
                            }
                            className="lookout-slider flex-1"
                          />
                          <span className="font-mono text-[#D7DCE3] w-8 text-right">
                            {Math.round((entry.params.intensity ?? 0.85) * 100)}%
                          </span>
                        </label>
                      </div>
                    ) : (
                      Object.entries(entry.params).map(([key, val]) => {
                        const isAngle = key.toLowerCase().includes('hue') || key.toLowerCase().includes('temp');
                        const min = isAngle ? -60 : key === 'contrast' || key === 'saturation' || key === 'gamma' || key === 'gain' ? 0 : -1;
                        const max = isAngle ? 60 : key === 'contrast' || key === 'saturation' || key === 'gamma' || key === 'gain' ? 2 : 1;
                        const step = isAngle ? 1 : 0.02;
                        return (
                          <label key={key} className="flex items-center justify-between gap-2">
                            <span className="text-[#9BA3AE] w-16 capitalize truncate">{key}</span>
                            <input
                              type="range"
                              min={min}
                              max={max}
                              step={step}
                              value={val}
                              onChange={(e) => updateParam(entry.id, key, parseFloat(e.target.value))}
                              className="lookout-slider flex-1"
                            />
                            <span className="font-mono text-[#D7DCE3] w-8 text-right">
                              {isAngle ? Math.round(val) : val.toFixed(2)}
                            </span>
                          </label>
                        );
                      })
                    )}

                    {/* Attached Window / Qualifier / Tracking Toggles */}
                    <div className="pt-1 border-t border-[#222730] flex flex-wrap gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          commitGrading((g) =>
                            updateGradingStackEntry(g, entry.id, (cur) => ({
                              ...cur,
                              attachedWindow: cur.attachedWindow?.enabled
                                ? { ...cur.attachedWindow, enabled: false }
                                : {
                                    ...createDefaultPowerWindowMask(),
                                    enabled: true,
                                    shape: 'ellipse',
                                  },
                            }))
                          )
                        }
                        className={`h-5 px-1.5 rounded text-[9px] border cursor-pointer ${
                          entry.attachedWindow?.enabled
                            ? 'bg-[#2C333E] border-white/30 text-white'
                            : 'bg-[#111316] border-[#292F38] text-[#8B93A0]'
                        }`}
                      >
                        {entry.attachedWindow?.enabled ? 'Window ON' : '+ Window'}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          commitGrading((g) =>
                            updateGradingStackEntry(g, entry.id, (cur) => ({
                              ...cur,
                              attachedQualifier: cur.attachedQualifier?.enabled
                                ? { ...cur.attachedQualifier, enabled: false }
                                : {
                                    enabled: true,
                                    hueCenter: 30,
                                    hueWidth: 50,
                                    satMin: 0.15,
                                    satMax: 1,
                                    lumMin: 0.1,
                                    lumMax: 1,
                                    feather: 0.15,
                                    hueShift: 0,
                                    satShift: 0,
                                    lumShift: 0,
                                  },
                            }))
                          )
                        }
                        className={`h-5 px-1.5 rounded text-[9px] border cursor-pointer ${
                          entry.attachedQualifier?.enabled
                            ? 'bg-[#2C333E] border-white/30 text-white'
                            : 'bg-[#111316] border-[#292F38] text-[#8B93A0]'
                        }`}
                      >
                        {entry.attachedQualifier?.enabled ? 'Qualifier ON' : '+ Qualifier'}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          commitGrading((g) =>
                            updateGradingStackEntry(g, entry.id, (cur) => ({
                              ...cur,
                              attachedTracking: cur.attachedTracking?.enabled
                                ? { ...cur.attachedTracking, enabled: false }
                                : { enabled: true, keyframes: { 0: { x: 0.5, y: 0.5 } } },
                            }))
                          )
                        }
                        className={`h-5 px-1.5 rounded text-[9px] border cursor-pointer ${
                          entry.attachedTracking?.enabled
                            ? 'bg-[#2C333E] border-white/30 text-white'
                            : 'bg-[#111316] border-[#292F38] text-[#8B93A0]'
                        }`}
                      >
                        {entry.attachedTracking?.enabled ? 'Tracking ON' : '+ Tracking'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {addMenu && (
        <WorkspaceContextMenu
          x={addMenu.x}
          y={addMenu.y}
          title="Add Grading Layer"
          items={addMenuItems}
          testId="color-stack-add-menu"
          onClose={() => setAddMenu(null)}
        />
      )}

      {rowMenu && (() => {
        const entry = rowMenu.entry;
        const idx = stack.findIndex((e) => e.id === entry.id);
        const items: ContextMenuEntry[] = [
          {
            label: 'Rename Correction',
            icon: <Edit3 className="w-3.5 h-3.5" />,
            onClick: () => {
              setRenamingId(entry.id);
              setNameDraft(entry.name);
            },
          },
          {
            label: 'Duplicate Correction',
            icon: <Copy className="w-3.5 h-3.5" />,
            onClick: () =>
              commitGrading((g) => duplicateGradingStackEntry(g, entry.id).grading),
          },
          {
            label: entry.enabled ? 'Bypass / Disable' : 'Enable Correction',
            icon: entry.enabled ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />,
            onClick: () =>
              commitGrading((g) =>
                updateGradingStackEntry(g, entry.id, (cur) => ({ ...cur, enabled: !cur.enabled }))
              ),
          },
          { type: 'divider' },
          {
            label: 'Move Up (Earlier)',
            icon: <ArrowUp className="w-3.5 h-3.5" />,
            disabled: idx <= 0,
            onClick: () => commitGrading((g) => reorderGradingStackEntry(g, idx, idx - 1)),
          },
          {
            label: 'Move Down (Later)',
            icon: <ArrowDown className="w-3.5 h-3.5" />,
            disabled: idx >= stack.length - 1,
            onClick: () => commitGrading((g) => reorderGradingStackEntry(g, idx, idx + 1)),
          },
          { type: 'divider' },
          {
            label: 'Delete Correction',
            icon: <Trash2 className="w-3.5 h-3.5" />,
            danger: true,
            onClick: () => commitGrading((g) => deleteGradingStackEntry(g, entry.id)),
          },
        ];
        return (
          <WorkspaceContextMenu
            x={rowMenu.x}
            y={rowMenu.y}
            title={entry.name}
            items={items}
            testId="color-stack-row-menu"
            onClose={() => setRowMenu(null)}
          />
        );
      })()}
    </div>
  );
});
