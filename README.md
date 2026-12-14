# vue-sfc-transformer

[![npm version][npm-version-src]][npm-version-href]
[![npm downloads][npm-downloads-src]][npm-downloads-href]
[![Github Actions][github-actions-src]][github-actions-href]
[![Codecov][codecov-src]][codecov-href]

> Tools for minimal TypeScript transpilation of Vue SFCs

## Usage

Install package:

```sh
# npm
npm install vue-sfc-transformer vue @vue/compiler-core

# pnpm
pnpm install vue-sfc-transformer vue @vue/compiler-core
```

A TypeScript transpiler is needed to strip types from script blocks and template expressions. `rolldown` and `esbuild` are both optional peer dependencies; install whichever suits your setup. The `mkdist` loader uses `rolldown/utils` when it is available, and `esbuild` otherwise (or when mkdist's `esbuild` options are set).

```js
import { parse as parseSFC } from '@vue/compiler-sfc'
import { transform } from 'rolldown/utils'

import { preTranspileScriptSetup, transpileVueTemplate } from 'vue-sfc-transformer'

const src = `
<template>
  <div v-if="test as any" />
</template>

<script setup lang="ts">
defineProps<{
  test?: string
}>()
</script>
`

const sfc = parseSFC(src, {
  filename: 'test.vue',
  ignoreEmpty: true,
})

// transpile template block
const templateBlockContents = await transpileVueTemplate(
  sfc.descriptor.template.content,
  sfc.descriptor.template.ast,
  sfc.descriptor.template.loc.start.offset,
  async (code) => {
    const res = await transform('__sfc.ts', code, {
      lang: 'ts',
      sourcemap: false,
      typescript: { onlyRemoveTypeImports: true },
    })
    return res.code
  },
)
console.log(templateBlockContents)
// <div v-if="test" />

const { content: scriptBlockContents } = await preTranspileScriptSetup(sfc.descriptor, 'test.vue')
console.log(scriptBlockContents)
// defineProps({
//   test: { type: String, required: false }
// })
```

If you are using `mkdist`, `vue-sfc-transformer` exports a loader you can use:

```ts
import { vueLoader } from 'vue-sfc-transformer/mkdist'
```

> `mkdist` will automatically use the loader from `vue-sfc-transformer` when you pass `vue` to the `loaders` option and have this package installed.

## Rolldown plugin

`vue-sfc-transformer/rolldown` ships a [rolldown](https://github.com/rolldown/rolldown) plugin that transpiles `<script lang="ts">` and template expressions, then emits a `<name>.d.vue.ts` declaration for each SFC under `srcDir`. That's the form `vue-tsc` / `@vue/language-core` / `@volar/typescript` (since 2.4.19) resolve for `import './Foo.vue'`. Pass `emitLegacyDeclarationAlias: true` to also emit the older `<name>.vue.d.ts` form, which plain `tsc` resolves but vue-tsc does not.

Script blocks are transpiled with `verbatimModuleSyntax` semantics: only explicit `import type` statements and inline `type` specifiers are removed. A type-only import written without the `type` keyword (`import { Props } from './types'`) survives into the emitted SFC as a runtime import and will fail to resolve at runtime; make sure to write `import type` for types.

Works with anything that runs rolldown plugins: [tsdown](https://github.com/rolldown/tsdown), [obuild](https://github.com/unjs/obuild) or rolldown directly.

```sh
pnpm add -D rolldown @volar/typescript @vue/language-core typescript
```

```ts
// tsdown.config.ts
import { defineConfig } from 'tsdown'
import { vueSfcPlugin } from 'vue-sfc-transformer/rolldown'

export default defineConfig({
  entry: ['src/index.ts'],
  plugins: [
    vueSfcPlugin({ srcDir: 'src' })
  ],
})
```

Scripts are transpiled with `transform` from `rolldown/utils`, imported from this package's `rolldown` peer dependency. If that resolves to a different copy of rolldown than the one running the build, pass the build's own `transform` so that only one copy is loaded:

```ts
import { transform } from 'rolldown/utils'

vueSfcPlugin({ srcDir: 'src', transform })
```

`vueSfcPlugin` also accepts `script`, forwarded to the same `script.fs` / `script.globalTypeFiles` options `transformVueSfc` exposes for resolving script setup macro types.

`.vue` files are emitted by the plugin and should not be listed as entries. To build a directory that may contain no script files at all, add `emptyEntry` to the entries. The plugin resolves it to an empty module and removes its chunk from the output. tsdown's CommonJS declaration build (`format: 'cjs'` with `dts`) does not run plugins, so it also needs `dts.entry` patterns that leave `emptyEntry` out.

```ts
import { defineConfig } from 'tsdown'
import { emptyEntry, vueSfcPlugin } from 'vue-sfc-transformer/rolldown'

export default defineConfig({
  entry: ['src/runtime/**/*.ts', emptyEntry],
  root: 'src/runtime',
  unbundle: true,
  plugins: [
    vueSfcPlugin({ srcDir: 'src/runtime' })
  ],
})
```

Pass `tsconfig` to emit declarations from your project's TypeScript setup: its compiler options, its files (so ambient declarations such as `.nuxt/` types are available) and, for a solution-style tsconfig, the projects it references. Only errors in the emitted SFCs fail the build. When the project has `vue-tsc` (v3 or later) installed, declarations are emitted with its TypeScript, `@vue/language-core` and `@volar/typescript`, so they are checked the same way `vue-tsc` checks the project.

For projects that are type-checked separately, `declarationDiagnostics: 'emit'` fails the build only on errors that make declarations missing or wrong: syntax errors, declaration emit errors such as TS2742 (an inferred type that cannot be named portably) and skipped emit. Other type errors are reported as warnings.

```ts
vueSfcPlugin({ srcDir: 'src/runtime', tsconfig: 'tsconfig.json', declarationDiagnostics: 'emit' })
```

Pass `outputExtension: '.mjs'` (or `'.cjs'`) when the build emits fixed-extension JS and declaration files (`.mjs` / `.d.mts` or `.cjs` / `.d.cts`, as with tsdown's default `fixedExtension: true`). It defaults to `'.js'` and sets the extension used by `preserveSideEffectImports`, `emitLegacyDeclarationAlias`, and relative TypeScript specifiers inside emitted `.d.vue.ts` declarations so TypeScript resolves them to the sibling `.d.mts` / `.d.cts` files.

```ts
vueSfcPlugin({ srcDir: 'src/runtime', outputExtension: '.mjs' })
```

`paths` adds `compilerOptions.paths` entries (relative to `cwd`) on top of the tsconfig's, for example to resolve the package's own name to its sources while `dist` doesn't exist yet:

```ts
vueSfcPlugin({
  srcDir: 'src/runtime',
  tsconfig: 'tsconfig.json',
  paths: {
    'my-module': ['./src/module.ts'],
    'my-module/*': ['./src/*']
  },
})
```

Declarations are cached on disk under `<cwd>/node_modules/.cache/vue-sfc-dts/`, keyed by a content hash that incorporates the SFC source, the installed versions of `vue-sfc-transformer` / `@vue/language-core` / `@volar/typescript` / `typescript`, and a hash of the resolved compiler options, `vueCompilerOptions` and tsconfig files. Each declaration is reused while the files it depends on are unchanged: the files it imports, directly or not, and those visible to every file (global declarations and module augmentations, and what they import). Files that TypeScript loads from packages in `node_modules` are not compared. The TS program is by far the dominant build cost; when none of the files a project read changed, its declarations are reused without one. Otherwise, the program emits files in the same order as a build without a cache, up to the last one that changed or depends on a changed declaration, so the result is the same. Type errors that leave declarations intact are cached with them and reported again on a hit; a build with errors that affect declarations is not cached.

Pass `cache: false` to disable. Pass `cacheVersion: '<your-string>'` to namespace the cache under your control on top of the auto-derivation.

The `cache` option is structurally compatible with the `getItem` / `setItem` subset of [unstorage](https://github.com/unjs/unstorage)'s `Storage`, so you can hand it an unstorage instance directly:

```ts
import { createStorage } from 'unstorage'
import redisDriver from 'unstorage/drivers/redis'
import { vueSfcPlugin } from 'vue-sfc-transformer/rolldown'

vueSfcPlugin({
  srcDir: 'src',
  cache: createStorage({
    driver: redisDriver({ url: 'redis://…' })
  }),
})
```

## Transforming SFCs directly

`vue-sfc-transformer/core` exports the pieces the rolldown plugin is built on, for tools that manage their own files and builds.

`transformVueSfc` turns one SFC into its runtime form, and `emitVueDeclarations` emits declarations for a set of SFCs with the same options as the plugin (`cwd`, `tsconfig`, `paths`, `cache`, `cacheVersion`, `emitLegacyDeclarationAlias`). By default TypeScript comes from the project's `vue-tsc` (v3 or later) when it has one, or from this package's `typescript` peer otherwise. Pass `typescript` (a `require('typescript')` module) to emit with a different copy, such as the one your build already loaded. Diagnostics are returned rather than thrown, each with its `code`, `category`, `file`, `line` and `column`; `isDeclarationEmitDiagnostic` tells the ones that affect declarations from other type errors. With `typeCheck: false`, only syntax errors and declaration emit errors are reported, and with TypeScript 5.5 or later declarations are emitted without checking each source in full (`noCheck`), which is faster, although the members of some inferred types can then be printed in another order.

`emitVueDeclarations` also accepts `.ts`, `.mts`, `.cts` and `.tsx` files, emitted in the same program as the SFCs so that `import type { Props } from './Foo.vue'` resolves to the component's types. They are returned as `foo.d.ts`, `foo.d.mts` and `foo.d.cts`. Declaration files (`.d.ts`) are added to the program without being emitted.

```ts
import { readFile } from 'node:fs/promises'
import { transform } from 'rolldown/utils'
import { emitVueDeclarations, isDeclarationEmitDiagnostic, transformVueSfc } from 'vue-sfc-transformer/core'

const id = '/project/src/runtime/Button.vue'
const source = await readFile(id, 'utf8')

const { code } = await transformVueSfc(source, id, { transform })

const { files, diagnostics } = await emitVueDeclarations([
  { id, source }
], { cwd: '/project', tsconfig: 'tsconfig.json' })
files.get('/project/src/runtime/Button.d.vue.ts')

const fatal = diagnostics.filter(d => d.category === 'error' && isDeclarationEmitDiagnostic(d))
```

`transformVueSfc` resolves the types of script setup macros such as `defineProps<Props>()` with `@vue/compiler-sfc`, which reads the nearest `tsconfig.json` to resolve `paths` aliases. Pass `script.fs` to serve that tsconfig from a virtual file system, falling back to `ts.sys` for everything else:

```ts
import ts from 'typescript'

const { code } = await transformVueSfc(source, id, {
  script: {
    fs: {
      fileExists: file => file === tsconfigPath || ts.sys.fileExists(file),
      readFile: file => file === tsconfigPath
        ? tsconfig
        : ts.sys.readFile(file),
      realpath: ts.sys.realpath,
    },
  },
})
```

`script.globalTypeFiles` adds fully resolved files to parse for global types. Both options mirror `@vue/compiler-sfc`'s `compileScript` options.

To emit declarations repeatedly, as on each rebuild in watch mode, pass the same `session` from `createVueDeclarationSession()` to every call. Each call then only parses the TypeScript sources (including the declarations of the libraries they use) that changed since the previous one. Within one call, the projects referenced by a tsconfig also share the declaration files they have in common (such as TypeScript's `lib` files and those of libraries), so a session also speeds up a single call with several projects. Each call also reuses the module resolutions of the previous one, unless a file was created where a module lookup failed or a `package.json` that module resolution read changed. The session holds the parsed sources and programs of its last call until it is garbage collected.

```ts
import type { VueDeclarationSource } from 'vue-sfc-transformer/core'
import { createVueDeclarationSession, emitVueDeclarations } from 'vue-sfc-transformer/core'

const session = createVueDeclarationSession()

function rebuild(sources: VueDeclarationSource[]) {
  return emitVueDeclarations(sources, { cwd: '/project', session })
}
```

## 💻 Development

- Clone this repository
- Enable [Corepack](https://github.com/nodejs/corepack) using `corepack enable`
- Install dependencies using `pnpm install`
- Run interactive tests using `pnpm dev`

## Credits

This package was based on the work of contributors to [`mkdist`](https://github.com/unjs/mkdist), and in particular this PR by [**@Teages**](https://github.com/teages): [unjs/mkdist#300](https://github.com/unjs/mkdist/pull/300).

## License

Made with ❤️

Published under [MIT License](./LICENCE).

<!-- Badges -->

[npm-version-src]: https://npmx.dev/api/registry/badge/version/vue-sfc-transformer
[npm-version-href]: https://npmx.dev/package/vue-sfc-transformer
[npm-downloads-src]: https://npmx.dev/api/registry/badge/downloads/vue-sfc-transformer
[npm-downloads-href]: https://npm.chart.dev/vue-sfc-transformer
[github-actions-src]: https://img.shields.io/github/actions/workflow/status/nuxt-contrib/vue-sfc-transformer/ci.yml?branch=main&style=flat-square
[github-actions-href]: https://github.com/nuxt-contrib/vue-sfc-transformer/actions?query=workflow%3Aci
[codecov-src]: https://img.shields.io/codecov/c/gh/nuxt-contrib/vue-sfc-transformer/main?style=flat-square
[codecov-href]: https://codecov.io/gh/nuxt-contrib/vue-sfc-transformer
