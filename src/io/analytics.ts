import type { RemoteProvider } from './cloud/cloudSession';
import type { DesignExportFormat } from './designExports';

type FeatureEvent =
  | [name: 'simulation_requested', parameters: { simulation_type: 'spice' | 'xspice' }]
  | [name: 'bundled_example_opened', parameters: { example_group: string; example_id: string }]
  | [name: 'project_mode_entered']
  | [name: 'drawing_started']
  | [name: 'advanced_feature_used', parameters:
      | { feature_name: 'netlist_generation'; netlist_format: Exclude<DesignExportFormat, 'bom' | 'VHDL'> }
      | { feature_name: 'vhdl_export' | 'bill_of_materials' | 'auto_layout' | 'kicad_symbol_import' }]
  | [name: 'cloud_provider_used', parameters: { cloud_provider: RemoteProvider }];

let sendCommand: ((...args: unknown[]) => void) | undefined;

export function initializeGoogleAnalytics() {
  const analyticsId = process.env.GOOGLE_ANALYTICS_ID?.trim();
  if (!analyticsId || process.env.TARGET_SYSTEM === 'electron' || sendCommand)
    return;

  const analyticsWindow = window as Window & { dataLayer?: unknown[] };
  const dataLayer = analyticsWindow.dataLayer ??= [];
  sendCommand = function (..._args) {
    dataLayer.push(arguments);
  };
  sendCommand('js', new Date());
  sendCommand('config', analyticsId);

  const script = document.createElement('script');
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(analyticsId)}`;
  document.head.appendChild(script);
}

export function trackFeature(...[name, parameters]: FeatureEvent) {
  if (process.env.TARGET_SYSTEM !== 'web' || !sendCommand) return;
  sendCommand('event', name, {
    ...parameters,
    page_location: window.location.origin + window.location.pathname,
  });
}
