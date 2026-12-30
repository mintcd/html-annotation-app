import { defineConfig, globalIgnores } from 'eslint/config';
import next from '@next/eslint-plugin-next';
import importPlugin from 'eslint-plugin-import';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig([
  globalIgnores([
    '.next/**',
    '.vinext/**',
    '.wrangler/**',
    'build/**',
    'coverage/**',
    'dist/**',
    'node_modules/**',
    'out/**',
    'app/api/**',
    'components/design-system/**',
    'components/text-editor/**',
    'hooks/**',
    'public/sw.js',
    'worker-configuration.d.ts',
    '*.tsbuildinfo',
    'next-env.d.ts',
  ]),
  {
    name: 'annotation/react-and-vinext',
    files: ['**/*.{js,jsx,mjs,ts,tsx,mts,cts}'],
    plugins: {
      react,
      'react-hooks': reactHooks,
      import: importPlugin,
      'jsx-a11y': jsxA11y,
      '@next/next': next,
    },
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        sourceType: 'module',
        ecmaFeatures: { jsx: true },
      },
      globals: { ...globals.browser, ...globals.node },
    },
    settings: {
      react: { version: 'detect' },
      'import/parsers': {
        '@typescript-eslint/parser': ['.ts', '.mts', '.cts', '.tsx', '.d.ts'],
      },
      'import/resolver': {
        node: { extensions: ['.js', '.jsx', '.ts', '.tsx'] },
        typescript: { alwaysTryTypes: true },
      },
    },
    rules: {
      ...react.configs.recommended.rules,
      ...reactHooks.configs.recommended.rules,
      ...next.configs['core-web-vitals'].rules,
      'import/no-anonymous-default-export': 'warn',
      'react/no-unknown-property': 'off',
      'react/react-in-jsx-scope': 'off',
      'react/prop-types': 'off',
      'jsx-a11y/alt-text': ['warn', { elements: ['img'], img: ['Image'] }],
      'jsx-a11y/aria-props': 'warn',
      'jsx-a11y/aria-proptypes': 'warn',
      'jsx-a11y/aria-unsupported-elements': 'warn',
      'jsx-a11y/role-has-required-aria-props': 'warn',
      'jsx-a11y/role-supports-aria-props': 'warn',
      'react/jsx-no-target-blank': 'off',
    },
  },
  ...tseslint.configs.recommended,
  {
    name: 'annotation/fcis-pure-core',
    files: ['src/core/**/*.{ts,tsx,mts,cts}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['react', 'react-*', 'next', 'next/*', 'cloudflare:*'], message: 'src/core/ is the pure Functional Core and must not import framework or platform runtime modules.' },
            { group: ['@/src/browser/*', '**/browser/*', '@/src/server/*', '**/server/*', '@/src/sync/*', '**/sync/*', '@/src/plugins/*', '**/plugins/*', '@/components/*', '**/components/*', '@/lib/sync', '**/lib/sync*'], message: 'src/core/ must not depend on runtime adapters, plugins, or UI layers.' },
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        { name: 'window', message: 'src/core/ must not access browser globals; pass values from src/browser/ or src/plugins/.' },
        { name: 'document', message: 'src/core/ must not access DOM globals; move DOM work to src/browser/ or src/plugins/.' },
        { name: 'navigator', message: 'src/core/ must not access navigator; pass values from src/browser/.' },
        { name: 'localStorage', message: 'src/core/ must not access localStorage; inject storage from src/browser/ or src/plugins/.' },
        { name: 'sessionStorage', message: 'src/core/ must not access sessionStorage; inject storage from src/browser/.' },
        { name: 'indexedDB', message: 'src/core/ must not access indexedDB directly.' },
        { name: 'caches', message: 'src/core/ must not access Cache Storage directly.' },
        { name: 'fetch', message: 'src/core/ must not perform network I/O; move fetches to src/server/ or src/browser/.' },
        { name: 'setTimeout', message: 'src/core/ must not schedule timers; return commands to src/browser/.' },
        { name: 'setInterval', message: 'src/core/ must not schedule timers; return commands to src/browser/.' },
      ],
    },
  },
  {
    name: 'annotation/headless-plugins',
    files: ['src/plugins/**/*.{ts,tsx,mts,cts}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['@/components/*', '**/components/*'], message: 'src/plugins/ must stay headless and expose hooks for components/ to consume.' },
          ],
        },
      ],
    },
  },
  {
    name: 'annotation/typescript-overrides',
    rules: {
      '@typescript-eslint/no-unused-vars': 'off',
      '@typescript-eslint/no-unused-expressions': 'warn',
    },
  },
]);
