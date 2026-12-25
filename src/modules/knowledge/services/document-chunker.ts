import { extname } from 'node:path';
import { KNOWLEDGE_CHUNK_DEFAULTS } from '../knowledge.constants.js';
import { chunkText } from './text-chunker.js';

export interface KnowledgeChunkDraft {
  content: string;
  metadata: Record<string, unknown>;
}

interface MarkdownSubsection {
  title: string;
  lines: string[];
}

interface MarkdownSection {
  title: string;
  preamble: string[];
  subsections: MarkdownSubsection[];
}

interface VehicleIdentity {
  merek?: string;
  model?: string;
  tahun?: string;
  varian?: string;
}

const IDENTITY_LABELS: Record<string, keyof VehicleIdentity> = {
  merek: 'merek',
  model: 'model',
  'tahun produksi': 'tahun',
  varian: 'varian',
};

/**
 * Chunks a document into embeddable drafts with per-chunk metadata.
 * Markdown with H1/H2 headings is split per car/heading and table rows;
 * other formats fall back to the generic character chunker.
 */
export function chunkDocument(
  text: string,
  fileName: string,
  baseMetadata: Record<string, unknown> = {},
): KnowledgeChunkDraft[] {
  const ext = extname(fileName).toLowerCase();
  if (ext === '.md' || ext === '.markdown') {
    const drafts = chunkMarkdown(text, baseMetadata);
    if (drafts.length > 0) {
      return drafts;
    }
  }

  return chunkText(text, {
    chunkSize: KNOWLEDGE_CHUNK_DEFAULTS.SIZE,
    chunkOverlap: KNOWLEDGE_CHUNK_DEFAULTS.OVERLAP,
  }).map((content) => ({
    content,
    metadata: { ...baseMetadata },
  }));
}

export function chunkMarkdown(
  text: string,
  baseMetadata: Record<string, unknown> = {},
): KnowledgeChunkDraft[] {
  const sections = parseMarkdownSections(text);
  const drafts: KnowledgeChunkDraft[] = [];

  for (const section of sections) {
    const identity = parseIdentity(section);
    const subsections: MarkdownSubsection[] = [...section.subsections];
    if (section.preamble.some((line) => line.trim())) {
      subsections.unshift({ title: '', lines: section.preamble });
    }

    const glossary =
      /glosarium/i.test(section.title) ||
      subsections.some((sub) => sub.lines.some((line) => isIstilahHeader(line)));

    for (const sub of subsections) {
      const sectionMetadata: Record<string, unknown> = {
        ...baseMetadata,
        judul_utama: section.title,
        ...(sub.title ? { sub_bagian: sub.title } : {}),
        ...identity,
      };

      if (glossary) {
        drafts.push(...splitGlossarySubsection(sub, sectionMetadata));
      } else {
        drafts.push(...splitTableSubsection(section.title, sub, sectionMetadata));
      }
    }
  }

  return drafts;
}

function parseMarkdownSections(text: string): MarkdownSection[] {
  const lines = text
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .split('\n');
  const sections: MarkdownSection[] = [];
  let current: MarkdownSection | undefined;
  let currentSub: MarkdownSubsection | undefined;

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    const h1 = /^#\s+(.+?)\s*$/.exec(line);
    if (h1) {
      current = { title: h1[1].trim(), preamble: [], subsections: [] };
      sections.push(current);
      currentSub = undefined;
      continue;
    }

    const h2 = /^##\s+(.+?)\s*$/.exec(line);
    if (h2 && current) {
      currentSub = { title: h2[1].trim(), lines: [] };
      current.subsections.push(currentSub);
      continue;
    }

    if (!current) {
      continue;
    }
    if (currentSub) {
      currentSub.lines.push(line);
    } else {
      current.preamble.push(line);
    }
  }

  return sections;
}

function parseIdentity(section: MarkdownSection): VehicleIdentity {
  const identity: VehicleIdentity = {};
  const lines = section.subsections.flatMap((sub) => sub.lines);
  if (lines.length === 0) {
    return identity;
  }

  for (const line of lines) {
    const cells = parseTableRow(line);
    if (!cells || cells.length < 2) {
      continue;
    }
    const key = IDENTITY_LABELS[cells[0].toLowerCase()];
    if (key && cells[1] && !identity[key]) {
      identity[key] = cells[1];
    }
  }
  return identity;
}

function isIstilahHeader(line: string): boolean {
  const cells = parseTableRow(line);
  return Boolean(cells && cells.length >= 2 && cells[0].toLowerCase() === 'istilah');
}

function parseTableRow(line: string): string[] | undefined {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|') || !trimmed.endsWith('|')) {
    return undefined;
  }
  const cells = trimmed
    .slice(1, -1)
    .split('|')
    .map((cell) => cell.trim());
  if (cells.every((cell) => /^[-: ]*$/.test(cell))) {
    return undefined;
  }
  return cells;
}

function splitGlossarySubsection(
  sub: MarkdownSubsection,
  metadata: Record<string, unknown>,
): KnowledgeChunkDraft[] {
  const drafts: KnowledgeChunkDraft[] = [];

  for (const line of sub.lines) {
    const cells = parseTableRow(line);
    if (!cells || cells.length < 2) {
      continue;
    }
    const term = cells[0].replace(/^\*+|\*+$/g, '').trim();
    const description = cells[1].trim();
    if (!term || !description || term.toLowerCase() === 'istilah') {
      continue;
    }

    drafts.push({
      content: `Istilah: ${term}\nApa itu ${term}? ${term} adalah ${description}`,
      metadata: { ...metadata, istilah: term },
    });
  }

  return drafts;
}

function splitTableSubsection(
  sectionTitle: string,
  sub: MarkdownSubsection,
  metadata: Record<string, unknown>,
): KnowledgeChunkDraft[] {
  const heading = sub.title ? `# ${sectionTitle}\n## ${sub.title}` : `# ${sectionTitle}`;
  const bodyLines = sub.lines
    .map((line) => line.trimEnd())
    .filter((line) => line.trim() && line.trim() !== '---');

  if (bodyLines.length === 0) {
    return [];
  }

  const groups: string[][] = [];
  let current: string[] = [];
  let size = 0;

  for (const line of bodyLines) {
    const lineSize = line.length + 1;
    if (
      current.length > 0 &&
      size + lineSize > KNOWLEDGE_CHUNK_DEFAULTS.MARKDOWN_CHARS
    ) {
      groups.push(current);
      current = [];
      size = 0;
    }
    current.push(line);
    size += lineSize;
  }
  if (current.length > 0) {
    groups.push(current);
  }

  return groups.map((group) => ({
    content: `${heading}\n${group.join('\n')}`,
    metadata: { ...metadata },
  }));
}
