import { initializeApp, getApps } from 'firebase/app';
import { getAuth, signInWithPopup, GoogleAuthProvider, onAuthStateChanged, User } from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const app = !getApps().length ? initializeApp(firebaseConfig) : getApps()[0];
export const auth = getAuth(app);

const provider = new GoogleAuthProvider();
// Minimal Workspace scope required for 2-way Google Sheets sync
export const SHEETS_SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets'
];
SHEETS_SCOPES.forEach((scope) => provider.addScope(scope));

// In-memory access token cache (never stored in localStorage/sessionStorage)
let cachedAccessToken: string | null = null;
let isSigningIn = false;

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

export const googleSignIn = async (): Promise<{ user: User; accessToken: string }> => {
  try {
    isSigningIn = true;
    provider.setCustomParameters({
      prompt: 'select_account'
    });
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);

    if (!credential?.accessToken) {
      throw new Error('Não foi possível obter o Token de Acesso do Google.');
    }

    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } catch (error: any) {
    console.error('Google Sign-In error:', error);
    if (error?.code === 'auth/unauthorized-domain' || error?.message?.includes('unauthorized-domain')) {
      const hostname = typeof window !== 'undefined' ? window.location.hostname : 'este domínio';
      throw new Error(
        `O domínio "${hostname}" precisa estar nos Domínios Autorizados do Firebase ou use a URL do Apps Script (que funciona no iPhone, iPad e PC sem login popup).\n\n` +
        `Para liberar o login Google direto neste endereço: Console do Firebase -> Authentication -> Configurações -> Domínios autorizados -> Adicionar: ${hostname}`
      );
    }
    if (error?.code === 'auth/popup-blocked') {
      throw new Error('O navegador bloqueou a janela de login do Google. Libere os pop-ups para este site ou use a URL do Apps Script (ideal para iPhone e iPad).');
    }
    throw error;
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
