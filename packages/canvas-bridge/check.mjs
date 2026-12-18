// Type-check the same compatibility entry the isolated engine bundle uses.
// Application and wire types resolve the standard Zod 4 entry.
import ts from 'typescript'
const config = ts.getParsedCommandLineOfConfigFile(
  'tsconfig.json',
  {},
  {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic(diagnostic) {
      throw Error(String(diagnostic.messageText))
    }
  }
)
config.fileNames.push(...ts.sys.readDirectory('editor', ['.ts']))
const host = ts.createCompilerHost(config.options)
const cache = ts.createModuleResolutionCache(process.cwd(), host.getCanonicalFileName, config.options)
host.resolveModuleNameLiterals = (names, file, redirectedReference, options) =>
  names.map(({ text }) => {
    const result = ts.resolveModuleName(
      text === 'zod' && /node_modules[\\/]@blocksuite[\\/]/.test(file) ? 'zod/v3' : text,
      file,
      options,
      host,
      cache,
      redirectedReference
    )
    // AFFiNE exports implementation TS compiled against different DOM and
    // hast definitions. Consume its matching published declarations.
    const mod = result.resolvedModule
    if (mod && /^@blocksuite\/(affine|data-view)/.test(text)) {
      const declaration = mod.resolvedFileName.replace('/src/', '/dist/').replace(/\.ts$/, '.d.ts')
      if (ts.sys.fileExists(declaration))
        return {
          ...result,
          resolvedModule: { ...mod, resolvedFileName: declaration, extension: ts.Extension.Dts }
        }
    }
    return result
  })
const program = ts.createProgram(config.fileNames, config.options, host)
const errors = config.errors.concat(ts.getPreEmitDiagnostics(program))
if (errors.length) {
  console.error(ts.formatDiagnosticsWithColorAndContext(errors, host))
  process.exitCode = 1
}
