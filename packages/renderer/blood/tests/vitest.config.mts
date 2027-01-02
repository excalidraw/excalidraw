// Not a part of `pnpm test`: it builds the editor and needs a browser. Without `defineConfig`, whose types would be in the way of
// those that other tests use.
export default {
  test: {
    root: import.meta.dirname,
    include: ["sameAs2d.ts"],
    globals: true,
    testTimeout: 60_000,
    hookTimeout: 180_000,
  },
};
