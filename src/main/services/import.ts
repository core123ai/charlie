import { copyFile, readdir } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { EssayStage } from '@shared/types'
import { storageDir } from '../db'
import { createEssay, rosterForAssignment } from '../db/repos/essays'
import { getAssignmentPlain } from '../db/repos/assignments'
import { extractFile, isSupportedFile } from './extract'
import { matchStudent } from './roster'
import { emitDataChanged, runBatch, startJob, type Job } from './jobs'

/**
 * Copies the original into Charlie's own storage. Teachers move and delete
 * downloads; the annotated-PDF export needs the source file to still exist
 * months later.
 */
async function archiveOriginal(sourcePath: string): Promise<string> {
  const dir = storageDir('essays')
  const target = join(dir, `${randomUUID()}${extname(sourcePath).toLowerCase()}`)
  await copyFile(sourcePath, target)
  return target
}

async function importOne(assignmentId: number, filePath: string, stage: EssayStage): Promise<void> {
  const filename = basename(filePath)
  const extracted = await extractFile(filePath)
  const archived = await archiveOriginal(filePath)

  const roster = rosterForAssignment(assignmentId)
  const match = matchStudent(roster, filename, extracted.text)

  createEssay({
    assignmentId,
    studentId: match.studentId,
    stage,
    source: extracted.source,
    originalPath: archived,
    originalName: filename,
    text: extracted.text,
    layout: extracted.layout,
    status: 'ready',
    ocrConfidence: extracted.confidence,
    detectedName: match.detectedName
  })
}

/**
 * Imports a set of files in the background. Each file is parsed, OCR'd if
 * needed, archived, and matched to a student; one bad file doesn't stop the
 * rest of the batch.
 */
export function importFiles(assignmentId: number, filePaths: string[], stage: EssayStage): Job {
  const assignment = getAssignmentPlain(assignmentId)
  if (!assignment) throw new Error(`Assignment ${assignmentId} not found`)

  const supported = filePaths.filter(isSupportedFile)
  const job = startJob()

  void runBatch(
    job,
    'parse',
    supported,
    (path) => basename(path),
    async (path) => {
      await importOne(assignmentId, path, stage)
      emitDataChanged('essays')
    }
  ).then(() => emitDataChanged('essays', 'assignments'))

  return job
}

/** Folder import — the Google Drive path, once the folder is synced locally. */
export async function importFolder(
  assignmentId: number,
  folder: string,
  stage: EssayStage
): Promise<Job> {
  const entries = await readdir(folder, { withFileTypes: true })
  const files = entries
    .filter((e) => e.isFile())
    .map((e) => join(folder, e.name))
    .filter(isSupportedFile)

  if (files.length === 0) {
    throw new Error('That folder has no PDFs, images, or Word documents Charlie can read.')
  }

  return importFiles(assignmentId, files, stage)
}
