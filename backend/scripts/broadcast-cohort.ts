import 'dotenv/config';
import { loadConfig } from '../src/config.js';
import { broadcastCohortTopic, loadFcmServiceAccount } from '../src/services/fcm-topic.js';

function readArg(flag: string): string {
  const index = process.argv.indexOf(flag);
  if (index === -1 || index + 1 >= process.argv.length) return '';
  return process.argv[index + 1] ?? '';
}

async function main(): Promise<void> {
  const cfg = loadConfig();
  const topic = readArg('--topic');
  const locale = readArg('--lang') === 'en' ? 'en' : 'fa';
  const title =
    readArg('--title') ||
    (locale === 'fa' ? 'یادداشت روزانه شما آماده است' : 'Your daily focus note is ready');
  const body =
    readArg('--body') ||
    (locale === 'fa'
      ? 'نکته کوتاه امروز در برنامه در دسترس است.'
      : 'Today’s focus reflection is available inside the app.');

  if (!topic) {
    process.stderr.write(
      'Usage: npm run broadcast:cohort -- --topic cohort_d08_14_fa [--lang fa|en] [--title "..."] [--body "..."]\n',
    );
    process.exit(1);
  }

  const serviceAccount = await loadFcmServiceAccount(cfg.fcm.serviceAccountPath);
  const result = await broadcastCohortTopic({
    projectId: cfg.fcm.projectId,
    serviceAccount,
    topic,
    title,
    body,
  });

  process.stdout.write(JSON.stringify({ event: 'fcm.topic_broadcast', topic, ...result }) + '\n');
}

main().catch((err) => {
  process.stderr.write(`Broadcast failed: ${err instanceof Error ? err.message : 'UnknownError'}\n`);
  process.exit(1);
});
