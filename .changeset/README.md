# Changesets

Create a changeset for every user-visible change:

```sh
npx changeset
```

Choose `patch` for fixes, `minor` for backwards-compatible features, and
`major` for breaking changes. Commit the generated `.changeset/*.md` file with
the implementation.

The package name in a changeset must be `obsidian-trash-collection` (the name in
`package.json`, not the plugin id); `npm test` fails otherwise.

To prepare a release:

1. Check the pending changes with `npx changeset status`.
2. Run `npm run version-packages`. It bumps the version in `package.json` and
   `CHANGELOG.md`, then copies it into `manifest.json` and `package-lock.json`
   and adds it to `versions.json`.
3. Commit those changes separately.
4. Create an annotated tag named exactly the version, with no `v` prefix
   (`1.2.3`, not `v1.2.3`): Obsidian requires the tag to equal the manifest
   version. Push the commit and the tag.

The release workflow fails if the tag and `manifest.json` disagree. Otherwise it
builds, attests the files and opens a draft release.
