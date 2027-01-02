#!/usr/bin/env node
import { prepareCheckoutHandoff } from '../lib/checkout-capture-package.mjs';
const result = await prepareCheckoutHandoff({ capturePackage: process.env.CAPTURE_PACKAGE || process.argv[2], profile: process.env.SITE_PROFILE || process.argv[3], siteSourceRoot: process.env.SITE_SOURCE_ROOT || process.argv[4], output: process.env.HANDOFF_OUTPUT || process.argv[5] });
console.log(JSON.stringify(result));
if (!result.captureValidated) process.exitCode = 2;
