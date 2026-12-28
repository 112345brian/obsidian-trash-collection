// Run after `changeset version`, which only bumps package.json and CHANGELOG.md.
// Copies the new version into manifest.json and package-lock.json and records
// its minAppVersion in versions.json. Usage: node sync-version.mjs [root]
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2] ?? '.';
const read = (name) => readFileSync(join(root, name), 'utf8');
const write = (name, text) => writeFileSync(join(root, name), text);
const toJson = (value) => `${JSON.stringify(value, null, 2)}\n`;

const { version } = JSON.parse(read('package.json'));
if (!/^\d+\.\d+\.\d+$/.test(version)) {
	throw new Error(`Obsidian needs an x.y.z version, package.json has "${version}"`);
}

// Edit only the version string, so the file's hand formatting survives.
const manifestText = read('manifest.json').replace(
	/("version"\s*:\s*")[^"]*(")/,
	(_, before, after) => `${before}${version}${after}`,
);
const manifest = JSON.parse(manifestText);
if (manifest.version !== version || !manifest.minAppVersion) {
	throw new Error('manifest.json needs "version" and "minAppVersion"');
}

const versions = JSON.parse(read('versions.json'));
versions[version] = manifest.minAppVersion;

const lock = JSON.parse(read('package-lock.json'));
lock.version = version;
lock.packages[''].version = version;

write('manifest.json', manifestText);
write('versions.json', toJson(versions));
write('package-lock.json', toJson(lock));
