import { appendFileSync } from 'node:fs';

export default function projectionDriver(pi) {
  const log = process.env.H5_PROJECTION_LOG;
  if (log === undefined) throw new Error('H5_PROJECTION_LOG is required');
  pi.events?.on('jackice:workflow:projection:v2', (event) => {
    appendFileSync(log, `${JSON.stringify(event)}\n`);
  });
}
