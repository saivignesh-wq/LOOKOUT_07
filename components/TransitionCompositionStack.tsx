import { memo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  Layers,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  addTransitionElement,
  deleteTransitionElement,
  duplicateTransitionElement,
  reorderTransitionElement,
  TRANSITION_ELEMENT_CATALOG,
  updateTransitionElement,
} from '../engine/crossWorkspaceLayers';
import type {
  TransitionConfig,
  TransitionElement,
  TransitionElementType,
} from '../engine/types';
import { WorkspaceContextMenu, type ContextMenuEntry } from './WorkspaceContextMenu';

interface TransitionCompositionStackProps {
  config: TransitionConfig;
  onChangeConfig: (updater: (prev: TransitionConfig) => TransitionConfig) => void;
}

const ELEMENT_SHORT_LABELS: Record<TransitionElementType, string> = {
  shape: 'SHP',
  mask: 'MSK',
  wipe: 'WIP',
  distortion: 'DST',
  blur: 'BLR',
  light: 'LGT',
  particle: 'PRT',
  text: 'TXT',
  color: 'CLR',
  motion: 'MOT',
  'audio-transition': 'AUD',
};

export const TransitionCompositionStack = memo(function TransitionCompositionStack({
  config,
  onChangeConfig,
}: TransitionCompositionStackProps) {
  const [selectedElementId, setSelectedElementId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [addMenu, setAddMenu] = useState<{ x: number; y: number } | null>(null);
  const [rowMenu, setRowMenu] = useState<{ x: number; y: number; el: TransitionElement } | null>(null);

  const elements = config.elements ?? [];
  const selectedEl = elements.find((e) => e.id === selectedElementId) ?? null;

  const handleAddElement = (type: TransitionElementType) => {
    const { config: nextConfig, element } = addTransitionElement(config, type);
    onChangeConfig(() => nextConfig);
    setSelectedElementId(element.id);
  };

  const addMenuItems: ContextMenuEntry[] = [
    { type: 'header', label: 'Add Transition Sub-Element' },
    ...TRANSITION_ELEMENT_CATALOG.map((item) => ({
      label: item.label,
      icon: <Plus className="w-3.5 h-3.5" />,
      onClick: () => handleAddElement(item.type),
    })),
  ];

  return (
    <div
      data-testid="transition-composition-stack"
      onContextMenu={(e) => {
        e.preventDefault();
        setRowMenu(null);
        setAddMenu({ x: e.clientX, y: e.clientY });
      }}
      className="flex flex-col h-full min-h-0 space-y-2"
    >
      <div className="flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <Layers className="w-3.5 h-3.5 text-[#A8AFB8] shrink-0" />
          <span className="text-[10.5px] font-semibold text-[#F1F2F4] truncate">
            Transition Stack ({elements.length + 1})
          </span>
        </div>
        <button
          type="button"
          data-testid="transition-add-element-btn"
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            setRowMenu(null);
            setAddMenu({ x: rect.left, y: rect.bottom + 6 });
          }}
          className="h-6 px-2 rounded-[7px] bg-[#242931] hover:bg-[#2F3641] border border-[#343B43] text-[10px] text-[#F1F2F4] flex items-center gap-1 cursor-pointer"
        >
          <Plus className="w-3 h-3" />
          <span>Add Element</span>
        </button>
      </div>

      {/* Parent Transition Base */}
      <div
        onClick={() => setSelectedElementId(null)}
        className={`rounded-lg px-2.5 py-2 border cursor-pointer transition-colors ${
          selectedElementId === null
            ? 'bg-[#232830] border-[#4B5563]'
            : 'bg-[#15181D] border-[#262B33] hover:border-[#343B43]'
        }`}
      >
        <div className="flex items-center justify-between gap-1">
          <span className="text-[11px] font-semibold text-[#F1F2F4]">Transition Base</span>
          <span className="px-1.5 py-0.5 rounded bg-[#101216] border border-[#2C323B] text-[9px] font-mono text-[#A8AFB8]">
            PARENT
          </span>
        </div>
        <p className="text-[9.5px] font-mono text-[#8B93A0] mt-0.5">
          {config.type} · {config.durationFrames}f · {config.easing ?? 'ease-in-out'}
        </p>
      </div>

      {/* Quick Sub-Element Chips */}
      <div className="flex flex-wrap gap-1">
        {(['light', 'blur', 'distortion', 'wipe', 'shape', 'particle', 'color', 'text'] as TransitionElementType[]).map(
          (type) => (
            <button
              key={type}
              type="button"
              data-testid={`transition-quick-add-${type}`}
              onClick={() => handleAddElement(type)}
              className="h-5 px-1.5 rounded bg-[#181B21] hover:bg-[#252B34] border border-[#2C323B] text-[9.5px] text-[#C5CCD6] hover:text-white cursor-pointer"
            >
              + {ELEMENT_SHORT_LABELS[type]}
            </button>
          )
        )}
      </div>

      {/* Ordered Sub-Elements List */}
      <div className="flex-1 min-h-0 overflow-y-auto space-y-1.5">
        {elements.length === 0 ? (
          <div className="p-2.5 rounded-lg bg-[#141619] border border-[#252A31] text-[10px] text-[#7c8591] text-center">
            Add sub-elements (Shape, Mask, Wipe, Distortion, Blur, Light, Particle, Colour, Motion, Audio) to compose a multi-layered transition.
          </div>
        ) : (
          elements.map((el, idx) => {
            const isSelected = selectedElementId === el.id;
            const endFrac = Math.min(1, el.startOffsetFrac + el.durationFrac);
            return (
              <div
                key={el.id}
                data-testid={`transition-element-${el.id}`}
                onClick={() => setSelectedElementId(el.id)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setSelectedElementId(el.id);
                  setAddMenu(null);
                  setRowMenu({ x: e.clientX, y: e.clientY, el });
                }}
                className={`rounded-lg px-2 py-1.5 border cursor-pointer transition-colors ${
                  isSelected
                    ? 'bg-[#232830] border-[#4B5563]'
                    : 'bg-[#171A20] border-[#262B33] hover:border-[#343B43]'
                } ${!el.enabled ? 'opacity-50' : ''}`}
              >
                <div className="flex items-center justify-between gap-1">
                  <div className="flex items-center gap-1.5 min-w-0 flex-1">
                    <span className="text-[8.5px] font-mono text-[#7c8591]">
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                    <span className="px-1 py-0.5 rounded bg-[#101216] border border-[#2C323B] text-[8.5px] font-mono text-[#A8AFB8] shrink-0">
                      {ELEMENT_SHORT_LABELS[el.type] ?? el.type.toUpperCase()}
                    </span>
                    {renamingId === el.id ? (
                      <input
                        type="text"
                        autoFocus
                        value={nameDraft}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => setNameDraft(e.target.value)}
                        onBlur={() => {
                          if (nameDraft.trim()) {
                            onChangeConfig((prev) =>
                              updateTransitionElement(prev, el.id, { name: nameDraft.trim() })
                            );
                          }
                          setRenamingId(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            if (nameDraft.trim()) {
                              onChangeConfig((prev) =>
                                updateTransitionElement(prev, el.id, { name: nameDraft.trim() })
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
                          setRenamingId(el.id);
                          setNameDraft(el.name);
                        }}
                        className="text-[10.5px] font-medium text-[#F1F2F4] truncate"
                      >
                        {el.name}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onChangeConfig((prev) =>
                          updateTransitionElement(prev, el.id, { enabled: !el.enabled })
                        );
                      }}
                      className="w-5 h-5 rounded hover:bg-white/10 flex items-center justify-center text-[#9BA3AE] hover:text-white cursor-pointer"
                    >
                      {el.enabled ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                    </button>
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={(e) => {
                        e.stopPropagation();
                        onChangeConfig((prev) => reorderTransitionElement(prev, idx, idx - 1));
                      }}
                      className="w-4 h-5 rounded hover:bg-white/10 flex items-center justify-center text-[#7c8591] hover:text-white disabled:opacity-25 cursor-pointer"
                    >
                      <ArrowUp className="w-2.5 h-2.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === elements.length - 1}
                      onClick={(e) => {
                        e.stopPropagation();
                        onChangeConfig((prev) => reorderTransitionElement(prev, idx, idx + 1));
                      }}
                      className="w-4 h-5 rounded hover:bg-white/10 flex items-center justify-center text-[#7c8591] hover:text-white disabled:opacity-25 cursor-pointer"
                    >
                      <ArrowDown className="w-2.5 h-2.5" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onChangeConfig((prev) => deleteTransitionElement(prev, el.id));
                        if (selectedElementId === el.id) setSelectedElementId(null);
                      }}
                      className="w-5 h-5 rounded hover:bg-red-500/20 flex items-center justify-center text-[#7c8591] hover:text-red-300 cursor-pointer"
                    >
                      <Trash2 className="w-2.5 h-2.5" />
                    </button>
                  </div>
                </div>
                <div className="mt-1 flex items-center justify-between text-[9px] font-mono text-[#7c8591]">
                  <span>
                    {Math.round(el.startOffsetFrac * 100)}%–{Math.round(endFrac * 100)}%
                  </span>
                  <span>Strength {Math.round(el.intensity * 100)}%</span>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Selected Sub-Element Independent Editor */}
      {selectedEl && (
        <div className="p-2.5 rounded-lg bg-[#14171D] border border-[#2C323B] space-y-2 text-[10px]">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-[#F1F2F4] truncate">{selectedEl.name} Controls</span>
            <span className="text-[9px] font-mono text-[#7c8591] uppercase">{selectedEl.type}</span>
          </div>
          <label className="flex items-center justify-between gap-2">
            <span className="text-[#9BA3AE] w-14">Intensity</span>
            <input
              type="range"
              min={0}
              max={1.5}
              step={0.02}
              value={selectedEl.intensity}
              onChange={(e) => {
                const v = parseFloat(e.target.value);
                onChangeConfig((prev) => updateTransitionElement(prev, selectedEl.id, { intensity: v }));
              }}
              className="lookout-slider flex-1"
            />
            <span className="font-mono text-[#D7DCE3] w-8 text-right">
              {Math.round(selectedEl.intensity * 100)}%
            </span>
          </label>
          <label className="flex items-center justify-between gap-2">
            <span className="text-[#9BA3AE] w-14">Start %</span>
            <input
              type="range"
              min={0}
              max={0.85}
              step={0.05}
              value={selectedEl.startOffsetFrac}
              onChange={(e) => {
                const v = parseFloat(e.target.value);
                onChangeConfig((prev) =>
                  updateTransitionElement(prev, selectedEl.id, { startOffsetFrac: v })
                );
              }}
              className="lookout-slider flex-1"
            />
            <span className="font-mono text-[#D7DCE3] w-8 text-right">
              {Math.round(selectedEl.startOffsetFrac * 100)}%
            </span>
          </label>
          <label className="flex items-center justify-between gap-2">
            <span className="text-[#9BA3AE] w-14">Dur %</span>
            <input
              type="range"
              min={0.1}
              max={1}
              step={0.05}
              value={selectedEl.durationFrac}
              onChange={(e) => {
                const v = parseFloat(e.target.value);
                onChangeConfig((prev) =>
                  updateTransitionElement(prev, selectedEl.id, { durationFrac: v })
                );
              }}
              className="lookout-slider flex-1"
            />
            <span className="font-mono text-[#D7DCE3] w-8 text-right">
              {Math.round(selectedEl.durationFrac * 100)}%
            </span>
          </label>
          {(selectedEl.type === 'light' ||
            selectedEl.type === 'shape' ||
            selectedEl.type === 'color' ||
            selectedEl.type === 'particle') && (
            <label className="flex items-center justify-between gap-2">
              <span className="text-[#9BA3AE] w-14">Tint</span>
              <input
                type="color"
                value={selectedEl.color ?? '#f8fafc'}
                onChange={(e) => {
                  const v = e.target.value;
                  onChangeConfig((prev) => updateTransitionElement(prev, selectedEl.id, { color: v }));
                }}
                className="h-5 w-12 rounded bg-transparent cursor-pointer"
              />
            </label>
          )}
          {selectedEl.type === 'text' && (
            <input
              type="text"
              value={selectedEl.textContent ?? ''}
              onChange={(e) => {
                const v = e.target.value;
                onChangeConfig((prev) =>
                  updateTransitionElement(prev, selectedEl.id, { textContent: v })
                );
              }}
              placeholder="Transition Title..."
              className="w-full h-6 px-2 rounded bg-[#101216] border border-[#2C323B] text-[10.5px] text-white"
            />
          )}
        </div>
      )}

      {addMenu && (
        <WorkspaceContextMenu
          x={addMenu.x}
          y={addMenu.y}
          title="Add Transition Element"
          items={addMenuItems}
          testId="transition-stack-add-menu"
          onClose={() => setAddMenu(null)}
        />
      )}

      {rowMenu && (() => {
        const el = rowMenu.el;
        const idx = elements.findIndex((item) => item.id === el.id);
        return (
          <WorkspaceContextMenu
            x={rowMenu.x}
            y={rowMenu.y}
            title={el.name}
            items={[
              {
                label: 'Rename Element',
                icon: <Edit3 className="w-3.5 h-3.5" />,
                onClick: () => {
                  setRenamingId(el.id);
                  setNameDraft(el.name);
                },
              },
              {
                label: 'Duplicate Element',
                icon: <Copy className="w-3.5 h-3.5" />,
                onClick: () =>
                  onChangeConfig((prev) => duplicateTransitionElement(prev, el.id).config),
              },
              {
                label: el.enabled ? 'Disable Element' : 'Enable Element',
                onClick: () =>
                  onChangeConfig((prev) =>
                    updateTransitionElement(prev, el.id, { enabled: !el.enabled })
                  ),
              },
              { type: 'divider' },
              {
                label: 'Move Up',
                icon: <ArrowUp className="w-3.5 h-3.5" />,
                disabled: idx <= 0,
                onClick: () => onChangeConfig((prev) => reorderTransitionElement(prev, idx, idx - 1)),
              },
              {
                label: 'Move Down',
                icon: <ArrowDown className="w-3.5 h-3.5" />,
                disabled: idx >= elements.length - 1,
                onClick: () => onChangeConfig((prev) => reorderTransitionElement(prev, idx, idx + 1)),
              },
              { type: 'divider' },
              {
                label: 'Delete Element',
                icon: <Trash2 className="w-3.5 h-3.5" />,
                danger: true,
                onClick: () => onChangeConfig((prev) => deleteTransitionElement(prev, el.id)),
              },
            ]}
            testId="transition-stack-row-menu"
            onClose={() => setRowMenu(null)}
          />
        );
      })()}
    </div>
  );
});
