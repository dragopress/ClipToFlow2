import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  FacebookAuthProvider,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const GOOGLE_AUTH_SCOPES = [
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
];

export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;
export const FIREBASE_AUTH_PROVIDERS_URL = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/providers`;
export const FIREBASE_OAUTH_HANDLER_URL = `https://${firebaseConfig.authDomain}/__/auth/handler`;

export interface AuthUserSummary {
  uid: string;
  displayName: string;
  email: string;
  photoURL: string | null;
  providerIds: string[];
}

// Backwards-compatible alias for any callers importing GoogleUserSummary
export type GoogleUserSummary = AuthUserSummary;

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);

const googleProvider = new GoogleAuthProvider();
for (const scope of GOOGLE_AUTH_SCOPES) {
  googleProvider.addScope(scope);
}
googleProvider.setCustomParameters({ prompt: 'select_account' });

const facebookProvider = new FacebookAuthProvider();
facebookProvider.addScope('public_profile');
facebookProvider.addScope('email');

let cachedAccessToken: string | null = null;
let isSigningIn = false;

function toUserSummary(user: User): AuthUserSummary {
  return {
    uid: user.uid,
    displayName: user.displayName || user.email || 'Signed-in user',
    email: user.email || '',
    photoURL: user.photoURL,
    providerIds: user.providerData.map((p) => p.providerId),
  };
}

export function initFirebaseAuth(
  onSignedIn: (user: AuthUserSummary, accessToken: string | null) => void,
  onSignedOut: () => void
): () => void {
  return onAuthStateChanged(auth, (user) => {
    if (user) {
      onSignedIn(toUserSummary(user), cachedAccessToken);
    } else if (!isSigningIn) {
      cachedAccessToken = null;
      onSignedOut();
    }
  });
}

export const initGoogleAuth = initFirebaseAuth;

export async function signInWithGoogle(): Promise<{
  user: AuthUserSummary;
  accessToken: string | null;
}> {
  isSigningIn = true;
  try {
    const result = await signInWithPopup(auth, googleProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    cachedAccessToken = credential?.accessToken ?? null;
    return {
      user: toUserSummary(result.user),
      accessToken: cachedAccessToken,
    };
  } finally {
    isSigningIn = false;
  }
}

export async function signInWithFacebook(): Promise<{
  user: AuthUserSummary;
  accessToken: string | null;
}> {
  isSigningIn = true;
  try {
    const result = await signInWithPopup(auth, facebookProvider);
    const credential = FacebookAuthProvider.credentialFromResult(result);
    cachedAccessToken = credential?.accessToken ?? null;
    return {
      user: toUserSummary(result.user),
      accessToken: cachedAccessToken,
    };
  } finally {
    isSigningIn = false;
  }
}

export function getCachedGoogleAccessToken(): string | null {
  return cachedAccessToken;
}

export async function firebaseSignOut(): Promise<void> {
  await signOut(auth);
  cachedAccessToken = null;
}

export const googleSignOut = firebaseSignOut;
