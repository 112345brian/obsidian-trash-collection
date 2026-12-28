// Obsidian downloads a release by a tag equal to the manifest version, so a
// `v1.2.3` tag, or one that was never bumped, ships a release it cannot install.
// Usage: node check-release-tag.mjs <tag> [root]
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const [tag, root = '.'] = process.argv.slice(2);
const read = (name) => JSON.parse(readFileSync(join(root, name), 'utf8'));
const { version, minAppVersion } = read('manifest.json');

const problems = [];
if (tag !== version) problems.push(`tag "${tag}" is not manifest.json version "${version}"`);
if (read('package.json').version !== version) problems.push('package.json version differs from manifest.json');
if (read('versions.json')[version] !== minAppVersion) problems.push(`versions.json does not map ${version} to ${minAppVersion}`);

if (problems.length > 0) {
	console.error(problems.join('\n'));
	process.exit(1);
}
