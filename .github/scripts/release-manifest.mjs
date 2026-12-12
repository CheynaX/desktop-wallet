// Checksums and a manifest for the files of one desktop release, and the join of the three platforms'.
//
//   write   --platform <macos|windows|linux> --out <dir> [--identity <text>] [--fingerprint <hex>] [--commit <sha>] <file>...
//   combine --out <dir> <platform dir>...
//
// `write` hashes the staged files directly in <dir> and replaces spaces in their names with dots.
// It writes SHA256SUMS in GNU format, sorted by name. The accompanying release-manifest.json
// records the Tauri version, commit, file sizes and hashes, the signing identity read from the
// signed file and the Linux GPG fingerprint. `combine` checks each file against its platform
// manifest before writing the combined checksums and manifest with the same download names.
// Neither command signs or uploads files. The commit comes from GITHUB_SHA or `--commit`.
import { createHash } from 'node:crypto';
import { copyFileSync, lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PLATFORMS = ['macos', 'windows', 'linux'];

// GitHub replaces spaces on upload. Use the download name for both manifests and every signature.
function assetName(source) {
  const name = source.replaceAll(' ', '.');
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name) || name.endsWith('.') || name === 'SHA256SUMS' || name === 'release-manifest.json') {
    refuse(`${source} is not a name this release may list.`);
  }
  return name;
}

/** The SHA-256 of a file, as lowercase hex. */
export function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** The product name and version of the Tauri configuration next to this repository's scripts. */
export function productOf(root) {
  const conf = JSON.parse(readFileSync(join(root, 'src-tauri', 'tauri.conf.json'), 'utf8'));
  return { product: conf.productName, version: conf.version };
}

function refuse(message) {
  throw new Error(message);
}

/** `SHA256SUMS` text for entries `{ name, sha256 }`, sorted by name, one `<hash>  <name>` line each. */
export function sumsText(entries) {
  const sorted = [...entries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return sorted.map((entry) => `${entry.sha256}  ${entry.name}\n`).join('');
}

/** The entries of the named files in `dir`: refuses a file outside it, a link, a repeat or an unsafe name. */
export function entriesOf(dir, files) {
  if (files.length === 0) refuse('No files to hash.');
  const seen = new Set();
  const entries = files.map((file) => {
    const source = basename(file);
    const name = assetName(source);
    if (resolve(dirname(file)) !== resolve(dir)) refuse(`${file} is not directly in ${dir}.`);
    if (name !== source && lstatSync(join(dir, name), { throwIfNoEntry: false })) refuse(`${name} already exists.`);
    if (seen.has(name)) refuse(`${name} is listed twice.`);
    seen.add(name);
    const stat = lstatSync(file);
    if (!stat.isFile()) refuse(`${file} is not a regular file.`);
    if (stat.size === 0) refuse(`${file} is empty.`);
    return { name, bytes: stat.size, sha256: sha256File(file) };
  });
  // Check all inputs and collisions before moving any staged file.
  entries.forEach(({ name }, i) => {
    if (basename(files[i]) !== name) renameSync(files[i], join(dir, name));
  });
  return entries;
}

function commitOf(options) {
  const commit = options.commit ?? process.env.GITHUB_SHA ?? '';
  if (!/^[0-9a-f]{40}$/.test(commit)) refuse('The commit is not a full lowercase SHA: set GITHUB_SHA or pass --commit.');
  return commit;
}

export function write(options, files, root) {
  if (!PLATFORMS.includes(options.platform)) refuse(`--platform is one of ${PLATFORMS.join(', ')}.`);
  if (!options.out) refuse('--out is required.');
  if (options.platform === 'linux' && !/^[0-9A-Fa-f]{40}$/.test(options.fingerprint ?? '')) refuse('A Linux release needs --fingerprint, the 40 hex digits of the GPG key.');
  if (options.platform !== 'linux' && options.fingerprint !== undefined) refuse('--fingerprint is for the Linux release only.');
  if (options.platform !== 'linux' && !options.identity) refuse('--identity is required: the signer the signature check read from the signed file.');
  const manifest = {
    format: 1,
    ...productOf(root),
    commit: commitOf(options),
    platform: options.platform,
    signingIdentity: options.identity ?? null,
    gpgFingerprint: options.fingerprint ? options.fingerprint.toUpperCase() : null,
    files: entriesOf(options.out, files).sort((a, b) => (a.name < b.name ? -1 : 1)),
  };
  writeFileSync(join(options.out, 'SHA256SUMS'), sumsText(manifest.files));
  writeFileSync(join(options.out, 'release-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

export function combine(options, dirs) {
  if (!options.out) refuse('--out is required.');
  if (dirs.length === 0) refuse('Name the platform folders to join.');
  const manifests = dirs.map((dir) => {
    const manifest = JSON.parse(readFileSync(join(dir, 'release-manifest.json'), 'utf8'));
    for (const file of manifest.files) {
      assetName(file.name);
      if (sha256File(join(dir, file.name)) !== file.sha256) refuse(`${dir}: ${file.name} does not match its manifest.`);
    }
    return { dir, manifest };
  });
  const first = manifests[0].manifest;
  const platforms = new Set();
  const names = new Set();
  for (const { dir, manifest } of manifests) {
    if (manifest.format !== 1) refuse(`${dir}: unknown manifest format.`);
    if (manifest.commit !== first.commit || manifest.version !== first.version || manifest.product !== first.product) refuse(`${dir}: another commit, version or product than the first folder.`);
    if (platforms.has(manifest.platform)) refuse(`${dir}: the ${manifest.platform} release is given twice.`);
    platforms.add(manifest.platform);
    for (const file of manifest.files) {
      const name = assetName(file.name);
      if (names.has(name)) refuse(`${name} is listed twice.`);
      names.add(name);
    }
  }
  mkdirSync(options.out, { recursive: true });
  const entries = [];
  for (const { dir, manifest } of manifests) {
    for (const file of manifest.files) {
      const name = assetName(file.name);
      copyFileSync(join(dir, file.name), join(options.out, name));
      entries.push({ ...file, name, platform: manifest.platform });
    }
  }
  const joined = {
    format: 1,
    product: first.product,
    version: first.version,
    commit: first.commit,
    platforms: manifests
      .map(({ manifest }) => ({ platform: manifest.platform, signingIdentity: manifest.signingIdentity, gpgFingerprint: manifest.gpgFingerprint }))
      .sort((a, b) => (a.platform < b.platform ? -1 : 1)),
    files: entries.sort((a, b) => (a.name < b.name ? -1 : 1)),
  };
  writeFileSync(join(options.out, 'SHA256SUMS'), sumsText(entries));
  writeFileSync(join(options.out, 'release-manifest.json'), `${JSON.stringify(joined, null, 2)}\n`);
  return joined;
}

/** `--name value` options and the positional arguments of an argument list. */
export function parse(args) {
  const options = {};
  const rest = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i].startsWith('--')) {
      const key = args[i].slice(2);
      if (!['platform', 'out', 'identity', 'fingerprint', 'commit'].includes(key)) refuse(`Unknown option ${args[i]}.`);
      if (i + 1 >= args.length) refuse(`${args[i]} needs a value.`);
      options[key] = args[i + 1];
      i += 1;
    } else rest.push(args[i]);
  }
  return { options, rest };
}

const here = dirname(fileURLToPath(import.meta.url));
if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  try {
    const [command, ...args] = process.argv.slice(2);
    const { options, rest } = parse(args);
    const root = resolve(here, '..', '..');
    if (command === 'write') {
      const manifest = write(options, rest, root);
      console.log(`${manifest.platform}: ${manifest.files.length} file(s) hashed for ${manifest.product} ${manifest.version}.`);
    } else if (command === 'combine') {
      const joined = combine(options, rest);
      console.log(`${joined.platforms.length} platform(s), ${joined.files.length} file(s) joined for ${joined.product} ${joined.version}.`);
    } else refuse('Use write or combine.');
  } catch (error) {
    console.error(`::error::${error.message}`);
    process.exit(1);
  }
}
