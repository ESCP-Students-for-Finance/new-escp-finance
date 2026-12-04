import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

// Local dev middleware so /api/publisher and /api/gemini work under `npm run dev`
// (in production/preview on Vercel, api/*.js run natively as Serverless Functions).
function localVercelApiPlugin() {
  return {
    name: 'local-vercel-api',
    configureServer(server) {
      const env = loadEnv(server.config.mode, process.cwd(), '');
      for (const [key, value] of Object.entries(env)) {
        if (!(key in process.env)) {
          process.env[key] = value;
        }
      }

      const mountHandler = (route, modulePath) => {
        server.middlewares.use(route, async (req, res) => {
          try {
            const chunks = [];
            for await (const chunk of req) chunks.push(chunk);
            const raw = Buffer.concat(chunks).toString('utf8');
            req.body = raw;

            const mod = await server.ssrLoadModule(modulePath);
            const handler = mod.default;

            const wrappedRes = {
              statusCode: 200,
              setHeader: (k, v) => res.setHeader(k, v),
              status(code) {
                this.statusCode = code;
                res.statusCode = code;
                return this;
              },
              json(payload) {
                res.statusCode = this.statusCode;
                res.setHeader('Content-Type', 'application/json');
                res.end(JSON.stringify(payload));
              },
              end(data) {
                res.statusCode = this.statusCode;
                res.end(data);
              },
            };

            await handler(req, wrappedRes);
          } catch (err) {
            console.error(`Local API error (${route}):`, err);
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: err.message || 'Local API handler error' }));
          }
        });
      };

      mountHandler('/api/publisher', '/api/publisher.js');
      mountHandler('/api/gemini', '/api/gemini.js');
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), localVercelApiPlugin()],
  base: './',
  build: {
    outDir: 'dist',
    rollupOptions: {
      output: {
        manualChunks: {
          // Separate heavy animation libraries
          'vendor-animations': ['framer-motion', 'react-slick', 'slick-carousel'],
          // Separate AI SDK (only loaded when search is used)
          'vendor-ai': ['@google/generative-ai'],
          // Separate markdown rendering
          'vendor-markdown': ['react-markdown'],
          // Core React libraries
          'vendor-react': ['react', 'react-dom', 'react-router-dom'],
        },
      },
    },
  },
  server: {
    proxy: {
      '/api/forex': {
        target: 'https://api.exchangerate-api.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/forex/, ''),
      },

      '/api/crypto': {
        target: 'https://api.coingecko.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/crypto/, ''),
      },
      '/api/alphavantage': {
        target: 'https://www.alphavantage.co',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/alphavantage/, ''),
      },
    },
  },
})
