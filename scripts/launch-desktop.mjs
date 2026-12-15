import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const mode = process.argv.includes('--dev') ? 'dev' : 'prod';
const isWin = process.platform === 'win32';

const electronBin = path.join(
  rootDir,
  'node_modules',
  '.bin',
  isWin ? 'electron.cmd' : 'electron'
);

if (mode === 'dev') {
  const tsxBin = path.join(rootDir, 'node_modules', '.bin', isWin ? 'tsx.cmd' : 'tsx');
  const serverProc = spawn(tsxBin, ['server.ts'], {
    cwd: rootDir,
    stdio: 'inherit',
    shell: isWin,
    env: {
      ...process.env,
      PORT: '9999',
      HOST: '127.0.0.1',
      NODE_ENV: 'development',
    },
  });

  const electronProc = spawn(electronBin, ['electron/main.cjs'], {
    cwd: rootDir,
    stdio: 'inherit',
    shell: isWin,
    env: {
      ...process.env,
      DRAGON_DESKTOP_PORT: '9999',
      DRAGON_DESKTOP_DEV_URL: 'http://localhost:9999',
    },
  });

  const shutdown = () => {
    serverProc.kill();
    electronProc.kill();
  };

  electronProc.on('exit', (code) => {
    shutdown();
    process.exit(code ?? 0);
  });
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
} else {
  const electronProc = spawn(electronBin, ['electron/main.cjs'], {
    cwd: rootDir,
    stdio: 'inherit',
    shell: isWin,
    env: {
      ...process.env,
      DRAGON_DESKTOP_PORT: '9999',
      NODE_ENV: 'production',
    },
  });

  electronProc.on('exit', (code) => {
    process.exit(code ?? 0);
  });
}
