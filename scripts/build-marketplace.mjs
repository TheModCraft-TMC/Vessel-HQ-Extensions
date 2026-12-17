// Builds the static extension hub into dist/marketplace using Vessel's trusted packer.
// Usage: node scripts/build-marketplace.mjs [--vessel-root <path>]
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { extensionsDir, listExtensions, parseArgs, repoRoot, resolveVesselRoot } from './lib/vessel.mjs';

const categories = {
  'stack-network-overview': 'Networking',
  'stack-gitops': 'GitOps',
  'stack-image-updates': 'Images',
  'environment-summary': 'Environment',
  'environment-summary-service': 'Environment',
  'persistent-notes': 'Utilities',
  'portler-release': 'Deployment',
};
const sourceBase = 'https://github.com/TheModCraft-TMC/Vessel-HQ-Extensions/blob/main/extensions';

const vesselRoot = resolveVesselRoot(parseArgs().vesselRoot);
const builder = path.join(repoRoot, 'scripts/builder.mjs');
const output = path.join(repoRoot, 'dist/marketplace');
const ids = listExtensions();
const uncategorized = ids.filter((id) => !categories[id]);
if (uncategorized.length) throw new Error(`Add a marketplace category for: ${uncategorized.join(', ')}`);

await rm(output, { recursive: true, force: true });
const scratch = await mkdtemp(path.join(tmpdir(), 'vessel-marketplace-'));
try {
  await mkdir(path.join(output, 'packages'), { recursive: true });
  const entries = [];
  for (const id of Object.keys(categories).filter((key) => ids.includes(key))) {
    const source = path.join(extensionsDir, id);
    const manifest = JSON.parse(await readFile(path.join(source, 'manifest.json'), 'utf8'));
    if (manifest.id !== id || !/^[0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]+)?$/.test(manifest.version)) {
      throw new Error(`Invalid release identity for ${id}`);
    }
    const packagePath = path.join(scratch, `${id}-${manifest.version}.vesselhq`);
    execFileSync(process.execPath, [builder, '--vessel-root', vesselRoot, 'pack', source, packagePath], { stdio: 'inherit' });
    const bytes = await readFile(packagePath);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const archive = `packages/${id}-${manifest.version}-${sha256.slice(0, 12)}.vesselhq`;
    await writeFile(path.join(output, archive), bytes);
    entries.push({
      id,
      category: categories[id],
      name: manifest.name,
      version: manifest.version,
      description: manifest.description,
      apiVersion: manifest.apiVersion,
      archive,
      sha256,
      source: `${sourceBase}/${id}/README.md`,
    });
  }
  for (const file of ['index.html', 'marketplace.css', 'marketplace.js']) {
    await cp(path.join(repoRoot, 'marketplace', file), path.join(output, file));
  }
  await cp(path.join(vesselRoot, 'web-src/public/images/vessel-hq-logo-dark.svg'), path.join(output, 'vessel.svg'));
  await writeFile(path.join(output, '.nojekyll'), '');
  const catalog = path.join(output, 'catalog.json.next');
  await writeFile(catalog, JSON.stringify({ schemaVersion: 1, entries }, null, 2) + '\n');
  await rename(catalog, path.join(output, 'catalog.json'));
  console.log(`Built ${entries.length} downloads in ${output}`);
} finally {
  await rm(scratch, { recursive: true, force: true });
}
