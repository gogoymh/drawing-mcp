import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

test('ci: README opens with the test badge, linked to the runs of the test workflow', () => {
  const md = readFileSync(ROOT + 'README.md', 'utf8');
  const { repository } = JSON.parse(readFileSync(ROOT + 'package.json', 'utf8'));
  const slug = repository.url.match(/github\.com[/:](.+?)(\.git)?$/)[1];
  const runs = `https://github.com/${slug}/actions/workflows/test.yml`;
  assert.ok(existsSync(ROOT + '.github/workflows/test.yml'), 'the workflow the badge reports on exists');
  // No ?branch= on the image: GitHub then shows the default branch, the one merges are pushed to.
  const at = md.indexOf(`[![test](${runs}/badge.svg)](${runs})`);
  assert.ok(at > 0, 'badge image links to the workflow runs');
  assert.ok(at > md.indexOf('# ') && at < md.indexOf('</div>') && at < md.indexOf('\n## '), 'badge sits in the header, above the first section');
});
