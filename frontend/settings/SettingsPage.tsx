import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode, type CSSProperties } from 'react';
import { appearance, pingAppearance, defaults, presets, refreshIntervals, type Corner, type Settings } from '../config';
import { fontChoices } from '../fonts';
import { loadFont } from '../runtime/fonts';
import { languages, translate, type Language, type TranslationKey } from '../i18n';
import type { SettingsController } from '../runtime/types';
import css from './style.generated';
import { Select } from './Select';
import { version } from '../version';

const sections = ['general', 'appearance', 'position', 'ping', 'presets', 'language', 'about'] as const;
type Section = typeof sections[number];
const corners: readonly Corner[] = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];
const cornerKeys: Record<Corner, TranslationKey> = {
  'top-left': 'position.topLeft', 'top-right': 'position.topRight',
  'bottom-left': 'position.bottomLeft', 'bottom-right': 'position.bottomRight',
};
const presetKeys: Record<string, readonly [TranslationKey, TranslationKey]> = {
  Minimal: ['presets.minimal', 'presets.minimalDescription'],
  Classic: ['presets.classic', 'presets.classicDescription'],
  Compact: ['presets.compact', 'presets.compactDescription'],
  Readable: ['presets.readable', 'presets.readableDescription'],
};
const appearanceKeys: readonly (keyof Settings)[] = [
  'color', 'fontSize', 'fontFamily', 'fontWeight', 'opacity', 'letterSpacing', 'backgroundEnabled',
  'backgroundColor', 'backgroundOpacity', 'radius', 'paddingX', 'paddingY', 'shadow', 'highContrast', 'showUnit',
];

function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange(value: boolean): void }) {
  const id = useId();
  return <div className="fps-row"><label htmlFor={id}><span>{label}</span>{hint && <small>{hint}</small>}</label><input id={id} className="fps-toggle" role="switch" type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /></div>;
}
function Range({ label, value, min, max, step = 1, unit = '', disabled = false, onChange }: { label: string; value: number; min: number; max: number; step?: number; unit?: string; disabled?: boolean; onChange(value: number): void }) {
  const id = useId();
  return <div className={`fps-range${disabled ? ' fps-muted-control' : ''}`}><div><label htmlFor={id}>{label}</label><output htmlFor={id}>{Math.round(value * 100) / 100}{unit}</output></div><input id={id} type="range" min={min} max={max} step={step} value={value} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))} /></div>;
}
function Color({ label, value, disabled, onChange }: { label: string; value: string; disabled?: boolean; onChange(value: string): void }) {
  const id = useId();
  return <div className="fps-row"><label htmlFor={id}>{label}</label><div className="fps-color"><span>{value.toUpperCase()}</span><input id={id} type="color" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} /></div></div>;
}
function Group({ title, children }: { title?: string; children: ReactNode }) { return <section className="fps-group">{title && <h3>{title}</h3>}{children}</section>; }
function LabelPart({ visible, part, children }: { visible: boolean; part: 'fps-unit' | 'ping-prefix' | 'ping-unit'; children: ReactNode }) {
  return <span className="fps-label-part" data-label={part} data-visible={visible} aria-hidden={!visible}><span>{children}</span></span>;
}

export function SettingsPage({ controller }: { controller: SettingsController }) {
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const [section, setSection] = useState<Section>('general');
  const shell = useRef<HTMLDivElement>(null);
  const s = state.settings;
  const set = controller.update;
  const t = (key: TranslationKey, params?: Record<string, string | number>) => translate(s.language, key, params);
  const px = ` ${t('common.px')}`;
  const fonts = fontChoices.map(({ value, label }) => ({ value, label }));
  useEffect(() => {
    const doc = shell.current?.ownerDocument;
    if (!doc) return;
    void loadFont(doc, s.fontFamily);
    if (s.pingEnabled) void loadFont(doc, s.pingFontFamily);
  }, [s.fontFamily, s.pingFontFamily, s.pingEnabled]);
  const positionStyle: CSSProperties = {
    [s.corner.startsWith('bottom') ? 'bottom' : 'top']: `${Math.min(32, s.offsetY / 4 + 8)}px`,
    [s.corner.endsWith('right') ? 'right' : 'left']: `${Math.min(32, s.offsetX / 4 + 8)}px`,
  };
  const previewStyle: CSSProperties = {
    ...positionStyle,
    display: 'inline-flex', flexDirection: s.pingLayout === 'inline' ? 'row' : s.pingLayout === 'above' ? 'column-reverse' : 'column',
    alignItems: s.pingLayout === 'inline' ? 'center' : s.corner.endsWith('right') ? 'flex-end' : 'flex-start', gap: `${s.pingGap}px`,
  };
  const statusHeading: TranslationKey = state.phase === 'live' ? 'general.live' : state.phase === 'error' ? 'general.error' : state.phase === 'preview' ? 'general.preview' : 'general.status';
  const statusMessage = state.messageKey ? t(state.messageKey, state.messageArgs) : state.message;
  const pingStatus = state.ping?.status ?? (s.pingEnabled ? 'waiting' : 'disabled');
  const access = s.enabled && !s.hidden && s.showFps && state.access?.applicable ? state.access : undefined;
  const setupAvailable = access?.state === 'setupRequired' && !!controller.setupAccess;
  const restartRequired = access?.state === 'restartRequired';
  const diagnosticArgs = state.fps?.status === 'error' && state.fps.messageArgs ? state.fps.messageArgs : state.messageArgs;
  const diagnosticCode = access?.setupError || diagnosticArgs?.code || access?.error;
  const diagnosticStage = diagnosticArgs?.stage;
  const diagnosticDetail = typeof diagnosticArgs?.detail === 'string' ? diagnosticArgs.detail.trim() : '';
  const hasDetails = !!diagnosticCode || !!diagnosticStage || !!diagnosticDetail;

  return <div className="fps-shell" ref={shell} lang={s.language}><div className="fps-settings">
    <style>{css}</style>
    <aside className="fps-sidebar">
      <div className="fps-brand"><span className="fps-brand-icon" aria-hidden="true">F<span>+</span></span><div>FPS Overlay+</div></div>
      <nav aria-label={t('nav.label')}>{sections.map((item) => <button key={item} className={section === item ? 'active' : ''} aria-current={section === item ? 'page' : undefined} onClick={() => setSection(item)}>{t(`nav.${item}`)}</button>)}</nav>
      <div className="fps-sidebar-footer">{t('common.version', { version })}</div>
    </aside>
    <div className="fps-workspace">
      <header className="fps-page-header"><div><p>FPS Overlay+</p><h1>{t(`nav.${section}`)}</h1></div><span className="fps-save-state" role="status">{t(state.saving ? 'common.saving' : 'common.saved')}</span></header>
      <div className="fps-columns">
        <main className="fps-controls">
          {section === 'general' && <>
            <Group>
              <Toggle label={t('general.enable')} checked={s.enabled} onChange={(enabled) => set({ enabled })} />
              <Toggle label={t('general.hide')} hint={t('general.hideHint')} checked={s.hidden} onChange={(hidden) => set({ hidden })} />
              <Toggle label={t('general.showFps')} checked={s.showFps} onChange={(showFps) => set({ showFps })} />
              <Toggle label={t('general.showUnit')} checked={s.showUnit} onChange={(showUnit) => set({ showUnit })} />
              <Toggle label={t('general.highContrast')} hint={t('general.highContrastHint')} checked={s.highContrast} onChange={(highContrast) => set({ highContrast })} />
            </Group>
            <Group title={t('general.game')}>
              <output className="fps-game-name" aria-label={t('general.currentGame')}>{state.game?.name || t('general.noGame')}</output>
              <p className="fps-hint">{t('general.gameHint')}</p>
              <Select label={t('general.refresh')} value={s.updateMs} options={refreshIntervals.map((interval) => ({ value: interval, label: `${interval} ${t('common.ms')}` }))} onChange={(updateMs) => set({ updateMs })} />
            </Group>
            <div className={`fps-runtime fps-runtime-${state.phase}`} role="status"><span className="fps-status-dot" aria-hidden="true" /><div><strong>{t(statusHeading)}</strong><p>{statusMessage}</p>
              {state.fps && <dl className="fps-metric-status">
                {s.showFps && <div><dt>FPS</dt><dd>{t(`fps.status.${state.fps.status}`)}</dd></div>}
                {s.pingEnabled && <div><dt>{t('ping.label')}</dt><dd>{t(`ping.status.${pingStatus}`)}{pingStatus === 'live' && state.ping?.value !== undefined ? ` · ${Math.round(state.ping.value)} ${t('common.ms')}` : ''}</dd></div>}
              </dl>}
              {setupAvailable && <button disabled={access.busy} onClick={controller.setupAccess}>{t(access.busy ? 'access.settingUp' : 'access.setup')}</button>}
              {state.phase === 'error' && !setupAvailable && !restartRequired && !access?.busy && <button onClick={controller.retry}>{t('general.retry')}</button>}
              {hasDetails && <details className="fps-runtime-details"><summary>{t('access.details')}</summary><dl>
                {!!diagnosticCode && <div><dt>{t('access.code')}</dt><dd>{diagnosticCode}</dd></div>}
                {!!diagnosticStage && <div><dt>{t('access.stage')}</dt><dd>{t(diagnosticStage === 'process' ? 'access.stage.process' : diagnosticStage === 'etw' ? 'access.stage.etw' : 'access.stage.unknown')}</dd></div>}
                {!!diagnosticDetail && <div><dt>{t('access.detail')}</dt><dd>{diagnosticDetail}</dd></div>}
              </dl></details>}</div></div>
          </>}
          {section === 'appearance' && <>
            <Group title={t('appearance.text')}>
              <Color label={t('appearance.color')} value={s.color} disabled={s.highContrast} onChange={(color) => set({ color })} />
              <Select label={t('appearance.font')} value={s.fontFamily} options={fonts} onChange={(fontFamily) => set({ fontFamily })} />
              <p className="fps-hint">{t('appearance.fontHint')}</p>
              <Range label={t('appearance.size')} value={s.fontSize} min={12} max={64} unit={px} onChange={(fontSize) => set({ fontSize })} />
              <Range label={t('appearance.weight')} value={s.fontWeight} min={400} max={800} step={100} onChange={(fontWeight) => set({ fontWeight })} />
              <Range label={t('appearance.opacity')} value={s.opacity * 100} min={15} max={100} unit="%" onChange={(value) => set({ opacity: value / 100 })} />
              <Range label={t('appearance.spacing')} value={s.letterSpacing} min={-1} max={5} step={0.25} unit={px} onChange={(letterSpacing) => set({ letterSpacing })} />
              <Toggle label={t('appearance.shadow')} checked={s.shadow} onChange={(shadow) => set({ shadow })} />
            </Group>
            <Group title={t('appearance.background')}>
              <Toggle label={t('appearance.showBackground')} checked={s.backgroundEnabled} onChange={(backgroundEnabled) => set({ backgroundEnabled })} />
              <Color label={t('appearance.backgroundColor')} value={s.backgroundColor} disabled={!s.backgroundEnabled || s.highContrast} onChange={(backgroundColor) => set({ backgroundColor })} />
              <Range label={t('appearance.backgroundOpacity')} value={s.backgroundOpacity * 100} min={0} max={100} step={5} unit="%" disabled={!s.backgroundEnabled || s.highContrast} onChange={(value) => set({ backgroundOpacity: value / 100 })} />
              <Range label={t('appearance.radius')} value={s.radius} min={0} max={24} unit={px} onChange={(radius) => set({ radius })} />
              <Range label={t('appearance.paddingX')} value={s.paddingX} min={0} max={24} unit={px} onChange={(paddingX) => set({ paddingX })} />
              <Range label={t('appearance.paddingY')} value={s.paddingY} min={0} max={20} unit={px} onChange={(paddingY) => set({ paddingY })} />
            </Group>
          </>}
          {section === 'position' && <>
            <Group title={t('position.corner')}><div className="fps-corners">{corners.map((corner) => <button key={corner} aria-pressed={s.corner === corner} className={s.corner === corner ? 'selected' : ''} onClick={() => set({ corner })}><span className={`fps-corner-glyph ${corner}`} aria-hidden="true" />{t(cornerKeys[corner])}</button>)}</div></Group>
            <Group title={t('position.offsets')}>
              <Range label={t('position.horizontal')} value={s.offsetX} min={0} max={300} step={2} unit={px} onChange={(offsetX) => set({ offsetX })} />
              <Range label={t('position.vertical')} value={s.offsetY} min={0} max={300} step={2} unit={px} onChange={(offsetY) => set({ offsetY })} />
              <p className="fps-hint">{t('position.hint')}</p>
            </Group>
          </>}
          {section === 'ping' && <>
            <Group>
              <Toggle label={t('ping.enable')} hint={t('ping.enableHint')} checked={s.pingEnabled} onChange={(pingEnabled) => set({ pingEnabled })} />
              <p className="fps-hint">{t('ping.hint')}</p>
              <Toggle label={t('ping.showLabel')} checked={s.pingShowLabel} onChange={(pingShowLabel) => set({ pingShowLabel })} />
              <Toggle label={t('ping.showUnit')} checked={s.pingShowUnit} onChange={(pingShowUnit) => set({ pingShowUnit })} />
              <Select label={t('ping.layout')} value={s.pingLayout} options={(['above', 'below', 'inline'] as const).map((value) => ({ value, label: t(`ping.${value}`) }))} onChange={(pingLayout) => set({ pingLayout })} />
              <Range label={t('ping.gap')} value={s.pingGap} min={0} max={32} unit={px} onChange={(pingGap) => set({ pingGap })} />
            </Group>
            <Group title={t('ping.text')}>
              <Color label={t('ping.color')} value={s.pingColor} disabled={s.highContrast} onChange={(pingColor) => set({ pingColor })} />
              <Select label={t('appearance.font')} value={s.pingFontFamily} options={fonts} onChange={(pingFontFamily) => set({ pingFontFamily })} />
              <Range label={t('appearance.size')} value={s.pingFontSize} min={12} max={64} unit={px} onChange={(pingFontSize) => set({ pingFontSize })} />
              <Range label={t('appearance.weight')} value={s.pingFontWeight} min={400} max={800} step={100} onChange={(pingFontWeight) => set({ pingFontWeight })} />
              <Range label={t('appearance.opacity')} value={s.pingOpacity * 100} min={15} max={100} unit="%" onChange={(value) => set({ pingOpacity: value / 100 })} />
            </Group>
            <div className={`fps-runtime fps-runtime-${pingStatus}`} role="status"><span className="fps-status-dot" aria-hidden="true" /><div><strong>{t('ping.status')}</strong><p>{t(`ping.status.${pingStatus}`)}{pingStatus === 'live' && state.ping?.value !== undefined ? ` · ${Math.round(state.ping.value)} ${t('common.ms')}` : ''}</p></div></div>
          </>}
          {section === 'presets' && <>
            <div className="fps-presets">{presets.map((preset) => {
              const [name, description] = presetKeys[preset.name];
              const apply = () => set(Object.fromEntries(Object.entries(preset.settings).filter(([key]) => appearanceKeys.includes(key as keyof Settings))) as Partial<Settings>);
              return <button key={preset.name} onClick={apply}><span className="fps-preset-sample" style={appearance({ ...defaults, ...preset.settings }) as CSSProperties}>144{preset.settings.showUnit ? ' FPS' : ''}</span><strong>{t(name)}</strong><small>{t(description)}</small></button>;
            })}</div>
            <button className="fps-reset" onClick={() => set({ ...defaults, enabled: false, language: s.language })}>{t('presets.reset')}</button><p className="fps-hint">{t('presets.resetHint')}</p>
          </>}
          {section === 'language' && <Group title={t('language.title')}>
            <div className="fps-languages">{languages.map((language: Language) => <button key={language} lang={language} aria-pressed={s.language === language} className={s.language === language ? 'selected' : ''} onClick={() => set({ language })}><span>{language === 'en' ? t('language.english') : t('language.russian')}</span><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3 8 3 3 7-7" /></svg></button>)}</div>
            <p className="fps-hint">{t('language.hint')}</p>
          </Group>}
          {section === 'about' && <>
            <div className="fps-about-brand">FPS Overlay<span>+</span></div>
            <Group title={t('common.version', { version })}><p>{t('about.description')}</p><p>{t('about.frames')}</p></Group>
            <Group title={t('about.operation')}><p>{t('about.refresh')}</p><p>{t('about.overlay')}</p></Group>
            <p className="fps-hint">{t('about.measurement')}</p>
          </>}
        </main>
        <aside className="fps-preview-column" aria-label={t('preview.label')}>
          <div className="fps-preview-heading"><h2>{t('preview.title')}</h2><span>{[s.showFps ? '144 FPS' : '', s.pingEnabled ? `42 ${t('common.ms')}` : ''].filter(Boolean).join(' · ')}</span></div>
          <div className="fps-preview-screen"><div className="fps-preview-grid" aria-hidden="true" /><div className="fps-crosshair" aria-hidden="true" />{!s.hidden && (s.showFps || s.pingEnabled) && <span className="fps-preview-counter" style={previewStyle}>{s.showFps && <span className="fps-preview-fps" style={appearance(s) as CSSProperties}><span className="fps-preview-value" data-value="fps">144</span><LabelPart visible={s.showUnit} part="fps-unit">{' FPS'}</LabelPart></span>}{s.pingEnabled && <span className="fps-preview-ping" style={pingAppearance(s) as CSSProperties}><LabelPart visible={s.pingShowLabel} part="ping-prefix">{`${t('ping.label')} `}</LabelPart><span className="fps-preview-value" data-value="ping">42</span><LabelPart visible={s.pingShowUnit} part="ping-unit">{` ${t('common.ms')}`}</LabelPart></span>}</span>}<span className="fps-preview-watermark">{t('preview.watermark')}</span></div>
          <p className="fps-preview-note">{t('preview.note')}</p>
          <dl className="fps-preview-details"><div><dt>{t('preview.position')}</dt><dd>{t(cornerKeys[s.corner])}</dd></div><div><dt>{t('preview.refresh')}</dt><dd>{s.updateMs} {t('common.ms')}</dd></div><div><dt>{t('preview.background')}</dt><dd>{t(s.backgroundEnabled || s.highContrast ? 'common.on' : 'common.off')}</dd></div></dl>
        </aside>
      </div>
    </div>
  </div></div>;
}
