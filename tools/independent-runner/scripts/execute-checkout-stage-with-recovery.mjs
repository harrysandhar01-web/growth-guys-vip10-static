#!/usr/bin/env node
import fs from 'node:fs';
import { executeActualCheckoutStage } from '../lib/checkout-actual-stage-adapter.mjs';

try {
  const result = await executeActualCheckoutStage(process.argv[2]);
  if (result.fields && process.env.GITHUB_OUTPUT) {
    for (const [key, value] of Object.entries(result.fields)) {
      if (!/^[a-z_]+$/.test(key) || /[\r\n]/.test(String(value))) throw Error('post_capture_output_invalid');
      fs.appendFileSync(process.env.GITHUB_OUTPUT, `${key}=${value}\n`);
    }
  }
  console.log(JSON.stringify(result));
  process.exitCode = result.exitCode;
} catch (error) {
  console.error(String(error.message || error));
  process.exitCode = 2;
}
