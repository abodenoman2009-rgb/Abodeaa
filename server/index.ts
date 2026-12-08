import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serverConfig } from './src/config.ts';
import { jobQueue } from './src/jobQueue.ts';
import { createApiRouter } from './src/routes.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
const clientRoot = path.resolve(projectRoot, 'client');
const clientDistDir = path.resolve(clientRoot, 'dist');

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  app.use(
    helmet({
      // Disabled frameguard & CSP so AI Studio preview iframe and blob media URLs work seamlessly
      frameguard: false,
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );

  app.use(
    '/api',
    (req: Request, res: Response, next: NextFunction) => {
      const origin = req.headers.origin;
      const reqHost = req.get('host');
      const isSameHost =
        Boolean(origin && reqHost) &&
        (origin === `http://${reqHost}` || origin === `https://${reqHost}`);

      cors({
        origin: (orig, callback) => {
          if (
            !orig ||
            isSameHost ||
            serverConfig.corsOrigins.includes('*') ||
            serverConfig.corsOrigins.includes(orig) ||
            orig.endsWith('.run.app') ||
            orig.endsWith('.onrender.com') ||
            orig.endsWith('.railway.app')
          ) {
            callback(null, true);
            return;
          }
          callback(null, false);
        },
        credentials: false,
      })(req, res, next);
    },
    express.json({ limit: '1mb' }),
    createApiRouter()
  );

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'نقطة النهاية المطلوبة غير موجودة.' });
  });

  const isProductionMode =
    serverConfig.nodeEnv === 'production' ||
    (process.env.npm_lifecycle_event === 'start' && fs.existsSync(clientDistDir));

  if (isProductionMode) {
    if (fs.existsSync(clientDistDir)) {
      const assetsDir = path.join(clientDistDir, 'assets');
      if (fs.existsSync(assetsDir)) {
        app.use('/assets', express.static(assetsDir, { maxAge: '1y', immutable: true }));
      }
      app.use(
        express.static(clientDistDir, {
          index: 'index.html',
          maxAge: 0,
          setHeaders: (res, filePath) => {
            if (filePath.endsWith('sw.js')) {
              res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
            } else if (filePath.endsWith('manifest.webmanifest')) {
              res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
              res.setHeader('Cache-Control', 'no-cache');
            }
          },
        })
      );
      app.get('*', (_req: Request, res: Response) => {
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(path.join(clientDistDir, 'index.html'));
      });
    } else {
      console.error(`[Sada Studio] Missing production client build at: ${clientDistDir}`);
    }
  } else if (!serverConfig.separateVite) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      configFile: path.resolve(clientRoot, 'vite.config.ts'),
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[Express Unhandled Error]:', err);
    if (!res.headersSent) {
      res.status(500).json({
        error: 'حدث خطأ غير متوقع في الخادم. يرجى المحاولة لاحقاً.',
      });
    }
  });

  const httpServer = app.listen(serverConfig.port, '0.0.0.0', () => {
    console.log(
      `[Sada Studio] Server running on http://0.0.0.0:${serverConfig.port} (mode=${serverConfig.nodeEnv}, rubberband=${serverConfig.supportsRubberband})`
    );
  });

  // Match Cloud Run / Google Frontend 60s idle connection timeout
  httpServer.keepAliveTimeout = 65_000;
  httpServer.headersTimeout = 66_000;

  let shuttingDown = false;
  const handleSignal = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[Sada Studio] Received ${signal}, shutting down gracefully...`);
    httpServer.close(() => {
      void jobQueue.shutdown().finally(() => process.exit(0));
    });
    setTimeout(() => {
      void jobQueue.shutdown().finally(() => process.exit(0));
    }, 8000).unref();
  };

  process.on('SIGTERM', () => handleSignal('SIGTERM'));
  process.on('SIGINT', () => handleSignal('SIGINT'));
}

void startServer();
