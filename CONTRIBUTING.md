# Contributing

Head over to the [docs](https://plus.excalidraw.com/docs/sdk/contributing) for the full contribution guide.

## Local development quickstart

This repository is a pnpm workspace (see `packageManager` in `package.json`) and requires Node.js >= 22.13.0 and pnpm >= 11.

```bash
git clone https://github.com/excalidraw/excalidraw.git
cd excalidraw
pnpm install
pnpm start
```

The dev server runs at http://localhost:3000 by default, or the next free port if 3000 is already in use.

Before opening a pull request, give your branch a semantic prefix such as `docs:`, `fix:` or `feat:`, run `pnpm test:code` for formatting, and check the [contribution guide](https://plus.excalidraw.com/docs/sdk/contributing) for the full checklist.
