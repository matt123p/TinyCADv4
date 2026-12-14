import { useTranslation } from 'react-i18next';

/** Subscribe presentation-only components to runtime language changes. */
export function useUiTextLanguage(): void {
  useTranslation();
}
