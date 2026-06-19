import { spawn } from 'node:child_process';
import { applyProjectEnv } from './env-loader.mjs';

applyProjectEnv();

const devUrl = 'http://localhost:3000';
const nodeBin = process.execPath;
const rootDir = process.cwd();
const POST_LAUNCH_RECHECK_MS = 4500;
const STARTUP_PROBE_RETRY_MS = 1500;
const STARTUP_PROBE_MAX_ATTEMPTS = 4;
const writeEnvLocalMode = process.argv.includes('--write-env-local');
const writeEnvPatchMode = process.argv.includes('--write-env-patch');
const applyEnvPatchMode = process.argv.includes('--apply-env-patch');

function readStudioConfig() {
  return {
    adapterEnabled: String(process.env.VITE_ENABLE_COMFY_ADAPTER || 'false').trim().toLowerCase() === 'true',
    adapterUrl: String(process.env.VITE_IMAGE_BACKEND_URL || 'http://127.0.0.1:8787').trim(),
  };
}

let studioConfig = readStudioConfig();

function prefixStream(stream, prefix) {
  let buffer = '';

  stream.on('data', (chunk) => {
    buffer += String(chunk);
    const lines = buffer.split(/\r?\n/u);
    buffer = lines.pop() || '';
    for (const line of lines) {
      if (line.trim().length > 0) {
        process.stdout.write(`${prefix} ${line}\n`);
      }
    }
  });

  stream.on('end', () => {
    if (buffer.trim().length > 0) {
      process.stdout.write(`${prefix} ${buffer}\n`);
    }
  });
}

function prefixErrorStream(stream, prefix) {
  let buffer = '';

  stream.on('data', (chunk) => {
    buffer += String(chunk);
    const lines = buffer.split(/\r?\n/u);
    buffer = lines.pop() || '';
    for (const line of lines) {
      if (line.trim().length > 0) {
        process.stderr.write(`${prefix} ${line}\n`);
      }
    }
  });

  stream.on('end', () => {
    if (buffer.trim().length > 0) {
      process.stderr.write(`${prefix} ${buffer}\n`);
    }
  });
}

function spawnLongRunning(command, args, label) {
  const child = spawn(command, args, {
    cwd: rootDir,
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

  prefixStream(child.stdout, `[${label}]`);
  prefixErrorStream(child.stderr, `[${label}]`);

  child.on('exit', (code, signal) => {
    const reason = signal ? `signal ${signal}` : `code ${code ?? 0}`;
    process.stdout.write(`[studio] ${label} exited with ${reason}\n`);
  });

  return child;
}

function resolveNpmRunInvocation(scriptName) {
  if (process.platform === 'win32') {
    return {
      command: 'cmd.exe',
      args: ['/d', '/s', '/c', `npm run ${scriptName}`],
    };
  }

  return {
    command: 'npm',
    args: ['run', scriptName],
  };
}

function withTimeout(promiseFactory, timeoutMs, label) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`${label} timeout after ${timeoutMs}ms`)), timeoutMs);

  return promiseFactory(controller.signal)
    .finally(() => clearTimeout(timer));
}

async function fetchJson(url, timeoutMs = 4000) {
  try {
    const response = await withTimeout(
      (signal) => fetch(url, { signal }),
      timeoutMs,
      url,
    );
    if (!response.ok) {
      return { ok: false, error: `HTTP ${response.status}` };
    }

    return {
      ok: true,
      data: await response.json(),
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

async function fetchText(url, timeoutMs = 4000) {
  try {
    const response = await withTimeout(
      (signal) => fetch(url, { signal }),
      timeoutMs,
      url,
    );
    if (!response.ok) {
      return { ok: false, error: `HTTP ${response.status}` };
    }

    return {
      ok: true,
      text: await response.text(),
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJsonWithRetry(url, timeoutMs, attempts, retryDelayMs) {
  let lastResult = { ok: false, error: 'not attempted' };

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    lastResult = await fetchJson(url, timeoutMs);
    if (lastResult.ok) {
      return {
        ...lastResult,
        attempts: attempt,
      };
    }

    if (attempt < attempts) {
      await sleep(retryDelayMs);
    }
  }

  return {
    ...lastResult,
    attempts,
  };
}

function terminateChild(child) {
  if (!child || child.killed) {
    return;
  }

  try {
    child.kill();
  } catch {
    // Ignore cleanup errors during shutdown.
  }
}

async function runDoctorJson(options = {}) {
  const { applyPatch = applyEnvPatchMode } = options;
  return new Promise((resolve) => {
    const doctorArgs = ['server/doctor.mjs', '--json'];
    if (writeEnvLocalMode) {
      doctorArgs.push('--write-env-local');
    }
    if (writeEnvPatchMode) {
      doctorArgs.push('--write-env-patch');
    }
    if (applyPatch) {
      doctorArgs.push('--apply-env-patch');
    }

    const child = spawn(nodeBin, doctorArgs, {
      cwd: rootDir,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (chunk) => {
      stdout += String(chunk);
    });

    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });

    child.on('error', (error) => {
      resolve({
        ok: false,
        error: error.message,
        stdout,
        stderr,
      });
    });

    child.on('close', () => {
      try {
        resolve({
          ok: true,
          report: JSON.parse(stdout),
          stderr,
        });
      } catch (error) {
        resolve({
          ok: false,
          error: error instanceof Error ? error.message : 'invalid doctor json',
          stdout,
          stderr,
        });
      }
    });
  });
}

function printStudioSummary(report, config) {
  process.stdout.write(`Sonas Studio\n`);
  process.stdout.write(`Readiness: ${report.readiness.label} (${report.readiness.score}/100)\n`);
  process.stdout.write(`${report.readiness.detail}\n`);
  if (report.modelStrategy) {
    process.stdout.write(`Model Strategy: ${report.modelStrategy.title}\n`);
    process.stdout.write(`${report.modelStrategy.summary}\n`);
    process.stdout.write(`${report.modelStrategy.detail}\n`);
  }
  process.stdout.write(`Web UI: ${devUrl}\n`);
  process.stdout.write(`Adapter Target: ${config.adapterUrl}\n`);
  process.stdout.write(`\n`);

  const handledByStudio = new Set(['start-adapter']);
  const neededSteps = report.runbook.filter((step) => step.status === 'needed' && !handledByStudio.has(step.id));
  const optionalSteps = report.runbook.filter((step) => step.status === 'optional');

  process.stdout.write(`Studio will start now:\n`);
  process.stdout.write(`- Sonas web UI (${devUrl})\n`);
  if (config.adapterEnabled) {
    process.stdout.write(`- Sonas adapter (${config.adapterUrl})\n`);
  }
  process.stdout.write(`\n`);

  if (neededSteps.length > 0) {
    process.stdout.write(`Before full local rehearsal, still needed:\n`);
    for (const step of neededSteps) {
      process.stdout.write(`- ${step.title}\n`);
      if (step.commands.length > 0) {
        process.stdout.write(`  ${step.commands.join(' | ')}\n`);
      }
    }
    process.stdout.write(`\n`);
  }

  if (optionalSteps.length > 0) {
    process.stdout.write(`Optional alignment:\n`);
    for (const step of optionalSteps) {
      process.stdout.write(`- ${step.title}\n`);
    }
    process.stdout.write(`\n`);
  }

  if (report.generatedEnvLocal?.written) {
    process.stdout.write(`Recommended env template:\n`);
    process.stdout.write(`- Generated ${report.generatedEnvLocal.path}\n`);
    if (report.generatedEnvLocal.strategyLabel) {
      process.stdout.write(`- Track ${report.generatedEnvLocal.strategyLabel}\n`);
    }
    process.stdout.write(`- Review and merge the needed keys into .env.local before the next rehearsal\n`);
    process.stdout.write(`\n`);
  } else if (report.generatedEnvLocal?.command) {
    process.stdout.write(`Recommended env template:\n`);
    process.stdout.write(`- Run ${report.generatedEnvLocal.command} to generate a machine-specific template before editing .env.local\n`);
    if (report.generatedEnvLocal.strategyLabel) {
      process.stdout.write(`- Expected track ${report.generatedEnvLocal.strategyLabel}\n`);
    }
    process.stdout.write(`\n`);
  }

  if (report.generatedEnvPatch?.written) {
    process.stdout.write(`Recommended env patch:\n`);
    process.stdout.write(`- Generated ${report.generatedEnvPatch.path}\n`);
    if (report.generatedEnvPatch.strategyLabel) {
      process.stdout.write(`- Track ${report.generatedEnvPatch.strategyLabel}\n`);
    }
    process.stdout.write(`- ${report.generatedEnvPatch.itemCount > 0 ? `Apply the ${report.generatedEnvPatch.itemCount} suggested keys into .env.local` : 'Current .env.local is already close to the machine recommendation'}\n`);
    process.stdout.write(`\n`);
  } else if (report.generatedEnvPatch?.command) {
    process.stdout.write(`Recommended env patch:\n`);
    process.stdout.write(`- Run ${report.generatedEnvPatch.command} to generate a minimal patch against your current .env.local\n`);
    if (report.generatedEnvPatch.strategyLabel) {
      process.stdout.write(`- Expected track ${report.generatedEnvPatch.strategyLabel}\n`);
    }
    process.stdout.write(`\n`);
  }

  if (report.appliedEnvPatch?.applied) {
    process.stdout.write(`Applied env patch:\n`);
    process.stdout.write(`- Updated ${report.appliedEnvPatch.appliedCount} key(s) in ${report.appliedEnvPatch.targetPath}\n`);
    if (report.appliedEnvPatch.backupPath) {
      process.stdout.write(`- Backup saved to ${report.appliedEnvPatch.backupPath}\n`);
    }
    process.stdout.write(`- Studio reloaded .env.local and will launch with the refreshed values\n`);
    process.stdout.write(`\n`);
  } else if (applyEnvPatchMode) {
    process.stdout.write(`Applied env patch:\n`);
    process.stdout.write(`- Current .env.local already matches the machine-specific recommendation\n`);
    process.stdout.write(`- Studio will keep using the current values and start directly\n`);
    process.stdout.write(`\n`);
  }

  if (report.appliedEnvPatch?.command && !report.appliedEnvPatch?.applied && !applyEnvPatchMode) {
    process.stdout.write(`Recommended patch apply:\n`);
    process.stdout.write(`- Run npm run studio:fix to merge the minimal patch into .env.local and start Sonas in one step\n`);
    process.stdout.write(`- Or run ${report.appliedEnvPatch.command} if you only want to patch the file first\n`);
    process.stdout.write(`\n`);
  }
}

async function collectPostLaunchSnapshot(config) {
  const [webCheck, adapterCheck] = await Promise.all([
    fetchText(devUrl, 2500),
    config.adapterEnabled
      ? fetchJsonWithRetry(
        `${config.adapterUrl.replace(/\/$/, '')}/health`,
        2500,
        STARTUP_PROBE_MAX_ATTEMPTS,
        STARTUP_PROBE_RETRY_MS,
      )
      : Promise.resolve({ ok: false, error: 'adapter disabled' }),
  ]);

  return {
    web: webCheck,
    adapter: adapterCheck,
  };
}

function printPostLaunchSnapshot(snapshot, baselineReport, config) {
  process.stdout.write(`\n[studio] Post-launch snapshot\n`);
  process.stdout.write(`[studio] Web UI: ${snapshot.web.ok ? `online at ${devUrl}` : `not reachable (${snapshot.web.error || 'unknown error'})`}\n`);

  if (!config.adapterEnabled) {
    process.stdout.write(`[studio] Adapter: disabled in current .env.local\n`);
  } else if (!snapshot.adapter.ok) {
    process.stdout.write(
      `[studio] Adapter: not reachable at ${config.adapterUrl} after ${snapshot.adapter.attempts || 1} probe(s) (${snapshot.adapter.error || 'unknown error'})\n`
    );
  } else {
    const payload = snapshot.adapter.data;
    const comfyStatus = !payload?.comfyui?.ok
      ? 'down'
      : payload?.comfyui?.checkpointAvailable === false
        ? 'checkpoint-missing'
        : 'ok';
    process.stdout.write(
      `[studio] Adapter: online after ${snapshot.adapter.attempts || 1} probe(s) | Whisper=${payload?.localAsr?.ok ? 'ok' : 'down'} | Ollama=${payload?.ollama?.ok ? 'ok' : 'down'} | ComfyUI=${comfyStatus}\n`
    );
  }

  const remainingSteps = baselineReport.runbook.filter((step) => step.status === 'needed');
  if (remainingSteps.length > 0) {
    process.stdout.write(`[studio] Remaining external steps:\n`);
    for (const step of remainingSteps) {
      if (step.id === 'start-adapter') {
        continue;
      }
      process.stdout.write(`[studio] - ${step.title}\n`);
    }
  }
}

let doctorResult = await runDoctorJson({ applyPatch: applyEnvPatchMode });
if (!doctorResult.ok) {
  process.stderr.write(`[studio] Failed to read doctor report: ${doctorResult.error || 'unknown error'}\n`);
  if (doctorResult.stderr?.trim()) {
    process.stderr.write(`${doctorResult.stderr.trim()}\n`);
  }
  process.exit(1);
}

if (applyEnvPatchMode) {
  const appliedEnvPatch = doctorResult.report.appliedEnvPatch;
  applyProjectEnv(process.env, rootDir, { override: true });
  studioConfig = readStudioConfig();
  const refreshedDoctorResult = await runDoctorJson({ applyPatch: false });
  if (refreshedDoctorResult.ok) {
    refreshedDoctorResult.report.appliedEnvPatch = appliedEnvPatch;
    doctorResult = refreshedDoctorResult;
  } else {
    process.stderr.write(`[studio] Failed to refresh doctor report after applying env patch: ${refreshedDoctorResult.error || 'unknown error'}\n`);
    if (refreshedDoctorResult.stderr?.trim()) {
      process.stderr.write(`${refreshedDoctorResult.stderr.trim()}\n`);
    }
    doctorResult.report.appliedEnvPatch = appliedEnvPatch;
  }
}

printStudioSummary(doctorResult.report, studioConfig);

const children = [];
let shuttingDown = false;

if (studioConfig.adapterEnabled) {
  process.stdout.write(`[studio] Starting adapter via npm run server\n`);
  const adapterLaunch = resolveNpmRunInvocation('server');
  children.push(spawnLongRunning(adapterLaunch.command, adapterLaunch.args, 'adapter'));
} else {
  process.stdout.write(`[studio] Adapter disabled in .env.local, skipping npm run server\n`);
}

process.stdout.write(`[studio] Starting web UI via npm run dev\n`);
const webLaunch = resolveNpmRunInvocation('dev');
children.push(spawnLongRunning(webLaunch.command, webLaunch.args, 'web'));

process.stdout.write(`[studio] Press Ctrl+C to stop Sonas Studio\n`);

const postLaunchTimer = setTimeout(() => {
  void (async () => {
    if (shuttingDown) {
      return;
    }

    const snapshot = await collectPostLaunchSnapshot(studioConfig);
    if (shuttingDown) {
      return;
    }

    printPostLaunchSnapshot(snapshot, doctorResult.report, studioConfig);
  })();
}, POST_LAUNCH_RECHECK_MS);

const shutdown = () => {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  clearTimeout(postLaunchTimer);
  process.stdout.write(`\n[studio] Shutting down...\n`);
  for (const child of children) {
    terminateChild(child);
  }
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
