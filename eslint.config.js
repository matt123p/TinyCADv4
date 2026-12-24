import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import { flatConfigs } from 'eslint-plugin-import-x';
import prettier from 'eslint-plugin-prettier/recommended';
import globals from 'globals';

export default defineConfig([
  js.configs.recommended,
  flatConfigs.recommended,
  {
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
    },
  },
  prettier,
]);
