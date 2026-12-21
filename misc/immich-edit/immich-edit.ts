import { $ } from 'bun';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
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

type Session = {
  server: string;
  requestId: string;
  sources: Record<string, Source>;
  downloads: Record<string, number>;
};

type Stage = 'downloading' | 'opening' | 'editing' | 'uploading' | 'done' | 'failed';

type Status = {
  stage: Stage;
  file?: string;
  index?: number;
  count?: number;
  received?: number;
  total?: number;
  uploaded: string[];
  message?: string;
  closedAt?: number;
  updatedAt: number;
};

const editsRoot = join(homedir(), 'Immich Edits');
const supportRoot = join(homedir(), 'Library', 'Application Support', 'Immich Edit');
const queueDir = join(supportRoot, 'queue');
const statusDir = join(supportRoot, 'status');
const statusPort = 47283;
const statusLifetime = 24 * 60 * 60 * 1000;
const settleAfterClose = 3000;
const keychainService = 'immich-edit';
const rawExtensions = new Set([
  '.3fr', '.ari', '.arw', '.cr2', '.cr3', '.crw', '.dcr', '.dng', '.erf', '.fff', '.iiq', '.k25', '.kdc',
  '.mrw', '.nef', '.nrw', '.orf', '.ori', '.pef', '.raf', '.raw', '.rw2', '.rwl', '.sr2', '.srf', '.srw', '.x3f',
]);
const outputExtensions = new Set(['.jpg', '.jpeg']);
const sessionFile = 'session.json';
const previousEditHeaderBytes = 512 * 1024;
const downloadConnections = 6;
const minimumSegmentBytes = 512 * 1024;
const uploadedDir = 'uploaded';
const failedDir = 'failed';

const exiftool = ['/opt/homebrew/bin/exiftool', '/usr/local/bin/exiftool'].find((path) => existsSync(path)) ?? 'exiftool';

const log = (message: string) => console.log(`${new Date().toISOString()} ${message}`);

const notify = async (message: string) => {
  const script = `display notification ${JSON.stringify(message)} with title "Immich Edit"`;
  await $`osascript -e ${script}`.quiet().nothrow();
};

const statusPath = (requestId: string) => join(statusDir, `${requestId}.json`);

const isRequestId = (value: string | null): value is string => !!value && /^[\w-]{1,64}$/.test(value);

const readStatus = (requestId: string): Status | undefined => {
  const path = statusPath(requestId);
  return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as Status) : undefined;
};

const writeStatus = (requestId: string, patch: Partial<Status>) => {
  mkdirSync(statusDir, { recursive: true });
  const next = { stage: 'downloading', uploaded: [], ...readStatus(requestId), ...patch, updatedAt: Date.now() };
  const temporary = `${statusPath(requestId)}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify(next));
  renameSync(temporary, statusPath(requestId));
};

const hideBridge = async () => {
  const script = [
    "ObjC.import('AppKit');",
    "const apps = $.NSRunningApplication.runningApplicationsWithBundleIdentifier('com.adobe.bridge');",
    'for (let i = 0; i < apps.count; i++) { apps.objectAtIndex(i).hide; }',
  ].join(' ');
  await $`osascript -l JavaScript -e ${script}`.quiet().nothrow();
};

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

const fetchOriginal = async (server: string, assetId: string, range: string) => {
  const response = await fetch(`${server}/api/assets/${assetId}/original`, {
    headers: { 'x-api-key': await readApiKey(server), range },
  });
  if (!response.ok || !response.body) {
    throw new Error(`Download of ${assetId} failed: ${response.status}`);
  }
  return response;
};

const sizeOf = async (server: string, assetId: string) => {
  const response = await fetchOriginal(server, assetId, 'bytes=0-0');
  await response.arrayBuffer();
  const total = Number(/\/(\d+)$/.exec(response.headers.get('content-range') ?? '')?.[1]);
  if (!total) {
    throw new Error(`Download of ${assetId} failed: no size from server`);
  }
  return total;
};

const download = async (
  server: string,
  assetId: string,
  destination: string,
  options: { firstBytes?: number; onProgress?: (received: number, total: number) => void } = {},
) => {
  const size = await sizeOf(server, assetId);
  const total = options.firstBytes ? Math.min(options.firstBytes, size) : size;
  const segmentCount = Math.max(1, Math.min(downloadConnections, Math.ceil(total / minimumSegmentBytes)));
  const segmentSize = Math.ceil(total / segmentCount);
  const file = await open(destination, 'w');
  let received = 0;
  let reportedAt = 0;
  try {
    await Promise.all(
      Array.from({ length: segmentCount }, async (_, segment) => {
        const start = segment * segmentSize;
        const end = Math.min(total, start + segmentSize) - 1;
        const response = await fetchOriginal(server, assetId, `bytes=${start}-${end}`);
        let position = start;
        for await (const chunk of response.body!) {
          await file.write(chunk, 0, chunk.length, position);
          position += chunk.length;
          received += chunk.length;
          if (options.onProgress && Date.now() - reportedAt > 250) {
            reportedAt = Date.now();
            options.onProgress(received, total);
          }
        }
        if (position !== end + 1) {
          throw new Error(`Download of ${assetId} was cut short`);
        }
      }),
    );
  } finally {
    await file.close();
  }
  options.onProgress?.(received, total);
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
  await download(server, previousEdit.id, previousPath, { firstBytes: previousEditHeaderBytes });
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

const openInBridge = async (requestId: string, paths: string[]) => {
  mkdirSync(queueDir, { recursive: true });
  const name = `${Date.now()}-${requestId}`;
  const temporary = join(queueDir, `${name}.tmp`);
  await Bun.write(temporary, paths.join('\n') + '\n');
  renameSync(temporary, join(queueDir, `${name}.txt`));
  await $`open -g -b com.adobe.bridge`.quiet().nothrow();
};

const openCommand = async (link: string) => {
  const url = new URL(link);
  const request = url.searchParams.get('request');
  const requestId = isRequestId(request) ? request : crypto.randomUUID();
  try {
    await openRequest(url, requestId);
  } catch (error) {
    writeStatus(requestId, { stage: 'failed', message: error instanceof Error ? error.message : String(error) });
    throw error;
  }
};

const openRequest = async (url: URL, requestId: string) => {
  const server = normaliseServer(url.searchParams.get('server') ?? '');
  const ids = (url.searchParams.get('ids') ?? '').split(',').filter(Boolean);
  if (!server || ids.length === 0) {
    throw new Error(`Link has no server or ids: ${url.href}`);
  }
  writeStatus(requestId, { stage: 'downloading', count: ids.length, index: 0 });

  const stamp = new Date().toISOString().replaceAll(':', '-').replace(/\..+$/, '');
  const sessionDir = join(editsRoot, stamp);
  mkdirSync(sessionDir, { recursive: true });
  const session: Session = { server, requestId, sources: {}, downloads: {} };
  const paths: string[] = [];
  const seen = new Set<string>();

  for (const [index, id] of ids.entries()) {
    const asset = await api<Asset>(server, `/assets/${id}`);
    const { source, previousEdit, primaryAssetId } = await pickSource(server, asset);
    if (seen.has(source.id)) {
      continue;
    }
    seen.add(source.id);
    const fileName = uniqueName(sessionDir, source.originalFileName);
    const path = join(sessionDir, fileName);
    writeStatus(requestId, { file: fileName, index, received: 0, total: 0 });
    await download(server, source.id, path, {
      onProgress: (received, total) => writeStatus(requestId, { received, total }),
    });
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
  await openInBridge(requestId, paths);
  writeStatus(requestId, { stage: 'opening', index: ids.length });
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
  if (session.requestId) {
    writeStatus(session.requestId, { uploaded: [...(readStatus(session.requestId)?.uploaded ?? []), fileName] });
  }
};

const sizes = new Map<string, number>();

const scanSession = async (sessionDir: string) => {
  const sessionPath = join(sessionDir, sessionFile);
  if (!existsSync(sessionPath)) {
    return;
  }
  const session = (await Bun.file(sessionPath).json()) as Session;
  const status = session.requestId ? readStatus(session.requestId) : undefined;
  let pending = 0;
  for (const fileName of readdirSync(sessionDir)) {
    const extension = extname(fileName).toLowerCase();
    if (!outputExtensions.has(extension) || fileName.startsWith('.')) {
      continue;
    }
    const path = join(sessionDir, fileName);
    if (session.downloads[fileName] === statSync(path).mtimeMs) {
      continue;
    }
    pending++;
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
      const message = `${fileName} did not upload. See ${failedDir} in its session folder.`;
      if (session.requestId) {
        writeStatus(session.requestId, { message });
      }
      await notify(message);
    }
    pending--;
  }
  if (status?.stage === 'uploading' && pending === 0 && Date.now() - (status.closedAt ?? 0) > settleAfterClose) {
    writeStatus(session.requestId, { stage: 'done' });
  }
};

const applyBridgeMarkers = async () => {
  if (!existsSync(statusDir)) {
    return;
  }
  for (const fileName of readdirSync(statusDir)) {
    const path = join(statusDir, fileName);
    const [requestId, kind] = fileName.split('.');
    if (kind === 'editing') {
      writeStatus(requestId, { stage: 'editing' });
      unlinkSync(path);
    } else if (kind === 'closed') {
      writeStatus(requestId, { stage: 'uploading', closedAt: Date.now() });
      unlinkSync(path);
      await hideBridge();
    } else if (Date.now() - statSync(path).mtimeMs > statusLifetime) {
      unlinkSync(path);
    }
  }
};

const corsHeaders = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET',
  'access-control-allow-headers': '*',
  'access-control-allow-private-network': 'true',
  'cache-control': 'no-store',
};

const serveStatus = () =>
  Bun.serve({
    hostname: '127.0.0.1',
    port: statusPort,
    fetch: (request) => {
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: corsHeaders });
      }
      const requestId = /^\/status\/(.+)$/.exec(new URL(request.url).pathname)?.[1] ?? null;
      const status = isRequestId(requestId) ? readStatus(requestId) : undefined;
      return status
        ? Response.json(status, { headers: corsHeaders })
        : new Response('Not found', { status: 404, headers: corsHeaders });
    },
  });

const watchCommand = async () => {
  mkdirSync(editsRoot, { recursive: true });
  serveStatus();
  log(`watching ${editsRoot}, status on 127.0.0.1:${statusPort}`);
  for (;;) {
    await applyBridgeMarkers().catch((error) => log(`status update failed: ${error}`));
    for (const entry of readdirSync(editsRoot, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        await scanSession(join(editsRoot, entry.name)).catch((error) => log(`scan of ${entry.name} failed: ${error}`));
      }
    }
    await Bun.sleep(1000);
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
  await notify(String(error));
  process.exit(1);
}
