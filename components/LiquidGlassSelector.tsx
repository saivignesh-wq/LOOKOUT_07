import {
  createElement,
  isValidElement,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react';

export interface GlassOption<T extends string = string> {
  id: T;
  label: string;
  shortLabel?: string;
  icon?: ReactNode | ComponentType<{ className?: string }>;
  title?: string;
  testId?: string;
  disabled?: boolean;
  badge?: string | number;
  hideLabelBelow?: 'sm' | 'md' | 'lg' | 'xl' | '2xl';
}

export type LiquidGlassOption<T extends string = string> = GlassOption<T>;

interface LiquidGlassSegmentedControlProps<T extends string> {
  options: readonly GlassOption<T>[];
  value: T;
  onChange: (next: T) => void;
  ariaLabel: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  variant?: 'default' | 'compact' | 'primary' | 'toolbar' | 'unified';
  fullWidth?: boolean;
  className?: string;
  testId?: string;
  capsuleTestId?: string;
  showLabels?: 'always' | 'responsive' | 'never';
}

const SIZE_CLASSES: Record<'xs' | 'sm' | 'md' | 'lg', { track: string; item: string; icon: string }> = {
  xs: { track: 'h-7 p-[2px]', item: 'h-6 px-2.5 text-[10.5px] gap-1.5', icon: 'w-3.5 h-3.5' },
  sm: { track: 'h-8 p-[2px]', item: 'h-7 px-3 text-[11.5px] gap-1.5', icon: 'w-[15px] h-[15px]' },
  md: { track: 'h-9 p-[2px]', item: 'h-8 px-3.5 text-[12px] gap-1.5', icon: 'w-4 h-4' },
  lg: { track: 'h-10 p-[2px]', item: 'h-9 px-4 text-[12.5px] gap-2', icon: 'w-4 h-4' },
};

function renderOptionIcon(
  rawIcon: GlassOption['icon'],
  iconClass: string
): ReactNode {
  if (!rawIcon) return null;
  if (isValidElement(rawIcon)) return rawIcon;
  if (
    typeof rawIcon === 'function' ||
    (typeof rawIcon === 'object' && rawIcon !== null && '$$typeof' in rawIcon)
  ) {
    return createElement(rawIcon as ComponentType<{ className?: string }>, {
      className: `${iconClass} shrink-0`,
    });
  }
  return null;
}

/**
 * Unified Floating Transparent Curved Navigation Control.
 * Renders all options inside ONE continuous curved smoked-glass bar with zero individual button boxes
 * and zero bottom underlines. Active state is highlighted via an internal translucent surface shift
 * and bright active icon clarity.
 */
function LiquidGlassSegmentedControlInner<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  size = 'sm',
  variant = 'default',
  fullWidth = false,
  className = '',
  testId,
  capsuleTestId,
  showLabels = 'always',
}: LiquidGlassSegmentedControlProps<T>) {
  const trackRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const [capsule, setCapsule] = useState<{ x: number; w: number; ready: boolean }>({
    x: 0,
    w: 0,
    ready: false,
  });

  const measureCapsule = useCallback(() => {
    const track = trackRef.current;
    const activeBtn = itemRefs.current.get(value);
    if (!track || !activeBtn) {
      setCapsule((prev) => (prev.ready ? { ...prev, ready: false } : prev));
      return;
    }
    const x = activeBtn.offsetLeft;
    const w = activeBtn.offsetWidth;
    setCapsule((prev) =>
      prev.ready && Math.abs(prev.x - x) < 0.5 && Math.abs(prev.w - w) < 0.5
        ? prev
        : { x, w, ready: true }
    );
  }, [value]);

  useLayoutEffect(() => {
    measureCapsule();
  }, [measureCapsule, options.length, size, fullWidth]);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    let rafId = 0;
    const schedule = () => {
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        measureCapsule();
      });
    };
    const ro = new ResizeObserver(schedule);
    ro.observe(track);
    window.addEventListener('resize', schedule);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', schedule);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [measureCapsule]);

  const sz = SIZE_CLASSES[size];
  const isPrimaryNav = variant === 'primary';
  const isCompact = variant === 'compact' || size === 'xs';
  const isEmbeddedToolbar = variant === 'toolbar';

  const hideClsMap: Record<NonNullable<GlassOption['hideLabelBelow']>, string> = {
    sm: 'hidden sm:inline',
    md: 'hidden md:inline',
    lg: 'hidden lg:inline',
    xl: 'hidden xl:inline',
    '2xl': 'hidden 2xl:inline',
  };

  return (
    <div
      ref={trackRef}
      role="tablist"
      aria-label={ariaLabel}
      data-testid={testId}
      className={`unified-tool-strip ${
        isPrimaryNav ? 'liquid-glass-nav rounded-[14px]' : 'lookout-pill-nav rounded-[12px]'
      } ${isEmbeddedToolbar ? 'industrial-tool-nav' : 'curved-nav-glass'} ${
        isCompact ? 'lookout-pill-nav-compact' : ''
      } ${sz.track} ${
        fullWidth ? 'flex w-full' : 'inline-flex'
      } items-center relative select-none shrink-0 ${className}`}
    >
      {/* Internal Translucent Active-State Highlight (zero bottom underline) */}
      <div
        aria-hidden="true"
        data-testid={capsuleTestId ?? (testId ? `${testId}-capsule` : undefined)}
        className="lookout-pill-capsule"
        style={
          {
            '--pill-x': `${capsule.x}px`,
            '--pill-w': `${capsule.w}px`,
            opacity: capsule.ready && capsule.w > 0 ? 1 : 0,
          } as React.CSSProperties
        }
      />

      {options.map((opt) => {
        const isActive = opt.id === value;
        const iconNode = renderOptionIcon(opt.icon, sz.icon);
        const labelVisibility =
          opt.hideLabelBelow
            ? hideClsMap[opt.hideLabelBelow]
            : showLabels === 'responsive'
              ? 'hidden xl:inline'
              : '';

        return (
          <button
            key={opt.id}
            ref={(el) => {
              if (el) itemRefs.current.set(opt.id, el);
              else itemRefs.current.delete(opt.id);
            }}
            type="button"
            role="tab"
            aria-selected={isActive}
            disabled={opt.disabled}
            data-testid={opt.testId}
            title={opt.title ?? opt.label}
            onClick={() => {
              if (!opt.disabled && opt.id !== value) onChange(opt.id);
            }}
            className={`lookout-pill-item ${sz.item} ${
              fullWidth ? 'flex-1' : ''
            } inline-flex items-center justify-center whitespace-nowrap cursor-pointer ${
              isActive ? 'text-[#FFFFFF] font-semibold' : 'text-[#A8AFB8] hover:text-[#F1F2F4]'
            }`}
          >
            {iconNode && (
              <span
                className={`inline-flex items-center justify-center shrink-0 transition-colors ${
                  isActive ? 'text-[#FFFFFF] unified-icon-active' : 'text-[#A8AFB8]'
                }`}
              >
                {iconNode}
              </span>
            )}
            {showLabels !== 'never' && (
              <span className={labelVisibility}>
                {opt.shortLabel ?? opt.label}
              </span>
            )}
            {opt.badge !== undefined && opt.badge !== 0 && (
              <span className="ml-0.5 text-[9.5px] font-mono tabular-nums opacity-75">
                {opt.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export const LiquidGlassSegmentedControl = memo(
  LiquidGlassSegmentedControlInner
) as typeof LiquidGlassSegmentedControlInner;

/**
 * Unboxed Unified Action/Toggle Item for continuous toolbars.
 * Avoids rectangular bordered boxes; highlights cleanly with subtle surface shift + thin indicator.
 */
interface LiquidGlassToggleButtonProps {
  active: boolean;
  onClick: () => void;
  title?: string;
  ariaLabel?: string;
  disabled?: boolean;
  size?: 'xs' | 'sm';
  className?: string;
  children: ReactNode;
  'data-testid'?: string;
}

export const LiquidGlassToggleButton = memo(function LiquidGlassToggleButton({
  active,
  onClick,
  title,
  ariaLabel,
  disabled = false,
  size = 'sm',
  className = '',
  children,
  'data-testid': testId,
}: LiquidGlassToggleButtonProps) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-pressed={active}
      aria-label={ariaLabel}
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={`unified-tool-item ${
        size === 'xs' ? 'h-6 px-2 text-[10.5px]' : 'h-7 px-2.5 text-[11px]'
      } inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
        active
          ? 'unified-tool-item-active text-[#FFFFFF] font-semibold'
          : 'text-[#A8AFB8] hover:text-[#F1F2F4] hover:bg-white/[0.05]'
      } ${disabled ? 'opacity-35 cursor-not-allowed' : ''} ${className}`}
    >
      {children}
    </button>
  );
});

interface LiquidGlassActionButtonProps {
  onClick?: () => void;
  title?: string;
  'aria-label'?: string;
  disabled?: boolean;
  size?: 'xs' | 'sm';
  className?: string;
  children: ReactNode;
  'data-testid'?: string;
  type?: 'button' | 'submit';
}

export const LiquidGlassActionButton = memo(function LiquidGlassActionButton({
  onClick,
  title,
  'aria-label': ariaLabel,
  disabled = false,
  size = 'sm',
  className = '',
  children,
  'data-testid': testId,
  type = 'button',
}: LiquidGlassActionButtonProps) {
  return (
    <button
      type={type}
      data-testid={testId}
      aria-label={ariaLabel}
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={`graphite-btn ${
        size === 'xs' ? 'h-6 px-2 text-[10.5px]' : 'h-8 px-2.5 text-[11.5px]'
      } inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer font-medium ${className}`}
    >
      {children}
    </button>
  );
});

/**
 * Unified Continuous Action Strip for quick tool actions (Add Shape, Crop Presets, Mask Modes, Track Forward/Back).
 * Groups related controls inside ONE floating transparent curved container with zero individual button boxes.
 */
export interface UnifiedActionItem {
  id: string;
  label: string;
  icon?: ReactNode | ComponentType<{ className?: string }>;
  active?: boolean;
  disabled?: boolean;
  title?: string;
  testId?: string;
  onClick: () => void;
}

interface UnifiedActionStripProps {
  items: UnifiedActionItem[];
  ariaLabel: string;
  size?: 'xs' | 'sm';
  wrap?: boolean;
  embedded?: boolean;
  className?: string;
  testId?: string;
}

export const UnifiedActionStrip = memo(function UnifiedActionStrip({
  items,
  ariaLabel,
  size = 'xs',
  wrap = false,
  embedded = false,
  className = '',
  testId,
}: UnifiedActionStripProps) {
  const iconCls = size === 'xs' ? 'w-3.5 h-3.5' : 'w-4 h-4';
  const itemCls = size === 'xs' ? 'h-6 px-2 text-[10.5px] gap-1' : 'h-7 px-2.5 text-[11px] gap-1.5';

  return (
    <div
      role="toolbar"
      aria-label={ariaLabel}
      data-testid={testId}
      className={`${
        embedded ? 'inline-flex' : 'unified-action-strip curved-nav-glass inline-flex'
      } ${wrap ? 'flex-wrap' : 'flex-nowrap overflow-x-auto'} items-center gap-[1px] ${
        embedded ? 'p-0' : 'p-[2px]'
      } ${className}`}
    >
      {items.map((item) => {
        const iconNode = renderOptionIcon(item.icon, iconCls);
        return (
          <button
            key={item.id}
            type="button"
            data-testid={item.testId}
            aria-pressed={item.active !== undefined ? item.active : undefined}
            disabled={item.disabled}
            title={item.title ?? item.label}
            onClick={item.onClick}
            className={`unified-tool-item ${itemCls} inline-flex items-center justify-center whitespace-nowrap cursor-pointer transition-colors ${
              item.active
                ? 'unified-tool-item-active text-[#FFFFFF] font-semibold'
                : 'text-[#A8AFB8] hover:text-[#F1F2F4] hover:bg-white/[0.05]'
            } ${item.disabled ? 'opacity-35 cursor-not-allowed' : ''}`}
          >
            {iconNode && (
              <span className={item.active ? 'text-[#FFFFFF] unified-icon-active' : 'text-[#A8AFB8]'}>
                {iconNode}
              </span>
            )}
            <span>{item.label}</span>
          </button>
        );
      })}
    </div>
  );
});
