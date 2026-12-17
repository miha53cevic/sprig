// The page's code, bundled from its entry (lens's bundlePage): one script and one stylesheet,
// Tailwind's utilities and every .css the code imports, in import order.

export async function bundlePage(entryPoint: string): Promise<{ script: string; css: string }> {
  const { default: tailwind } = await import('bun-plugin-tailwind');
  const result = await Bun.build({
    entrypoints: [entryPoint],
    format: 'iife',
    target: 'browser',
    jsx: { runtime: 'automatic' },
    define: { 'process.env.NODE_ENV': '"production"' },
    minify: { whitespace: true, syntax: true },
    plugins: [tailwind],
    throw: true,
  });
  const output = (extension: string) => result.outputs.find((file) => file.path.endsWith(extension))?.text() ?? '';
  const [script, css] = await Promise.all([output('.js'), output('.css')]);
  return { script, css };
}
