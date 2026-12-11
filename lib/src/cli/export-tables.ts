import { SCHEMA_URL, SCHEMA_VERSION, SchemaFile, ValidFor } from 'pathofexile-dat-schema'
import type { ExportConfig } from './ExportConfig.js'
import { FileLoader } from './bundle-loaders.js'
import { Header, getHeaderLength } from '../dat/header.js'
import { DatFile, readDatFile } from '../dat/dat-file.js'
import { readColumn } from '../dat/reader.js'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'

const TRANSLATIONS_POE1 = [
  { name: 'English', path: 'Data' },
  { name: 'French', path: 'Data/French' },
  { name: 'German', path: 'Data/German' },
  { name: 'Japanese', path: 'Data/Japanese' },
  { name: 'Korean', path: 'Data/Korean' },
  { name: 'Portuguese', path: 'Data/Portuguese' },
  { name: 'Russian', path: 'Data/Russian' },
  { name: 'Spanish', path: 'Data/Spanish' },
  { name: 'Thai', path: 'Data/Thai' },
  { name: 'Traditional Chinese', path: 'Data/Traditional Chinese' }
]

const TRANSLATIONS_POE2 = [
  { name: 'English', path: 'Data/Balance' },
  { name: 'French', path: 'Data/Balance/French' },
  { name: 'German', path: 'Data/Balance/German' },
  { name: 'Japanese', path: 'Data/Balance/Japanese' },
  { name: 'Korean', path: 'Data/Balance/Korean' },
  { name: 'Portuguese', path: 'Data/Balance/Portuguese' },
  { name: 'Russian', path: 'Data/Balance/Russian' },
  { name: 'Spanish', path: 'Data/Balance/Spanish' },
  { name: 'Thai', path: 'Data/Balance/Thai' },
  { name: 'Traditional Chinese', path: 'Data/Balance/Traditional Chinese' },
  { name: 'Turkish', path: 'Data/Balance/Turkish' }
]

function getValidFor (config: ExportConfig): ValidFor {
  return ((config.patch && !config.patch.startsWith('3.')) || config.steam?.includes('Path of Exile 2'))
    ? ValidFor.PoE2
    : ValidFor.PoE1
}

function getTranslations (validFor: ValidFor) {
  return validFor === ValidFor.PoE2
    ? TRANSLATIONS_POE2
    : TRANSLATIONS_POE1
}

export async function exportTables (
  config: ExportConfig,
  outDir: string,
  loader: FileLoader
) {
  if (!config.tables?.length) return

  console.log('Loading schema for dat files')
  const schema = await (await fetch(SCHEMA_URL)).json()
  if (schema.version !== SCHEMA_VERSION) {
    console.error('Schema has format not compatible with this package. Check for "pathofexile-dat" updates.')
    process.exit(1)
  }

  const validFor = getValidFor(config)
  const TRANSLATIONS = getTranslations(validFor)
  const TRANSLATIONS_NONE = TRANSLATIONS[0]

  const includeTranslations = (config.translations?.length)
    ? TRANSLATIONS.filter(tr => config.translations!.includes(tr.name))
    : TRANSLATIONS
  for (const tr of includeTranslations) {
    await fs.rm(path.join(outDir, tr.name), { recursive: true, force: true })
    await fs.mkdir(path.join(outDir, tr.name), { recursive: true })
  }
  for (const tr of includeTranslations) {
    loader.bundleLoader.clearBundleCache()
    for (const target of config.tables) {
      console.log(`Exporting table "${tr.path}/${target.name}"`)
      const datFile = readDatFile('.datc64',
        await loader.tryGetFileContents(`${tr.path}/${target.name}.datc64`) ??
        await loader.getFileContents(`${TRANSLATIONS_NONE.path}/${target.name}.datc64`))
      const headers = importHeaders(target.name, datFile, config, schema)
        .filter(hdr => target.columns.includes(hdr.name))

      for (const column of target.columns) {
        if (!headers.some(hdr => hdr.name === column)) {
          console.error(`Table "${target.name}" doesn't have a column named "${column}".`)
          process.exit(1)
        }
      }

      await fs.writeFile(
        path.join(process.cwd(), 'tables', tr.name, `${target.name}.json`),
        JSON.stringify(exportAllRows(headers, datFile), null, 2)
      )
    }
  }
}

export function exportAllRows (headers: NamedHeader[], datFile: DatFile) {
  const columns = headers
    .map(header => ({
      name: header.name,
      data: readColumn(header, datFile)
    }))

  columns.unshift({
    name: '_index',
    data: Array(datFile.rowCount).fill(undefined)
      .map((_, idx) => idx)
  })

  return Array(datFile.rowCount).fill(undefined)
    .map((_, idx) => Object.fromEntries(
      columns.map(col => [col.name, col.data[idx]])
    ))
}

interface NamedHeader extends Header {
  name: string
}

function importHeaders (
  name: string,
  datFile: DatFile,
  config: ExportConfig,
  schema: SchemaFile
): NamedHeader[] {
  const headers = [] as NamedHeader[]

  const validFor = getValidFor(config)
  const foundByName = schema.tables.filter(s => s.name === name)
  const sch = foundByName.find(s => s.validFor & validFor) ?? foundByName.at(0)
  if (!sch) {
    throw new Error(`No schema for "${name}" found.`)
  }

  let offset = 0
  for (const column of sch.columns) {
    headers.push({
      name: column.name || '',
      offset,
      type: {
        array: column.array,
        interval: column.interval,
        integer:
          // column.type === 'u8' ? { unsigned: true, size: 1 }
          column.type === 'u16' ? { unsigned: true, size: 2 }
          : column.type === 'u32' ? { unsigned: true, size: 4 }
          // : column.type === 'u64' ? { unsigned: true, size: 8 }
          // : column.type === 'i8' ? { unsigned: false, size: 1 }
          : column.type === 'i16' ? { unsigned: false, size: 2 }
          : column.type === 'i32' ? { unsigned: false, size: 4 }
          // : column.type === 'i64' ? { unsigned: false, size: 8 }
          : column.type === 'enumrow' ? { unsigned: false, size: 4 }
          : undefined,
        decimal:
          column.type === 'f32' ? { size: 4 }
          // : column.type === 'f64' ? { size: 8 }
          : undefined,
        string:
          column.type === 'string' ? {}
          : undefined,
        boolean:
          column.type === 'bool' ? {}
          : undefined,
        key:
          (column.type === 'row' || column.type === 'foreignrow') ? {
            foreign: (column.type === 'foreignrow')
          }
          : undefined
      }
    })
    offset += getHeaderLength(headers[headers.length - 1], datFile)
  }
  return headers
}
