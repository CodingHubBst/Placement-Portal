import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/** Serves api/state.ts during `npm run dev`; Vercel does this itself in production. */
function localApi(): Plugin {
  return {
    name: 'local-api',
    configureServer(server) {
      const fileEnv = loadEnv('development', process.cwd(), ['POSTGRES_', 'DATABASE_']);
      for (const [name, value] of Object.entries(fileEnv)) process.env[name] ??= value;

      server.middlewares.use('/api/state', async (req, res) => {
        try {
          const chunks: Uint8Array[] = [];
          for await (const chunk of req) chunks.push(chunk);
          const api = await server.ssrLoadModule('/api/state.ts');
          const response: Response = await api[req.method === 'POST' ? 'POST' : 'GET'](
            new Request(`http://localhost${req.originalUrl}`, {
              method: req.method,
              body: chunks.length ? Buffer.concat(chunks) : undefined,
            })
          );
          res.writeHead(response.status, Object.fromEntries(response.headers));
          res.end(Buffer.from(await response.arrayBuffer()));
        } catch (error) {
          console.error(error);
          res.writeHead(500).end();
        }
      });
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), localApi()],
});
