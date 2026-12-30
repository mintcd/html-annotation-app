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
    files: ['core/**/*.{ts,tsx,mts,cts}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['react', 'react-*', 'next', 'next/*', 'cloudflare:*'], message: 'core/ is the pure Functional Core and must not import framework or platform runtime modules.' },
            { group: ['@/shell/*', '**/shell/*', '@/components/*', '**/components/*', '@/lib/sync', '**/lib/sync*'], message: 'core/ must not depend on imperative shell or UI layers.' },
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        { name: 'window', message: 'core/ must not access browser globals; pass values from shell/.' },
        { name: 'document', message: 'core/ must not access DOM globals; move DOM work to shell/dom/.' },
        { name: 'navigator', message: 'core/ must not access navigator; pass values from shell/.' },
        { name: 'localStorage', message: 'core/ must not access localStorage; inject storage in shell/.' },
        { name: 'sessionStorage', message: 'core/ must not access sessionStorage; inject storage in shell/.' },
        { name: 'indexedDB', message: 'core/ must not access indexedDB directly.' },
        { name: 'caches', message: 'core/ must not access Cache Storage directly.' },
        { name: 'fetch', message: 'core/ must not perform network I/O; move fetches to shell/.' },
        { name: 'setTimeout', message: 'core/ must not schedule timers; return commands to shell/.' },
        { name: 'setInterval', message: 'core/ must not schedule timers; return commands to shell/.' },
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
