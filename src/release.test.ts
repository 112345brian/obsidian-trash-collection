import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The test runner starts in the repository root.
const read = (path: string) => readFileSync(path, "utf8");
const json = <T>(path: string) => JSON.parse(read(path)) as T;
const RELEASE_FILES = ["package.json", "package-lock.json", "manifest.json", "versions.json"];

function withCopy(run: (dir: string) => void) {
	const dir = mkdtempSync(join(tmpdir(), "release-"));
	try {
		for (const file of RELEASE_FILES) copyFileSync(file, join(dir, file));
		run(dir);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

const script = (name: string, ...args: string[]) =>
	spawnSync(process.execPath, [join("scripts", name), ...args], { encoding: "utf8" });

void test("every changeset names this package", () => {
	const { name } = json<{ name: string }>("package.json");
	for (const file of readdirSync(".changeset")) {
		if (!file.endsWith(".md") || file === "README.md") continue;
		const header = /^---\r?\n([\s\S]*?)^---/m.exec(read(join(".changeset", file)));
		assert.ok(header, `${file}: no front matter`);
		for (const line of header[1]!.split(/\r?\n/).filter((l) => l.trim())) {
			const entry = /^\s*(["']?)([^"':]+)\1\s*:\s*(major|minor|patch|none)\s*$/.exec(line);
			assert.ok(entry, `${file}: cannot read "${line}"`);
			assert.equal(entry[2], name, `${file}: unknown package`);
		}
	}
});

void test("sync-version carries a bump into the other files", () => {
	withCopy((dir) => {
		const at = (file: string) => join(dir, file);
		const manifestBefore = read(at("manifest.json"));
		const pkg = json<{ version: string }>(at("package.json"));
		const old = pkg.version;
		writeFileSync(at("package.json"), JSON.stringify({ ...pkg, version: "9.8.7" }));

		const result = script("sync-version.mjs", dir);
		assert.equal(result.status, 0, result.stderr);

		assert.equal(read(at("manifest.json")), manifestBefore.replace(`"${old}"`, `"9.8.7"`));
		const { minAppVersion } = json<{ minAppVersion: string }>(at("manifest.json"));
		const versions = json<Record<string, string>>(at("versions.json"));
		assert.equal(versions["9.8.7"], minAppVersion);
		assert.ok(old in versions, "keeps earlier versions");
		const lock = json<{ version: string; packages: Record<string, { version: string }> }>(at("package-lock.json"));
		assert.equal(lock.version, "9.8.7");
		assert.equal(lock.packages[""]!.version, "9.8.7");
	});
});

void test("release tag must equal the manifest version, with no v prefix", () => {
	const { version } = json<{ version: string }>("manifest.json");
	assert.equal(script("check-release-tag.mjs", version).status, 0);
	assert.notEqual(script("check-release-tag.mjs", `v${version}`).status, 0);
	assert.notEqual(script("check-release-tag.mjs", "9.8.7").status, 0);
});
