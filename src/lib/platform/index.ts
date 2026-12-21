export interface PlatformPaths {
  userData: string;
  appData: string;
  localData: string;
  downloads: string;
}

export interface CanvasCritiquePlatform {
  paths: { get(): Promise<PlatformPaths> };
  dialog: {
    open(options?: { multiple?: boolean; directory?: boolean; filters?: Array<{ name: string; extensions: string[] }> }): Promise<string | string[] | null>;
    save(options?: { defaultPath?: string; filters?: Array<{ name: string; extensions: string[] }> }): Promise<string | null>;
  };
  files: {
    read(path: string | { root: string; relativePath: string }): Promise<Uint8Array>;
    write(path: string | { root: string; relativePath: string }, bytes: Uint8Array | ArrayBuffer): Promise<void>;
    exists(path: string | { root: string; relativePath: string }): Promise<boolean>;
    remove(path: string | { root: string; relativePath: string }): Promise<void>;
    mkdir(path: string | { root: string; relativePath: string }, recursive?: boolean): Promise<void>;
    list(path: string | { root: string; relativePath: string }): Promise<Array<{ name: string; isFile: boolean; isDirectory: boolean }>>;
    stat(path: string | { root: string; relativePath: string }): Promise<{ mtime: string; size: number; isFile: boolean; isDirectory: boolean }>;
    copy(source: string, destination: string): Promise<void>;
    rename(source: string, destination: string): Promise<void>;
  };
  database: {
    select<T = Record<string, unknown>>(sql: string, parameters?: unknown[]): Promise<T[]>;
    execute(sql: string, parameters?: unknown[]): Promise<{ rowsAffected: number; lastInsertId?: number | bigint }>;
    close(): Promise<void>;
  };
  http: {
    fetch(request: { url: string; method?: string; headers?: Array<[string, string]>; body?: Uint8Array }, requestId: string): Promise<{
      status: number; statusText: string; headers: Array<[string, string]>; body: Uint8Array;
    }>;
    abort(requestId: string): void;
  };
  window: {
    state(): Promise<{ x: number; y: number; width: number; height: number; isMaximized: boolean; isFullscreen: boolean; zoomLevel: number }>;
    restore(state: Record<string, unknown>): Promise<void>;
    availableDisplays(): Promise<Array<{ position: { x: number; y: number }; size: { width: number; height: number } }>>;
    subscribeState(): Promise<void>;
    unsubscribeState(): Promise<void>;
    onStateChanged(callback: () => void): () => void;
  };
  app: {
    openExternal(target: string): Promise<void>;
    exitAfterSync(): Promise<void>;
    checkUpdate(): Promise<{ updateInfo?: { version: string }; isUpdateAvailable?: boolean }>;
    downloadUpdate(): Promise<void>;
    installUpdate(): Promise<void>;
    openReleasePage(url: string): Promise<void>;
    onShutdownRequested(callback: () => void): () => void;
    onUpdateProgress(callback: (progress: { percent: number }) => void): () => void;
    onUpdateDownloaded(callback: () => void): () => void;
    onUpdateError(callback: (error: string) => void): () => void;
  };
}

declare global {
  interface Window {
    canvasCritique: CanvasCritiquePlatform;
  }
}

export const platform = window.canvasCritique;

export async function appDataDir(): Promise<string> {
  return (await platform.paths.get()).appData;
}

export async function appLocalDataDir(): Promise<string> {
  return (await platform.paths.get()).localData;
}

export async function downloadDir(): Promise<string> {
  return (await platform.paths.get()).downloads;
}

export async function join(...parts: string[]): Promise<string> {
  if (!parts.length) return '';
  const separator = parts[0].includes('\\') ? '\\' : '/';
  return parts.reduce((result, part, index) => {
    const cleanPart = index === 0 ? part : part.replace(/^[\\/]+/, '');
    return index === 0 ? cleanPart.replace(/[\\/]+$/, '') : `${result}${separator}${cleanPart.replace(/[\\/]+$/, '')}`;
  }, '');
}

function absoluteFilePath(path: string) {
  return typeof path === 'string' ? path : '';
}

export async function open(options?: Parameters<CanvasCritiquePlatform['dialog']['open']>[0]) {
  return platform.dialog.open(options);
}

export async function save(options?: Parameters<CanvasCritiquePlatform['dialog']['save']>[0]) {
  return platform.dialog.save(options);
}

export async function readFile(path: string): Promise<Uint8Array> {
  return platform.files.read(absoluteFilePath(path));
}

export async function writeFile(path: string, bytes: Uint8Array | ArrayBuffer): Promise<void> {
  return platform.files.write(absoluteFilePath(path), bytes);
}

export async function writeTextFile(path: string, text: string): Promise<void> {
  return writeFile(path, new TextEncoder().encode(text));
}

export async function exists(path: string): Promise<boolean> {
  return platform.files.exists(absoluteFilePath(path));
}

export async function remove(path: string): Promise<void> {
  return platform.files.remove(absoluteFilePath(path));
}

export async function mkdir(path: string, options?: { recursive?: boolean }): Promise<void> {
  return platform.files.mkdir(absoluteFilePath(path), options?.recursive);
}

export async function readDir(path: string): Promise<Array<{ name: string; isFile: boolean; isDirectory: boolean }>> {
  return platform.files.list(absoluteFilePath(path));
}

export async function stat(path: string): Promise<{ mtime: Date; size: number; isFile: boolean; isDirectory: boolean }> {
  const info = await platform.files.stat(absoluteFilePath(path));
  return { ...info, mtime: new Date(info.mtime) };
}

export async function copyFile(source: string, destination: string): Promise<void> {
  return platform.files.copy(source, destination);
}

export async function rename(source: string, destination: string): Promise<void> {
  return platform.files.rename(source, destination);
}

export async function electronFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const request = input instanceof Request ? input : null;
  const url = request ? request.url : String(input);
  const method = init?.method ?? request?.method ?? 'GET';
  const headers = new Headers(request?.headers);
  new Headers(init?.headers).forEach((value, key) => headers.set(key, value));
  let body: Uint8Array | undefined;
  const hasInitBody = init != null && Object.prototype.hasOwnProperty.call(init, 'body');
  const requestBody = hasInitBody ? init.body : request?.body ? await request.clone().arrayBuffer() : null;
  if (requestBody != null) {
    if (typeof requestBody === 'string') body = new TextEncoder().encode(requestBody);
    else if (requestBody instanceof URLSearchParams) body = new TextEncoder().encode(requestBody.toString());
    else if (requestBody instanceof ArrayBuffer) body = new Uint8Array(requestBody);
    else if (requestBody instanceof Blob) body = new Uint8Array(await requestBody.arrayBuffer());
    else if (typeof ReadableStream !== 'undefined' && requestBody instanceof ReadableStream) {
      body = new Uint8Array(await new Response(requestBody).arrayBuffer());
    }
    else if (ArrayBuffer.isView(requestBody)) body = new Uint8Array(requestBody.buffer, requestBody.byteOffset, requestBody.byteLength);
    else throw new TypeError('Electron HTTP bridge only accepts string or binary request bodies');
  } else if (!hasInitBody && request?.body) {
    body = new Uint8Array(await request.clone().arrayBuffer());
  }
  const signal = init?.signal ?? request?.signal ?? undefined;
  if (signal?.aborted) throw new DOMException('The operation was aborted', 'AbortError');
  const requestId = crypto.randomUUID();
  const abort = () => platform.http.abort(requestId);
  signal?.addEventListener('abort', abort, { once: true });
  try {
    const response = await platform.http.fetch({
      url,
      method,
      headers: [...headers.entries()],
      body
    }, requestId);
    const noBodyStatus = response.status === 204 || response.status === 205 || response.status === 304;
    const responseBody = new Uint8Array(response.body);
    return new Response(noBodyStatus ? null : responseBody.buffer as ArrayBuffer, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers
    });
  } catch (error) {
    if (signal?.aborted) throw new DOMException('The operation was aborted', 'AbortError');
    throw error;
  } finally {
    signal?.removeEventListener('abort', abort);
  }
}

export { electronFetch as fetch };
