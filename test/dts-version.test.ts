import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { loadToolchain } from '../src/dts/toolchain'
import { clearAutoCacheVersionMemo, getAutoCacheVersion } from '../src/dts/version'

const dir = fileURLToPath(new URL('../node_modules/.tmp/dts-version', import.meta.url))

describe('getAutoCacheVersion', () => {
  beforeAll(async () => {
    await rm(dir, { force: true, recursive: true })
    await mkdir(dir, { recursive: true })
  })
  beforeEach(() => {
    clearAutoCacheVersionMemo()
  })
  afterAll(async () => {
    await rm(dir, { force: true, recursive: true })
  })

  it('includes installed versions of the relevant packages', () => {
    const v = getAutoCacheVersion({ rootDir: dir })
    expect(v).toMatch(/vue-sfc-transformer=/)
    expect(v).toMatch(/@vue\/language-core=\d/)
    expect(v).toMatch(/@volar\/typescript=\d/)
    expect(v).toMatch(/typescript=\d/)
    expect(v).toMatch(/vueCompilerOptions=[a-f0-9]+/)
  })

  it('changes with the compiler options of the tsconfig', async () => {
    const tsconfig = join(dir, 'tsconfig.json')
    await writeFile(tsconfig, JSON.stringify({
      compilerOptions: { strict: true },
      files: [],
    }))
    const strict = getAutoCacheVersion({ rootDir: dir, tsconfig })
    clearAutoCacheVersionMemo()
    await writeFile(tsconfig, JSON.stringify({
      compilerOptions: { strict: false },
      files: [],
    }))
    const loose = getAutoCacheVersion({ rootDir: dir, tsconfig })
    expect(strict).toMatch(/compilerOptions=[a-f0-9]+/)
    expect(strict).not.toBe(loose)
  })

  it('changes with the files of the tsconfig', async () => {
    const tsconfig = join(dir, 'tsconfig.json')
    await writeFile(tsconfig, JSON.stringify({ files: [] }))
    const none = getAutoCacheVersion({ rootDir: dir, tsconfig })
    clearAutoCacheVersionMemo()
    await writeFile(join(dir, 'ambient.d.ts'), 'declare const ambient: 1\n')
    await writeFile(tsconfig, JSON.stringify({
      files: ['ambient.d.ts'],
    }))
    expect(getAutoCacheVersion({ rootDir: dir, tsconfig })).not.toBe(none)
  })

  it('changes with `paths`', () => {
    const a = getAutoCacheVersion({
      rootDir: dir,
      paths: {
        'my-module': [
          join(dir, 'a.ts'),
        ],
      },
    })
    const b = getAutoCacheVersion({
      rootDir: dir,
      paths: {
        'my-module': [
          join(dir, 'b.ts'),
        ],
      },
    })
    expect(a).not.toBe(b)
  })

  it('memoises across calls', () => {
    const a = getAutoCacheVersion({ rootDir: dir })
    const b = getAutoCacheVersion({ rootDir: dir })
    expect(a).toBe(b)
  })

  it('uses and memoises the given `typescript` module', () => {
    const typescript = {
      ...loadToolchain(dir).ts,
      version: '5.9.0-custom',
    }
    const without = getAutoCacheVersion({ rootDir: dir })
    const withModule = getAutoCacheVersion({ rootDir: dir, typescript })
    expect(withModule).toContain('typescript=5.9.0-custom')
    expect(withModule).not.toBe(without)
    expect(getAutoCacheVersion({ rootDir: dir, typescript })).toBe(withModule)
  })
})
