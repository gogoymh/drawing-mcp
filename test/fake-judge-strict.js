#!/usr/bin/env node
// A second stand-in judge for rejudge tests: harsher on sunny pictures (5 instead of 8), same 3 otherwise.
import { readFileSync } from 'node:fs';
import { decodePNG } from '../src/png.js';

const [image, ...rest] = process.argv.slice(2);
const query = rest.join(' ');
decodePNG(readFileSync(image));
process.stdout.write(`{"score": ${query.includes('sunny') ? 5 : 3}, "reason": "strict look at ${query}"}\n`);
