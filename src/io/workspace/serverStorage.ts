const base64 = (value: unknown) =>
  btoa(
    Array.from(new TextEncoder().encode(JSON.stringify(value)), (byte) =>
      String.fromCharCode(byte),
    ).join(''),
  );

export async function serverStorage(request: {
  operation: string;
  data?: Uint8Array;
}) {
  const { data, ...metadata } = request;
  const headers = new Headers({
    'X-TinyCAD-Workspace': '1',
    'Content-Type': data ? 'application/octet-stream' : 'application/json',
  });
  if (data) headers.set('X-TinyCAD-Request', base64(metadata));
  const response = await fetch(new URL('workspace-api', document.baseURI), {
    method: 'POST',
    headers,
    body: data
      ? new Blob([new Uint8Array(data).buffer])
      : JSON.stringify(metadata),
  });
  if (response.headers.get('Content-Type') === 'application/octet-stream') {
    const header = response.headers.get('X-TinyCAD-Result');
    const result = JSON.parse(
      new TextDecoder().decode(
        Uint8Array.from(atob(header), (c) => c.charCodeAt(0)),
      ),
    );
    return { ...result, data: new Uint8Array(await response.arrayBuffer()) };
  }
  const result = await response.json();
  if (!response.ok)
    throw new Error(result.message || 'The workspace operation failed.');
  return result;
}
