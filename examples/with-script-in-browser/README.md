# Run the Excalidraw browser example

From the repository root, install the workspace dependencies and start the example:

```sh
pnpm install
pnpm start:example
```

The `start:example` script in the root `package.json` builds the local packages before starting Vite. Running `pnpm start` inside this directory skips that build. If you change the editor source, rerun `pnpm start:example` from the root to rebuild it.

Vite opens [localhost:3001](http://localhost:3001) by default. If the port is busy, use the local URL printed in the terminal. Draw a rectangle and drag it to confirm the editor is interactive.

## How the editor loads

`index.html` imports the workspace package and assigns it to `window.ExcalidrawLib`. `index.tsx` reads the component from that global and imports the editor stylesheet. Keep the module scripts in that order so the global is available when React renders.
