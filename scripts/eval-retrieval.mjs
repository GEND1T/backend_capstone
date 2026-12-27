import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { EmbeddingService } from '../dist/modules/knowledge/services/embedding.service.js';
import { KnowledgeRetrievalService } from '../dist/modules/knowledge/services/knowledge-retrieval.service.js';

const goldenPath =
  process.argv[2] || resolve(import.meta.dirname, '../../../chatbot_rag/eval/golden.jsonl');
const minScoreOverride = process.argv[3];
const cases = (await readFile(goldenPath, 'utf8'))
  .split('\n')
  .map((line) => line.trim())
  .filter(Boolean)
  .map((line) => JSON.parse(line));

const prisma = new PrismaClient();
const config = {
  get: (key) => {
    if (key === 'KNOWLEDGE_MIN_SCORE' && minScoreOverride !== undefined) return minScoreOverride;
    return process.env[key];
  },
};
const retrieval = new KnowledgeRetrievalService(prisma, config, new EmbeddingService(config));
const DEFERRED = new Set(['dtc', 'ml', 'obd']);
const results = [];

try {
  for (const c of cases) {
    const chunks = await retrieval.retrieve(c.question, c.car_model);
    const top4 = chunks.slice(0, 4).map((x) => x.content).join('\n').toLowerCase();
    const all = chunks.map((x) => x.content).join('\n').toLowerCase();
    const keywords = (c.expect_keywords || []).map((k) => k.toLowerCase());
    const top4Hits = keywords.filter((k) => top4.includes(k)).length;
    const allHits = keywords.filter((k) => all.includes(k)).length;
    const passed = c.expect_refuse ? chunks.length === 0 : allHits === keywords.length;
    const deferred = Boolean(c.deferred || DEFERRED.has(c.category));
    const topScore = chunks[0] ? Number(chunks[0].score.toFixed(3)) : null;
    results.push({ c, chunks, keywords, top4Hits, allHits, passed, deferred, topScore });
    const mark = passed ? 'PASS ' : deferred ? 'FAIL*' : 'FAIL ';
    console.log(
      `[${mark}] ${c.id} ${c.category.padEnd(13)} docs=${String(chunks.length).padStart(2)} top=${String(topScore).padStart(6)} kw=${allHits}/${keywords.length} ${c.question.slice(0, 55)}`,
    );
  }

  const evidence = results.filter((r) => r.keywords.length > 0);
  const refusals = results.filter((r) => r.keywords.length === 0);
  const core = evidence.filter((r) => !r.deferred);
  const rate = (arr, pred) => (arr.length ? arr.filter(pred).length / arr.length : 0);
  const recallCore = rate(core, (r) => r.allHits === r.keywords.length);
  const refusal = rate(refusals, (r) => r.passed);

  console.log('\n' + '='.repeat(72));
  console.log(`kasus           : ${results.length}`);
  console.log(`pass rate       : ${rate(results, (r) => r.passed).toFixed(1)}`);
  console.log(`recall@4 core   : ${rate(core, (r) => r.top4Hits === r.keywords.length).toFixed(3)}`);
  console.log(`recall@k core   : ${recallCore.toFixed(3)} (target >= 0.85)`);
  console.log(`refusal accuracy: ${refusal.toFixed(3)} (target 1.000)`);

  const failed = results.filter((r) => !r.passed);
  if (failed.length) {
    console.log('\nGAGAL:');
    for (const r of failed) {
      console.log(
        `- ${r.c.id}${r.deferred ? ' (deferred)' : ''}: docs=${r.chunks.length} top=${r.topScore} kw=${r.allHits}/${r.keywords.length} expected=${r.keywords.join(', ')}`,
      );
    }
  }

  process.exitCode = recallCore >= 0.85 && refusal >= 1 ? 0 : 1;
} finally {
  await prisma.$disconnect();
}
