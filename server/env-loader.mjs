import fs from 'node:fs';

function stripInlineComment(value) {
  let quote = null;
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];
    if ((char === '"' || char === "'") && value[index - 1] !== '\\') {
      quote = quote === char ? null : quote ?? char;
      continue;
    }
    if (char === '#' && !quote) {
      return value.slice(0, index).trim();
    }
  }
  return value.trim();
}

function normalizeValue(value) {
  const trimmed = stripInlineComment(value);
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
    || (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

export function parseEnvFile(text) {
  const values = {};

  for (const rawLine of text.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }

    const normalized = line.startsWith('export ') ? line.slice(7).trim() : line;
    const separatorIndex = normalized.indexOf('=');
    if (separatorIndex <= 0) {
      continue;
    }

    const key = normalized.slice(0, separatorIndex).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/u.test(key)) {
      continue;
    }

    values[key] = normalizeValue(normalized.slice(separatorIndex + 1));
  }

  return values;
}

export function loadProjectEnvFiles(cwd = process.cwd()) {
  const loadedFiles = [];
  const values = {};

  for (const fileName of ['.env', '.env.local']) {
    const filePath = `${cwd}/${fileName}`;
    if (!fs.existsSync(filePath)) {
      continue;
    }

    const content = fs.readFileSync(filePath, 'utf8');
    Object.assign(values, parseEnvFile(content));
    loadedFiles.push(filePath);
  }

  return { loadedFiles, values };
}

export function applyProjectEnv(target = process.env, cwd = process.cwd(), options = {}) {
  const { override = false } = options;
  const loaded = loadProjectEnvFiles(cwd);

  for (const [key, value] of Object.entries(loaded.values)) {
    if (override || !(key in target)) {
      target[key] = value;
    }
  }

  return loaded;
}

export function derivePortFromAdapterUrl(adapterUrl) {
  const raw = String(adapterUrl || '').trim();
  if (!raw) {
    return null;
  }

  try {
    const parsed = new URL(raw);
    if (!parsed.port) {
      return parsed.protocol === 'https:' ? 443 : 80;
    }

    const port = Number(parsed.port);
    return Number.isFinite(port) ? port : null;
  } catch {
    return null;
  }
}
