export interface GlossaryEntry {
  canonical: string;
  aliases: string[];
}

const DEFAULT_GLOSSARY = [
  'Sonas => sonas, sonnuss, sonnus, sonus, sona, 声象',
  'ComfyUI => comfy ui, comfy-u-i, comfy',
  'Whisper => whisper, wisper',
  'Qwen => qwen, quinn, 千问',
].join('\n');

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function getDefaultGlossary(): string {
  return DEFAULT_GLOSSARY;
}

export function parseGlossary(source: string): GlossaryEntry[] {
  return source
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
    .map(line => {
      const [canonicalPart, aliasesPart] = line.includes('=>')
        ? line.split('=>', 2)
        : [line, ''];

      const canonical = canonicalPart.trim();
      const aliasValues = aliasesPart
        .split(/[，,]/)
        .map(item => item.trim())
        .filter(Boolean)
        .filter(item => item.toLowerCase() !== canonical.toLowerCase());

      return {
        canonical,
        aliases: aliasValues,
      };
    })
    .filter(entry => entry.canonical.length > 0);
}

export function buildAsrHotwords(glossarySource: string): string {
  const uniqueTerms = new Set<string>();

  for (const entry of parseGlossary(glossarySource)) {
    if (entry.canonical.trim()) {
      uniqueTerms.add(entry.canonical.trim());
    }
  }

  return Array.from(uniqueTerms).slice(0, 24).join(', ');
}

export function applyGlossary(text: string, glossarySource: string): {
  text: string;
  replacements: Array<{ from: string; to: string }>;
} {
  let nextText = text;
  const replacements: Array<{ from: string; to: string }> = [];

  for (const entry of parseGlossary(glossarySource)) {
    for (const alias of entry.aliases) {
      const pattern = new RegExp(`\\b${escapeRegExp(alias)}\\b`, 'gi');
      if (pattern.test(nextText)) {
        nextText = nextText.replace(pattern, entry.canonical);
        replacements.push({ from: alias, to: entry.canonical });
      }
    }

    // Chinese aliases or partial terms may not be bounded by word boundaries.
    for (const alias of entry.aliases.filter(value => /[\u4e00-\u9fff]/.test(value))) {
      if (nextText.includes(alias)) {
        nextText = nextText.split(alias).join(entry.canonical);
        replacements.push({ from: alias, to: entry.canonical });
      }
    }
  }

  return {
    text: nextText,
    replacements,
  };
}
