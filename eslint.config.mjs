import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**/*', 'node_modules/**/*', 'desktop/**/*', 'vendor-keygen/**/*'],
  },
  firebaseRulesPlugin.configs['flat/recommended'],
];
