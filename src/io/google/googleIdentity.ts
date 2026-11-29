import i18n from '../../i18n';
type TokenResponse = {
  access_token?: string;
  expires_in: number;
  scope?: string;
  error?: string;
  error_description?: string;
};

type OAuth = {
  initTokenClient(options: {
    client_id: string;
    scope: string;
    callback(response: TokenResponse): void;
    error_callback(error: { type: string }): void;
  }): { requestAccessToken(options: { prompt: string; login_hint?: string }): void };
};

const identity = () => (window as Window & {
  google?: { accounts?: { oauth2?: OAuth } };
}).google?.accounts?.oauth2;
let loading: Promise<OAuth> | undefined;

export function loadGoogleIdentity() {
  if (identity()) return Promise.resolve(identity());
  return (loading ??= new Promise<OAuth>((resolve, reject) => {
    const script = document.createElement('script');
    const fail = () => {
      script.remove();
      reject(new Error(i18n.t('browserStorage.signInUnavailable')));
    };
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.onload = () => identity() ? resolve(identity()) : fail();
    script.onerror = fail;
    document.head.appendChild(script);
  }).catch((error) => {
    loading = undefined;
    throw error;
  }));
}
