# The Cozystack catalog of Dormer

Cozystack is a platform for building clouds, and its tenants order applications from a catalog. This directory adds Dormer to it. To install, read [INSTALL.md](../INSTALL.md); this page is for working on the catalog.

| Path | What |
|---|---|
| `repos/dormer/packages` | What is published: the chart, the application definition, and the list of both (`sources/dormer.yaml`) |
| `cleared.yaml` | The stories that may be redistributed in the public image, and why |
| `index/dormer.yaml` | The entry for the community index |
| `tests/e2e.sh` | Installs the chart in a cluster and reads the site |
| `tools/` | The commands below |

`make gen` writes the application definition from the `values.schema.json` and the logo of the chart. `make check` renders the chart, compares what is written in two places, and breaks each of the checked rules on purpose to see the check fail. It needs Helm, PyYAML and ShellCheck. `make validate` runs `cozypkg validate`; `tools/cozypkg.sh <directory>` downloads `cozypkg`.

## Decisions

**It runs in the tenant's namespace.** Dormer is a static site and needs nothing from a cluster except a pod, so it does not ask for a Kubernetes cluster of its own.

**One image serves every host.** The build writes the address of the site into the canonical links, the sitemap, the feeds and the link previews. The published image is built for `https://dormer.example.org`, a name reserved for examples, and nginx replaces it with the host of the order while it sends the page.

**No handbook and no labs.** The application is itself something to read, and `INSTALL.md` is all the documentation that an installation needs. Exercises would be about nginx, not about Dormer.

**Only cleared material is published.** Whoever installs the application gets a copy of everything in the image. `cleared.yaml` names each story whose pictures and sounds may be copied, and `make check` stops the release at a story that is not there, and at a file that its manifest does not name.

## Release

1. Set the version in `index/dormer.yaml`, in both charts, in the image of the chart (`values.yaml` and `values.schema.json`) and in `INSTALL.md`; run `make gen`. `make check` compares them.
2. Merge, and push the tag: `git tag catalog-v0.1.0 && git push origin catalog-v0.1.0`.
3. Run `gh workflow run publish.yml --ref main -f version=v0.1.0`. It builds the image for amd64 and arm64, tests the chart with it, publishes the image, the catalog and the chart, and signs each of them.
4. After the first release, make the new packages public: `dormer/site`, `dormer/catalog` and `dormer/charts/dormer`.
