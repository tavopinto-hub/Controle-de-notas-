import {
  signInWithPopup,
  GoogleAuthProvider,
  onAuthStateChanged,
  browserPopupRedirectResolver,
  User
} from 'firebase/auth';
import { auth } from './firebase';

export { auth };

// Minimal Workspace scope required for 2-way Google Sheets sync
export const SHEETS_SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets'
];

// In-memory access token cache (never stored in localStorage/sessionStorage)
let cachedAccessToken: string | null = null;
let isSigningIn = false;

export interface AuthEnvironmentInfo {
  isInIframe: boolean;
  isIOS: boolean;
  isStandalone: boolean;
  hostname: string;
}

export const getAuthEnvironmentInfo = (): AuthEnvironmentInfo => {
  if (typeof window === 'undefined') {
    return { isInIframe: false, isIOS: false, isStandalone: false, hostname: '' };
  }
  let isInIframe = false;
  try {
    isInIframe = window.self !== window.top;
  } catch {
    isInIframe = true;
  }
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const isIOS = /iPad|iPhone|iPod/.test(ua);
  const isStandalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    Boolean((navigator as any)?.standalone);
  return {
    isInIframe,
    isIOS,
    isStandalone,
    hostname: window.location.hostname || ''
  };
};

const formatGoogleAuthError = (error: any): Error => {
  const code = String(error?.code || '').toLowerCase();
  const rawMsg = String(error?.message || '');
  const lowerMsg = rawMsg.toLowerCase();
  const env = getAuthEnvironmentInfo();

  if (code === 'auth/popup-closed-by-user') {
    return new Error('A janela de login do Google foi fechada antes de concluir. Tente novamente.');
  }

  if (code === 'auth/cancelled-popup-request') {
    return new Error('Outra tentativa de login do Google já estava aberta. Feche e tente novamente.');
  }

  if (code === 'auth/popup-blocked') {
    return new Error(
      'O navegador bloqueou a janela de login do Google. Libere pop-ups para este site ou use a URL do Apps Script abaixo (funciona no iPhone, iPad e PC sem login pop-up).'
    );
  }

  if (code === 'auth/unauthorized-domain' || lowerMsg.includes('unauthorized-domain')) {
    const host = env.hostname || 'este domínio';
    return new Error(
      `O domínio "${host}" não está autorizado no Firebase Authentication. Use a URL do Apps Script abaixo (funciona em todos os aparelhos sem pop-up) ou adicione "${host}" em Domínios Autorizados no Console do Firebase.`
    );
  }

  if (
    code === 'auth/bad-request' ||
    lowerMsg.includes('requested action is invalid') ||
    lowerMsg.includes('bad-request') ||
    lowerMsg.includes('initial state') ||
    code === 'auth/operation-not-supported-in-this-environment'
  ) {
    if (env.isInIframe) {
      return new Error(
        'O login Google por pop-up foi recusado dentro da janela embutida ("The requested action is invalid"). Abra o app em uma nova aba do navegador para conectar com o Google, ou configure a URL do Apps Script abaixo (sincroniza automaticamente no iPhone, iPad e PC sem login pop-up).'
      );
    }
    if (env.isIOS && env.isStandalone) {
      return new Error(
        'No app instalado na Tela de Início do iPhone/iPad, o Safari bloqueia o login Google por pop-up. Abra o link direto no Safari para conectar, ou configure a URL do Apps Script abaixo (melhor opção para sincronização automática no iPhone/iPad).'
      );
    }
    return new Error(
      `O Google recusou a janela de login neste navegador ("The requested action is invalid" em ${env.hostname || 'este endereço'}). Isso ocorre quando cookies/sessão de terceiros ou o iframe bloqueiam o pop-up do Firebase. Tente abrir o app em uma guia normal (fora de iframe/app de terceiros) ou use a URL do Apps Script abaixo (funciona automaticamente sem login pop-up).`
    );
  }

  return new Error(rawMsg || 'Não foi possível concluir o login com o Google.');
};

export const initAuth = (
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void
) => {
  return onAuthStateChanged(auth, async (user: User | null) => {
    if (user) {
      if (cachedAccessToken && onAuthSuccess) {
        onAuthSuccess(user, cachedAccessToken);
      } else if (!isSigningIn && onAuthFailure) {
        onAuthFailure();
      }
    } else {
      cachedAccessToken = null;
      if (onAuthFailure) onAuthFailure();
    }
  });
};

// Must be called directly inside a user click handler (never after an await fetch)
export const googleSignIn = async (): Promise<{ user: User; accessToken: string }> => {
  try {
    isSigningIn = true;
    const provider = new GoogleAuthProvider();
    SHEETS_SCOPES.forEach((scope) => provider.addScope(scope));
    provider.setCustomParameters({
      prompt: 'select_account'
    });

    const result = await signInWithPopup(auth, provider, browserPopupRedirectResolver);
    const credential = GoogleAuthProvider.credentialFromResult(result);

    if (!credential?.accessToken) {
      throw new Error('Não foi possível obter o Token de Acesso do Google para a planilha.');
    }

    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } catch (error: any) {
    console.error('Google Sign-In error:', error);
    throw formatGoogleAuthError(error);
  } finally {
    isSigningIn = false;
  }
};

export const getCachedAccessToken = (): string | null => {
  return cachedAccessToken;
};

export const clearCachedAccessToken = () => {
  cachedAccessToken = null;
};

export const googleSignOut = async () => {
  await auth.signOut();
  cachedAccessToken = null;
};
