import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const isWin = process.platform === 'win32';
const API_PORT = process.env.PIAMID_API_PORT ?? '5404';

const COLORS = {
  reset: '\x1b[0m',
  cyan: '\x1b[36m',
  amber: '\x1b[33m',
  red: '\x1b[31m',
  dim: '\x1b[2m',
};

function pipeWithPrefix(stream, prefix, color, target) {
  if (!stream) return;
  let buffer = '';
  stream.on('data', (chunk) => {
    buffer += chunk.toString();
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      target.write(`${color}[${prefix}]${COLORS.reset} ${line}\n`);
    }
  });
  stream.on('end', () => {
    if (buffer.length > 0) {
      target.write(`${color}[${prefix}]${COLORS.reset} ${buffer}\n`);
      buffer = '';
    }
  });
}

function isBackendHealthy() {
  return new Promise((resolve) => {
    const req = http.get(`http://127.0.0.1:${API_PORT}/health`, { timeout: 1200 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

function resolvePythonExecutable() {
  const venvWin = path.join(rootDir, 'server', '.venv', 'Scripts', 'python.exe');
  const venvPosix = path.join(rootDir, 'server', '.venv', 'bin', 'python');
  if (isWin && fs.existsSync(venvWin)) return venvWin;
  if (!isWin && fs.existsSync(venvPosix)) return venvPosix;
  return isWin ? 'python' : 'python3';
}

function killProcessTree(child) {
  if (!child || child.killed || child.exitCode !== null) return;
  if (isWin && child.pid) {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
      stdio: 'ignore',
    });
  } else {
    try {
      child.kill('SIGTERM');
    } catch {
      // Ignore already exited
    }
  }
}

async function main() {
  const children = [];
  let shuttingDown = false;

  const shutdown = (exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    for (const child of children) {
      killProcessTree(child);
    }
    process.exit(exitCode);
  };

  process.on('SIGINT', () => shutdown(0));
  process.on('SIGTERM', () => shutdown(0));
  process.on('SIGBREAK', () => shutdown(0));
  process.on('SIGHUP', () => shutdown(0));

  const backendAlreadyUp = await isBackendHealthy();
  if (backendAlreadyUp) {
    console.log(
      `${COLORS.amber}[ai]${COLORS.reset} Pro AI backend already running on http://127.0.0.1:${API_PORT}`
    );
  } else {
    const pythonExe = resolvePythonExecutable();
    const serverScript = path.join(rootDir, 'server', 'transcribe_server.py');
    if (!fs.existsSync(serverScript)) {
      console.warn(
        `${COLORS.amber}[ai]${COLORS.reset} Missing ${serverScript} — continuing in frontend-only mode`
      );
    } else {
      const aiChild = spawn(pythonExe, [serverScript], {
        cwd: rootDir,
        env: { ...process.env, PYTHONUNBUFFERED: '1', PIAMID_API_PORT: API_PORT },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      children.push(aiChild);
      pipeWithPrefix(aiChild.stdout, 'ai', COLORS.amber, process.stdout);
      pipeWithPrefix(aiChild.stderr, 'ai', COLORS.amber, process.stderr);
      aiChild.on('error', (err) => {
        if (!shuttingDown) {
          console.warn(
            `${COLORS.amber}[ai]${COLORS.reset} Backend unavailable (${err.message}) — continuing in frontend-only mode`
          );
        }
      });
      aiChild.on('exit', (code) => {
        if (!shuttingDown) {
          console.warn(
            `${COLORS.amber}[ai]${COLORS.reset} Backend unavailable (exit ${code ?? 'null'}) — continuing in frontend-only mode`
          );
        }
      });
    }
  }

  const viteBin = path.join(rootDir, 'node_modules', 'vite', 'bin', 'vite.js');
  const viteArgs = [viteBin, ...process.argv.slice(2)];
  const webChild = spawn(process.execPath, viteArgs, {
    cwd: rootDir,
    env: { ...process.env, FORCE_COLOR: '1' },
    stdio: ['inherit', 'pipe', 'pipe'],
  });
  children.push(webChild);
  pipeWithPrefix(webChild.stdout, 'web', COLORS.cyan, process.stdout);
  pipeWithPrefix(webChild.stderr, 'web', COLORS.cyan, process.stderr);
  webChild.on('exit', (code) => {
    if (!shuttingDown) {
      shutdown(code ?? 0);
    }
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
