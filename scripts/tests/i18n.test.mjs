import { test } from 'node:test';
import { runRegression } from './run-regression.mjs';

test('presentation labels and canonical diagnostics follow language changes without altering values', async () => {
  await runRegression(`
    import assert from 'node:assert/strict';
    import i18next from 'i18next';
    import en from './src/i18n/locales/en/common';
    import de from './src/i18n/locales/de/common';
    import fr from './src/i18n/locales/fr/common';
    import catalog from './src/i18n/uiCatalog.json';
    import { uiText } from './src/i18n/uiText';
    import { measurementLabels } from './src/simulation/measurementPresentation';
    {
      assert.equal(uiText('Close {{value0}}', {value0: 'circuit.dsn'}), 'Close circuit.dsn');
      i18next.init({ initImmediate: false, lng: 'de', fallbackLng: 'en', resources: {
        en: {translation: en}, de: {translation: de}, fr: {translation: fr},
      }, interpolation: {escapeValue: false} });
      assert.equal(uiText('Branches'), i18next.t(catalog['Branches']));
      const german = measurementLabels.frequency;
      assert.equal(german, 'Frequenz');
      const diagnostic = 'Missing artwork for My & Your Part.';
      assert.equal(uiText(diagnostic), i18next.t(catalog['Missing artwork for {{value0}}.'], {value0: 'My & Your Part'}));
      assert.equal(diagnostic, 'Missing artwork for My & Your Part.');
      assert.equal(uiText('unexpected-provider-message /my/circuit.dsn'), 'unexpected-provider-message /my/circuit.dsn');
      i18next.changeLanguage('fr');
      assert.equal(measurementLabels.frequency, 'Fréquence');
      assert.notEqual(measurementLabels.frequency, german);
      assert.ok(uiText('Close {{value0}}', {value0: 'My & Your Part.dsn'}).includes('My & Your Part.dsn'));
      i18next.changeLanguage('en');
      assert.equal(measurementLabels.frequency, 'Frequency');
    }
  `);
});
