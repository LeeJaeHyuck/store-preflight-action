import { runAction } from './action.js';

runAction().then(
  (code) => {
    process.exitCode = code;
  },
  (e) => {
    console.log(`::error::StorePreflight crashed: ${e?.message ?? e}`);
    process.exitCode = 1;
  },
);
