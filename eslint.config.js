const { defineConfig } = require('eslint/config');
const expo = require('eslint-config-expo/flat');
module.exports = defineConfig([expo,{ignores:['dist/**','.artifacts/**','.wrangler/**','node_modules/**']},{rules:{'@typescript-eslint/no-explicit-any':'off','react-hooks/exhaustive-deps':'off'}}]);
