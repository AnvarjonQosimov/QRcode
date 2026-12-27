const { spawn } = require('child_process');
const path = require('path');

const serverProc = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
  stdio: 'inherit',
  env: process.env,
});

const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const clientProc = spawn(npmCmd, ['run', 'client'], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: process.env,
});

function shutdown(code = 0) {
  if (!serverProc.killed) serverProc.kill();
  if (!clientProc.killed) clientProc.kill();
  process.exit(code);
}

serverProc.on('exit', (code) => {
  if (code && code !== 0) shutdown(code);
});

clientProc.on('exit', (code) => shutdown(code || 0));

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
