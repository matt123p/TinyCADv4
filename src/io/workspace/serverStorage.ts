import i18n from '../../i18n';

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
    const bytes = new Uint8Array(await response.arrayBuffer());
    return request.operation === 'chat-read' ? bytes : { ...result, data: bytes };
  }
  if (!response.ok) {
    const details = await response.json().catch((): undefined => undefined);
    let message: string;
    switch (details?.code ?? response.status) {
      case 'EEXIST':
        message = i18n.t('browserStorage.nameTaken');
        break;
      case 'PROJECT_NAME_MISMATCH':
        message = i18n.t('browserStorage.confirmExactName');
        break;
      case 'PROJECT_FOLDER_NOT_EMPTY':
        message = i18n.t('examples.emptyProjectRequired');
        break;
      case 'PROJECT_FOLDER_CHANGED':
        message = i18n.t('browserStorage.folderChanged');
        break;
      case 'DELETE_PROJECT_IN_PICKER':
        message = i18n.t('browserStorage.trashProjectFromPicker');
        break;
      case 404:
        message = i18n.t('browserStorage.fileUnavailable');
        break;
      case 409:
        message = i18n.t('browserStorage.workspaceConflict');
        break;
      case 413:
        message = i18n.t('browserStorage.projectFileTooLarge');
        break;
      default:
        message = i18n.t('browserStorage.workspaceRequestFailed', { status: response.status });
    }
    throw new Error(message, { cause: details?.message });
  }
  return response.json();
}
