import { $ } from 'bun';
import { existsSync, mkdirSync, readdirSync, renameSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, extname, join } from 'node:path';

type Asset = {
  id: string;
  originalFileName: string;
  originalMimeType?: string;
  fileCreatedAt: string;
  fileModifiedAt: string;
  type: string;
  stack?: { id: string; primaryAssetId: string } | null;
};

type Stack = { id: string; primaryAssetId: string; assets: Asset[] };

type Source = { assetId: string; primaryAssetId: string; fileCreatedAt: string; fileModifiedAt: string };

type Session = { server: string; sources: Record<string, Source>; downloads: Record<string, number> };

const editsRoot = join(homedir(), 'Immich Edits');
const supportRoot = join(homedir(), 'Library', 'Application Support', 'Immich Edit');
const queueDir = join(supportRoot, 'queue');
const keychainService = 'immich-edit';
const rawExtensions = new Set([
  '.3fr', '.ari', '.arw', '.cr2', '.cr3', '.crw', '.dcr', '.dng', '.erf', '.fff', '.iiq', '.k25', '.kdc',
  '.mrw', '.nef', '.nrw', '.orf', '.ori', '.pef', '.raf', '.raw', '.rw2', '.rwl', '.sr2', '.srf', '.srw', '.x3f',
]);
const outputExtensions = new Set(['.jpg', '.jpeg']);
const sessionFile = 'session.json';
const uploadedDir = 'uploaded';
const failedDir = 'failed';

const exiftool = ['/opt/homebrew/bin/exiftool', '/usr/local/bin/exiftool'].find((path) => existsSync(path)) ?? 'exiftool';

const log = (message: string) => console.log(`${new Date().toISOString()} ${message}`);

const isRaw = (fileName: string) => rawExtensions.has(extname(fileName).toLowerCase());

const normaliseServer = (server: string) => server.replace(/\/+$/, '');

const readApiKey = async (server: string) => {
  const result = await $`security find-generic-password -s ${keychainService} -a ${server} -w`.quiet().nothrow();
  if (result.exitCode !== 0) {
    throw new Error(`No API key for ${server}. Run: immich-edit login ${server} <api-key>`);
  }
  return result.stdout.toString().trim();
};

const api = async <T>(server: string, path: string, init: RequestInit = {}): Promise<T> => {
  const headers = new Headers(init.headers);
  headers.set('x-api-key', await readApiKey(server));
  headers.set('accept', 'application/json');
  if (init.body && !(init.body instanceof FormData)) {
    headers.set('content-type', 'application/json');
  }
  const response = await fetch(`${server}/api${path}`, { ...init, headers });
  if (!response.ok) {
    throw new Error(`${init.method ?? 'GET'} ${path} failed: ${response.status} ${await response.text()}`);
  }
  return (await response.json()) as T;
};

const download = async (server: string, assetId: string, destination: string) => {
  const response = await fetch(`${server}/api/assets/${assetId}/original`, {
    headers: { 'x-api-key': await readApiKey(server) },
  });
  if (!response.ok) {
    throw new Error(`Download of ${assetId} failed: ${response.status}`);
  }
  await Bun.write(destination, response);
};

const hasCameraRawSettings = async (path: string) => {
  const result = await $`${exiftool} -s3 -XMP-crs:ProcessVersion ${path}`.quiet().nothrow();
  return result.stdout.toString().trim().length > 0;
};

const copyCameraRawSettings = async (from: string, to: string) => {
  await $`${exiftool} -q -overwrite_original -tagsFromFile ${from} -XMP-crs:all ${to}`.quiet();
};

const uniqueName = (directory: string, fileName: string) => {
  const extension = extname(fileName);
  const stem = basename(fileName, extension);
  let candidate = fileName;
  for (let index = 2; existsSync(join(directory, candidate)); index++) {
    candidate = `${stem}-${index}${extension}`;
  }
  return candidate;
};

const pickSource = async (server: string, asset: Asset) => {
  if (!asset.stack) {
    return { source: asset, previousEdit: undefined, primaryAssetId: asset.id };
  }
  const stack = await api<Stack>(server, `/stacks/${asset.stack.id}`);
  const raw = stack.assets.find((member) => isRaw(member.originalFileName));
  const source = raw ?? asset;
  const primary = stack.assets.find((member) => member.id === stack.primaryAssetId);
  const previousEdit = primary && primary.id !== source.id && !isRaw(primary.originalFileName) ? primary : undefined;
  return { source, previousEdit, primaryAssetId: stack.primaryAssetId };
};

const restorePreviousEdit = async (server: string, previousEdit: Asset, sourcePath: string, sessionDir: string) => {
  const previousPath = join(sessionDir, '.previous', `${previousEdit.id}${extname(previousEdit.originalFileName)}`);
  mkdirSync(join(sessionDir, '.previous'), { recursive: true });
  await download(server, previousEdit.id, previousPath);
  if (!(await hasCameraRawSettings(previousPath))) {
    return false;
  }
  const target = isRaw(sourcePath) && extname(sourcePath).toLowerCase() !== '.dng' ? sourcePath.replace(/\.[^.]+$/, '.xmp') : sourcePath;
  if (target !== sourcePath) {
    await $`${exiftool} -q -o ${target} -tagsFromFile ${previousPath} -XMP-crs:all`.quiet();
  } else {
    await copyCameraRawSettings(previousPath, target);
  }
  return true;
};

const openInBridge = async (paths: string[]) => {
  mkdirSync(queueDir, { recursive: true });
  const name = `${Date.now()}-${process.pid}`;
  const temporary = join(queueDir, `${name}.tmp`);
  await Bun.write(temporary, paths.join('\n') + '\n');
  renameSync(temporary, join(queueDir, `${name}.txt`));
  await $`open -g -b com.adobe.bridge`.quiet().nothrow();
};

const openCommand = async (link: string) => {
  const url = new URL(link);
  const server = normaliseServer(url.searchParams.get('server') ?? '');
  const ids = (url.searchParams.get('ids') ?? '').split(',').filter(Boolean);
  if (!server || ids.length === 0) {
    throw new Error(`Link has no server or ids: ${link}`);
  }

  const stamp = new Date().toISOString().replaceAll(':', '-').replace(/\..+$/, '');
  const sessionDir = join(editsRoot, stamp);
  mkdirSync(sessionDir, { recursive: true });
  const session: Session = { server, sources: {}, downloads: {} };
  const paths: string[] = [];
  const seen = new Set<string>();

  for (const id of ids) {
    const asset = await api<Asset>(server, `/assets/${id}`);
    const { source, previousEdit, primaryAssetId } = await pickSource(server, asset);
    if (seen.has(source.id)) {
      continue;
    }
    seen.add(source.id);
    const fileName = uniqueName(sessionDir, source.originalFileName);
    const path = join(sessionDir, fileName);
    await download(server, source.id, path);
    if (previousEdit) {
      const restored = await restorePreviousEdit(server, previousEdit, path, sessionDir);
      log(`${fileName}: ${restored ? 'restored edit from' : 'no settings in'} ${previousEdit.originalFileName}`);
    }
    session.sources[basename(fileName, extname(fileName))] = {
      assetId: source.id,
      primaryAssetId,
      fileCreatedAt: source.fileCreatedAt,
      fileModifiedAt: source.fileModifiedAt,
    };
    session.downloads[fileName] = statSync(path).mtimeMs;
    paths.push(path);
    log(`downloaded ${fileName}`);
  }

  await Bun.write(join(sessionDir, sessionFile), JSON.stringify(session, null, 2));
  await openInBridge(paths);
  log(`sent ${paths.length} to Camera Raw from ${sessionDir}`);
};

const findSource = (session: Session, fileName: string, sourceNames: Set<string>) => {
  const stem = basename(fileName, extname(fileName));
  const candidates = Object.keys(session.sources)
    .filter((name) => stem === name || stem.startsWith(`${name}-`) || stem.startsWith(`${name}_`) || stem.startsWith(`${name} `))
    .sort((a, b) => b.length - a.length);
  if (candidates.length > 0) {
    return { name: candidates[0], source: session.sources[candidates[0]] };
  }
  if (sourceNames.size === 1) {
    const [name] = sourceNames;
    return { name, source: session.sources[name] };
  }
  return undefined;
};

const sidecarFor = (sessionDir: string, name: string) => {
  const files = readdirSync(sessionDir);
  const xmp = files.find((file) => file.toLowerCase() === `${name.toLowerCase()}.xmp`);
  if (xmp) {
    return join(sessionDir, xmp);
  }
  const original = files.find((file) => basename(file, extname(file)) === name && !file.toLowerCase().endsWith('.xmp'));
  return original ? join(sessionDir, original) : undefined;
};

const uploadEdit = async (sessionDir: string, session: Session, fileName: string) => {
  const sourceNames = new Set(Object.keys(session.sources));
  const match = findSource(session, fileName, sourceNames);
  if (!match) {
    throw new Error(`${fileName} does not match any photo in ${sessionDir}`);
  }
  const path = join(sessionDir, fileName);
  if (!(await hasCameraRawSettings(path))) {
    const settings = sidecarFor(sessionDir, match.name);
    if (settings && (await hasCameraRawSettings(settings))) {
      await copyCameraRawSettings(settings, path);
    }
  }

  const form = new FormData();
  form.append('assetData', Bun.file(path), fileName);
  form.append('fileCreatedAt', match.source.fileCreatedAt);
  form.append('fileModifiedAt', new Date().toISOString());
  form.append('filename', fileName);
  form.append('isFavorite', 'true');
  const uploaded = await api<{ id: string; status: string }>(session.server, '/assets', { method: 'POST', body: form });

  const current = await api<Asset>(session.server, `/assets/${match.source.assetId}`);
  const anchor = current.stack?.primaryAssetId ?? match.source.assetId;
  if (anchor !== uploaded.id) {
    await api(session.server, '/stacks', { method: 'POST', body: JSON.stringify({ assetIds: [uploaded.id, anchor] }) });
  }
  log(`uploaded ${fileName} as ${uploaded.id} (${uploaded.status}), stacked on ${anchor}`);
};

const sizes = new Map<string, number>();

const scanSession = async (sessionDir: string) => {
  const sessionPath = join(sessionDir, sessionFile);
  if (!existsSync(sessionPath)) {
    return;
  }
  const session = (await Bun.file(sessionPath).json()) as Session;
  for (const fileName of readdirSync(sessionDir)) {
    const extension = extname(fileName).toLowerCase();
    if (!outputExtensions.has(extension) || fileName.startsWith('.')) {
      continue;
    }
    const path = join(sessionDir, fileName);
    if (session.downloads[fileName] === statSync(path).mtimeMs) {
      continue;
    }
    const size = statSync(path).size;
    if (size === 0 || sizes.get(path) !== size) {
      sizes.set(path, size);
      continue;
    }
    sizes.delete(path);
    try {
      await uploadEdit(sessionDir, session, fileName);
      mkdirSync(join(sessionDir, uploadedDir), { recursive: true });
      renameSync(path, join(sessionDir, uploadedDir, uniqueName(join(sessionDir, uploadedDir), fileName)));
    } catch (error) {
      log(`upload of ${fileName} failed: ${error}`);
      mkdirSync(join(sessionDir, failedDir), { recursive: true });
      renameSync(path, join(sessionDir, failedDir, uniqueName(join(sessionDir, failedDir), fileName)));
      await $`osascript -e ${`display notification "${fileName} did not upload. See ${failedDir} in its session folder." with title "Immich Edit"`}`
        .quiet()
        .nothrow();
    }
  }
};

const watchCommand = async () => {
  mkdirSync(editsRoot, { recursive: true });
  log(`watching ${editsRoot}`);
  for (;;) {
    for (const entry of readdirSync(editsRoot, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        await scanSession(join(editsRoot, entry.name)).catch((error) => log(`scan of ${entry.name} failed: ${error}`));
      }
    }
    await Bun.sleep(2000);
  }
};

const loginCommand = async (server: string, apiKey: string) => {
  const normalised = normaliseServer(server);
  await $`security add-generic-password -U -s ${keychainService} -a ${normalised} -w ${apiKey}`.quiet();
  const user = await api<{ email: string }>(normalised, '/users/me');
  log(`saved API key for ${normalised} (${user.email})`);
};

const [command, ...args] = process.argv.slice(2);
try {
  switch (command) {
    case 'open': {
      await openCommand(args[0]);
      break;
    }
    case 'watch': {
      await watchCommand();
      break;
    }
    case 'login': {
      await loginCommand(args[0], args[1]);
      break;
    }
    default: {
      console.error('Usage: immich-edit open <immich-edit://open?...> | watch | login <server> <api-key>');
      process.exit(2);
    }
  }
} catch (error) {
  log(`${command} failed: ${error instanceof Error ? error.message : error}`);
  await $`osascript -e ${`display notification "${String(error).replaceAll('"', "'")}" with title "Immich Edit"`}`
    .quiet()
    .nothrow();
  process.exit(1);
}
