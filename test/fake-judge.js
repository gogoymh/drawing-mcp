#!/usr/bin/env node
// Stand-in vision judge for tests: checks it got a real PNG, then scores by query words.
import { readFileSync } from 'node:fs';
import { decodePNG } from '../src/png.js';

const [image, ...rest] = process.argv.slice(2);
const query = rest.join(' ');
const png = decodePNG(readFileSync(image));
if (query.includes('broken')) { process.stdout.write('I cannot tell.\n'); process.exit(0); }
if (query.includes('crash')) process.exit(4);
const score = query.includes('sunny') ? 8 : 3;
process.stdout.write(`thinking...\n{"score": ${score}, "reason": "saw a ${png.width}px picture for ${query}"}\n`);
