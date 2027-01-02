import fs from 'node:fs';
import path from 'node:path';
import {projectDateOnlyCurrent} from './date-only-current.mjs';
const root=path.resolve(process.argv[2] || 'public');
const confirmation=JSON.parse(fs.readFileSync(path.join(root,'api/checkout-confirmation.json')));
console.log(JSON.stringify(projectDateOnlyCurrent(root,confirmation)));
