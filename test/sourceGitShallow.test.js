import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cloneHistoryArgs,
  fetchHistoryArgs,
  shallowHistoryEnabled
} from '../lib/sourceGitShallow.js';
import { gitCloneArguments } from '../lib/sourceGitStaging.js';

test('defaults to a single-commit snapshot', () => {
  assert.equal(shallowHistoryEnabled({}), true);
  assert.deepEqual(cloneHistoryArgs({}), [
    '--depth',
    '1',
    '--single-branch',
    '--no-tags'
  ]);
  assert.deepEqual(fetchHistoryArgs({}), ['--depth', '1']);
});

test('SKILLCADDY_GIT_DEPTH=full opts out of shallow history', () => {
  const env = { SKILLCADDY_GIT_DEPTH: 'full' };
  assert.equal(shallowHistoryEnabled(env), false);
  assert.deepEqual(cloneHistoryArgs(env), []);
  assert.deepEqual(fetchHistoryArgs(env), []);
});

test('gitCloneArguments keeps the source URL behind --', () => {
  const parsed = { cloneRemote: 'https://example.invalid/skills.git' };
  assert.deepEqual(gitCloneArguments(parsed, '/tmp/out', {}), [
    'clone',
    '--depth',
    '1',
    '--single-branch',
    '--no-tags',
    '--',
    'https://example.invalid/skills.git',
    '/tmp/out'
  ]);
});

test('tree URLs keep the full clone so branch discovery still works', () => {
  const parsed = {
    cloneRemote: 'https://example.invalid/skills.git',
    treeSegments: ['feature', 'skills']
  };
  assert.deepEqual(gitCloneArguments(parsed, '/tmp/out', {}), [
    'clone',
    '--',
    'https://example.invalid/skills.git',
    '/tmp/out'
  ]);
});