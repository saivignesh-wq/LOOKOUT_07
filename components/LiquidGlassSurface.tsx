import { memo, type HTMLAttributes, type ReactNode } from 'react';

export type GlassSurfaceVariant =
  | 'workspace'
  | 'floating'
  | 'inspector'
  | 'toolbar'
  | 'context'
  | 'modal'
  | 'selection'
  | 'control'
  | 'liquid-nav'
  // Backward-compatible aliases
  | 'panel'
  | 'surface'
  | 'nav';

interface LiquidGlassSurfaceProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
  /** Retained for API compatibility */
  magnify?: boolean;
  /** Surface tier: solid graphite for core stage, ultra-subtle 95%/4px dark graphite glass for inspector & floating menus */
  variant?: GlassSurfaceVariant;
}

const VARIANT_CLASS_MAP: Record<GlassSurfaceVariant, string> = {
  'liquid-nav': 'liquid-glass-nav',
  workspace: 'studio-panel',
  panel: 'studio-panel',
  floating: 'studio-floating',
  inspector: 'panel-subtle-glass',
  toolbar: 'glass-toolbar',
  nav: 'glass-toolbar',
  context: 'modular-context-menu',
  modal: 'modular-modal',
  selection: 'modular-selection',
  control: 'graphite-btn',
  surface: 'graphite-btn',
};

/**
 * LOOKOUT Advanced Industrial Graphite Container.
 * Keeps the industrial dark graphite design dominant with ultra-subtle dark graphite glass
 * restricted strictly to floating menus, popovers, modals, and contextual side panels.
 */
export const LiquidGlassSurface = memo(function LiquidGlassSurface({
  children,
  magnify: _magnify = false,
  variant = 'floating',
  className = '',
  ...rest
}: LiquidGlassSurfaceProps) {
  const variantClass = VARIANT_CLASS_MAP[variant] ?? 'studio-floating';

  return (
    <div className={`${variantClass} ${className}`} {...rest}>
      {children}
    </div>
  );
});
