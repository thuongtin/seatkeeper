import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { assert, test } from 'orca/testing'
import { listFolders } from '../src/core/folders.mjs'
import { fold, folderPin, isPath, match, quotaText, targetsOf } from '../ui/suggest.mjs'
import { notOnWindows } from './sandbox.mjs'

const names = (list) => list.map((item) => item.name)

test('case and Vietnamese marks do not matter, and đ is found by d', () => {
  assert.equal(fold('[Ops] Điều Phối'), '[ops] dieu phoi')
  assert.equal(fold('Điều'.normalize('NFD')), 'dieu')
  const items = [{ name: 'Điều tra' }, { name: '[Ops] Điều phối' }]
  assert.deepEqual(names(match(items, 'dieu phoi')), ['[Ops] Điều phối'])
  assert.deepEqual(names(match(items, 'ĐIỀU PHỐI')), ['[Ops] Điều phối'])
})

test('a name is found before a path, and every word has to be there', () => {
  const items = [{ name: 'web', folder: '~/code/api/web' }, { name: 'old-api', folder: '~/x' }, { name: 'api', folder: '~/y' }]
  assert.deepEqual(names(match(items, 'api')), ['api', 'old-api', 'web'])
  assert.deepEqual(names(match(items, 'code web')), ['web'])
  assert.deepEqual(match(items, 'api nothing'), [])
  assert.deepEqual(names(match(items, '  ')), ['web', 'old-api', 'api'])
})

test('only ~/ and / are read as a path', () => {
  for (const text of ['/', '/tmp', '~', '~/code']) assert.ok(isPath(text), text)
  for (const text of ['', 'code/x', '~other', 'api']) assert.ok(!isPath(text), text)
})

test('projects and bots carry their pins, and those without one come first', () => {
  const pins = [
    { kind: 'project', target: '/real/a', folder: '~/a', accountId: 'one' },
    { kind: 'bot', target: 'b1', accountId: 'two' }
  ]
  const targets = targetsOf({
    projects: [{ name: 'a', path: '/link/a', real: '/real/a' }, { name: 'c', path: '/c' }],
    bots: [{ id: 'b1', name: 'B1' }, { id: 'b2', name: 'B2' }], pins
  })
  assert.deepEqual(targets.map((item) => [item.name, item.pin?.accountId ?? null]), [['c', null], ['a', 'one'], ['B2', null], ['B1', 'two']])
  assert.equal(folderPin(pins, ' ~/a/ ').accountId, 'one')
  assert.equal(folderPin(pins, '~/b'), null)
})

test('an account says what is left, and only as much as its reading knows', () => {
  const window = (id, used, state = 'ok') => ({ id, used, state })
  assert.equal(quotaText({ windows: [window('five_hour', 0.996), window('seven_day', 0.3, 'stale')] }), '5h 1% left · 7d ≤70% left')
  assert.equal(quotaText({ windows: [window('seven_day', null, 'reset')] }), 'Usage not known')
  assert.equal(quotaText({ check: { status: 'invalid' }, windows: [] }), 'Token refused')
})

const home = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'seatkeeper-folders-'))
  for (const dir of ['code/app', 'code/app-old', 'code/Tài liệu', 'code/.hidden']) fs.mkdirSync(path.join(root, dir), { recursive: true })
  fs.writeFileSync(path.join(root, 'code', 'app-notes.txt'), 'x')
  return root
}

test('folder suggestions are folder names only, from where the path ends', notOnWindows, async () => {
  const root = home()
  try {
    fs.symlinkSync(path.join(root, 'code', 'app'), path.join(root, 'code', 'link'))
    fs.symlinkSync(path.join(root, 'code', 'app-notes.txt'), path.join(root, 'code', 'file-link'))
    assert.deepEqual((await listFolders('~/code/', root)).folders, ['app', 'app-old', 'link', 'Tài liệu'])
    assert.deepEqual(await listFolders('~/code/AP', root), { base: '~/code/', folders: ['app', 'app-old'], more: false, failed: false })
    assert.deepEqual((await listFolders('~/code/tai', root)).folders, ['Tài liệu'])
    assert.deepEqual((await listFolders('~/code/.', root)).folders, ['.hidden'])
    assert.deepEqual((await listFolders('~', root)).folders, ['code'])
    assert.deepEqual((await listFolders(`${root}/co`, '/nowhere')).folders, ['code'])
    assert.deepEqual((await listFolders('code/', root)).folders, [])
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('a list is cut at its limit, and a folder that cannot be read gives no reason', notOnWindows, async () => {
  const root = home()
  try {
    const cut = await listFolders('~/code/', root, { shown: 2 })
    assert.equal(cut.folders.length, 2)
    assert.ok(cut.more)
    assert.ok((await listFolders('~/code/', root, { read: 1 })).more)
    assert.deepEqual(await listFolders('~/missing/', root), { base: '~/missing/', folders: [], more: false, failed: true })
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})
